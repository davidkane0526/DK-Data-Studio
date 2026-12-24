//! Own-process memory observation. No process selection, enumeration or control.
//! An eventual WebView2 aggregate needs exclusive environment ownership and durable
//! process identity; bare environment PIDs are not accepted as handles.
use tauri::WebviewWindow;

#[cfg(windows)]
fn own_process() -> Result<serde_json::Value, String> {
    use windows_sys::Win32::System::{
        ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX},
        Threading::GetCurrentProcess,
    };
    let mut counters: PROCESS_MEMORY_COUNTERS_EX = unsafe { std::mem::zeroed() };
    counters.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
    // GetCurrentProcess is a pseudo-handle owned by this exact process,
    // never opened from a PID supplied by the renderer or a PID snapshot.
    // It needs no CloseHandle and cannot suffer PID reuse.
    let ok = unsafe {
        GetProcessMemoryInfo(GetCurrentProcess(), (&mut counters as *mut PROCESS_MEMORY_COUNTERS_EX).cast(), counters.cb)
    };
    if ok == 0 || counters.PrivateUsage == 0 || counters.WorkingSetSize == 0 {
        return Err("Native memory counters unavailable.".into());
    }
    let memory = serde_json::json!({
        "privateBytes": counters.PrivateUsage,
        "workingSetBytes": counters.WorkingSetSize,
        "peakWorkingSetBytes": counters.PeakWorkingSetSize
    });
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
pub(crate) fn runtime_native_memory(window: WebviewWindow) -> Result<serde_json::Value, String> {
    crate::local_main(&window)?;
    #[cfg(windows)]
    { own_process() }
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
