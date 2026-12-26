//! Native host counters; optional read-only current attributed WebView2 renderers.
//! Never claim all application memory when the environment may be shared.
use tauri::WebviewWindow;
#[cfg(windows)]
use tauri::Manager;
#[cfg(windows)]
#[path="runtime_webview_memory.rs"]
mod owned_webview;

#[cfg(windows)]
fn memory_counters(handle:windows_sys::Win32::Foundation::HANDLE) -> Result<serde_json::Value, String> {
    use windows_sys::Win32::System::{
        ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX},
    };
    let mut counters: PROCESS_MEMORY_COUNTERS_EX = unsafe { std::mem::zeroed() };
    counters.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
    // Caller owns the exact live process handle; never a renderer PID.
    let ok = unsafe {
        GetProcessMemoryInfo(handle, (&mut counters as *mut PROCESS_MEMORY_COUNTERS_EX).cast(), counters.cb)
    };
    if ok == 0 || counters.PrivateUsage == 0 || counters.WorkingSetSize == 0 {
        return Err("Native memory counters unavailable.".into());
    }
    Ok(serde_json::json!({
        "privateBytes": counters.PrivateUsage,
        "workingSetBytes": counters.WorkingSetSize,
        "peakWorkingSetBytes": counters.PeakWorkingSetSize
    }))
}

#[cfg(windows)]
fn own_process() -> Result<serde_json::Value, String> {
    use windows_sys::Win32::System::Threading::GetCurrentProcess;
    // Current process pseudo-handle, no query from external PID.
    let memory=memory_counters(unsafe{GetCurrentProcess()})?;
    Ok(serde_json::json!({
        "runtime":"tauri","memoryScope":"host-only","processCount":1,
        "memory":memory,
        "components":[{
            "id":"tauri:host","type":"host","pid":std::process::id(),"label":"Rust 主进程",
            "privateBytes":memory["privateBytes"],"workingSetBytes":memory["workingSetBytes"],
            "peakWorkingSetBytes":memory["peakWorkingSetBytes"]
        }]
    }))
}

#[tauri::command]
pub(crate) async fn runtime_native_memory(window: WebviewWindow) -> Result<serde_json::Value, String> {
    crate::local_main(&window)?;
    #[cfg(windows)]
    {
        let host=own_process()?;
        static CADENCE:std::sync::OnceLock<owned_webview::MemoryCadence>=std::sync::OnceLock::new();
        // First status poll is part of renderer bootstrap. No WebView process
        // introspection until actual workspace readiness, and later only a
        // bounded read through current owned windows.
        if !window.state::<crate::main_window_chrome::StartupChrome>().workspace_ready()||
            !CADENCE.get_or_init(Default::default).permit(){return Ok(host);}
        let result=owned_webview::owned_or_host(&window,host).await;
        crate::local_main(&window)?;
        Ok(result)
    }
    #[cfg(not(windows))]
    { Err("Native process memory is unavailable on this platform.".into()) }
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn exact_own_host_memory_is_native_and_partial() {
        let row = super::own_process().unwrap();
        assert_eq!(row["runtime"], "tauri");
        assert_eq!(row["memoryScope"], "host-only");
        assert_eq!(row["processCount"], 1);
        let rows = row["components"].as_array().unwrap();
        assert_eq!(rows.len(),1);
        assert_eq!(rows[0]["pid"], std::process::id());
        for key in ["privateBytes","workingSetBytes","peakWorkingSetBytes"] {
            assert!(row["memory"][key].as_u64().unwrap()>0);
            assert_eq!(row["memory"][key], rows[0][key]);
        }
        assert!(row["memory"].get("jsHeapUsedBytes").is_none());
        assert!(row["memory"]["peakWorkingSetBytes"].as_u64().unwrap() >= row["memory"]["workingSetBytes"].as_u64().unwrap());
    }
}

