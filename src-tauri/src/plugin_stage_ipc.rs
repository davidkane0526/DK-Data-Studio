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

#[tauri::command]
pub async fn plugin_zip_install(
    app: AppHandle, window: WebviewWindow, picker: State<'_, PackagePickerBusy>,
) -> Result<Option<crate::plugin_install::Package>, String> {
    local_main(&window)?;
    if !cfg!(windows) { return Err("插件 ZIP 安装目前仅在 Windows Tauri 预览开放。".into()); }
    let flag = &picker.inner().0;
    if flag.swap(true, Ordering::AcqRel) { return Err("插件 ZIP 选择窗口已经打开。".into()); }
    let _guard = Guard(flag);
    let pick=app.dialog().file().set_parent(&window).set_title("安装本地 DKDS 插件 ZIP")
        .add_filter("DKDS Format 2 ZIP", &["dkplugin","zip"]).blocking_pick_file();
    let Some(pick)=pick else { return Ok(None); };
    local_main(&window)?;
    let path=pick.into_path().map_err(|_| "请选择本地 ZIP 文件。".to_owned())?;
    let builtins=BUNDLED_IDS.lines().map(String::from).collect::<BTreeSet<_>>();
    let candidates_for= builtins.clone();
    let candidate=tauri::async_runtime::spawn_blocking(move || plugin_stage::prepare(&path,&candidates_for))
        .await.map_err(|_| "检查插件 ZIP 时出错。".to_owned())??;
    local_main(&window)?;
    let info=candidate.summary();
    let message=format!("{} v{}\n插件 ID：{}\nAPI：{}\n\n安装会在 DKDS 中执行插件 JavaScript，也会在后续启动时恢复。只安装信任的插件。",
        info.name,info.version,info.id,info.api_version);
    if !app.dialog().message(message).title("安装插件 ZIP").parent(&window)
        .kind(MessageDialogKind::Warning).buttons(MessageDialogButtons::OkCancel).blocking_show() {
        return Ok(None);
    }
    local_main(&window)?;
    let dir=installed_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || app.state::<crate::plugin_install::InstalledPlugins>().install(&dir,candidate,&builtins))
        .await.map_err(|_| "安装插件 ZIP 时出错。".to_owned())?.map(Some)
}

#[tauri::command]
pub async fn plugin_zip_list(app: AppHandle, window: WebviewWindow) -> Result<crate::plugin_install::Catalog,String> {
    local_main(&window)?;
    if !cfg!(windows) {return Ok(crate::plugin_install::Catalog::default());}
    let dir=installed_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let builtins=BUNDLED_IDS.lines().map(String::from).collect::<BTreeSet<_>>();
        app.state::<crate::plugin_install::InstalledPlugins>().list(&dir,&builtins)
    }).await.map_err(|_| "读取已安装插件时出错。".to_owned())?
}


fn installed_dir(app: &AppHandle) -> Result<std::path::PathBuf,String> {
    #[cfg(feature = "top-ci")]
    {
        let _ = app;
        return std::env::var_os("DKDS_TOP_QA_DIR").map(std::path::PathBuf::from)
            .filter(|p| p.is_absolute() && p.file_name().is_some_and(|n| n=="native-zip-fixture"))
            .ok_or_else(|| "missing isolated Windows ZIP QA directory".into());
    }
    #[cfg(not(feature = "top-ci"))]
    { app.path().app_local_data_dir().map_err(|err|err.to_string()) }
}

#[cfg(feature = "top-ci")]
pub fn seed_ci_zip(app:&AppHandle) -> Result<(),Box<dyn std::error::Error>> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let dir=installed_dir(app)?;
    if std::env::var("DKDS_TOP_QA_PHASE")?.as_str()=="install" {
        let q=include_str!("../../tests/fixtures/tauri-format2-active-sample.b64");
        let known=BUNDLED_IDS.lines().map(String::from).collect::<BTreeSet<_>>();
        let c=plugin_stage::verify(STANDARD.decode(q.trim())?,&known)?;
        app.state::<crate::plugin_install::InstalledPlugins>().install(&dir,c,&known)?;
    }
    Ok(())
}
