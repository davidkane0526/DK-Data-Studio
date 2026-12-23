// Only the existing bundled main window can read or request product-signed CSS.
// No renderer-supplied paths, URLs, signatures, versions, install or code.
use serde_json::{json, Value};
use tauri::{AppHandle, WebviewWindow};

#[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
mod signed {
    use super::*;
    use crate::ui_hot_payload::ui_hot_service::{OwnedInstalled, Service};
    use std::sync::OnceLock;
    use tauri::Manager;
    include!(concat!(env!("OUT_DIR"), "/ui_hot_installed.rs"));

    #[derive(Default)]
    pub(crate) struct UiHotState(OnceLock<Option<Service>>);

    fn create(app: &AppHandle) -> Option<Service> {
        if app.config().identifier != BUNDLED_IDENTITY {
            return None;
        }
        let key = crate::preview_update::ui_hot_key(app)?;
        // Signature key is the exact protected independent app updater key.
        let installed = OwnedInstalled {
            identity: BUNDLED_IDENTITY.to_owned(),
            key_b64: key,
            app: app.package_info().version.to_string(),
            core: BUNDLED_CORE.to_owned(),
            build: 0,
            active_build: 0,
            bundled_icons: BUNDLED_ICONS
                .iter()
                .map(|icon| (*icon).to_owned())
                .collect(),
        };
        Service::open(installed, &app.path().app_local_data_dir().ok()?).ok()
    }

    pub(super) fn service(app: &AppHandle) -> Option<&Service> {
        let slot = app.try_state::<UiHotState>()?;
        slot.inner().0.get_or_init(|| create(app)).as_ref()
    }
}

#[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
pub(crate) use signed::UiHotState;

fn unsupported(app: &AppHandle) -> Value {
    json!({"enabled":false,"status":"unsupported","appVersion":app.package_info().version.to_string(),"buildId":"a0","applied":false})
}

#[tauri::command]
pub async fn ui_hot_status(app: AppHandle, window: WebviewWindow) -> Result<Value, String> {
    crate::local_main(&window)?;
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    if let Some(service) = signed::service(&app) {
        return serde_json::to_value(service.status()).map_err(|e| e.to_string());
    }
    Ok(unsupported(&app))
}

#[tauri::command]
pub async fn ui_hot_check(app: AppHandle, window: WebviewWindow) -> Result<Value, String> {
    crate::local_main(&window)?;
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    if let Some(service) = signed::service(&app) {
        let status = service.check().await;
        crate::local_main(&window)?;
        return serde_json::to_value(status).map_err(|e| e.to_string());
    }
    Ok(unsupported(&app))
}

#[tauri::command]
pub async fn ui_hot_css(app: AppHandle, window: WebviewWindow) -> Result<String, String> {
    crate::local_main(&window)?;
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    if let Some(service) = signed::service(&app) {
        return Ok(service.css());
    }
    let _ = app;
    Ok(String::new())
}
