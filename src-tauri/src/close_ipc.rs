use crate::{
    close_guard::{CloseGuard, CloseIntent, CLOSE_TIMEOUT_MS},
    local_main, startup_trace,
};
use std::{sync::{Mutex,atomic::{AtomicBool,Ordering}}, time::Instant};
use tauri::{Manager, WebviewWindow, Window};

#[derive(Default)]
pub struct PendingWindowClose(Mutex<CloseGuard>,AtomicBool,AtomicBool,AtomicBool,AtomicBool,AtomicBool,Mutex<Option<(String,String)>>);

impl PendingWindowClose {
    pub fn quit_authorized(&self)->bool{self.1.load(Ordering::Acquire)}
    fn arm_quit(&self)->bool{!self.1.swap(true,Ordering::AcqRel)}
    fn cancel_quit(&self){self.1.store(false,Ordering::Release);self.3.store(false,Ordering::Release);self.5.store(false,Ordering::Release);if let Ok(mut pulse)=self.6.lock(){*pulse=None;}}
    /// True only after the workspace agreed to a restart, never for a plain quit.
    pub fn restart_approved(&self)->bool{self.quit_authorized()&&self.5.load(Ordering::Acquire)}
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    pub fn take_pulse_restart(&self)->Option<(String,String)> {
        if !self.restart_approved(){return None;}
        self.6.lock().ok()?.take()
    }
    pub fn take_approved_destroy(&self)->bool{self.quit_authorized()&&!self.3.swap(true,Ordering::AcqRel)}
    fn take_resource_cleanup(&self)->bool{!self.4.swap(true,Ordering::AcqRel)}
    pub fn mark_exit_requested(&self){self.2.store(true,Ordering::Release);}
    fn exit_requested(&self)->bool{self.2.load(Ordering::Acquire)}
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    pub fn pending_install(&self) -> bool {
        self.0
            .lock()
            .map(|guard| guard.pending_install(Instant::now()))
            .unwrap_or(true)
    }
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    pub fn pending(&self) -> bool {
        self.0
            .lock()
            .map(|guard| guard.pending(Instant::now()))
            .unwrap_or(true)
    }
    pub fn invalidate(&self) {
        if let Ok(mut gate) = self.0.lock() {
            gate.invalidate();
        }
    }
}

pub fn request(window: &Window) {
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle().clone();
    // Keep the synchronous WindowEvent handler to prevent_close() and
    // scheduling only; WebView2 URL inspection/eval is outside that callback.
    tauri::async_runtime::spawn(async move {
        let Some(main) = app.get_webview_window("main") else {
            return;
        };
        let _ = request_renderer(&main, CloseIntent::Quit);
    });
}

pub fn request_renderer(main: &WebviewWindow, intent: CloseIntent) -> Result<(), String> {
    startup_trace::mark("close-request");
    if main.state::<PendingWindowClose>().quit_authorized(){return Err("退出请求已经批准。".into());}
    if local_main(main).is_err() {
        startup_trace::mark("close-request-origin-denied");
        return Err("当前窗口不能退出。".into());
    }
    if main
        .state::<crate::activity_windows::ActivityWindows>()
        .busy()
    {
        startup_trace::mark("close-request-activity-busy");
        let _ = main.eval("void window.DKDSTauriActivityHost?.blockMainClose?.()");
        return Err("请先关闭独立窗口。".into());
    }
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_err() {
        startup_trace::mark("close-token-unavailable");
        return Err("无法生成关闭请求。".into());
    }
    let token = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
    let state = main.state::<PendingWindowClose>();
    let started = state
        .0
        .lock()
        .map(|mut gate| gate.begin_with_intent(token.clone(), intent, Instant::now()))
        .unwrap_or(false);
    if !started {
        return Err("已有退出或更新请求。".into());
    }
    startup_trace::mark("close-request-armed");
    // Only fixed code, a generated hex token and a fixed duration reach eval.
    // Before the bridge has loaded, a missing renderer never grants permission.
    let script = format!(
        r#"
      if (window.DKDSTauriCloseHost) {{
        void window.DKDSTauriCloseHost.request("{token}", {CLOSE_TIMEOUT_MS});
      }} else {{
        void window.__TAURI__?.core?.invoke("project_close_response", {{
          token: "{token}", allow: false
        }}).catch(() => {{}});
      }}
    "#
    );
    if main.eval(&script).is_err() {
        startup_trace::mark("close-request-eval-failed");
        if let Ok(mut gate) = state.0.lock() {
            gate.cancel(&token);
        }
        return Err("无法调用项目关闭检查。".into());
    } else {
        startup_trace::mark("close-request-eval-queued");
    }
    Ok(())
}

