// Windows native ownership. Sharing remains explicit, paired and read-only.
use crate::{
    lan_committed_mirror::{CommittedMirror, Scope as MirrorScope},
    lan_project_companion::{LoopbackWitness, ProjectReadLease, ViewerAudience, ViewerSlot},
    lan_project_owner::VIEW_LIFETIME,
    lan_project_snapshot::{
        catalog_for_public_table, ApprovedTable, Catalog, ProjectIndexPage, WorkflowIndex,
        WORKFLOW_WEBVIEW_CAP,
    },
    lan_project_transport::{Document, Mount, ProjectTransport},
};
use serde::{Deserialize, Serialize};
use std::{
    cell::RefCell,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use webview2_com::{
    AddScriptToExecuteOnDocumentCreatedCompletedHandler, CoTaskMemPWSTR,
    ExecuteScriptCompletedHandler, Microsoft::Web::WebView2::Win32::ICoreWebView2,
    NavigationCompletedEventHandler, NavigationStartingEventHandler,
};
use windows::core::{BOOL, PWSTR};
pub(crate) const TARGET: &str = "http://tauri.localhost/src/index.html?dkdsNativeOwner=1";
const SCOPE_SCRIPT: &str = "window.__DKDSNativeProjectScope?.() ?? null";
#[path="mcp_peer_scope_observation.rs"]mod scope_observation;
type Shared = Arc<Mutex<NativeState>>;
thread_local! { static OBSERVER: RefCell<Option<Observer>> = const { RefCell::new(None) }; }

#[derive(Default)]
pub(crate) struct NativeProjectOwner(Shared, tokio::sync::Mutex<()>);
#[derive(Default)]
struct NativeState {
    owner: ProjectTransport,
    document: Option<Document>,
    scope: Option<(Scope, Mount)>,
    bridge_key: Option<String>,
    viewer: ViewerSlot,
    hot_reads:u32,
}

#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Scope {
    project_id: String,
    tab_id: String,
    mount: u64,
}
struct Observer {
    core: ICoreWebView2,
    starting: i64,
    completed: i64,
}
impl Drop for Observer {
    fn drop(&mut self) {
        unsafe {
            let _ = self.core.remove_NavigationStarting(self.starting);
            let _ = self.core.remove_NavigationCompleted(self.completed);
        }
    }
}

pub(crate) fn presentation_fixture_selected() -> bool {
    cfg!(feature="top-ci")
        && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
        && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")
        && std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("top-presentation")
        && (cfg!(feature="native-project-sharing")
            || std::env::args_os().any(|arg|arg=="--experimental-top-presentation-action"))
}

// Shipping builds use the same native owner, paired listener and consent
// pipeline as the proved project-wide route. Test-only features cannot enable
// this route except for the exact hosted TOP presentation fixture.
fn production_mode(compiled: bool, top_ci: bool, shadow_ci: bool, hosted_top: bool) -> bool {
    compiled && !shadow_ci && (!top_ci || hosted_top)
}
fn full_product_hot_proof()->bool{
    cfg!(feature="official-hot-main-proof")&&std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&
    std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")&&
    std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-main-hot-product-e2e")
}
// Test-only selection for the independently proved current-test resource.
// Requires the exact hosted argument, phase and disposable scratch shape.
pub(crate) fn paired_context_fixture_selected()->bool{
    if !cfg!(all(feature="top-ci",feature="paired-test-context-candidate"))||
        std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||
        std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted")||
        std::env::var("GITHUB_REPOSITORY").as_deref()!=Ok("davidkane0526/DK-Data-Studio")||
        !matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("mcp-peer-context-provider"|"mcp-peer-context-receiver"))||
        !std::env::args_os().any(|a|a=="--paired-peer-product-proof")||
        !std::env::args_os().any(|a|a=="--paired-current-test-proof"){return false}
    let Some(tmp)=std::env::var_os("RUNNER_TEMP").and_then(|v|std::fs::canonicalize(v).ok())else{return false};
    let Some(root)=std::env::var_os("DKDS_TOP_QA_DIR").and_then(|v|std::fs::canonicalize(v).ok())else{return false};
    let Some(parent)=root.parent()else{return false};
    let Some(name)=parent.file_name().and_then(|x|x.to_str())else{return false};
    let prefix="dkds-peer-product-";
    root.file_name().and_then(|x|x.to_str())==Some("native-zip-fixture")&&parent.parent()==Some(tmp.as_path())&&
        name.starts_with(prefix)&&name.len()==prefix.len()+32&&name[prefix.len()..].bytes().all(|x|x.is_ascii_hexdigit())
}
// No production run-control feature. Hosted exact new branch and disposable
// root only, synthetic executor; no real device or arbitrary network route.
// Exact second hosted proof is actual WebView2 private renderer IPC. It
// still runs only the existing deterministic in-memory KXCI fixture.
pub(crate) fn paired_run_renderer_fixture_selected()->bool{
    if !cfg!(all(feature="top-ci",feature="paired-run-renderer-candidate"))||
        std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||
        std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted")||
        std::env::var("GITHUB_REPOSITORY").as_deref()!=Ok("davidkane0526/DK-Data-Studio")||
        std::env::var("GITHUB_REF").as_deref()!=Ok("refs/heads/proof/paired-run-control-renderer-65")||
        !matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("mcp-peer-run-renderer-provider"|"mcp-peer-run-renderer-receiver"))||
        !std::env::args_os().any(|a|a=="--paired-peer-product-proof")||
        !std::env::args_os().any(|a|a=="--paired-run-control-proof")||
        !std::env::args_os().any(|a|a=="--paired-run-renderer-proof"){return false}
    let Some(tmp)=std::env::var_os("RUNNER_TEMP").and_then(|v|std::fs::canonicalize(v).ok())else{return false};
    let Some(root)=std::env::var_os("DKDS_TOP_QA_DIR").and_then(|v|std::fs::canonicalize(v).ok())else{return false};
    let Some(parent)=root.parent()else{return false};
    let Some(name)=parent.file_name().and_then(|x|x.to_str())else{return false};
    let prefix="dkds-peer-product-";
    root.file_name().and_then(|x|x.to_str())==Some("native-zip-fixture")&&parent.parent()==Some(tmp.as_path())&&
        name.starts_with(prefix)&&name.len()==prefix.len()+32&&name[prefix.len()..].bytes().all(|x|x.is_ascii_hexdigit())
}
pub(crate) fn paired_run_fixture_selected()->bool{
    if paired_run_renderer_fixture_selected(){return true}
    if !cfg!(all(feature="top-ci",feature="paired-run-control-candidate"))||
        std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||
        std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted")||
        std::env::var("GITHUB_REPOSITORY").as_deref()!=Ok("davidkane0526/DK-Data-Studio")||
        std::env::var("GITHUB_REF").as_deref()!=Ok("refs/heads/proof/paired-run-control-synthetic-65")||
        !matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("mcp-peer-run-provider"|"mcp-peer-run-receiver"))||
        !std::env::args_os().any(|a|a=="--paired-peer-product-proof")||
        !std::env::args_os().any(|a|a=="--paired-run-control-proof"){return false}
    let Some(tmp)=std::env::var_os("RUNNER_TEMP").and_then(|v|std::fs::canonicalize(v).ok())else{return false};
    let Some(root)=std::env::var_os("DKDS_TOP_QA_DIR").and_then(|v|std::fs::canonicalize(v).ok())else{return false};
    let Some(parent)=root.parent()else{return false};
    let Some(name)=parent.file_name().and_then(|x|x.to_str())else{return false};
    let prefix="dkds-peer-product-";
    root.file_name().and_then(|x|x.to_str())==Some("native-zip-fixture")&&parent.parent()==Some(tmp.as_path())&&
        name.starts_with(prefix)&&name.len()==prefix.len()+32&&name[prefix.len()..].bytes().all(|x|x.is_ascii_hexdigit())
}
// Only the exact DKTS brand proof branch may exercise the actual product
// owner in a top-ci build. All paths are newly created runner scratch;
// ordinary production has no localhost-fixture option.
pub(crate) fn paired_run_branded_fixture_selected()->bool{
    if !cfg!(all(feature="top-ci",feature="paired-run-product-branded-proof"))||
        std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||
        std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted")||
        std::env::var("GITHUB_REPOSITORY").as_deref()!=Ok("davidkane0526/DK-Test-Studio")||
        std::env::var("GITHUB_REF").as_deref()!=Ok("refs/heads/proof/dkts-paired-smu-time-system-291")||
        !matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("mcp-peer-product-branded-provider"|"mcp-peer-product-branded-receiver"|"mcp-peer-product-branded-recovery-resume"))||
        !std::env::args_os().any(|a|a=="--paired-peer-product-proof")||
        !std::env::args_os().any(|a|a=="--paired-run-product-branded-proof"){return false}
    let Some(tmp)=std::env::var_os("RUNNER_TEMP").and_then(|v|std::fs::canonicalize(v).ok())else{return false};
    let Some(root)=std::env::var_os("DKDS_TOP_QA_DIR").and_then(|v|std::fs::canonicalize(v).ok())else{return false};
    let Some(parent)=root.parent()else{return false};
    let Some(name)=parent.file_name().and_then(|x|x.to_str())else{return false};
    let prefix="dkds-peer-product-";
    root.file_name().and_then(|x|x.to_str())==Some("native-zip-fixture")&&parent.parent()==Some(tmp.as_path())&&
        name.starts_with(prefix)&&name.len()==prefix.len()+32&&name[prefix.len()..].bytes().all(|x|x.is_ascii_hexdigit())
}
#[cfg(feature="paired-run-product-branded-proof")]
pub(crate) fn paired_run_branded_fixture_root(app:&AppHandle)->Option<std::path::PathBuf>{
    if !paired_run_branded_fixture_selected(){return None}
    let role=std::env::var("DKDS_TOP_QA_PHASE").ok()?;
    let expected=if role=="mcp-peer-product-branded-receiver"{"com.dk.datastudio.tauripreview"}else{"studio.dk.test.tauripreview"};
    if app.config().identifier!=expected{return None}
    std::fs::canonicalize(std::env::var_os("DKDS_TOP_QA_DIR")?).ok()
}
pub(crate) fn production_selected() -> bool {
    production_mode(
        cfg!(feature="native-project-sharing"),
        cfg!(feature="top-ci"),
        cfg!(feature="dkts-shadow-ci"),
        presentation_fixture_selected()||full_product_hot_proof()||paired_context_fixture_selected()||paired_run_fixture_selected()||paired_run_branded_fixture_selected(),
    )
}

