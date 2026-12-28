use crate::{local_main, plugin_install::{InstalledPlugins, InstallResult, Plan}, plugin_stage::{self, PackageSummary}};
use std::{collections::BTreeSet, sync::atomic::{AtomicBool, Ordering}};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use crate::confirm::{ask, Prompt};
use tauri_plugin_dialog::DialogExt;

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
    if !cfg!(windows) { return Err("插件 ZIP 暂存仅支持 Windows。".into()); }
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
    let prompt = Prompt::new("暂存插件 ZIP", "只保存，不执行或启用。", "暂存")
        .row("插件", format!("{} v{}", info.name, info.version)).row("ID", info.id.clone())
        .row("API", info.api_version.to_string()).row("文件数", info.assets.to_string());
    if !ask(&window, prompt).await? {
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
) -> Result<Option<serde_json::Value>, String> {
    local_main(&window)?;
    if !cfg!(windows) { return Err("插件 ZIP 安装仅支持 Windows。".into()); }
    let flag = &picker.inner().0;
    if flag.swap(true, Ordering::AcqRel) { return Err("插件 ZIP 选择窗口已经打开。".into()); }
    let _guard = Guard(flag);
    let owner_generation=crate::official_dkts_plugin::local_install_generation(&app);
    let pick=app.dialog().file().set_parent(&window).set_title("安装本地 DKDS 插件 ZIP")
        .add_filter("DKDS Format 2 ZIP", &["dkplugin","zip"]).blocking_pick_file();
    let Some(pick)=pick else { return Ok(None); };
    local_main(&window)?;
    let path=pick.into_path().map_err(|_| "请选择本地 ZIP 文件。".to_owned())?;
    let builtins=BUNDLED_IDS.lines().map(String::from).collect::<BTreeSet<_>>();
    let candidates_for= builtins.clone();
    let candidate=tauri::async_runtime::spawn_blocking(move || plugin_stage::prepare_install(&path,&candidates_for))
        .await.map_err(|_| "检查插件 ZIP 时出错。".to_owned())??;
    local_main(&window)?;
    match candidate {
        plugin_stage::PreparedInstall::OfficialDkts(bytes)=>
            crate::official_dkts_plugin::install_local(app,window,owner_generation,bytes).await,
        plugin_stage::PreparedInstall::External(candidate)=>
            install_reviewed(app,window,candidate,builtins,||Ok(())).await
                .and_then(|result|result.map(serde_json::to_value).transpose().map_err(|_|"不能返回插件安装结果。".into())),
    }
}

pub(crate) async fn install_reviewed<F>(
    app: AppHandle, window: WebviewWindow, candidate: plugin_stage::Candidate,
    builtins: BTreeSet<String>, still_current: F,
) -> Result<Option<InstallResult>, String>
where F: Fn() -> Result<(),String> + Send + Sync + 'static {
    local_main(&window)?;
    still_current()?;
    let dir=installed_dir(&app)?;
    let planning_app=app.clone();
    let builtins_for_plan=builtins.clone();
    let (candidate, plan)=tauri::async_runtime::spawn_blocking(move || {
        let plan=planning_app.state::<InstalledPlugins>().plan(&dir,&candidate,&builtins_for_plan)?;
        Ok::<_,String>((candidate,plan))
    }).await.map_err(|_| "读取当前插件版本时出错。".to_owned())??;
    local_main(&window)?;
    still_current()?;
    let info=candidate.summary();
    let (title,accept,change)=match &plan {
        Plan::New => ("安装插件","安装",String::new()),
        Plan::Update(current) => ("更新插件","更新",if candidate.files().manifest["workspace"]["routeOnly"]==true||crate::plugin_install::hot_eligible(&candidate.files().manifest){format!("从 v{} 更新到 v{}，尝试热更新。",current.version,info.version)}else{format!("从 v{} 更新到 v{}，重启后生效。",current.version,info.version)}),
        Plan::Reinstall => ("重新安装插件","安装","重启后恢复此插件。".to_owned()),
    };
    let prompt=Prompt::new(title,format!("{change}插件包含可执行 JavaScript，只安装你信任的插件。"),accept).warning()
        .row("插件",format!("{} v{}",info.name,info.version)).row("ID",info.id.clone()).row("API",info.api_version.to_string());
    if !ask(&window,prompt).await? {
        return Ok(None);
    }
    local_main(&window)?;
    let dir=installed_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        still_current()?;
        app.state::<InstalledPlugins>().install(&dir,candidate,&builtins,&plan)
    }).await.map_err(|_| "安装插件 ZIP 时出错。".to_owned())?.map(Some)
}

