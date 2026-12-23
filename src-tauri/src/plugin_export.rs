use crate::{local_main, plugin_install::InstalledPlugins, plugin_stage, plugin_stage_ipc, plugin_zip};
use serde::Serialize;
use std::{borrow::Cow, collections::BTreeSet, path::Path, sync::atomic::{AtomicBool, Ordering}};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

pub(crate) const BUILTINS: &[(&str,usize,usize)] = include!(concat!(env!("OUT_DIR"), "/tauri-builtin-plugin-export.rs"));
const ARCHIVE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/tauri-builtin-plugin-export.bin"));
static PICKER_OPEN: AtomicBool = AtomicBool::new(false);

struct PickerGuard;
impl Drop for PickerGuard {
    fn drop(&mut self) { PICKER_OPEN.store(false, Ordering::Release); }
}

struct ExportPackage {
    id: String,
    version: String,
    bytes: Cow<'static,[u8]>,
}

#[derive(Debug, Serialize)]
pub struct SavedPlugin {
    id: String,
    version: String,
}

impl ExportPackage {
    fn default_name(&self) -> String {
        let version=self.version.chars().take(60).map(|c|
            if c.is_ascii_alphanumeric()||"._-".contains(c) { c } else { '_' }).collect::<String>();
        format!("{}-{version}.dkplugin",self.id)
    }
    fn save(self,path:&Path) -> Result<SavedPlugin,String> {
        path.file_name().and_then(|name|name.to_str())
            .filter(|name|!name.contains(':')&&!name.chars().any(char::is_control))
            .ok_or("请选择普通的 DKDS 插件文件名。")?;
        crate::export::persist_new(path,"dkplugin",&self.bytes)?;
        Ok(SavedPlugin { id:self.id, version:self.version })
    }
}

pub(crate) fn builtin_zip(id:&str) -> Result<Option<(&'static [u8],plugin_zip::PluginZip)>,String> {
    let Some((_,start,end))=BUILTINS.iter().find(|(name,_,_)|*name==id) else { return Ok(None); };
    let bytes=ARCHIVE.get(*start..*end).ok_or("内置插件 ZIP 位置无效。")?;
    let decoded=plugin_zip::read(bytes)?;
    if decoded.manifest["id"].as_str()!=Some(id) { return Err("内置插件 ZIP 身份不符。".into()); }
    Ok(Some((bytes,decoded)))
}

pub(crate) fn builtin_manifest(id:&str) -> Result<serde_json::Value,String> {
    builtin_zip(id)?.map(|(_,decoded)|decoded.manifest).ok_or_else(||"找不到内置插件。".into())
}

fn builtin(id:&str) -> Result<Option<ExportPackage>,String> {
    let Some((bytes,decoded))=builtin_zip(id)? else { return Ok(None); };
    let version=decoded.manifest["version"].as_str().filter(|s|!s.is_empty()).ok_or("内置插件版本无效。")?;
    Ok(Some(ExportPackage { id:id.into(), version:version.into(), bytes:Cow::Borrowed(bytes) }))
}

#[tauri::command]
pub async fn plugin_zip_export(app: AppHandle, window: WebviewWindow, id: String) -> Result<Option<SavedPlugin>,String> {
    local_main(&window)?;
    if !plugin_stage::wire_id(&id) { return Err("无效的插件 ID。".into()); }
    if PICKER_OPEN.swap(true,Ordering::AcqRel) { return Err("插件导出窗口已经打开。".into()); }
    let _guard=PickerGuard;
    let read_app=app.clone();
    let data=tauri::async_runtime::spawn_blocking(move || {
        if let Some(package)=builtin(&id)? { return Ok::<_,String>(package); }
        let builtins=BUILTINS.iter().map(|(name,_,_)|name.to_ascii_lowercase()).collect::<BTreeSet<_>>();
        let store=plugin_stage_ipc::installed_dir(&read_app)?;
        let candidate=read_app.state::<InstalledPlugins>().export_loaded(&store,&id,&builtins)?;
        let version=candidate.summary().version.clone();
        Ok(ExportPackage { id, version, bytes:Cow::Owned(candidate.into_bytes()) })
    }).await.map_err(|_| "读取待导出插件时出错。".to_owned())??;
    local_main(&window)?;
    let Some(picked)=app.dialog().file().set_parent(&window).set_title("导出 DKDS 插件")
        .set_file_name(data.default_name()).add_filter("DKDS 插件 ZIP",&["dkplugin"])
        .blocking_save_file() else { return Ok(None); };
    local_main(&window)?;
    let dest=picked.into_path().map_err(|_| "无法使用此保存位置。".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || data.save(&dest)).await
        .map_err(|_| "保存插件未完成。".to_owned())?.map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn builtin_export_matches_every_packed_manifest_and_does_not_overwrite() {
        assert!(!BUILTINS.is_empty());
        for (id, start, end) in BUILTINS {
            let loaded=builtin(id).unwrap().unwrap();
            assert_eq!(&*loaded.bytes,&ARCHIVE[*start..*end]);
            assert!(loaded.default_name().starts_with(&format!("{id}-")));
            assert!(loaded.default_name().ends_with(".dkplugin"));
        }
        let dir=tempfile::tempdir().unwrap();
        let (id,start,end)=BUILTINS[0];
        let dest=dir.path().join("示例.DKPLUGIN");
        let saved=builtin(id).unwrap().unwrap().save(&dest).unwrap();
        assert_eq!(serde_json::to_value(saved).unwrap().as_object().unwrap().len(),2);
        assert_eq!(std::fs::read(&dest).unwrap(),ARCHIVE[start..end]);
        assert!(builtin(id).unwrap().unwrap().save(&dest).is_err());
        assert!(builtin(id).unwrap().unwrap().save(&dir.path().join("wrong.exe")).is_err());
        assert_eq!(std::fs::read(dest).unwrap(),ARCHIVE[start..end]);
        assert!(builtin("unknown.missing").unwrap().is_none());
    }
}