pub(crate) fn selected() -> bool {
    production_selected() || (std::env::args_os().any(|arg| arg == "--experimental-lan-current-project")
        && (!cfg!(any(feature = "top-ci", feature = "dkts-shadow-ci")) || presentation_fixture_selected()))
}

pub(crate) fn mirror_selected() -> bool {
    selected() && (production_selected() || std::env::args_os().any(|arg| arg == "--experimental-lan-committed-mirror"))
}

pub(crate) fn project_wide_selected() -> bool {
    mirror_selected() && (production_selected() || std::env::args_os().any(|arg| arg == "--experimental-lan-project-index"))
}
fn invalidate_event(state: &Shared) {
    if let Ok(mut s) = state.lock() {
        s.owner.native_metadata_failed();
        s.scope = None;
        s.document = None;
        s.viewer.clear();
    }
}


// Native sharing capability alone is not a running external viewer. Strict
// idle witness combines consent/modal serialization, exact approval slot,
// outstanding renderer reads and the separate LanWeb server ledger.
#[cfg(feature="official-hot-main")]
pub(crate) fn hot_zero_other(app:&AppHandle)->Result<u32,String>{
    let native=app.state::<NativeProjectOwner>();let _modal=native.inner().1.try_lock().map_err(|_|"Native sharing consent in flight")?;
    let s=native.inner().0.try_lock().map_err(|_|"Native sharing state busy")?;
    s.hot_reads.checked_add(u32::from(!s.owner.hot_update_idle())+u32::from(!s.viewer.hot_update_idle())).ok_or("Native sharing read inventory overflow".into())
}
#[cfg(feature="official-hot-main")]
pub(crate) fn hot_document_attested(app:&AppHandle)->bool{
    app.state::<NativeProjectOwner>().inner().0.try_lock().is_ok_and(|s|s.document.is_some()&&(!mirror_selected()||s.bridge_key.is_some()))
}
#[cfg(feature="official-hot-main-proof")]
pub(crate) fn hot_document_witness(app:&AppHandle)->Option<String>{
    if !hot_document_attested(app){return None;}
    app.state::<NativeProjectOwner>().inner().0.try_lock().ok()?.document.as_ref().map(Document::presentation_id)
}
struct HotRead(Shared);
impl HotRead {
    fn begin(state:&Shared)->Result<Self,String>{let mut s=state.lock().map_err(|_|"Native sharing read state unavailable")?;s.hot_reads=s.hot_reads.checked_add(1).ok_or("Native sharing read counter exhausted")?;Ok(Self(state.clone()))}
}
impl Drop for HotRead{fn drop(&mut self){if let Ok(mut s)=self.0.lock(){s.hot_reads=s.hot_reads.saturating_sub(1);}}}
fn hot_native_navigation(app:&AppHandle,url:&str)->bool{
    #[cfg(all(target_arch="x86_64",feature="official-hot-main"))]
    {return crate::main_hot_official_host::lan_hot_navigation_authorized(app,url);}
    #[cfg(not(all(target_arch="x86_64",feature="official-hot-main")))]
    {let _=(app,url);false}
}

pub(crate) fn start(app: &AppHandle) -> tauri::Result<()> {
    let window = app.get_webview_window("main").expect("main window");
    let state = app.state::<NativeProjectOwner>().inner().0.clone();
    let hot_app=app.clone();
    window.with_webview(move |platform| {
        let result = (|| -> windows::core::Result<()> {
            let core = unsafe { platform.controller().CoreWebView2()? };
            let mut raw = PWSTR::null();
            unsafe {
                core.Source(&mut raw)?;
            }
            if !matches!(
                CoTaskMemPWSTR::from(raw).to_string().as_str(),
                "" | "about:blank"
            ) {
                return Err(windows::core::Error::from_hresult(windows::core::HRESULT(
                    0x80004005u32 as i32,
                )));
            }
            let starting_state = state.clone();let starting_app=hot_app.clone();
            let start = NavigationStartingEventHandler::create(Box::new(move |_, args| {
                // Invalidate before any COM getter: malformed/missing metadata
                // must never leave a previously attested document active.
                invalidate_event(&starting_state);
                let Some(args) = args else {
                    return Ok(());
                };
                let (mut id, mut raw) = (0, PWSTR::null());
                unsafe {
                    args.NavigationId(&mut id)?;
                    args.Uri(&mut raw)?;
                }
                let actual=CoTaskMemPWSTR::from(raw).to_string();let exact=actual==TARGET||hot_native_navigation(&starting_app,&actual);
                if let Ok(mut s) = starting_state.lock() {
                    s.owner.started(id, exact);
                }
                Ok(())
            }));
            let completion_state = state.clone();let completion_app=hot_app.clone();
            let finish = NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else {
                    invalidate_event(&completion_state);
                    return Ok(());
                };
                let (mut id, mut success, mut raw) = (0, BOOL(0), PWSTR::null());
                let metadata = (|| -> windows::core::Result<()> {
                    unsafe {
                        args.NavigationId(&mut id)?;
                        args.IsSuccess(&mut success)?;
                        sender.Source(&mut raw)?;
                    }
                    Ok(())
                })();
                if let Err(error) = metadata {
                    invalidate_event(&completion_state);
                    return Err(error);
                }
                let actual=CoTaskMemPWSTR::from(raw).to_string();let exact=actual==TARGET||hot_native_navigation(&completion_app,&actual);
                if let Ok(mut s) = completion_state.lock() {
                    if let Some(doc) = s.owner.completed(id, exact, success.as_bool()) {
                        s.document = Some(doc);
                        crate::startup_trace::mark("native-project-owner-document-attested");
                    }
                }
                Ok(())
            }));
            let (mut starting, mut completed) = (0, 0);
            unsafe {
                core.add_NavigationStarting(&start, &mut starting)?;
            }
            if let Err(e) = unsafe { core.add_NavigationCompleted(&finish, &mut completed) } {
                unsafe {
                    let _ = core.remove_NavigationStarting(starting);
                }
                return Err(e);
            }
            let observer = Observer {
                core: core.clone(),
                starting,
                completed,
            };
            OBSERVER.with(|slot| {
                slot.replace(Some(observer));
            });
            crate::startup_trace::mark("native-project-owner-observer-installed");
            if !mirror_selected() {
                let url = CoTaskMemPWSTR::from(TARGET);
                return unsafe { core.Navigate(*url.as_ref().as_pcwstr()) };
            }
            let mut entropy = [0u8;24];
            if getrandom::fill(&mut entropy).is_err() {
                let url = CoTaskMemPWSTR::from(TARGET);
                return unsafe { core.Navigate(*url.as_ref().as_pcwstr()) };
            }
            let key: String=entropy.iter().map(|n| format!("{n:02x}")).collect();
            // Candidate dual query is syntax-restricted; actual readback
            // still requires native COM one-use owner attestation, fixed
            // normalized URL, project mount and independent approval.
            let hot=cfg!(all(target_arch="x86_64",feature="official-hot-main"))&&hot_app.config().identifier=="studio.dk.test.tauripreview";
            let paired_run=cfg!(all(target_arch="x86_64",feature="paired-run-product-candidate"))&&hot_app.config().identifier=="studio.dk.test.tauripreview"&&!paired_run_fixture_selected();
            let paired_brand_proof=paired_run&&paired_run_branded_fixture_selected();
            let js = format!("(()=>{{const base='{TARGET}',url=location.href,prefix=base+'&dkdsMainHot=';const candidate={hot}&&url.startsWith(prefix)&&/^[a-f0-9]{{48}}$/.test(url.slice(prefix.length));if(window!==window.top||(url!==base&&!candidate))return;let key='{key}';Object.defineProperty(window,'__DKDSConsumeNativeIntake',{{value:()=>{{const once=key;key=null;return once;}}}});if({paired_run}){{Object.defineProperty(window,'__DKDSPairedRoutineMountEnabled',{{value:true}});Object.defineProperty(window,'__DKDSPairedRoutineSmuTimeSystemEnabled',{{value:true}});}}if({paired_brand_proof})Object.defineProperty(window,'__DKDSPairedBrandProofDiagnostic',{{value:true}});}})()");
            let next = core.clone();
            let boot = state.clone();
            let done = AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(move |status,_| {
                if status.is_ok() {
                    if let Ok(mut s)=boot.lock() {
                        s.bridge_key=Some(key);
                        crate::startup_trace::mark("native-project-mirror-bootstrap-registered");
                    }
                }
                let url = CoTaskMemPWSTR::from(TARGET);
                unsafe { next.Navigate(*url.as_ref().as_pcwstr()) }
            }));
            let source=CoTaskMemPWSTR::from(js.as_str());
            unsafe { core.AddScriptToExecuteOnDocumentCreated(*source.as_ref().as_pcwstr(),&done) }
        })();
        if result.is_err() {
            OBSERVER.with(|slot| drop(slot.take()));
            if let Ok(mut s) = state.lock() {
                s.owner.destroyed();
                s.scope = None;
                s.document = None;
                s.viewer.clear();
            }
            eprintln!("Native current-project observer unavailable");
            // Recover the application UI without arming sharing.
            if let Ok(core) = unsafe { platform.controller().CoreWebView2() } {
                let url = CoTaskMemPWSTR::from(TARGET);
                unsafe {
                    let _ = core.Navigate(*url.as_ref().as_pcwstr());
                }
            }
        }
    })
}