#[tauri::command]
pub async fn project_close_response(
    window: WebviewWindow,
    token: String,
    allow: bool,
) -> Result<(), String> {
    local_main(&window)?;
    startup_trace::mark("close-response-ipc");
    // Recheck document and expiry after the async IPC crosses back to the main
    // event loop. The mutex is not held while destroying the window.
    let target = window.clone();
    window.run_on_main_thread(move || {
        startup_trace::mark("close-response-main");
        let state = target.state::<PendingWindowClose>();
        if local_main(&target).is_err() || target.state::<crate::activity_windows::ActivityWindows>().busy() {
            startup_trace::mark("close-response-context-denied");
            if let Ok(mut gate) = state.0.lock() {
                gate.cancel(&token);
            }
            return;
        }
        let intent = state.0.lock().ok().and_then(|mut gate| gate.resolve(&token, allow, Instant::now()));
        if let Some(_intent) = intent {
            #[cfg(feature = "official-hot-main")]
            let restart = _intent == CloseIntent::Restart;
            #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
            if let CloseIntent::Install { generation, version } = _intent {
                // The installer may immediately exit the process. The native
                // update owner enforces idle resources and the exact staged bytes.
                crate::preview_update::install_approved(&target, generation, &version);
                return;
            }

            // Reserve the final quit under the same native window registry
            // lock used by TOP open, so a new child cannot slip in between the
            // approved idle recheck and native destroy.
            if !target.state::<crate::activity_windows::ActivityWindows>().reserve_main_quit(||state.arm_quit()){
                startup_trace::mark("close-response-context-denied");
                return;
            }
            #[cfg(feature = "official-hot-main")]
            state.5.store(restart, Ordering::Release);
            #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
            if let CloseIntent::SignedPulseRestart{version,digest}=_intent{
                if !target.state::<crate::signed_bundled_tool::Authority>().approved_candidate(&version,&digest).unwrap_or(false){
                    state.cancel_quit();return;
                }
                if let Ok(mut pulse)=state.6.lock(){
                    *pulse=Some((version,digest));state.5.store(true,Ordering::Release);
                }else{state.cancel_quit();return;}
            }
            startup_trace::mark("close-authorized");
            // The renderer has approved this one close. Retire MCP pending
            // requests before destroying WebView2, not while asking consent.
            target.state::<crate::mcp_host::McpHost>().invalidate();
            #[cfg(feature = "top-ci")]
            if std::env::var("DKDS_TOP_QA_PHASE").as_deref() == Ok("mcp-close") {
                println!("Native MCP close: project guard authorized shutdown and listener was retired.");
            }
            // On Windows, request the ordinary runtime exit while the sole
            // native main WebView is still alive. Destroy-first can complete
            // our cleanup yet leave the WebView2/Tao event loop waiting after
            // ExitRequested; the API-first path avoids that teardown order.
            // Both paths use the exact same one-use project/participant
            // approval and registry reservation. Never exit other windows.
            let app=target.app_handle().clone();
            let mut disabled_for_exit=false;
            if approved_api_exit_allowed(&app){
                disabled_for_exit=target.set_enabled(false).is_ok();
                if disabled_for_exit&&target.is_enabled().is_ok_and(|enabled|!enabled){
                    startup_trace::mark("close-approved-input-disabled");
                    retire_main_resources(&app);
                    startup_trace::mark("close-approved-api-exit-requested");
                    tauri::async_runtime::spawn(async move{
                        // Registry reservation plus final native inventory
                        // prevents a newly appearing window from being closed
                        // by an obsolete app-wide exit request.
                        if approved_api_exit_allowed(&app){
                            app.exit(0);
                        }else if let Some(main)=app.get_webview_window("main"){
                            // Cleanup already completed; retire only the
                            // original main window, never a second window.
                            startup_trace::mark("close-approved-api-exit-context-changed");
                            if let Err(error)=main.destroy(){
                                startup_trace::mark("close-destroy-failed");
                                eprintln!("[DKDS Tauri close] {error}");
                            }
                        }
                    });
                    return;
                }
            }
            // Fallback for a different platform, unexpected extra window,
            // inability to disable native input, or exact hosted A/B control.
            // Reentering Window::close would emit a second CloseRequested.
            startup_trace::mark("close-destroy-requested");
            if let Err(error) = target.destroy() {
                if disabled_for_exit{let _=target.set_enabled(true);}
                state.cancel_quit();
                startup_trace::mark("close-destroy-failed");
                eprintln!("[DKDS Tauri close] {error}");
            } else {
                startup_trace::mark("close-destroy-returned");
            }
        } else {
            startup_trace::mark("close-response-not-authorized");
        }
    }).map_err(|error| error.to_string())
}

