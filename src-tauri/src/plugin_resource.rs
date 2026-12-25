// Generic resource status contract. A reviewed derived product may supply one
// build-owned native adapter; stock Core contains no vendor resource executor.
use serde::Serialize;
use std::sync::Mutex;
#[cfg(product_resource_adapter)]
use std::sync::atomic::AtomicBool;
use tauri::{AppHandle, State, WebviewWindow};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceStatus {
    id: String,
    plugin_id: String,
    revision: String,
    state: String,
    detail: String,
}

#[derive(Default)]
pub struct ResourceRuntime {
    #[cfg(product_resource_adapter)]
    busy: AtomicBool,
    status: Mutex<Vec<ResourceStatus>>,
    #[cfg(product_resource_adapter)]
    complete: AtomicBool,
}
impl ResourceRuntime {
    fn status(&self) -> Vec<ResourceStatus> {
        self.status.lock().map(|s| s.clone()).unwrap_or_default()
    }
}

#[cfg(product_resource_adapter)]
#[path = "product_resource_adapter/mod.rs"]
mod product;

pub fn start(app: AppHandle) {
    #[cfg(product_resource_adapter)]
    product::start(app);
    #[cfg(not(product_resource_adapter))]
    let _ = app;
}

#[tauri::command]
pub fn plugin_resource_status(
    window: WebviewWindow,
    state: State<'_, ResourceRuntime>,
) -> Result<Vec<ResourceStatus>, String> {
    crate::local_main(&window)?;
    Ok(state.status())
}

#[cfg(all(test,not(product_resource_adapter)))]
#[test]
fn stock_host_resource_catalog_is_empty() {
    assert!(ResourceRuntime::default().status().is_empty());
}
