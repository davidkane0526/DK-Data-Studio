// Only the bundled Windows main window may replace its frame. Closing must
// emit CloseRequested, so the existing project and child-window guards run.
use crate::local_main;
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action { Enable, State, Minimize, ToggleMaximize, Drag, Close }

#[derive(Serialize)]
pub struct ChromeState { maximized: bool, decorated: bool }

#[tauri::command]
pub async fn main_window_chrome(window: WebviewWindow, action: Action) -> Result<Option<ChromeState>, String> {
    local_main(&window)?;
    if !cfg!(windows) { return Err("Custom main-window chrome is only enabled on Windows.".into()); }
    let err = |e: tauri::Error| e.to_string();
    match action {
        Action::Enable => window.set_decorations(false).map_err(err)?,
        Action::State => (),
        Action::Minimize => { window.minimize().map_err(err)?; return Ok(None); }
        Action::ToggleMaximize => {
            if window.is_maximized().map_err(err)? {
                window.unmaximize().map_err(err)?;
            } else {
                window.maximize().map_err(err)?;
            }
        }
        Action::Drag => { window.start_dragging().map_err(err)?; return Ok(None); }
        Action::Close => { window.close().map_err(err)?; return Ok(None); }
    }
    Ok(Some(ChromeState { maximized: window.is_maximized().map_err(err)?,
        decorated: window.is_decorated().map_err(err)? }))
}
