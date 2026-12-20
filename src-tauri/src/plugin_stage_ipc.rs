use crate::{local_main, plugin_stage::{self, PackageSummary}};
use std::{collections::BTreeSet, sync::atomic::{AtomicBool, Ordering}};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const BUNDLED_IDS: &str = include_str!(concat!(env!("OUT_DIR"), "/tauri-builtin-plugin-ids.txt"));

#[derive(Default)]
pub struct PackagePickerBusy(AtomicBool);
struct Guard<'a>(&'a AtomicBool);
impl Drop for Guard<'_> {
    fn drop(&mut self) { self.0.store(false, Ordering::Release); }
}

#[tauri::command]
pub async fn plugin_zip_stage(
    app: AppHandle, window: WebviewWindow, picker: State<'_, PackagePickerBusy>,
) -> Result<Option<PackageSummary>, String> {
    local_main(&window)?;
    if !cfg!(windows) { return Err("此插件 ZIP 暂存目前仅支持 Windows Tauri 预览。".into()); }
    let flag = &picker.inner().0;
    if flag.swap(true, Ordering::AcqRel) { return Err("插件 ZIP 选择窗口已经打开。".into()); }
    let _guard = Guard(flag);
    let pick = app.dialog().file().set_parent(&window).set_title("暂存本地 DKDS 插件 ZIP")
        .add_filter("DKDS Format 2 ZIP", &["dkplugin", "zip"]).blocking_pick_file();
    let Some(pick) = pick else { return Ok(None); };
    local_main(&window)?;
    let path = pick.into_path().map_err(|_| "请选择本地 ZIP 文件。".to_owned())?;
    let candidate = tauri::async_runtime::spawn_blocking(move || {
        let bundled = BUNDLED_IDS.lines().map(String::from).collect::<BTreeSet<_>>();
        plugin_stage::prepare(&path, &bundled)
    }).await.map_err(|_| "检查插件 ZIP 时出错。".to_owned())??;
    local_main(&window)?;
    let info = candidate.summary();
    let message = format!("{} v{}\n插件 ID：{}\nAPI：{}\n文件数：{}\n\n只保存通过检查的 ZIP，不会执行或启用插件。",
        info.name, info.version, info.id, info.api_version, info.assets);
    if !app.dialog().message(message).title("暂存插件 ZIP").parent(&window)
        .kind(MessageDialogKind::Warning).buttons(MessageDialogButtons::OkCancel).blocking_show() {
        return Ok(None);
    }
    local_main(&window)?;
    let directory = app.path().app_local_data_dir().map_err(|err| err.to_string())?;
    tauri::async_runtime::spawn_blocking(move || plugin_stage::commit(&directory, candidate))
        .await.map_err(|_| "暂存插件 ZIP 时出错。".to_owned())?.map(Some)
}
