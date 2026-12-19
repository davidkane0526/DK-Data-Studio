use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const BUNDLE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/dkds-sdk-export.zip"));
const CONTRACT: &str = include_str!("../../sdk/contract.json");
static PICKER_OPEN: AtomicBool = AtomicBool::new(false);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Contract {
    sdk_version: &'static str,
    plugin_api_version: &'static str,
}

impl Contract {
    fn load() -> Result<Self, String> {
        let contract: Self = serde_json::from_str(CONTRACT)
            .map_err(|_| "构建中的 SDK 版本信息无效。".to_string())?;
        if ![contract.sdk_version, contract.plugin_api_version].iter().all(|version| {
            !version.is_empty() && version.len() <= 80
                && version.bytes().all(|c| c.is_ascii_alphanumeric() || b"._-+".contains(&c))
        }) {
            return Err("构建中的 SDK 版本信息无效。".into());
        }
        Ok(contract)
    }

    fn default_name(&self) -> String {
        let version = self.sdk_version.replace('+', "_");
        format!("DKDS-SDK-{version}.zip")
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedSdk {
    name: String,
    sdk_version: &'static str,
    plugin_api_version: &'static str,
}

fn persist_bundle(path: &Path, contract: Contract) -> Result<SavedSdk, String> {
    let name = path.file_name().and_then(|name| name.to_str())
        .filter(|name| !name.contains(':') && !name.chars().any(char::is_control))
        .ok_or("请选择普通的 ZIP 文件名。")?;
    crate::export::persist_new(path, "zip", BUNDLE)?;
    Ok(SavedSdk {
        name: name.into(),
        sdk_version: contract.sdk_version,
        plugin_api_version: contract.plugin_api_version,
    })
}

struct PickerGuard;
impl Drop for PickerGuard {
    fn drop(&mut self) {
        PICKER_OPEN.store(false, Ordering::Release);
    }
}

#[tauri::command]
pub async fn sdk_export(app: AppHandle, window: WebviewWindow) -> Result<Option<SavedSdk>, String> {
    crate::local_main(&window)?;
    if PICKER_OPEN.swap(true, Ordering::AcqRel) {
        return Err("SDK 保存窗口已经打开。".into());
    }
    let _guard = PickerGuard;
    let contract = Contract::load()?;
    let Some(picked) = app.dialog().file()
        .set_parent(&window)
        .set_title("导出 DK Data Studio SDK")
        .set_file_name(contract.default_name())
        .add_filter("ZIP Archive", &["zip"])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    crate::local_main(&window)?;
    let path = picked.into_path().map_err(|_| "无法使用此保存位置。".to_string())?;
    tauri::async_runtime::spawn_blocking(move || persist_bundle(&path, contract))
        .await.map_err(|_| "保存 SDK 未完成。".to_string())?
        .map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_exact_embedded_zip_and_only_returns_the_filename() {
        let directory = tempfile::tempdir().unwrap();
        let contract = Contract::load().unwrap();
        assert!(BUNDLE.starts_with(b"PK\x03\x04"));
        let default_name = contract.default_name();
        assert!(default_name.starts_with("DKDS-SDK-") && default_name.ends_with(".zip"));
        let destination = directory.path().join("我的 SDK.ZIP");
        let result = persist_bundle(&destination, contract).unwrap();
        let metadata = serde_json::to_value(result).unwrap();
        assert_eq!(metadata["name"], "我的 SDK.ZIP");
        assert_eq!(metadata["sdkVersion"], Contract::load().unwrap().sdk_version);
        assert_eq!(metadata["pluginApiVersion"], Contract::load().unwrap().plugin_api_version);
        assert!(metadata.get("path").is_none());
        assert_eq!(std::fs::read(destination).unwrap(), BUNDLE);
    }

    #[test]
    fn rejects_existing_and_non_zip_destinations() {
        let directory = tempfile::tempdir().unwrap();
        let existing = directory.path().join("Existing.zip");
        std::fs::write(&existing, b"original user contents").unwrap();
        assert!(persist_bundle(&existing, Contract::load().unwrap()).is_err());
        assert!(persist_bundle(
            &directory.path().join("wrong.exe"), Contract::load().unwrap()
        ).is_err());
        assert!(persist_bundle(
            &directory.path().join("stream:wrong.zip"), Contract::load().unwrap()
        ).is_err());
        assert_eq!(std::fs::read(existing).unwrap(), b"original user contents");
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 1);
    }
}