pub(crate) fn retire(app: &AppHandle) {
    let state = app.state::<NativeProjectOwner>();
    if let Ok(mut s) = state.inner().0.lock() {
        s.owner.destroyed();
        s.scope = None;
        s.document = None;
        s.viewer.clear();
    }
    OBSERVER.with(|slot| drop(slot.take()));
}
pub(crate) fn revoke(app: &AppHandle) {
    let state = app.state::<NativeProjectOwner>();
    if let Ok(mut s) = state.inner().0.lock() {
        s.owner.revoke();
        s.viewer.clear();
    }
}

async fn read_attested_scope(
    window: &WebviewWindow,
    state: &Shared,
    timeout: Duration,
) -> Result<(Document, Scope), String> {
    read_attested_scope_tracked(window,state,timeout,None).await
}
// Keep the existing read-only/share policy and error surface. The new
// product path may wait for a *fresh*, actual COM observation during a
// synchronous rendering burst, but can never substitute an old witness.
enum ScopeReadFailure {State(String),MissingDocument,Dispatch,Timeout,NoScope,DocumentChanged}
impl ScopeReadFailure{
    fn legacy(self)->String{match self{
        Self::State(e)=>e,Self::MissingDocument=>"未观测到主窗口文档".into(),
        Self::Dispatch=>"无法检查当前项目".into(),
        Self::Timeout|Self::NoScope=>"当前项目未就绪".into(),
        Self::DocumentChanged=>"主窗口文档已变更".into()
    }}
    #[cfg(feature="paired-run-product-branded-proof")]
    fn label(&self)->&'static str{match self{
        Self::State(_)=>"native-state-unavailable",Self::MissingDocument=>"missing-document",
        Self::Dispatch=>"dispatch-refused",Self::Timeout=>"timeout-no-fresh-witness",
        Self::NoScope=>"missing-or-invalid-scope",Self::DocumentChanged=>"document-changed"
    }}
}
async fn read_attested_scope_tracked(
    window: &WebviewWindow,
    state: &Shared,
    timeout: Duration,
    activity: Option<std::sync::Arc<()>>,
) -> Result<(Document, Scope), String> {
    read_attested_scope_tracked_detail(window,state,timeout,activity).await.map_err(ScopeReadFailure::legacy)
}
async fn read_attested_scope_tracked_detail(
    window: &WebviewWindow,
    state: &Shared,
    timeout: Duration,
    activity: Option<std::sync::Arc<()>>,
) -> Result<(Document, Scope), ScopeReadFailure> {
    let _read=HotRead::begin(state).map_err(ScopeReadFailure::State)?;
    let initial = state
        .lock()
        .ok()
        .and_then(|s| s.document.clone())
        .ok_or(ScopeReadFailure::MissingDocument)?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let expected = initial.clone();
    let before = state.clone();
    window
        .with_webview(move |platform| {
            if !before
                .lock()
                .is_ok_and(|s| s.document.as_ref() == Some(&expected))
            {
                return;
            }
            let Ok(core) = (unsafe { platform.controller().CoreWebView2() }) else {
                return;
            };
            let mut raw = PWSTR::null();
            if unsafe { core.Source(&mut raw) }.is_err()
                || CoTaskMemPWSTR::from(raw).to_string() != TARGET
            {
                return;
            }
            let done = ExecuteScriptCompletedHandler::create(Box::new(move |status, json| {
                let _activity=&activity;
                let _ = tx.send(if status.is_ok() && json.len() <= 4096 {
                    serde_json::from_str::<Scope>(&json).ok()
                } else {
                    None
                });
                Ok(())
            }));
            let cmd = CoTaskMemPWSTR::from(SCOPE_SCRIPT);
            unsafe {
                let _ = core.ExecuteScript(*cmd.as_ref().as_pcwstr(), &done);
            }
        })
        .map_err(|_| ScopeReadFailure::Dispatch)?;
    let scope=match scope_observation::observe(rx,timeout).await{
        scope_observation::Fresh::Observed(scope)=>scope,
        scope_observation::Fresh::Missing=>return Err(ScopeReadFailure::NoScope),
        scope_observation::Fresh::TimedOut=>return Err(ScopeReadFailure::Timeout)
    };
    if !state.lock().is_ok_and(|s|s.document.as_ref()==Some(&initial)){
        return Err(ScopeReadFailure::DocumentChanged)
    }
    Ok((initial,scope))
}

// Opaque document + mount witness only. No viewer, grant, project mutation,
// or measurement payload is created when the TOP observer checks ownership.
#[derive(PartialEq, Eq)]
pub(crate) struct ObservationOwner(Document, Scope);
impl ObservationOwner {
    pub(crate) fn presentation_generation(&self) -> (String, u64) {
        (self.0.presentation_id(), self.1.mount)
    }
}


pub(crate) async fn observation_owner(
    window: &WebviewWindow,
    project: &str,
    tab: &str,
) -> Option<ObservationOwner> {
    if !selected() || window.label() != "main" || window.url().ok()?.as_str() != TARGET {
        return None;
    }
    let state = window
        .app_handle()
        .try_state::<NativeProjectOwner>()?
        .inner()
        .0
        .clone();
    let (document, scope) = read_attested_scope(window, &state, Duration::from_millis(350))
        .await
        .ok()?;
    (scope.project_id == project && scope.tab_id == tab)
        .then_some(ObservationOwner(document, scope))
}