// Shared exact native resource retirement, called once per main lifetime.
// The approved API-first and fallback Destroyed paths share this cleanup.
// A second native event cannot retire the same resources twice.
pub fn retire_main_resources(app:&tauri::AppHandle){
    let state=app.state::<PendingWindowClose>();
    if !state.take_resource_cleanup(){return;}
    startup_trace::mark("close-main-resource-cleanup-start");
    app.state::<crate::activity_observation::Broker>().invalidate();
    app.state::<crate::activity_presentation_action::Broker>().invalidate();
    app.state::<crate::activity_windows::ActivityWindows>().forget("main");
    app.state::<crate::data_read::DataReads>().release_owner("main");
    app.state::<crate::plugin_install::InstalledPlugins>().invalidate_hot();
    app.state::<crate::activity_windows::ActivityWindows>().invalidate_hot_main();
    app.state::<crate::screenshot_ipc::CaptureState>().reset();
    state.invalidate();
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    if let Some(stage)=app.try_state::<crate::preview_update::DownloadStage>(){stage.invalidate();}
    startup_trace::mark("close-cleanup-before-workers");
    app.state::<crate::tcp_runtime::TcpRuntime>().close_all();
    app.state::<crate::agent_transport::AgentTransport>().close_all();
    startup_trace::mark("close-cleanup-workers-complete");
    app.state::<crate::mcp_host::McpHost>().invalidate();
    app.state::<crate::mcp_peer_ipc::PeerHost>().invalidate();
    startup_trace::mark("close-cleanup-mcp-complete");
    app.state::<crate::lan_web_ipc::LanWeb>().retire();
    #[cfg(windows)]
    if crate::lan_project_native::selected(){crate::lan_project_native::retire(app);}
    else if crate::activity_standard_owner::selected(){crate::activity_standard_owner::retire(app);}
    startup_trace::mark("close-main-resource-cleanup-complete");
}
fn hosted_destroy_first_control()->bool{
    cfg!(windows)&&std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")&&
      std::env::args().any(|a|a=="--diagnose-startup")&&std::env::args().any(|a|a=="--diagnose-approved-destroy-first")
}

fn api_exit_eligible(windows_platform:bool,destroy_control:bool,authorized:bool,activity_busy:bool,
    managed_webviews:usize,main_present:bool)->bool{
    windows_platform&&!destroy_control&&authorized&&!activity_busy&&managed_webviews==1&&main_present
}