#[cfg(all(windows,feature="owned-memory-proof"))]
mod proof_only{
    use super::*;
    use std::{path::{Path,PathBuf},sync::atomic::{AtomicBool,Ordering},time::Duration};
    use tauri::Manager;
    use tokio::sync::oneshot;
    use webview2_com::ExecuteScriptCompletedHandler;
    static STARTED:AtomicBool=AtomicBool::new(false);
    const FIXED_VIEW:&str=r#"(()=>{
      const e=document.querySelector('[data-plugin-id="builtin.status-monitor"][data-plugin-status-id="memory"]');
      if(!e)return {scope:'missing',label:false,visible:false};
      const t=e.getAttribute('aria-label')||'', b=e.querySelector('.plugin-status-label')?.textContent||'';
      const scope=t.startsWith('主进程和已归属 WebView2 渲染进程私有内存 ')?'owned':t.startsWith('Rust 主进程私有内存 ')?'host':t.startsWith('WebView JS 堆约 ')?'heap':'unknown';
      return {scope,label:scope==='owned'?b.startsWith('内存 已归属 '):scope==='host'?b.startsWith('内存 主进程 '):true,visible:!!(e.offsetWidth&&e.offsetHeight)};
    })()"#;
    fn selected(window:&WebviewWindow)->Option<PathBuf>{
        if std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted")||
            std::env::var("GITHUB_REF").as_deref()!=Ok("refs/heads/feat/tauri-owned-memory-native-ui-witness")||
            std::env::var("DKDS_MEMORY_REAL_UI_PROOF").as_deref()!=Ok("1")||
            !std::env::args_os().any(|v|v=="--owned-memory-native-proof")||
            window.app_handle().config().identifier!="com.dk.datastudio.tauripreview"||
            Path::new(r"C:\S4200").exists(){return None;}
        crate::local_main(window).ok()?;
        let runner=std::fs::canonicalize(std::env::var_os("RUNNER_TEMP")?).ok()?;
        let profile=std::fs::canonicalize(std::env::var_os("WEBVIEW2_USER_DATA_FOLDER")?).ok()?;
        if !profile.starts_with(&runner)||!matches!(profile.file_name()?.to_str()?,"profile-a"|"profile-b"){return None;}
        let base=profile.parent()?.to_path_buf();
        if base.parent()?!=runner||!base.file_name()?.to_str()?.starts_with("dkds-native-owned-memory-"){return None;}
        Some(base)
    }
    async fn status(window:&WebviewWindow)->Option<serde_json::Value>{
        crate::local_main(window).ok()?;
        let (tx,rx)=oneshot::channel();
        window.with_webview(move|platform|{
            let Ok(core)=(unsafe{platform.controller().CoreWebView2()}) else{return;};
            let done=ExecuteScriptCompletedHandler::create(Box::new(move|hr,value|{
                let view=if hr.is_ok()&&value.len()<512{serde_json::from_str::<serde_json::Value>(&value).ok()}else{None};
                let _=tx.send(view);Ok(())
            }));
            let _=unsafe{core.ExecuteScript(&windows::core::HSTRING::from(FIXED_VIEW),&done)};
        }).ok()?;
        let row=tokio::time::timeout(Duration::from_millis(700),rx).await.ok()?.ok()??;
        if !matches!(row["scope"].as_str(),Some("owned"|"host"|"heap"|"unknown"|"missing"))||!row["label"].is_boolean()||!row["visible"].is_boolean(){return None;}
        Some(row)
    }
    pub(super) fn start(window:WebviewWindow){
        crate::startup_trace::mark("owned-memory-proof-schedule");
        let Some(base)=selected(&window) else{crate::startup_trace::mark("owned-memory-proof-not-selected");return;};
        crate::startup_trace::mark("owned-memory-proof-selected");
        if STARTED.swap(true,Ordering::AcqRel){return;}
        tauri::async_runtime::spawn(async move{
            use std::io::Write;
            tokio::time::sleep(Duration::from_secs(2)).await;
            for seq in 0..24u32{
                let pid=std::process::id();
                let evidence=async{
                    crate::startup_trace::mark("owned-memory-proof-native-begin");
                    let native=runtime_native_memory(window.clone()).await.ok()?;
                    crate::startup_trace::mark("owned-memory-proof-native-done");
                    let view=status(&window).await?;
                    crate::startup_trace::mark("owned-memory-proof-dom-done");
                    let group=tokio::time::timeout(Duration::from_millis(900),owned_webview::proof_frame_group(&window)).await.ok()??;
                    crate::startup_trace::mark("owned-memory-proof-group-done");
                    Some(serde_json::json!({"schema":1,"hostPid":pid,"seq":seq,"native":native,"view":view,"group":group}))
                }.await.unwrap_or_else(||serde_json::json!({"schema":1,"hostPid":pid,"seq":seq,"unavailable":true}));
                let path=base.join(format!("receipt-{pid}-{seq}.json"));
                if let Ok(mut file)=std::fs::OpenOptions::new().write(true).create_new(true).open(path){
                    if let Ok(mut data)=serde_json::to_vec(&evidence){data.push(b'\n');let _=file.write_all(&data);crate::startup_trace::mark("owned-memory-proof-receipt");}
                }
                tokio::time::sleep(Duration::from_millis(1700)).await;
            }
        });
    }
}
#[cfg(all(windows,feature="owned-memory-proof"))]
pub(crate) fn schedule_owned_memory_proof(window:WebviewWindow){proof_only::start(window);}