/// Native receiver scope, not a host share grant. Capture only from the
/// application's owned main window. Pairing must never make a tab/project or
/// renderer origin authoritative by accepting a caller-supplied identifier.
#[cfg(feature = "companion-loopback")]
pub(crate) struct ReceiverScope {
    window: WebviewWindow,
    hwnd: isize,
    state: Shared,
    snapshot: ObservationOwner,
}
#[cfg(feature = "companion-loopback")]
impl ReceiverScope {
    pub(crate) async fn capture(app: &AppHandle) -> Option<Self> {
        Self::capture_tracked(app,None).await
    }
    pub(crate) async fn capture_tracked(app: &AppHandle,activity:Option<std::sync::Arc<()>>) -> Option<Self> {
        if !selected() {
            return None;
        }
        let window = app.get_webview_window("main")?;
        if window.url().ok()?.as_str() != TARGET {
            return None;
        }
        let hwnd = window.hwnd().ok()?.0 as isize;
        if hwnd == 0 {
            return None;
        }
        let state = app.try_state::<NativeProjectOwner>()?.inner().0.clone();
        let (doc, scope) = read_attested_scope_tracked(&window, &state, Duration::from_millis(350),activity)
            .await
            .ok()?;
        if scope.project_id.is_empty() || scope.tab_id.is_empty() || scope.mount == 0 {
            return None;
        }
        let witness = Self {
            window,
            hwnd,
            state,
            snapshot: ObservationOwner(doc, scope),
        };
        witness.same_main().then_some(witness)
    }
    pub(crate) fn window(&self) -> &WebviewWindow {
        &self.window
    }
    #[cfg(all(feature="top-ci",feature="paired-run-control-candidate"))]
    pub(crate) fn run_fixture_owner_hash(&self)->Option<[u8;32]>{
        use sha2::{Digest,Sha256};
        if !paired_run_fixture_selected()||!self.same_main(){return None}
        let mut h=Sha256::new();h.update(b"DKDS synthetic selected-routine owner v1");h.update(self.snapshot.0.presentation_id());
        h.update(serde_json::to_vec(&self.snapshot.1).ok()?);Some(h.finalize().into())
    }
    #[cfg(all(feature="top-ci",feature="paired-run-renderer-candidate"))]
    pub(crate) fn run_fixture_document_current(&self)->bool{
        paired_run_renderer_fixture_selected()&&self.same_main()
    }
    #[cfg(all(target_arch="x86_64",feature="paired-run-product-candidate"))]
    pub(crate) fn run_product_hashes(&self)->Option<([u8;32],[u8;32],[u8;32])>{
        use sha2::{Digest,Sha256};
        if !crate::mcp_peer_run_product::supported()||!self.same_main(){return None}
        let mut d=Sha256::new();d.update(b"DKDS selected-routine document v1");d.update(self.snapshot.0.presentation_id());
        let document:[u8;32]=d.finalize().into();
        let mut h=Sha256::new();h.update(b"DKDS selected-routine owner v1");h.update(document);
        h.update(serde_json::to_vec(&self.snapshot.1).ok()?);
        // This third witness intentionally excludes the volatile presentation,
        // mount and tab IDs. Native attests the same durable project regardless
        // of a later process restart; recovery must independently verify the
        // exact run/journal/archive, not treat this digest as sufficient.
        let durable=crate::mcp_peer_run_product::durable_owner_hash(&self.snapshot.1.project_id)?;
        Some((h.finalize().into(),document,durable))
    }
    #[cfg(all(target_arch="x86_64",feature="paired-run-product-candidate"))]
    pub(crate) fn run_product_document_current(&self)->bool{
        crate::mcp_peer_run_product::supported()&&self.same_main()
    }
    fn same_main(&self) -> bool {
        let Some(main) = self.window.app_handle().get_webview_window("main") else {
            return false;
        };
        main.hwnd().ok().map(|h| h.0 as isize) == Some(self.hwnd)
            && main.url().ok().is_some_and(|u| u.as_str() == TARGET)
            && self
                .state
                .lock()
                .is_ok_and(|s| s.document.as_ref() == Some(&self.snapshot.0))
    }
    pub(crate) async fn current(&self) -> bool {
        self.current_tracked(None).await
    }
    /// Fresh, exact native owner observation for a product measurement.
    /// The 350ms read-only polling budget was too short when starting the
    /// real DKTS workbench (synchronous compilation/full rendering). A fresh
    /// COM read may wait up to two seconds, never a cached scope. Explicit
    /// owner/doc mismatch, malformed/no scope and actual timeout all refuse.
    /// No retry or grace-based permission; the original callback remains
    /// tracked independently across the wait.
    #[cfg(all(target_arch="x86_64",feature="paired-run-product-candidate"))]
    pub(crate) async fn current_product_tracked(&self,activity:Option<std::sync::Arc<()>>)->bool{
        if !self.same_main(){
            #[cfg(feature="paired-run-product-branded-proof")]
            if paired_run_branded_fixture_selected(){println!("BRANDED_ROUTE_TRACE owner-observation kind=native-main-before-not-current elapsedMs=0");}
            return false
        }
        let started=Instant::now();
        let read=read_attested_scope_tracked_detail(&self.window,&self.state,scope_observation::PRODUCT_SCOPE_WAIT,activity).await;
        let current=read.as_ref().is_ok_and(|(doc,scope)|scope_observation::exact((&self.snapshot.0,&self.snapshot.1),(doc,scope),self.same_main()));
        #[cfg(feature="paired-run-product-branded-proof")]
        if paired_run_branded_fixture_selected()&&(!current||started.elapsed()>Duration::from_millis(350)){
            let label=match &read{Ok(_)if current=>"fresh-exact",Ok(_)=>"owner-or-document-mismatch",Err(e)=>e.label()};
            println!("BRANDED_ROUTE_TRACE owner-observation kind={label} elapsedMs={}",started.elapsed().as_millis());
        }
        #[cfg(not(feature="paired-run-product-branded-proof"))]let _=started;
        current
    }
    pub(crate) async fn current_tracked(&self,activity:Option<std::sync::Arc<()>>) -> bool {
        self.same_main()
            && read_attested_scope_tracked(&self.window, &self.state, Duration::from_millis(350),activity)
                .await
                .is_ok_and(|(doc, scope)| ObservationOwner(doc, scope) == self.snapshot)
            && self.same_main()
    }
}

