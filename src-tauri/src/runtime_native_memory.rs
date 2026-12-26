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
