use crate::{
    close_guard::{CloseGuard, CLOSE_TIMEOUT_MS},
    local_main, startup_trace,
};
use std::{sync::Mutex, time::Instant};
use tauri::{Manager, WebviewWindow, Window};

#[derive(Default)]
pub struct PendingWindowClose(Mutex<CloseGuard>);

impl PendingWindowClose {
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
        let Some(main) = app.get_webview_window("main") else { return; };
        request_renderer(&main);
    });
}

fn request_renderer(main: &WebviewWindow) {
    startup_trace::mark("close-request");
    if local_main(main).is_err() {
        startup_trace::mark("close-request-origin-denied");
        return;
    }
    if main.state::<crate::activity_windows::ActivityWindows>().busy() {
        startup_trace::mark("close-request-activity-busy");
        let _ = main.eval("void window.DKDSTauriActivityHost?.blockMainClose?.()");
        return;
    }
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_err() {
        startup_trace::mark("close-token-unavailable");
        return;
    }
    let token = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
    let state = main.state::<PendingWindowClose>();
    let started = state.0.lock().map(|mut gate| gate.begin(token.clone(), Instant::now())).unwrap_or(false);
    if !started {
        return;
    }
    startup_trace::mark("close-request-armed");
    // Only fixed code, a generated hex token and a fixed duration reach eval.
    // Before the bridge has loaded, a missing renderer never grants permission.
    let script = format!(r#"
      if (window.DKDSTauriCloseHost) {{
        void window.DKDSTauriCloseHost.request("{token}", {CLOSE_TIMEOUT_MS});
      }} else {{
        void window.__TAURI__?.core?.invoke("project_close_response", {{
          token: "{token}", allow: false
        }}).catch(() => {{}});
      }}
    "#);
    if main.eval(&script).is_err() {
        startup_trace::mark("close-request-eval-failed");
        if let Ok(mut gate) = state.0.lock() {
            gate.cancel(&token);
        }
    } else {
        startup_trace::mark("close-request-eval-queued");
    }
}

#[tauri::command]
pub async fn project_close_response(window: WebviewWindow, token: String, allow: bool) -> Result<(), String> {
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
        let close = state.0.lock().map(|mut gate| gate.reply(&token, allow, Instant::now())).unwrap_or(false);
        if close {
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