async fn observe(
    window: &WebviewWindow,
    state: &Shared,
) -> Result<(Document, Scope, Mount), String> {
    let (initial, scope) = read_attested_scope(window, state, Duration::from_secs(4)).await?;
    let mut s = state.lock().map_err(|_| "无法检查当前项目")?;
    if s.document.as_ref() != Some(&initial) {
        return Err("主窗口文档已变更".into());
    }
    if let Some((current, mount)) = &s.scope {
        if current == &scope {
            return Ok((initial, scope, mount.clone()));
        }
    }
    let Some(mount) =
        s.owner
            .observe_mount(&initial, &scope.project_id, &scope.tab_id, scope.mount)
    else {
        s.owner.revoke();
        s.viewer.clear();
        s.scope = None;
        return Err("当前项目已变更".into());
    };

    s.viewer.clear();
    s.scope = Some((scope.clone(), mount.clone()));
    Ok((initial, scope, mount))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Page {
    artifact_id: String,
    revision: u64,
    start: usize,
    values: Vec<Vec<Option<f64>>>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HeaderWitness {
    id: String,
    revision: u64,
    row_count: usize,
    columns: Vec<ColumnWitness>,
}
#[derive(Deserialize)]
struct ColumnWitness {
    id: String,
}

// Report at most one record per fixed phase for this process, even if
// an opted-in viewer keeps polling. The trace is inactive without the flag.
fn mark_workflow_phase(stage: &'static str) {
    const PHASES: &[&str] = &[
        "workflow-native-busy",
        "workflow-native-owner-rejected",
        "workflow-native-command-entered",
        "workflow-native-bridge-rejected",
        "workflow-native-dispatch-stale",
        "workflow-native-dispatch-unavailable",
        "workflow-native-document-rejected",
        "workflow-native-callback-error",
        "workflow-native-callback-stale",
        "workflow-native-result-too-large",
        "workflow-native-result-null",
        "workflow-native-result-present",
        "workflow-native-dispatch-error",
        "workflow-native-result-verified",
        "workflow-native-parser-rejected",
        "workflow-native-envelope-rejected",
        "workflow-native-schema-rejected",
        "workflow-native-scope-rejected",
        "workflow-native-cursor-rejected",
        "workflow-native-row-rejected",
        "workflow-bridge-missing",
        "workflow-projection-null",
        "workflow-projection-exception",
    ];
    static SEEN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    if let Some(slot) = PHASES.iter().position(|known| *known == stage) {
        let bit = 1 << slot;
        if SEEN.fetch_or(bit, std::sync::atomic::Ordering::Relaxed) & bit == 0 {
            crate::startup_trace::mark(stage);
        }
    }
}

async fn projection_read(
    window: &WebviewWindow,
    state: &Shared,
    doc: &Document,
    scope: &Scope,
    cmd: serde_json::Value,
    cap: usize,
) -> Result<String, String> {
    let _read=HotRead::begin(state)?;
    let key = {
        let s = state.lock().map_err(|_| "无法检查当前项目")?;
        if s.document.as_ref() != Some(doc) || s.scope.as_ref().map(|(seen, _)| seen) != Some(scope)
        {
            return Err("当前项目已变更".into());
        }
        s.bridge_key.clone().ok_or("未启用本地归档读取")?
    };
    let workflow = cmd.get("kind").and_then(serde_json::Value::as_str) == Some("project-workflows");
    let mark = move |stage| {
        if workflow {
            mark_workflow_phase(stage);
        }
    };
    let mut cmd = cmd;
    cmd["scope"] = serde_json::to_value(scope).map_err(|_| "无法检查当前项目")?;
    // Only a native-created lowercase hexadecimal bootstrap key and JSON
    // selected by the typed broker can enter this fixed production expression.
    let script = if workflow {
        // WebView2 marshals JS numbers through its own JSON value serializer.
        // Do not let it choose a wire representation for the uint32 cursor
        // fingerprint (in particular integers above the signed int32 range).
        // Keep the typed JSON produced by the owner intact inside one JSON
        // string envelope, which WebView2 returns as a quoted string.
        format!(r#"(()=>{{try{{
            const intake=window.__DKDSNativeIntakeRead;
            if(typeof intake!=='function')return "workflow-bridge-missing";
            const page=intake.call(window,'{key}',{cmd});
            return page==null ? "workflow-projection-null" : JSON.stringify(page);
        }}catch{{return "workflow-projection-exception";}}}})()"#)
    } else {
        format!("window.__DKDSNativeIntakeRead?.('{key}',{cmd}) ?? null")
    };
    let adoc = doc.clone();
    let ascope = scope.clone();
    let native = state.clone();
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |platform| {
            let still = || {
                native.lock().is_ok_and(|s| {
                    s.document.as_ref() == Some(&adoc)
                        && s.scope.as_ref().map(|(seen, _)| seen) == Some(&ascope)
                })
            };
            if !still() {
                mark("workflow-native-dispatch-stale");
                return;
            }
            let Ok(core) = (unsafe { platform.controller().CoreWebView2() }) else {
                mark("workflow-native-dispatch-unavailable");
                return;
            };
            let mut raw = PWSTR::null();
            if unsafe { core.Source(&mut raw) }.is_err()
                || CoTaskMemPWSTR::from(raw).to_string() != TARGET
            {
                mark("workflow-native-document-rejected");
                return;
            }
            let done = ExecuteScriptCompletedHandler::create(Box::new(move |status, raw| {
                let current = native.lock().is_ok_and(|s| {
                    s.document.as_ref() == Some(&adoc)
                        && s.scope.as_ref().map(|(seen, _)| seen) == Some(&ascope)
                });
                let failure = if !status.is_ok() {
                    Some("workflow-native-callback-error")
                } else if !current {
                    Some("workflow-native-callback-stale")
                } else if raw.len() > cap {
                    Some("workflow-native-result-too-large")
                } else if raw == "null" {
                    Some("workflow-native-result-null")
                } else if workflow {
                    match raw.as_str() {
                        r#""workflow-bridge-missing""# => Some("workflow-bridge-missing"),
                        r#""workflow-projection-null""# => Some("workflow-projection-null"),
                        r#""workflow-projection-exception""# => Some("workflow-projection-exception"),
                        _ => None,
                    }
                } else {
                    None
                };
                if let Some(failure) = failure {
                    mark(failure);
                } else {
                    mark("workflow-native-result-present");
                }
                let _ = tx.send(failure.is_none().then_some(raw));
                Ok(())
            }));
            let source = CoTaskMemPWSTR::from(script.as_str());
            if unsafe { core.ExecuteScript(*source.as_ref().as_pcwstr(), &done) }.is_err() {
                mark("workflow-native-dispatch-error");
            }
        })
        .map_err(|_| "无法读取当前归档页")?;
    let raw = tokio::time::timeout(Duration::from_secs(4), rx)
        .await
        .ok()
        .and_then(Result::ok)
        .flatten()
        .ok_or("当前归档页已变更或不可用")?;
    if !observe(window, state)
        .await
        .is_ok_and(|(current, seen, _)| current == *doc && seen == *scope)
    {
        return Err("当前项目已变更".into());
    }
    Ok(raw)
}

async fn ingest_local(
    window: &WebviewWindow,
    state: &Shared,
    doc: &Document,
    scope: &Scope,
    mount: &Mount,
    grant: [u8; 24],
    paired: &impl Fn() -> bool,
) -> Result<bool, String> {
    if !paired() {
        return Err("局域网配对已变更".into());
    }
    let raw = projection_read(
        window,
        state,
        doc,
        scope,
        serde_json::json!({"kind":"catalog"}),
        256 * 1024,
    )
    .await?;
    let catalog = Catalog::for_analysis(raw.as_bytes(), &scope.project_id)
        .ok_or("仅支持经过校验的当前项目目录")?;
    let Some(table) = catalog.first_sample_table() else {
        return Ok(false);
    };
    state
        .lock()
        .map_err(|_| "无法检查当前项目")?
        .owner
        .catalog_from_owner(mount, grant, raw.as_bytes(), Instant::now())?;
    let owner = MirrorScope {
        project: scope.project_id.clone(),
        tab: scope.tab_id.clone(),
        generation: scope.mount,
    };
    let mut mirror = CommittedMirror::default();
    if !mirror.bind(owner.clone()) || !mirror.begin(&owner, table.clone()) {
        return Err("本地归档范围无效".into());
    }
    for start in (0..table.rows).step_by(100) {
        if !paired() {
            return Err("局域网配对已变更".into());
        }
        let (request, range) = state
            .lock()
            .map_err(|_| "无法检查当前项目")?
            .owner
            .begin_read(
                mount,
                &grant,
                &table.id,
                table.revision,
                start as u64,
                100,
                Instant::now(),
            )?;
        let raw = projection_read(
            window,
            state,
            doc,
            scope,
            serde_json::json!({"kind":"range","range":range}),
            96 * 1024,
        )
        .await?;
        let page = state
            .lock()
            .map_err(|_| "无法检查当前项目")?
            .owner
            .finish_read(mount, request, raw.as_bytes(), Instant::now())?;
        let page: Page = serde_json::from_slice(&page).map_err(|_| "归档页格式无效")?;
        if !mirror.push(
            &owner,
            &page.artifact_id,
            page.revision,
            page.start,
            &table.columns,
            page.values.into_iter().flatten().collect(),
        ) {
            return Err("归档页与已确认目录不一致".into());
        }
    }
    let raw = projection_read(
        window,
        state,
        doc,
        scope,
        serde_json::json!({"kind":"header","artifactId":table.id}),
        32 * 1024,
    )
    .await?;
    let head: HeaderWitness = serde_json::from_str(&raw).map_err(|_| "归档表已变更")?;
    if head.id != table.id
        || head.revision != table.revision
        || head.row_count != table.rows
        || !head.columns.iter().map(|c| &c.id).eq(table.columns.iter())
        || !paired()
        || mirror
            .read(&owner, &table.id, table.revision, table.rows - 1, 1)
            .is_none()
    {
        return Err("归档表或配对已变更".into());
    }
    // The rehearsal has no consumer. Do not retain or publish any bytes.
    drop(mirror);
    drop(catalog);
    Ok(true)
}

// Declared after the single-modal guard, so cleanup always runs before a
// second preparation can acquire that guard (including async cancellation).
struct RehearsalGrant(Option<Shared>);
impl Drop for RehearsalGrant {
    fn drop(&mut self) {
        if let Some(state) = self.0.take() {
            let mut s = state.lock().unwrap_or_else(|err| err.into_inner());
            s.viewer.clear();
            s.owner.revoke();
        }
    }
}