#[tauri::command]
pub async fn plugin_zip_uninstall(
    app: AppHandle, window: WebviewWindow, picker: State<'_, PackagePickerBusy>, id:String,
) -> Result<bool,String> {
    local_main(&window)?;
    if !cfg!(windows) { return Err("插件卸载仅支持 Windows。".into()); }
    let flag=&picker.inner().0;
    if flag.swap(true,Ordering::AcqRel) { return Err("另一个插件操作正在等待确认。".into()); }
    let _guard=Guard(flag);
    let app_read=app.clone();
    let dir=installed_dir(&app)?;
    let (summary,id)=tauri::async_runtime::spawn_blocking(move || {
        let builtins=BUNDLED_IDS.lines().map(String::from).collect();
        let summary=app_read.state::<InstalledPlugins>().removal(&dir,&id,&builtins,None)?;
        Ok::<_,String>((summary,id))
    }).await.map_err(|_| "无法读取要卸载的插件。".to_owned())??;
    local_main(&window)?;
    let prompt=Prompt::new("卸载插件",format!("卸载 {} v{}？下次启动起不再加载，插件设置和工程数据保留。",summary.name,summary.version),"卸载").warning();
    if !ask(&window,prompt).await? { return Ok(false); }
    local_main(&window)?;
    let dir=installed_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let builtins=BUNDLED_IDS.lines().map(String::from).collect();
        app.state::<InstalledPlugins>().removal(&dir,&id,&builtins,Some(&summary.sha256)).map(|_|true)
    }).await.map_err(|_| "卸载插件时出错。".to_owned())?
}

#[tauri::command]
pub async fn plugin_zip_list(app: AppHandle, window: WebviewWindow) -> Result<crate::plugin_install::Catalog,String> {
    #[cfg(all(windows,feature="top-ci"))]
    let fixture_catalog=crate::main_hot_fixture::allowed_catalog(&app,&window);
    #[cfg(not(all(windows,feature="top-ci")))]
    let fixture_catalog=false;
    if !fixture_catalog{local_main(&window)?;}
    if !cfg!(windows) {return Ok(crate::plugin_install::Catalog::default());}
    let dir=installed_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let builtins=BUNDLED_IDS.lines().map(String::from).collect::<BTreeSet<_>>();
        app.state::<crate::plugin_install::InstalledPlugins>().list(&dir,&builtins)
    }).await.map_err(|_| "读取已安装插件时出错。".to_owned())?
}


// No path, program, parameters or URL can be supplied by the renderer.
#[tauri::command]
pub async fn plugin_zip_open_folder(app: AppHandle, window: WebviewWindow) -> Result<bool,String> {
    local_main(&window)?;
    #[cfg(windows)]
    {
        let base=installed_dir(&app)?;
        tauri::async_runtime::spawn_blocking(move || {
            local_main(&window)?;
            let store=crate::plugin_install::create_store(&base)
                .map_err(|_| "无法访问插件目录。".to_owned())?;
            crate::windows_folder::open_directory(&store)?;
            Ok(true)
        }).await.map_err(|_| "无法打开插件目录。".to_owned())?
    }
    #[cfg(not(windows))]
    {
        let _=app;
        Ok(false)
    }
}

