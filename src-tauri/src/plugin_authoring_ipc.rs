use crate::{
    js_authoring_draft::{self as js, Ticket},
    local_main,
    plugin_authoring_source::{self as source, AuthoringSession, RootSelection, TrustedPython},
    plugin_install::InstallResult,
    plugin_stage, plugin_stage_ipc,
};
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const ERROR: &str = "Python 插件生成会话已失效，请重新选择源码。";
#[derive(Default)]
pub(crate) struct AuthoringHost {
    state: Arc<Mutex<Store>>,
    busy: AtomicBool,
}

#[derive(Default)]
struct Store {
    epoch: u64,
    lease: Option<Lease>,
    js_lease: Option<Ticket>,
}
struct Lease {
    token: String,
    until: Instant,
    analysis: Arc<AuthoringSession>,
    selection: Option<Arc<RootSelection>>,
    archive: Option<Arc<Vec<u8>>>,
}
struct Busy<'a>(&'a AtomicBool);
impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}
impl AuthoringHost {
    #[cfg(all(windows, target_arch="x86_64", feature="preview-updater"))]
    pub(crate) fn with_update_idle<T>(&self, f: impl FnOnce()->Result<T,String>) -> Result<T,String> {
        let _busy = self.begin()?;
        f()
    }

    pub(crate) fn invalidate(&self) {
        if let Ok(mut store) = self.state.lock() {
            store.epoch = store.epoch.wrapping_add(1);
            store.lease = None;
            store.js_lease = None;
        }
    }
    fn begin(&self) -> Result<Busy<'_>, String> {
        if self.busy.swap(true, Ordering::AcqRel) {
            return Err("另一个插件生成操作正在进行。".into());
        }
        Ok(Busy(&self.busy))
    }
    fn store(&self) -> Result<std::sync::MutexGuard<'_, Store>, String> {
        self.state.lock().map_err(|_| ERROR.into())
    }
}
impl Store {
    fn check(&mut self, token: &str) -> Result<&Lease, String> {
        if self
            .lease
            .as_ref()
            .is_some_and(|row| row.until <= Instant::now())
        {
            self.lease = None;
        }
        self.lease
            .as_ref()
            .filter(|row| token.len() == 48 && row.token == token)
            .ok_or_else(|| ERROR.into())
    }
    fn begin_selection(&mut self,token:&str)->Result<(u64,Instant,Arc<AuthoringSession>),String>{
        let epoch=self.epoch;
        self.check(token)?;
        let lease=self.lease.as_mut().ok_or_else(||ERROR.to_owned())?;
        lease.archive=None;
        Ok((epoch,lease.until,Arc::clone(&lease.analysis)))
    }
    fn commit_selection(&mut self,epoch:u64,until:Instant,old_token:&str,next_token:String,selection:Arc<RootSelection>)->Result<(),String>{
        if self.epoch!=epoch||Instant::now()>=until{return Err(ERROR.into());}
        self.check(old_token)?;
        let lease=self.lease.as_mut().ok_or_else(||ERROR.to_owned())?;
        if next_token.len()!=48||next_token==lease.token{return Err(ERROR.into());}
        lease.token=next_token;
        lease.selection=Some(selection);
        lease.archive=None;
        Ok(())
    }
    fn save(&mut self, epoch: u64, lease: Lease) -> Result<(), String> {
        if self.epoch != epoch || lease.until <= Instant::now() {
            return Err(ERROR.into());
        }
        self.lease = Some(lease);
        Ok(())
    }
}

fn python(app: &AppHandle) -> Result<TrustedPython, String> {
    if !cfg!(windows) {
        return Err("此宿主未提供离线 Python 编译资源。".into());
    }
    let root = app
        .path()
        .resource_dir()
        .map_err(|_| "无法定位随应用安装的资源。")?;
    source::installed_python(&root).map_err(str::to_owned)
}

fn builtins() -> BTreeSet<String> {
    include_str!(concat!(env!("OUT_DIR"), "/tauri-builtin-plugin-ids.txt"))
        .lines()
        .map(str::to_owned)
        .collect()
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| "本地插件生成操作未完成。".to_owned())?
}