type BrowserRead = crate::lan_web::ProjectProvider;
struct NativeViewer {
    window: WebviewWindow,
    state: Shared,
    doc: Document,
    scope: Scope,
    mount: Mount,
    grant: [u8; 24],
    audience: ViewerAudience,
    table: Option<ApprovedTable>,
    busy: tokio::sync::Mutex<()>,
}
impl Drop for NativeViewer {
    fn drop(&mut self) {
        if let Ok(mut s) = self.state.lock() {
            if s.viewer.matches(self.grant, self.audience) {
                s.viewer.clear();
                s.owner.revoke();
            }
        }
    }
}
impl NativeViewer {
    fn leased(&self) -> bool {
        self.state.lock().is_ok_and(|s| {
            s.viewer.matches(self.grant, self.audience)
                && s.owner
                    .approval_current(&self.mount, &self.grant, Instant::now())
                && s.document.as_ref() == Some(&self.doc)
                && s.scope.as_ref().map(|(scope, _)| scope) == Some(&self.scope)
        })
    }
    async fn read(
        &self,
        input: crate::lan_web::Projection,
    ) -> Option<crate::lan_web::ProjectOutput> {
        use crate::lan_web::{ProjectOutput, Projection};
        let workflow = matches!(input, Projection::Workflows { .. });
        let Ok(_exclusive) = self.busy.try_lock() else {
            if workflow { mark_workflow_phase("workflow-native-busy"); }
            return None;
        };
        if !self.leased() {
            if workflow { mark_workflow_phase("workflow-native-owner-rejected"); }
            return None;
        }
        let Some(table) = self.table.as_ref() else {
            return self.read_project(input).await;
        };
        match input {
            Projection::Catalog => {
                let raw = projection_read(
                    &self.window,
                    &self.state,
                    &self.doc,
                    &self.scope,
                    serde_json::json!({"kind":"catalog"}),
                    256 * 1024,
                )
                .await
                .ok()?;
                let mut cat = Catalog::for_analysis(raw.as_bytes(), &self.scope.project_id)?;
                if !cat.restrict_to(table) {
                    self.invalidate();
                    return None;
                }
                if !self.leased() {
                    return None;
                }
                let current = cat.exact_revision(table.id())?;
                let raw = serde_json::to_vec(&cat).ok()?;
                self.state
                    .lock()
                    .ok()?
                    .owner
                    .catalog_from_owner(&self.mount, self.grant, &raw, Instant::now())
                    .ok()?;
                if !self.current_revision(current).await {
                    return None;
                }
                Some(ProjectOutput::Catalog(cat))
            }
            Projection::Rows {
                artifact_id,
                lifetime: None,
                revision,
                start,
                limit,
            } if artifact_id == table.id() => {
                if !self.current_revision(revision).await {
                    return None;
                }
                let (request, range) = self
                    .state
                    .lock()
                    .ok()?
                    .owner
                    .begin_read(
                        &self.mount,
                        &self.grant,
                        &artifact_id,
                        revision,
                        start,
                        limit as usize,
                        Instant::now(),
                    )
                    .ok()?;
                let raw = projection_read(
                    &self.window,
                    &self.state,
                    &self.doc,
                    &self.scope,
                    serde_json::json!({"kind":"range","range":range}),
                    96 * 1024,
                )
                .await
                .ok()?;
                let checked = self
                    .state
                    .lock()
                    .ok()?
                    .owner
                    .finish_read(&self.mount, request, raw.as_bytes(), Instant::now())
                    .ok()?;
                if !self.current_revision(revision).await {
                    return None;
                }
                Some(ProjectOutput::Rows(serde_json::from_slice(&checked).ok()?))
            }
            _ => None,
        }
    }
    async fn read_project(
        &self,
        input: crate::lan_web::Projection,
    ) -> Option<crate::lan_web::ProjectOutput> {
        use crate::lan_web::{ProjectOutput, Projection};
        match input {
            Projection::Index { offset, revision } => {
                let raw=self.project_command(serde_json::json!({"kind":"project-index","cursor":{"offset":offset,"revision":revision}}),256*1024).await?;
                ProjectIndexPage::checked(raw.as_bytes(), &self.scope.project_id, offset, revision)
                    .map(ProjectOutput::Index)
            }
            Projection::Workflows { offset, revision } => {
                mark_workflow_phase("workflow-native-command-entered");
                let Some(raw) = self.project_command(serde_json::json!({"kind":"project-workflows","cursor":{"offset":offset,"revision":revision}}), WORKFLOW_WEBVIEW_CAP).await else {
                    mark_workflow_phase("workflow-native-bridge-rejected");
                    return None;
                };
                match WorkflowIndex::checked_webview(raw.as_bytes(), &self.scope.project_id, offset, revision) {
                    Ok(page) => {
                        mark_workflow_phase("workflow-native-result-verified");
                        Some(ProjectOutput::Workflows(page))
                    }
                    Err(reason) => {
                        // Only a fixed phase name, never the workflow JSON,
                        // project ID, numeric cursor, or serde error text.
                        mark_workflow_phase("workflow-native-parser-rejected");
                        mark_workflow_phase(reason.phase());
                        None
                    }
                }
            }
            Projection::Rows {
                artifact_id,
                lifetime: Some(lifetime),
                revision,
                start,
                limit,
            } => {
                let header = serde_json::json!({"kind":"project-header","artifactId":artifact_id});
                let raw = self.project_command(header.clone(), 32 * 1024).await?;
                let catalog = catalog_for_public_table(
                    &raw,
                    &self.scope.project_id,
                    &artifact_id,
                    lifetime,
                    revision,
                )?;
                let (request, mut range) = {
                    let mut s = self.state.lock().ok()?;
                    s.owner
                        .catalog_from_owner(&self.mount, self.grant, &catalog, Instant::now())
                        .ok()?;
                    s.owner
                        .begin_read(
                            &self.mount,
                            &self.grant,
                            &artifact_id,
                            revision,
                            start,
                            limit as usize,
                            Instant::now(),
                        )
                        .ok()?
                };
                range["lifetime"] = lifetime.into();
                let page = self
                    .project_command(
                        serde_json::json!({"kind":"project-range","range":range}),
                        96 * 1024,
                    )
                    .await?;
                let checked = self
                    .state
                    .lock()
                    .ok()?
                    .owner
                    .finish_read(&self.mount, request, page.as_bytes(), Instant::now())
                    .ok()?;
                let final_header = self.project_command(header, 32 * 1024).await?;
                if catalog_for_public_table(
                    &final_header,
                    &self.scope.project_id,
                    &artifact_id,
                    lifetime,
                    revision,
                )? != catalog
                {
                    return None;
                }
                Some(ProjectOutput::Rows(serde_json::from_slice(&checked).ok()?))
            }
            _ => None,
        }
    }
    async fn project_command(&self, cmd: serde_json::Value, cap: usize) -> Option<String> {
        if !self.leased() {
            return None;
        }
        let raw = projection_read(&self.window, &self.state, &self.doc, &self.scope, cmd, cap)
            .await
            .ok()?;
        self.leased().then_some(raw)
    }
    fn invalidate(&self) {
        if let Ok(mut s) = self.state.lock() {
            if s.viewer.matches(self.grant, self.audience) {
                s.viewer.clear();
                s.owner.revoke();
            }
        }
    }

    async fn current_revision(&self, revision: u64) -> bool {
        let Some(table) = self.table.as_ref() else {
            return false;
        };
        let raw = projection_read(
            &self.window,
            &self.state,
            &self.doc,
            &self.scope,
            serde_json::json!({"kind":"header","artifactId":table.id()}),
            32 * 1024,
        )
        .await;
        let Ok(raw) = raw else {
            return false;
        };
        if !table.matches_header(&raw, None) {
            self.invalidate();
            return false;
        }
        table.matches_header(&raw, Some(revision)) && self.leased()
    }
}
pub(crate) async fn open_view(
    app: &AppHandle,
    window: &WebviewWindow,
    pairing_current: impl Fn() -> bool + Send + Sync,
    whole_project: bool,
) -> Result<Option<BrowserRead>, String> {
    Ok(open_native_view(
        app,
        window,
        pairing_current,
        whole_project,
        ViewerAudience::Browser,
        None,
    )
    .await?
    .map(|(viewer, _, _)| viewer_provider(viewer)))
}
fn viewer_provider(viewer: Arc<NativeViewer>) -> BrowserRead {
    let authority = viewer.clone();
    BrowserRead {
        read: Arc::new(move |input| {
            let viewer = viewer.clone();
            Box::pin(async move { viewer.read(input).await })
        }),
        live: Arc::new(move || authority.leased()),
    }
}
async fn open_native_view(
    app: &AppHandle,
    window: &WebviewWindow,
    pairing_current: impl Fn() -> bool + Send + Sync,
    whole_project: bool,
    audience: ViewerAudience,
    paired_prompt: Option<crate::confirm::Prompt>,
) -> Result<
    Option<(
        Arc<NativeViewer>,
        Option<tokio::sync::watch::Receiver<bool>>,
        Instant,
    )>,
    String,
