use crate::{
    close_guard::{CloseGuard, CloseIntent, CLOSE_TIMEOUT_MS},
    local_main, startup_trace,
};
use std::{sync::Mutex, time::Instant};
use tauri::{Manager, WebviewWindow, Window};

#[derive(Default)]
pub struct PendingWindowClose(Mutex<CloseGuard>);

impl PendingWindowClose {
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
            #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
            if let CloseIntent::Install { generation, version } = _intent {
                // The installer may immediately exit the process. The native
                // update owner enforces idle resources and the exact staged bytes.
                crate::preview_update::install_approved(&target, generation, &version);
                return;
            }

            startup_trace::mark("close-authorized");
            // The renderer has approved this one close. Retire MCP pending
            // requests before destroying WebView2, not while asking consent.
            target.state::<crate::mcp_host::McpHost>().invalidate();
            #[cfg(feature = "top-ci")]
            if std::env::var("DKDS_TOP_QA_PHASE").as_deref() == Ok("mcp-close") {
                println!("Native MCP close: project guard authorized shutdown and listener was retired.");
            }
            // Reentering Window::close would emit a second CloseRequested.
            startup_trace::mark("close-destroy-requested");
            if let Err(error) = target.destroy() {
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