#[tauri::command]
pub(crate) async fn plugin_authoring_preflight(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Value, String> {
    local_main(&window)?;
    let copy = app.clone();
    let ready = blocking(move || Ok(python(&copy).is_ok())).await?;
    local_main(&window)?;
    Ok(json!({"available":ready,"resourceVerified":ready,"automaticTableWorkflow":ready,"explicitTableRoots":ready}))
}

// A locally selected SDK draft supplies canonical ZIP bytes only. A successful
// stage is inert: no install, project access or script evaluation is exposed.
#[tauri::command]
pub(crate) async fn plugin_js_draft_stage(
    window: WebviewWindow,
    host: State<'_, AuthoringHost>,
    archive_base64: String,
) -> Result<Value, String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    local_main(&window)?;
    if !cfg!(windows) { return Err(js::INVALID.into()); }
    let _busy = host.begin()?;
    let epoch = {
        let mut store = host.store()?;
        store.js_lease = None;
        store.epoch
    };
    if archive_base64.len() > ((js::MAX_ZIP + 2) / 3) * 4 { return Err(js::INVALID.into()); }
    let candidate = blocking(move || {
        let bytes = STANDARD.decode(archive_base64).map_err(|_| js::INVALID.to_owned())?;
        js::checked_zip(bytes, &builtins())
    }).await?;
    local_main(&window)?;
    let mut entropy = [0_u8; 24];
    getrandom::fill(&mut entropy).map_err(|_| js::INVALID.to_owned())?;
    let token: String = entropy.iter().map(|v| format!("{v:02x}")).collect();
    let summary = candidate.summary().clone();
    let mut store = host.store()?;
    if store.epoch != epoch { return Err(js::INVALID.into()); }
    store.js_lease = Some(Ticket::new(token.clone(), candidate));
    Ok(json!({"token":token,"summary":summary}))
}

// Only the existing hosted JS fixture may emit these fixed, path-free labels.
// This observation has no bearing on the real export decision.
fn js_export_proof_trace(stage: &str) {
    #[cfg(all(windows, feature = "top-ci"))]
    if std::env::var("DKDS_TOP_QA_PHASE").as_deref() == Ok("authoring-js-native")
        && std::env::var("GITHUB_ACTIONS").as_deref() == Ok("true")
        && std::env::var("RUNNER_ENVIRONMENT").as_deref() == Ok("github-hosted")
    {
        println!("JS_EXPORT_PROOF {stage}");
    }
    #[cfg(not(all(windows, feature = "top-ci")))]
    let _ = stage;
}