pub(crate) fn installed_dir(app: &AppHandle) -> Result<std::path::PathBuf,String> {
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
    let known=BUNDLED_IDS.lines().map(String::from).collect::<BTreeSet<_>>();
    let state=app.state::<InstalledPlugins>();
    let fixture=|q:&str|plugin_stage::verify(STANDARD.decode(q.trim()).map_err(|e|e.to_string())?,&known);
    match std::env::var("DKDS_TOP_QA_PHASE")?.as_str() {
        #[cfg(all(windows,feature="paired-run-product-branded-proof"))]
        "mcp-peer-product-branded-provider"|"mcp-peer-product-branded-receiver"|"mcp-peer-product-branded-recovery-resume" if crate::lan_project_native::paired_run_branded_fixture_root(app).is_some()=>(),
        #[cfg(feature="official-hot-main-proof")]
        "native-main-hot-product-e2e" if crate::main_hot_product_e2e::selected(app)=>{crate::main_hot_product_e2e::root(app)?;},
        "install" => {
            let c=fixture(include_str!("../../tests/fixtures/tauri-format2-active-sample.b64"))?;
            state.install(&dir,c,&known,&Plan::New)?;
            let top=fixture(include_str!("../../tests/fixtures/tauri-format2-top-sample.b64"))?;
            state.install(&dir,top,&known,&Plan::New)?;
        }
        "upgrade" => {
            let c=fixture(include_str!("../../tests/fixtures/tauri-format2-update-sample.b64"))?;
            let plan=state.plan(&dir,&c,&known)?;
            if !matches!(plan,Plan::Update(_)) {return Err("expected upgrade at next startup".into());}
            state.install(&dir,c,&known,&plan)?;
        }
        "uninstall" => {
            let id="org.dkds.fixture.nativezip";
            let meta=state.removal(&dir,id,&known,None)?;
            if meta.version!="1.1.0" {return Err("expected removal of updated package".into());}
            state.removal(&dir,id,&known,Some(&meta.sha256))?;
        }
        #[cfg(windows)]
        "native-top-hot-owner-proof" | "native-top-hot-candidate-proof" | "native-top-hot-registry-proof" if std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")
            && app.config().identifier=="com.dk.datastudio.tauripreview" => {
            let candidate=fixture(include_str!("../../tests/fixtures/tauri-format2-hot-owner-sample.b64"))?;
            state.install(&dir,candidate,&known,&Plan::New)?;
        },
        #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
        "native-main-hot-signed-proof" if crate::main_hot_product_fixture::selected()&&app.config().identifier=="studio.dk.test.tauripreview" => (),
        #[cfg(windows)]
        "native-main-hot-proof" if crate::main_hot_fixture::selected() && app.config().identifier=="com.dk.datastudio.tauripreview" => {
            let candidate=plugin_stage::prepare(&dir.join("main-hot-original.dkplugin"),&known)?;
            if candidate.summary().id!="org.dkds.fixture.mainhot"||candidate.summary().version!="1.0.0"{return Err("Unexpected main fixture package".into());}
            state.install(&dir,candidate,&known,&Plan::New)?;
        },
        #[cfg(all(windows,feature="native-window-recording-internal"))]
        "native-recording-ui-proof" if std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")
            && app.config().identifier=="com.dk.datastudio.tauripreview" => (),
        #[cfg(all(windows,feature="paired-peer"))]
        "mcp-peer-product" | "mcp-peer-product-reopen" if crate::mcp_peer_ipc::PeerHost::fixture_selected(app)? => (),
        #[cfg(all(windows,feature="paired-status-mcp-candidate"))]
        "mcp-peer-scope-provider" | "mcp-peer-scope-receiver" if crate::mcp_peer_ipc::PeerHost::fixture_selected(app)? => (),
        #[cfg(all(windows,feature="paired-test-context-candidate"))]
        "mcp-peer-context-provider" | "mcp-peer-context-receiver" if crate::lan_project_native::paired_context_fixture_selected() && crate::mcp_peer_ipc::PeerHost::fixture_selected(app)? => (),
        #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
        "mcp-peer-run-provider" | "mcp-peer-run-receiver" | "mcp-peer-run-renderer-provider" | "mcp-peer-run-renderer-receiver" if crate::lan_project_native::paired_run_fixture_selected() && crate::mcp_peer_ipc::PeerHost::fixture_selected(app)? => (),
        #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
        "signed-bundled-pulse-proof" if std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")&&app.config().identifier=="com.dk.datastudio.tauripreview" => (),
        #[cfg(windows)]
        "native-extension-hot-proof" | "native-cooperative-route-proof" if std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")
            && app.config().identifier=="com.dk.datastudio.tauripreview" => (),
        #[cfg(windows)]
        "authoring-worker-seed" => {
            let resources=app.path().resource_dir()?;
            let bytes=crate::plugin_authoring_source::worker_fixture_archive(&resources)?;
            let candidate=plugin_stage::verify(bytes,&known)?;
            let plan=state.plan(&dir,&candidate,&known)?;
            if !matches!(plan,Plan::New) { return Err("Synthetic Worker fixture requires a fresh QA profile".into()); }
            // Disposable registry fixture only: exercises reload/dispatch, not
            // the product's real native install confirmation.
            state.install(&dir,candidate,&known,&plan)?;
        }
        #[cfg(windows)]
        "authoring-worker-reopen" => (),
        #[cfg(windows)]
        "authoring-js-native" if std::env::var("GITHUB_ACTIONS").as_deref() == Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref() == Ok("github-hosted")
            && app.config().identifier == "com.dk.datastudio.tauripreview" => (),
        "restore" | "updated" | "removed" | "mcp-close" | "project-compat" | "startup-profile" | "shell-parity" | "data-center-top" | "top-observation" | "status-profile-apply" | "status-profile-reopen" | "authoring-resource" | "native-ui-css-proof" | "native-main-mount-proof" => (),
        #[cfg(windows)]
        "top-presentation" if crate::lan_project_native::presentation_fixture_selected()
            || (crate::activity_standard_owner::selected()
                && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
                && std::env::var("DKDS_TOP_FOCUS_RUNNER").as_deref()==Ok("github-hosted")) => (),
        _ => return Err("invalid native ZIP fixture phase".into()),
    }
    Ok(())
}