> {
    if window.label() != "main" {
        return Err("请在主窗口确认当前工程共享。".into());
    }
    if (audience == ViewerAudience::PairedCompanion) != paired_prompt.is_some() {
        return Err("共享范围与确认不匹配。".into());
    }

    if !mirror_selected() || (whole_project && !project_wide_selected()) {
        return Err("本机当前工程共享未启用。".into());
    }
    #[cfg(all(target_arch="x86_64",feature="official-hot-main"))]
    let _hot=crate::connectivity_hot_idle::hosted_admit(window,crate::connectivity_hot_idle::Operation::Other)?;
    let host = app.state::<NativeProjectOwner>();
    let _single = host
        .inner()
        .1
        .try_lock()
        .map_err(|_| "已有当前项目授权窗口")?;
    let state = host.inner().0.clone();
    let (doc, scope, mount) = observe(window, &state).await?;
    let table = if whole_project {
        let raw = projection_read(
            window,
            &state,
            &doc,
            &scope,
            serde_json::json!({"kind":"project-index","cursor":{"offset":0}}),
            256 * 1024,
        )
        .await?;
        ProjectIndexPage::checked(raw.as_bytes(), &scope.project_id, 0, None)
            .ok_or("当前公开数值表目录不可用。")?;
        None
    } else {
        let raw = projection_read(
            window,
            &state,
            &doc,
            &scope,
            serde_json::json!({"kind":"catalog"}),
            256 * 1024,
        )
        .await?;
        Some(
            Catalog::for_analysis(raw.as_bytes(), &scope.project_id)
                .and_then(|cat| cat.first_view_table())
                .ok_or("当前项目没有可共享的已提交数值表。")?,
        )
    };
    let ticket = {
        let mut s = state.lock().map_err(|_| "无法检查当前项目")?;
        if !pairing_current() {
            return Err("局域网配对已变更。".into());
        }
        s.viewer.clear();
        s.owner
            .begin_consent(&mount, Instant::now())
            .ok_or("项目范围已变更。")?
    };
    let mut rollback = RehearsalGrant(Some(state.clone()));
    let (message, title) = if audience == ViewerAudience::Companion {
        ("通过本机回环连接向另一个 DKDS 客户端共享当前工程的流程、测试类型和公开科学数值表？客户端只读。授权最长 2 小时，期间持有本次配对凭据的客户端可重新连接，无需重复确认。此凭据不等于 Windows 用户身份。一次性邀请仅应交给你认可的客户端。工程、窗口或连接地址变化，或停止共享时，授权立即撤销。此授权不能用于浏览器或 MCP。".to_owned(),
         "授权 DKDS 客户端只读查看")
    } else {
        let message=match &table {
       Some(table)=>format!("向已配对的本机浏览器共享当前工程的流程、测试类型及数值表「{}」的现有 {} 行？浏览器只读。流程、测试类型或此表内的数值更新会同步；切换工程、替换表格或改变列结构及行数会停止共享。",table.display_name(),table.rows()),
       None=>"向已配对的本机浏览器共享当前工程的流程、测试类型，以及现有和以后提交的已识别公开科学数值表？浏览器只读，也会显示公开的流程、测试和表列名称；请确认这些名称可以共享。不会转发私有列、仪器原始命令、设置和凭据字段或其他工程。切换工程或断开配对即停止。".into(),
    };
        (message, "共享当前工程")
    };
    let prompt = paired_prompt.unwrap_or_else(|| crate::confirm::Prompt::new(title, message, "共享"));
    if !crate::confirm::ask(window, prompt).await? {
        return Ok(None);
    }
    if !observe(window, &state)
        .await
        .is_ok_and(|(d, s, _)| d == doc && s == scope)
    {
        return Err("当前项目已变更，未共享。".into());
    }
    if let Some(table) = &table {
        let raw = projection_read(
            window,
            &state,
            &doc,
            &scope,
            serde_json::json!({"kind":"header","artifactId":table.id()}),
            32 * 1024,
        )
        .await?;
        if !table.matches_header(&raw, None) {
            return Err("确认期间，归档表已更换或范围已变更，未共享。".into());
        }
    }
    let (grant, retired, approved_at) = {
        let mut s = state.lock().map_err(|_| "无法准备共享")?;
        let approved_at = Instant::now();
        let grant = s
            .owner
            .finish_consent(&mount, &ticket, pairing_current(), approved_at)
            .ok_or("项目或配对已变更。")?;
        let retired = s.viewer.install(grant, audience);
        (grant, retired, approved_at)
    };
    let viewer = Arc::new(NativeViewer {
        window: window.clone(),
        state,
        doc,
        scope,
        mount,
        grant,
        audience,
        table,
        busy: Default::default(),
    });
    rollback.0.take();
    Ok(Some((viewer, retired, approved_at)))
}

fn stop_exact(state: &Shared, grant: [u8; 24], audience: ViewerAudience) {
    if let Ok(mut s) = state.lock() {
        if s.viewer.matches(grant, audience) {
            s.viewer.clear();
            s.owner.revoke();
        }
    }
}

/// Holds an opaque Core read lease; no capability ID or grants go to the
/// renderer. A future transport owns this guard and cannot outlive it.
pub(crate) struct CompanionProjectView {
    lease: ProjectReadLease,
    state: Shared,
    grant: [u8; 24],
    audience: ViewerAudience,
    expiry: tokio::time::Instant,
}
impl CompanionProjectView {
    pub(crate) fn expiry(&self) -> tokio::time::Instant {
        self.expiry
    }
    pub(crate) fn lease(&self) -> &ProjectReadLease {
        &self.lease
    }
    pub(crate) fn stop(&self) {
        stop_exact(&self.state, self.grant, self.audience);
    }
}
impl Drop for CompanionProjectView {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Explicit internal entry point, currently without any UI/IPC caller. Only
/// a native exact loopback bind witness may reach the separate companion dialog.
pub(crate) async fn open_companion_view(
    app: &AppHandle,
    window: &WebviewWindow,
    address: tokio::sync::watch::Receiver<Option<std::net::SocketAddrV4>>,
) -> Result<Option<CompanionProjectView>, String> {
    let Some(mut witness) = LoopbackWitness::new(address) else {
        return Err("本机连接已变化。".into());
    };
    let Some((viewer, Some(mut retired), approved_at)) = open_native_view(
        app,
        window,
        || witness.current(),
        true,
        ViewerAudience::Companion,
        None,
    )
    .await?
    else {
        return Ok(None);
    };
    let state = viewer.state.clone();
    let grant = viewer.grant;
    let lease_address = witness.clone();
    let mut provider = viewer_provider(viewer.clone());
    let owner_live = provider.live;
    provider.live = Arc::new(move || lease_address.current() && owner_live());
    let expiry = tokio::time::Instant::from_std(approved_at + VIEW_LIFETIME);
    let attested_viewer = viewer.clone();
    let exact = Arc::new(move || {
        let native = attested_viewer.clone();
        Box::pin(async move {
            let matching =
                read_attested_scope(&native.window, &native.state, Duration::from_millis(350))
                    .await
                    .is_ok_and(|(doc, scope)| doc == native.doc && scope == native.scope);
            if !matching {
                native.invalidate();
            }
            matching && native.leased()
        }) as std::pin::Pin<Box<dyn std::future::Future<Output = bool> + Send>>
    });
    let guard = CompanionProjectView {
        lease: ProjectReadLease::from_native(provider, retired.clone()).with_attestation(exact),
        state,
        grant,
        audience: ViewerAudience::Companion,
        expiry,
    };
    if !witness.current() || !guard.lease().current() {
        guard.stop();
        return Err("本机连接或当前工程已变化。".into());
    }
    let weak = Arc::downgrade(&viewer);
    tauri::async_runtime::spawn(async move {
        let mut probe = tokio::time::interval(Duration::from_millis(750));
        probe.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {biased;
                _=retired.wait_for(|flag|*flag)=>return,
                _=witness.invalidated()=>break,
                _=tokio::time::sleep_until(expiry)=>break,
                _=probe.tick()=>{},
            }
            let Some(owner) = weak.upgrade() else { return };
            let current = tokio::select! {biased;
                _=retired.wait_for(|flag|*flag)=>return,
                _=witness.invalidated()=>false,
                _=tokio::time::sleep_until(expiry)=>false,
                found=read_attested_scope(&owner.window,&owner.state,Duration::from_millis(350))=>
                    found.is_ok_and(|(doc,scope)|doc==owner.doc && scope==owner.scope),
            };
            if !current || !owner.leased() {
                owner.invalidate();
                return;
            }
        }
        if let Some(owner) = weak.upgrade() {
            owner.invalidate();
        }
    });
    Ok(Some(guard))
}