#[tauri::command]
pub(crate) async fn plugin_js_draft_export(
    app: AppHandle,
    window: WebviewWindow,
    host: State<'_, AuthoringHost>,
    token: String,
) -> Result<Option<Value>, String> {
    local_main(&window)?;
    if !cfg!(windows) { return Err(js::INVALID.into()); }
    let _busy = host.begin()?;
    let (epoch, until, candidate) = {
        let mut store = host.store()?;
        let epoch = store.epoch;
        let (until, candidate) = Ticket::take(&mut store.js_lease, &token)?;
        (epoch, until, candidate)
    };
    js_export_proof_trace("dialog_requested");
    let filename = format!("{}.dkplugin",candidate.summary().id);
    let picked = app.dialog().file().set_parent(&window).set_title("导出 JS 插件草稿")
        .set_file_name(filename).add_filter("DKDS 插件 ZIP", &["dkplugin"]).blocking_save_file();
    let Some(picked) = picked else { js_export_proof_trace("dialog_cancelled"); return Ok(None); };
    js_export_proof_trace("dialog_accepted");
    local_main(&window)?;
    let path = picked.into_path().map_err(|_| { js_export_proof_trace("not_local_path"); "请选择本地保存位置。" })?;
    #[cfg(all(windows, feature = "top-ci"))]
    if std::env::var("DKDS_TOP_QA_PHASE").as_deref() == Ok("authoring-js-native")
        && std::env::var("GITHUB_ACTIONS").as_deref() == Ok("true")
        && std::env::var("RUNNER_ENVIRONMENT").as_deref() == Ok("github-hosted")
    {
        let qa = std::env::var_os("DKDS_TOP_QA_DIR").map(std::path::PathBuf::from);
        let expected = qa.as_ref().and_then(|qa| qa.parent())
            .map(|root| root.join("output").join("generated.js.fixture.dkplugin"));
        let display = path.to_string_lossy();
        let display = display.strip_prefix(r"\\?\").unwrap_or(&display);
        let lexical_exact = expected.as_ref().is_some_and(|target| display.eq_ignore_ascii_case(&target.to_string_lossy()));
        js_export_proof_trace(if lexical_exact {"path_lexical_expected"} else {"path_lexical_other"});
        let actual_parent = path.parent().and_then(|parent| std::fs::canonicalize(parent).ok());
        let expected_parent = expected.as_ref().and_then(|target| target.parent()).and_then(|parent| std::fs::canonicalize(parent).ok());
        let same_parent = match (&actual_parent,&expected_parent) {
            (Some(actual),Some(expected)) if actual.to_string_lossy().eq_ignore_ascii_case(&expected.to_string_lossy()) => {
                js_export_proof_trace("parent_canonical_expected"); true
            }
            (Some(_),Some(_)) => { js_export_proof_trace("parent_canonical_other"); false }
            _ => { js_export_proof_trace("parent_canonical_unavailable"); false }
        };
        let filename = path.file_name().and_then(|v| v.to_str());
        let exact = same_parent && filename == Some("generated.js.fixture.dkplugin");
        js_export_proof_trace(if filename == Some("generated.js.fixture.dkplugin") {
            "name_expected"
        } else if filename == Some("generated.js.fixture.dkplugin.dkplugin") {
            "name_double_extension"
        } else { "name_other" });
        if !exact {
            js_export_proof_trace("path_unexpected");
            return Err("Hosted JS fixture selected an unexpected destination.".into());
        }
        js_export_proof_trace("path_expected");
    }
    let name = path.file_name().and_then(|name| name.to_str())
        .filter(|name| !name.contains(':') && !name.chars().any(char::is_control))
        .ok_or("请选择普通的插件文件名。")?.to_owned();
    let state = Arc::clone(&host.state);
    blocking(move || {
        let store = state.lock().map_err(|_| js::INVALID.to_owned())?;
        if store.epoch != epoch || Instant::now() >= until { js_export_proof_trace("lease_rejected"); return Err(js::INVALID.into()); }
        crate::export::persist_new(&path, "dkplugin", candidate.bytes()).map_err(|error| {
            js_export_proof_trace("persist_failed");
            error
        })?;
        js_export_proof_trace("persist_succeeded");
        Ok(Some(json!({"name":name})))
    }).await
}

fn picker_proof_trace(stage: &str) {
    #[cfg(all(windows, feature = "top-ci"))]
    if std::env::args().any(|arg| arg == "--authoring-resource-proof-picker") {
        println!("AUTHORING_PICKER_PROOF {stage}");
    }
    #[cfg(not(all(windows, feature = "top-ci")))]
    let _ = stage;
}

#[tauri::command]
pub(crate) async fn plugin_authoring_select_source(
    app: AppHandle,
    window: WebviewWindow,
    host: State<'_, AuthoringHost>,
) -> Result<Value, String> {
    local_main(&window)?;
    picker_proof_trace("ipc-enter");
    let _busy = host.begin()?;
    let epoch = host.store()?.epoch;
    let verify_app = app.clone();
    let interpreter = blocking(move || python(&verify_app)).await?;
    local_main(&window)?;
    #[cfg(all(windows, feature = "top-ci"))]
    if std::env::args().any(|arg| arg == "--authoring-resource-proof-picker") {
        if let Ok(owner) = window.hwnd() {
            println!("AUTHORING_PICKER_OWNER {}", owner.0 as usize);
        }
    }
    picker_proof_trace("before-dialog");
    let picker = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("选择 Python / Jupyter 源码")
        .add_filter("Python / Jupyter", &["py", "ipynb"])
        .blocking_pick_file();
    picker_proof_trace(if picker.is_some() {
        "dialog-returned-selection"
    } else {
        "dialog-returned-cancel"
    });
    let Some(picked) = picker else {
        return Ok(json!({"canceled":true}));
    };
    local_main(&window)?;
    if host.store()?.epoch != epoch {
        return Err(ERROR.into());
    }
    let file = picked.into_path().map_err(|_| "请选择本地源码文件。")?;
    let (name, session) = blocking(move || {
        let input = source::snapshot_picked_source(&file)
            .map_err(|_| "源码必须是本地普通 .py / .ipynb 文件，最大 4 MiB。".to_owned())?;
        let name = input.name.clone();
        let session = AuthoringSession::analyze(&interpreter, input).map_err(str::to_owned)?;
        Ok((name, session))
    })
    .await?;
    local_main(&window)?;
    let mut entropy = [0_u8; 24];
    getrandom::fill(&mut entropy).map_err(|_| "无法建立源码会话。")?;
    let token: String = entropy.iter().map(|n| format!("{n:02x}")).collect();
    let result = json!({"ok":true,"token":token,"name":name,"python":{"version":"3.14.11"},"report":session.public_analysis(),"rootIds":null});
    host.store()?.save(
        epoch,
        Lease {
            token,
            until: session.expires,
            analysis: Arc::new(session),
            selection: None,
            archive: None,
        },
    )?;
    Ok(result)
}

// Change the roots of the exact native lease, never the underlying file
// selection. Clear any stale built bytes before the expensive analysis.
// Success rotates the token so delayed build/export/install calls from the
// earlier selection cannot act on a successor lease.
#[tauri::command]
pub(crate) async fn plugin_authoring_select_roots(
    window: WebviewWindow,
    host: State<'_, AuthoringHost>,
    token: String,
    root_ids: Option<Vec<String>>,
) -> Result<Value,String>{
    local_main(&window)?;
    let _busy=host.begin()?;
    let (epoch,until,session)=host.store()?.begin_selection(&token)?;
    let (selection,report)=blocking(move||{
        let selection=session.select_roots(root_ids).map_err(str::to_owned)?;
        let report=session.public_selection(&selection);
        Ok((Arc::new(selection),report))
    }).await?;
    local_main(&window)?;
    let mut entropy=[0u8;24];
    getrandom::fill(&mut entropy).map_err(|_|"无法更新源码会话。")?;
    let next_token:String=entropy.iter().map(|n|format!("{n:02x}")).collect();
    host.store()?.commit_selection(epoch,until,&token,next_token.clone(),selection.clone())?;
    Ok(json!({"ok":true,"token":next_token,"rootIds":&selection.ids,"report":report}))
}

#[tauri::command]
pub(crate) async fn plugin_authoring_build(
    window: WebviewWindow,
    host: State<'_, AuthoringHost>,
    token: String,
    function_id: String,
    root_ids: Option<Vec<String>>,
) -> Result<Value, String> {
    local_main(&window)?;
    let _busy = host.begin()?;
    let (epoch, until, session, selection) = {
        let mut store = host.store()?;
        let epoch = store.epoch;
        store.check(&token)?;
        let lease = store.lease.as_mut().ok_or_else(|| ERROR.to_owned())?;
        // Invalidate the previous artifact before attempting another build.
        lease.archive = None;
        (epoch, lease.until, Arc::clone(&lease.analysis),lease.selection.clone())
    };
    let (bytes, manifest) = blocking(move || {
        // A renderer cannot silently build different roots than the last
        // accepted native analysis. Non-workflow scalar builds use no root.
        let expected=if matches!(function_id.as_str(),"workflow:table-transform"|"workflow:multi-action"){selection.as_ref().and_then(|row|row.ids.clone())}else{None};
        let requested=session.canonical_root_ids(root_ids).map_err(str::to_owned)?;
        if requested!=expected{return Err("Workflow Root 已变化，请重新应用选择后构建。".into());}
        let bytes = session.build_selected(&function_id,selection.as_deref()).map_err(str::to_owned)?;
        let candidate = plugin_stage::verify(bytes, &builtins())?;
        let manifest = candidate.files().manifest.clone();
        Ok((Arc::new(candidate.into_bytes()), manifest))
    })
    .await?;
    local_main(&window)?;
    let mut store = host.store()?;
    if store.epoch != epoch || Instant::now() >= until {
        return Err(ERROR.into());
    }
    store.check(&token)?;
    store
        .lease
        .as_mut()
        .ok_or_else(|| ERROR.to_owned())?
        .archive = Some(bytes);
    Ok(json!({"ok":true,"manifest":manifest}))
}

fn archive(host: &AuthoringHost, token: &str) -> Result<(u64, Instant, Arc<Vec<u8>>), String> {
    let mut store = host.store()?;
    let epoch = store.epoch;
    let lease = store.check(token)?;
    let bytes = lease.archive.as_ref().ok_or_else(|| ERROR.to_owned())?;
    Ok((epoch, lease.until, Arc::clone(bytes)))
}

#[tauri::command]
pub(crate) async fn plugin_authoring_export(
    app: AppHandle,
    window: WebviewWindow,
    host: State<'_, AuthoringHost>,
    token: String,
) -> Result<Option<Value>, String> {
    local_main(&window)?;
    let _busy = host.begin()?;
    let (epoch, until, bytes) = archive(&host, &token)?;
    let path = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("导出生成的 DKDS 插件")
        .set_file_name("generated.dkplugin")
        .add_filter("DKDS 插件 ZIP", &["dkplugin"])
        .blocking_save_file();
    let Some(path) = path else {
        return Ok(None);
    };
    local_main(&window)?;
    let path = path.into_path().map_err(|_| "请选择本地保存位置。")?;
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.contains(':') && !name.chars().any(char::is_control))
        .ok_or("请选择普通的插件文件名。")?
        .to_owned();
    let state = Arc::clone(&host.state);
    blocking(move || {
        let store = state.lock().map_err(|_| ERROR.to_owned())?;
        if store.epoch != epoch || Instant::now() >= until {
            return Err(ERROR.into());
        }
        crate::export::persist_new(&path, "dkplugin", bytes.as_ref())?;
        Ok(Some(json!({"name":name})))
    })
    .await
}

