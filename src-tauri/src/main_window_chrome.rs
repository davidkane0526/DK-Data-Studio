// Only the bundled Windows main window may replace its frame. Closing must
// emit CloseRequested, so the existing project and child-window guards run.
use crate::local_main;
use serde::{Deserialize, Serialize};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::sync::oneshot;

const FALLBACK: Duration = Duration::from_secs(8);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FirstFrame {
    Pending,
    Custom,
    NativeFallback,
}

impl FirstFrame {
    fn select(&mut self, custom: bool) -> bool {
        if *self != Self::Pending {
            return false;
        }
        *self = if custom {
            Self::Custom
        } else {
            Self::NativeFallback
        };
        true
    }
}
struct StartupFrame {
    mode: FirstFrame,
    document_ms: Option<u64>,
    shown_ms: Option<u64>,
    workspace_ms: Option<u64>,
}
pub struct StartupChrome {
    started: Instant,
    frame: Mutex<StartupFrame>,
}
impl StartupChrome {
    pub fn new(started: Instant) -> Self {
        Self {
            started,
            frame: Mutex::new(StartupFrame {
                mode: FirstFrame::Pending,
                document_ms: None,
                shown_ms: None,
                workspace_ms: None,
            }),
        }
    }

    pub(crate) fn workspace_ready(&self)->bool{
        self.frame.lock().is_ok_and(|frame|frame.workspace_ms.is_some())
    }

    pub fn mark_document_start(&self) {
        if let Ok(mut frame) = self.frame.lock() {
            if frame.document_ms.is_none() {
                frame.document_ms = Some(self.started.elapsed().as_millis() as u64);
                crate::startup_trace::mark("entry-navigation");
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Enable,
    State,
    Minimize,
    ToggleMaximize,
    Drag,
    Close,
    WorkspaceReady,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChromeState {
    maximized: bool,
    decorated: bool,
    document_ms: Option<u64>,
    first_shown_ms: Option<u64>,
    workspace_ms: Option<u64>,
}

// Runs on the Windows UI thread; once visible the titlebar mode never changes.
// A late renderer cannot replace already-visible fallback chrome.
fn show_first_frame(window: &WebviewWindow, custom: bool) -> Result<(), String> {
    let state = window.state::<StartupChrome>();
    let mut frame = state
        .frame
        .lock()
        .map_err(|_| "First window frame is unavailable.")?;
    if frame.mode != FirstFrame::Pending {
        return Ok(());
    }
    // The normal startup path shows only the custom main frame.
    // The watchdog remains available for failure recovery.
    if window.is_decorated().map_err(|e| e.to_string())? == custom {
        window.set_decorations(!custom).map_err(|e| e.to_string())?;
    }
    #[cfg(windows)]
    let startup_hwnd = window.hwnd().ok();
    #[cfg(windows)]
    if let Some(hwnd)=startup_hwnd {
        crate::initial_geometry::fit_hidden_main(hwnd);
        crate::initial_geometry::probe_main(hwnd,"before-frame");
    }
    window.show().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    if let Some(hwnd)=startup_hwnd {
        crate::initial_geometry::probe_main(hwnd,"after-frame");
    }
    frame.mode.select(custom);
    frame.shown_ms = Some(state.started.elapsed().as_millis() as u64);
    crate::startup_trace::mark(if custom { "custom-frame-shown" } else { "fallback-frame-shown" });
    Ok(())
}

pub fn watch_startup(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        if cfg!(windows) {
            tokio::time::sleep(FALLBACK).await;
        }
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let target = window.clone();
        let _ = window.run_on_main_thread(move || {
            let _ = show_first_frame(&target, false);
        });
    });
}

#[tauri::command]
pub async fn main_window_chrome(
    window: WebviewWindow,
    action: Action,
    startup_timings: Option<[Option<u64>; 13]>,
) -> Result<Option<ChromeState>, String> {
    local_main(&window)?;
    if !cfg!(windows) {
        return Err("Custom main-window chrome is only enabled on Windows.".into());
    }
    let err = |e: tauri::Error| e.to_string();
    match action {
        Action::Enable => {
            let target = window.clone();
            let (complete, wait) = oneshot::channel();
            window
                .run_on_main_thread(move || {
                    let _ = complete.send(show_first_frame(&target, true));
                })
                .map_err(err)?;
            wait.await
                .map_err(|_| "First window frame was not acknowledged.")??;
        }
        Action::State => (),
        Action::WorkspaceReady => {
            let state = window.state::<StartupChrome>();
            let mut frame = state
                .frame
                .lock()
                .map_err(|_| "Workspace timing is unavailable.")?;
            if frame.workspace_ms.is_none() {
                frame.workspace_ms = Some(state.started.elapsed().as_millis() as u64);
                if let Some(timings) = startup_timings {
                    crate::startup_trace::mark_web_phases(timings);
                }
                crate::startup_trace::mark("workspace-ready");
                #[cfg(all(windows,feature="owned-memory-proof"))]
                crate::runtime_native_memory::schedule_owned_memory_proof(window.clone());
            }
            return Ok(None);
        }
        Action::Minimize => {
            window.minimize().map_err(err)?;
            return Ok(None);
        }
        Action::ToggleMaximize => {
            if window.is_maximized().map_err(err)? {
                window.unmaximize().map_err(err)?;
            } else {
                window.maximize().map_err(err)?;
            }
        }
        Action::Drag => {
            window.start_dragging().map_err(err)?;
            return Ok(None);
        }
        Action::Close => {
            window.close().map_err(err)?;
            return Ok(None);
        }
    }
    let (document_ms, first_shown_ms, workspace_ms) = {
        let state = window.state::<StartupChrome>();
        let frame = state
            .frame
            .lock()
            .map_err(|_| "Window timing is unavailable.")?;
        (frame.document_ms, frame.shown_ms, frame.workspace_ms)
    };
    Ok(Some(ChromeState {
        maximized: window.is_maximized().map_err(err)?,
        decorated: window.is_decorated().map_err(err)?,
        document_ms,
        first_shown_ms,
        workspace_ms,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn first_visible_frame_cannot_switch_titlebars() {
        for custom in [false, true] {
            let mut state = FirstFrame::Pending;
            assert!(state.select(custom));
            assert!(!state.select(!custom));
            assert_eq!(
                state,
                if custom {
                    FirstFrame::Custom
                } else {
                    FirstFrame::NativeFallback
                }
            );
        }
    }
}