// Separate native selected-peer project consent. Only a reserved exact private
// endpoint and a live local paired-card generation call this; no renderer
// supplies the prompt, peer fingerprint, authority flag, or project scope.
#[cfg(feature = "paired-peer")]
pub(crate) async fn open_paired_companion_view(
    app: &AppHandle,
    window: &WebviewWindow,
    current: Arc<dyn Fn() -> bool + Send + Sync>,
    prompt: crate::confirm::Prompt,
) -> Result<Option<CompanionProjectView>, String> {
    let keep = current.clone();
    let Some((viewer, Some(mut retired), approved_at)) = open_native_view(
        app, window, move || keep(), true, ViewerAudience::PairedCompanion, Some(prompt),
    ).await? else { return Ok(None) };
    let state=viewer.state.clone();
    let grant=viewer.grant;
    let mut provider=viewer_provider(viewer.clone());
    let owner_live=provider.live;
    let source=current.clone();
    provider.live=Arc::new(move || source() && owner_live());
    let expiry=tokio::time::Instant::from_std(approved_at + VIEW_LIFETIME);
    let exact_viewer=viewer.clone();
    let route=current.clone();
    let exact=Arc::new(move || {
        let native=exact_viewer.clone();
        let route=route.clone();
        Box::pin(async move {
            if !route() { native.invalidate(); return false }
            let matched=read_attested_scope(&native.window,&native.state,Duration::from_millis(350)).await
                .is_ok_and(|(doc,scope)| doc==native.doc && scope==native.scope);
            if !matched || !route() { native.invalidate(); return false }
            native.leased()
        }) as std::pin::Pin<Box<dyn std::future::Future<Output=bool> + Send>>
    });
    let guard=CompanionProjectView {
        lease:ProjectReadLease::from_native(provider,retired.clone()).with_attestation(exact),
        state,grant,audience:ViewerAudience::PairedCompanion,expiry
    };
    if !current() || !guard.lease().current() {
        guard.stop();
        return Err("配对或当前工程已变更。".into());
    }
    let weak=Arc::downgrade(&viewer);
    tauri::async_runtime::spawn(async move {
        let mut probe=tokio::time::interval(Duration::from_millis(500));
        probe.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {biased;
                _=retired.wait_for(|flag|*flag)=>return,
                _=tokio::time::sleep_until(expiry)=>break,
                _=probe.tick()=>{},
            }
            let Some(owner)=weak.upgrade() else { return };
            if !current() || !read_attested_scope(&owner.window,&owner.state,Duration::from_millis(350)).await
                 .is_ok_and(|(doc,scope)|doc==owner.doc && scope==owner.scope) || !current() || !owner.leased() {
                owner.invalidate();
                return;
            }
        }
        if let Some(owner)=weak.upgrade() { owner.invalidate(); }
    });
    Ok(Some(guard))
}

// Native parented dialog; no user-supplied scope, challenge, or grant. This
// exercises consent only and immediately discards any resulting approval.
// Do not retain grants or add a route until exact live Core scope is reobserved
// at every dispatch, completion, and release of bytes to the paired transport.
pub(crate) async fn prepare(
    app: &AppHandle,
    window: &WebviewWindow,
    pairing_current: impl Fn() -> bool + Send + Sync,
) -> Result<(), String> {
    if !selected() {
        return Err("当前项目共享未启用".into());
    }
    #[cfg(all(target_arch="x86_64",feature="official-hot-main"))]
    let _hot=crate::connectivity_hot_idle::hosted_admit(window,crate::connectivity_hot_idle::Operation::Other)?;
    let host = app.state::<NativeProjectOwner>();
    let _modal = host
        .inner()
        .1
        .try_lock()
        .map_err(|_| "已有当前项目授权窗口")?;
    let state = host.inner().0.clone();
    let (doc, scope, mount) = observe(window, &state).await?;
    let ticket = {
        let mut s = state.lock().map_err(|_| "无法准备共享")?;
        if !pairing_current() {
            return Err("局域网配对已变更".into());
        }

        s.viewer.clear();
        s.owner
            .begin_consent(&mount, Instant::now())
            .ok_or("无法准备共享")?
    };
    let _grant_cleanup = RehearsalGrant(Some(state.clone()));
    let message = if mirror_selected() {
        "是否试用当前项目的本机归档读取？仅在内存检查一张已提交的数字表，不会向浏览器发送数据，也不会保存授权。"
    } else {
        "是否试用当前项目的共享确认流程？这只验证确认流程，不会分享项目数据，也不会保存授权。"
    };
    let allowed = crate::confirm::ask(window, crate::confirm::Prompt::new("试用共享确认", message, "试用")).await?;
    let same = allowed
        && observe(window, &state)
            .await
            .is_ok_and(|(d, s, _)| d == doc && s == scope);
    let grant = {
        let mut s = state.lock().map_err(|_| "无法准备共享")?;
        s.owner
            .finish_consent(&mount, &ticket, same && pairing_current(), Instant::now())
    };
    let result = match grant {
        Some(grant) if mirror_selected() => tokio::time::timeout(
            Duration::from_secs(22),
            ingest_local(
                window,
                &state,
                &doc,
                &scope,
                &mount,
                grant,
                &pairing_current,
            ),
        )
        .await
        .unwrap_or_else(|_| Err("本地归档检查超时".into())),
        Some(_) => Ok(false),
        None if allowed => Err("当前项目或配对已变更，未完成确认".into()),
        None => Ok(false),
    };
    let s = state.lock().map_err(|_| "无法准备共享")?;
    if s.document.as_ref() != Some(&doc)
        || s.scope.as_ref().map(|(seen, _)| seen) != Some(&scope)
        || !pairing_current()
    {
        return Err("当前项目或配对已变更".into());
    }
    drop(s);
    if result? {
        crate::startup_trace::mark("native-committed-mirror-rehearsal-complete");
    }
    Ok(())
}

#[cfg(test)]
mod rehearsal_tests {
    use super::*;

    #[test]
    fn shipping_route_requires_compiled_capability_and_isolated_test_mode() {
        assert!(production_mode(true, false, false, false));
        assert!(!production_mode(false, false, false, false));
        assert!(!production_mode(false, true, false, true));
        assert!(!production_mode(true, true, false, false));
        assert!(production_mode(true, true, false, true));
        assert!(!production_mode(true, false, true, false));
        assert!(!production_mode(true, true, true, true));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn cancelling_rehearsal_rollback_revokes_native_grant() {
        let state = Shared::default();
        let now = Instant::now();
        let (mount, grant) = {
            let mut s = state.lock().unwrap();
            s.owner.started(7, true);
            let doc = s.owner.completed(7, true, true).unwrap();
            let mount = s.owner.observe_mount(&doc, "p", "a", 1).unwrap();
            let ticket = s.owner.begin_consent(&mount, now).unwrap();
            let grant = s.owner.finish_consent(&mount, &ticket, true, now).unwrap();
            (mount, grant)
        };
        let body = br#"{"projectId":"p","tables":[],"workflows":[]}"#;
        assert!(state
            .lock()
            .unwrap()
            .owner
            .catalog_from_owner(&mount, grant, body, now)
            .is_ok());
        let cleanup = RehearsalGrant(Some(state.clone()));
        let (entered, ready) = tokio::sync::oneshot::channel();
        let task = tokio::spawn(async move {
            let _cleanup = cleanup;
            entered.send(()).unwrap();
            std::future::pending::<()>().await;
        });
        ready.await.unwrap();
        task.abort();
        assert!(task.await.unwrap_err().is_cancelled());
        assert!(state
            .lock()
            .unwrap()
            .owner
            .catalog_from_owner(&mount, grant, body, now)
            .is_err());
    }
    #[tokio::test]
    async fn native_document_invalidation_sends_active_retirement_to_only_its_viewer() {
        let state = Shared::default();
        let grant = [3; 24];
        let mut retired = state
            .lock()
            .unwrap()
            .viewer
            .install(grant, ViewerAudience::Companion)
            .unwrap();
        invalidate_event(&state);
        assert!(*retired.wait_for(|v| *v).await.unwrap());
        state
            .lock()
            .unwrap()
            .viewer
            .install([4; 24], ViewerAudience::Browser);
        stop_exact(&state, grant, ViewerAudience::Companion);
        assert!(state
            .lock()
            .unwrap()
            .viewer
            .matches([4; 24], ViewerAudience::Browser));
    }
}