#[tauri::command]
pub(crate) async fn plugin_authoring_install(
    app: AppHandle,
    window: WebviewWindow,
    host: State<'_, AuthoringHost>,
    token: String,
) -> Result<Option<InstallResult>, String> {
    local_main(&window)?;
    let _busy = host.begin()?;
    let (epoch, until, bytes) = archive(&host, &token)?;
    let candidate =
        blocking(move || plugin_stage::verify(bytes.as_ref().clone(), &builtins())).await?;
    let state = Arc::clone(&host.state);
    plugin_stage_ipc::install_reviewed(app, window, candidate, builtins(), move || {
        let store = state.lock().map_err(|_| ERROR.to_owned())?;
        if store.epoch != epoch || Instant::now() >= until {
            return Err(ERROR.into());
        }
        Ok(())
    })
    .await
}


// Called by the actual trusted-compiler fixture, not an IPC or substitute
// for package validation. Exercise the exact native lease transaction with
// an inert archive witness, including an invalidated in-flight selection.
#[cfg(test)]
pub(crate) fn prove_root_selection_lease(session:AuthoringSession,selection:RootSelection){
    let first="a".repeat(48);let second="b".repeat(48);let third="c".repeat(48);
    let until=session.expires;
    let mut store=Store::default();
    store.save(0,Lease{token:first.clone(),until,analysis:Arc::new(session),selection:None,
        archive:Some(Arc::new(vec![1,2,3]))}).unwrap();
    let(epoch,deadline,_)=store.begin_selection(&first).unwrap();
    assert!(store.check(&first).unwrap().archive.is_none());
    let selection=Arc::new(selection);
    store.commit_selection(epoch,deadline,&first,second.clone(),selection.clone()).unwrap();
    assert!(store.check(&first).is_err());
    let lease=store.check(&second).unwrap();
    assert!(lease.archive.is_none()&&Arc::ptr_eq(lease.selection.as_ref().unwrap(),&selection));
    assert!(store.begin_selection(&first).is_err());
    let(epoch,deadline,_)=store.begin_selection(&second).unwrap();
    store.epoch+=1;store.lease=None;
    assert!(store.commit_selection(epoch,deadline,&second,third,selection).is_err());
}