fn approved_api_exit_allowed(app:&tauri::AppHandle)->bool{
    let windows=app.webview_windows();
    api_exit_eligible(cfg!(windows),hosted_destroy_first_control(),
        app.state::<PendingWindowClose>().quit_authorized(),
        app.state::<crate::activity_windows::ActivityWindows>().busy(),
        windows.len(),windows.contains_key("main"))
}

// Complete a normal, already-approved quit if the last native window was
// destroyed but the runtime did not request its usual last-window exit.
// Never use a process kill and never exit while any registered window exists.
pub fn complete_approved_destroy(app:&tauri::AppHandle){
    let state=app.state::<PendingWindowClose>();
    if !state.take_approved_destroy(){return;}
    let app=app.clone();
    tauri::async_runtime::spawn(async move {
        // Let Tauri process its ordinary last-window event first.
        for _ in 0..10{
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            if app.state::<PendingWindowClose>().exit_requested(){return;}
            if app.state::<crate::activity_windows::ActivityWindows>().busy(){return;}
            if app.webview_windows().is_empty(){
                startup_trace::mark("close-approved-empty-runtime-exit");
                app.exit(0);
                return;
            }
        }
        startup_trace::mark("close-approved-runtime-windows-remain");
    });
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn only_an_agreed_close_restarts_and_a_cancelled_one_leaves_no_trace(){
        let state=PendingWindowClose::default();
        state.5.store(true,Ordering::Release);assert!(!state.restart_approved());
        assert!(state.arm_quit());assert!(state.restart_approved());
        state.cancel_quit();assert!(state.arm_quit());assert!(!state.restart_approved());
        let mut gate=CloseGuard::default();let now=Instant::now();
        assert!(gate.begin_with_intent("a".into(),CloseIntent::Restart,now));assert_eq!(gate.resolve("a",false,now),None);
        assert!(gate.begin_with_intent("b".into(),CloseIntent::Restart,now));assert_eq!(gate.resolve("b",true,now),Some(CloseIntent::Restart));
    }
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    #[test]
    fn exact_pulse_restart_request_only_consumed_after_authorized_exit(){
        let state=PendingWindowClose::default();
        *state.6.lock().unwrap()=Some(("2.0.0".into(),"a".repeat(64)));
        state.5.store(true,Ordering::Release);
        assert!(state.take_pulse_restart().is_none());
        assert!(state.arm_quit());state.cancel_quit();
        assert!(state.6.lock().unwrap().is_none());
        assert!(state.arm_quit());state.5.store(true,Ordering::Release);
        *state.6.lock().unwrap()=Some(("2.0.0".into(),"a".repeat(64)));
        assert_eq!(state.take_pulse_restart(),Some(("2.0.0".into(),"a".repeat(64))));
        assert!(state.take_pulse_restart().is_none());
    }
    #[test]
    fn api_exit_requires_exact_windows_main_only_and_native_quit_reservation(){
        assert!(api_exit_eligible(true,false,true,false,1,true));
        assert!(!api_exit_eligible(false,false,true,false,1,true));
        assert!(!api_exit_eligible(true,true,true,false,1,true));
        assert!(!api_exit_eligible(true,false,false,false,1,true));
        assert!(!api_exit_eligible(true,false,true,true,1,true));
        assert!(!api_exit_eligible(true,false,true,false,0,false));
        assert!(!api_exit_eligible(true,false,true,false,1,false));
        assert!(!api_exit_eligible(true,false,true,false,2,true));
    }
    #[test]
    fn approved_destroy_completion_is_single_use(){
        let cleanup=PendingWindowClose::default();assert!(cleanup.take_resource_cleanup());assert!(!cleanup.take_resource_cleanup());
        let state=PendingWindowClose::default();
        assert!(!state.take_approved_destroy());assert!(state.arm_quit());
        assert!(state.quit_authorized());assert!(!state.arm_quit());
        state.cancel_quit();assert!(!state.take_approved_destroy());
        assert!(state.arm_quit());assert!(state.take_approved_destroy());assert!(state.quit_authorized());assert!(!state.take_approved_destroy());
    }
}
