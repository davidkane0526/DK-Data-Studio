use crate::{
    activity_session::{CloseAction, FinalSnapshot, OpenRequest, Session, LABEL_PREFIX, PAGE},
    local_main,
    window_catalog::WindowCatalog,
};
use serde_json::{json, Value};
use std::{collections::BTreeMap,sync::{Mutex, MutexGuard, atomic::{AtomicBool, Ordering}}, time::Instant};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window};
use tauri::webview::NewWindowResponse;

#[derive(Default)]
pub struct ActivityWindows(Mutex<BTreeMap<String, Session>>,Mutex<Option<String>>,Mutex<Option<(String,String,Value)>>);

// Keep WebView2 processes and pending snapshots bounded in this preview.
const MAX_WINDOWS: usize = 8;

impl ActivityWindows {
    #[cfg(all(windows, target_arch="x86_64", feature="preview-updater"))]
    pub fn with_update_idle<T>(&self, f: impl FnOnce()->Result<T,String>) -> Result<T,String> {
        let _guard = self.0.try_lock().map_err(|_|"独立窗口正在处理任务。".to_owned())?;
        if !_guard.is_empty() { return Err("请先关闭独立窗口。".into()); }
        f()
    }

    // Lock order matches activity_window_open (window registry -> plugin store).
    // Pending and closing windows count as owners too.
    pub fn with_plugin_hot_idle<T>(&self,id:&str,f:impl FnOnce()->Result<T,String>)->Result<T,String>{
        let guard=self.0.try_lock().map_err(|_|"独立窗口正在处理任务。".to_owned())?;
        if guard.values().any(|owner|owner.owns_plugin(id)) {return Err("此插件仍有独立窗口。".into());}
        f()
    }

    fn lock(&self) -> Result<MutexGuard<'_, BTreeMap<String, Session>>, String> {
        self.0.lock().map_err(|_| "Dedicated window state is unavailable".into())
    }

    pub fn script(&self,label:&str,path:&str)->Option<String>{
        let sessions=self.lock().ok()?;
        sessions.get(label)?.script(path)
    }

    pub fn reserve_main_quit(&self,arm:impl FnOnce()->bool)->bool{
        self.lock().ok().is_some_and(|slot|slot.is_empty()&&arm())
    }

    pub fn busy(&self) -> bool {
        self.lock().map(|guard| !guard.is_empty()).unwrap_or(true)
    }

    fn hot_main_scope(&self)->Result<String,String>{
        let mut doc=self.1.lock().map_err(|_|"TOP owner document unavailable")?;
        if doc.is_none(){*doc=Some(crate::activity_hot_owner::token()?);}
        Ok(doc.as_ref().expect("created document").clone())
    }
    fn hot_main<T>(&self,token:&str,f:impl FnOnce()->Result<T,String>)->Result<T,String>{
        let doc=self.1.lock().map_err(|_|"TOP owner document unavailable")?;
        if doc.as_deref()!=Some(token){return Err("TOP main document generation retired".into());}
        f()
    }
    pub fn invalidate_hot_main(&self)->Vec<String>{
        let mut destroy=Vec::new();
        if let Ok(mut doc)=self.1.lock(){
            *doc=None;
            if let Ok(mut slots)=self.lock(){
                let candidates=slots.values().filter_map(|session|session.candidate_trial().filter(|t|t.staged())
                    .map(|t|(t.descriptor.previous_owner.session_id.clone(),t.descriptor.ticket.clone()))).collect::<Vec<_>>();
                for (old,ticket) in candidates{if let Some(s)=slots.get_mut(&old){s.clear_candidate_reservation(&ticket);}}
                for (label,session) in slots.iter_mut(){
                    if let Some(trial)=session.candidate_trial_mut(){if trial.staged(){if trial.product{destroy.push(label.clone());}trial.phase=crate::activity_hot_candidate::Phase::Failed;}}
                    session.hot_orphan();
                }
            }
        }
        destroy
    }
    pub fn forget(&self, label: &str) -> Option<(String,crate::activity_hot_owner::Owner)> {
        let mut slot=self.lock().ok()?;
        let removed=slot.remove(label)?;
        let trial=removed.candidate_trial().filter(|t|t.product)?;
        let owner=trial.descriptor.previous_owner.clone();let ticket=trial.descriptor.ticket.clone();
        if !trial.staged(){
            // A normally closed, already published candidate remains a
            // positive exact terminal receipt for a lost main IPC response.
            if let Ok(mut terminal)=self.2.lock(){*terminal=Some((label.to_owned(),ticket,trial.status()));}
            return None;
        }
        if let Some(old)=slot.get_mut(&owner.session_id){old.clear_candidate_reservation(&ticket);}
        let mut status=trial.status();status["state"]=json!("discarded");
        if let Ok(mut terminal)=self.2.lock(){*terminal=Some((label.to_owned(),ticket.clone(),status));}
        Some((ticket,owner))
    }
}

fn token() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn local_child_url(url: &tauri::Url) -> bool {
    matches!((url.scheme(), url.host_str()), ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")))
        && url.path().strip_prefix('/') == Some(PAGE)
        && url.query().is_none()
}

fn local_child(window: &WebviewWindow) -> Result<(), String> {
    if !window.label().starts_with(LABEL_PREFIX)
        || !window.url().ok().as_ref().is_some_and(local_child_url)
    {
        return Err("Invalid local dedicated window".into());
    }
    Ok(())
}

pub fn validate_tcp_child(window:&WebviewWindow)->Result<(),String>{
    local_child(window)?;
    let windows=window.state::<ActivityWindows>();let mut slot=windows.lock()?;
    if !child_session(window.label(),&mut slot)?.native_io_allowed(){return Err("TOP staged or retired owner has no TCP rights".into());}
    Ok(())
}

pub fn validate_owned_child(window:&WebviewWindow)->Result<(),String>{
    local_child(window)?;
    let windows=window.state::<ActivityWindows>();
    let mut slot=windows.lock()?;
    child_session(window.label(),&mut slot).map(|_|())
}

pub(crate) fn validate_manual_io_child(window:&WebviewWindow, foreground:bool, signed_only:bool)->Result<(),String>{
    local_child(window)?;
    let url=window.url().map_err(|_|"Invalid dedicated window document")?;
    if url.port().is_some()||!url.username().is_empty()||url.password().is_some()||url.fragment().is_some() {
        return Err("Invalid dedicated window document".into());
    }
    if foreground && !exact_checkpoint_foreground(window){
        return Err("请在当前独立窗口执行导出或复制。".into());
    }
    let windows=window.state::<ActivityWindows>();
    let mut slot=windows.lock()?;
    if !child_session(window.label(),&mut slot)?.manual_io_ready(signed_only){
        return Err((if signed_only{"该独立窗口尚未支持受信原生复制。"}else{"独立窗口尚未就绪。"}).into());
    }
    Ok(())
}

fn child_session<'a>(label: &str, slot: &'a mut BTreeMap<String, Session>) -> Result<&'a mut Session, String> {
    slot.get_mut(label)
        .ok_or_else(|| "Unknown or stale native dedicated window".into())
}

#[cfg(feature="top-ci")]
pub fn fixture_device_owner(window:&WebviewWindow)->Result<String,String>{
    local_child(window)?;
    let windows=window.state::<ActivityWindows>();
    let mut slot=windows.lock()?;
    child_session(window.label(),&mut slot)?.fixture_device_owner().map(str::to_owned)
        .ok_or_else(||"not the active simulator workspace".into())
}

// Fixed hosted-only Pulse product witness; no paths, content or identities.
fn pulse_owner_trace(stage:&str){
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    crate::signed_bundled_tool::pulse_product_trace(stage);
    #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
    let _=stage;
}

#[tauri::command]
pub async fn activity_window_open(
    app: AppHandle, window: WebviewWindow, request: OpenRequest,
    catalog: State<'_, WindowCatalog>, windows: State<'_, ActivityWindows>,
    installed: State<'_, crate::plugin_install::InstalledPlugins>,
) -> Result<Value, String> {
    local_main(&window)?;
    if !cfg!(feature = "experimental-top") {
        return Err("Native TOP windows are not enabled in this build".into());
    }
    let automatic_pulse=request.automatic_pulse().cloned();
    let automatic_external=request.automatic_external().cloned();
    if automatic_pulse.is_some()&&automatic_external.is_some(){return Err("Ambiguous automatic owner request".into());}
    let automatic=automatic_pulse.is_some()||automatic_external.is_some();
    let (label,spec) = {
        let mut slot = windows.lock()?;
        if window.state::<crate::close_ipc::PendingWindowClose>().quit_authorized(){
            return Err("主窗口正在退出，不能打开新的独立窗口。".into());
        }
        if let Some(owner)=automatic_pulse.as_ref(){
            pulse_owner_trace("automatic-owner-open-request");
            #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
            if request.activity_id()!="pulse-sampler-tool"||!app.state::<crate::signed_bundled_tool::Authority>().product_available()||
                !app.state::<crate::signed_bundled_tool::Authority>().approved_candidate(&owner.version,&owner.package_digest)?{
                pulse_owner_trace("automatic-owner-refused");
                return Err("Automatic Pulse owner requires exact approved update".into());
            }
            #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
            {let _=owner;return Err("Automatic Pulse owner unsupported".into());}
        }
        if let Some(owner)=automatic_external.as_ref(){
            #[cfg(windows)]
            if !installed.approved_route_candidate(&crate::plugin_stage_ipc::installed_dir(&app)?,&candidate_builtins(),
                &owner.plugin_id,request.activity_id(),&owner.version,&owner.package_digest)?{
                return Err("Automatic ordinary owner requires exact approved cooperative ZIP".into());
            }
            #[cfg(not(windows))]
            {let _=owner;return Err("Automatic ordinary owner unsupported on this platform".into());}
        }
        if let Some(session) = slot.values_mut().find(|session| session.corresponds_to(&request)) {
            let promote=!automatic&&(session.automatic_pulse().is_some()||session.automatic_external().is_some());
            // A person requesting the existing transient tool during its
            // cooperative lease keeps the final window, even if the old
            // renderer cannot be focused until the update settles.
            if promote{session.set_automatic_pulse(None);session.set_automatic_external(None);}
            if !session.can_reopen() {
                return Err("该独立窗口正在关闭或启动失败，请先关闭后再打开。".into());
            }
            let label = session.label.clone();
            drop(slot);
            if let Some(child) = app.get_webview_window(&label) {
                if promote{let _=child.show();}
                if !automatic&&child.is_visible().unwrap_or(false) {
                    let _ = child.unminimize();
                    let _ = child.set_focus();
                }
            }
            return Ok(json!({"label":label,"reused":true}));
        }
        let automatic_id=automatic_pulse.as_ref().map(|_|"com.dkds.tools.pulse-sampler")
            .or_else(||automatic_external.as_ref().map(|r|r.plugin_id.as_str()));
        if automatic_id.is_some_and(|id|slot.values().any(|session|session.owns_plugin(id))){
            return Err("Plugin already has an independent owner".into());
        }
        if slot.len() >= MAX_WINDOWS {
            return Err(format!("最多可同时打开 {MAX_WINDOWS} 个独立窗口，请先关闭一个。"));
        }
        let label = format!("{LABEL_PREFIX}{}", token()?);
        if slot.contains_key(&label) {
            return Err("无法分配独立窗口标识，请重试。".into());
        }
        let (spec, external)=if let Some(builtin)=catalog.spec(request.activity_id()){
            // The native grant uses the same in-process verified revision as
            // main. An incompatible signed contract never falls back to old code.
            let official=if builtin["pluginId"]=="com.dkts.keithley-4200"{
                let grant=format!("{}{}",token()?,&token()?[..16]);
                crate::official_dkts_plugin::activity(&app,builtin,grant)?
            }else if builtin["pluginId"]=="com.dkds.tools.pulse-sampler"{
                #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
                {let grant=format!("{}{}",token()?,&token()?[..16]);
                    app.state::<crate::signed_bundled_tool::Authority>().selected_activity(builtin,grant)?}
                #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
                {None}
            }else{None};
            if let Some(official)=official{(official.spec.clone(),Some(official))}
            else{(builtin.clone(),None)}
        } else {
            let grant=format!("{}{}",token()?,&token()?[..16]);
            let scope=installed.external_activity(request.activity_id(),grant)
                .ok_or("Activity has no supported, unambiguous installed TOP window")?;
            (scope.spec.clone(),Some(scope))
        };
        let session=Session::new_with_external(label.clone(),request,spec.clone(),external)?;
        slot.insert(label.clone(), session);
        if automatic_pulse.is_some(){pulse_owner_trace("automatic-owner-allocated");}
        (label,spec)
    };
    let dimension = |key: &str| spec[key].as_u64().unwrap_or(0) as f64;
    let first_navigation = AtomicBool::new(true);
    let (builder,theme_revision)=crate::appearance_ipc::configure_child(&app,
        WebviewWindowBuilder::new(&app, label.clone(), WebviewUrl::App(PAGE.into())));
    let result = builder
        .title(format!("DK Data Studio · {}", spec["title"].as_str().unwrap_or("插件")))
        .inner_size(dimension("width"), dimension("height"))
        .min_inner_size(dimension("minWidth"), dimension("minHeight"))
        .visible(!automatic).focused(!automatic)
        .decorations(false)
        .center()
        .disable_drag_drop_handler()
        .on_navigation(move |url| local_child_url(url) && first_navigation.swap(false, Ordering::AcqRel))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build();
    match result {
        Ok(child) => {if automatic_pulse.is_some(){pulse_owner_trace("automatic-owner-built");}crate::appearance_ipc::reconcile_child(&child,theme_revision)},
        Err(error) => {
            if automatic_pulse.is_some(){pulse_owner_trace("automatic-owner-build-failed");}
            let _=windows.forget(&label);
            return Err(error.to_string());
        }
    }
    if let Some(child)=app.get_webview_window(&label) { crate::interface_layout_ipc::configure_child(&child).await; }
    Ok(json!({"label":label,"reused":false}))
}

// First native owner transport: hosted synthetic TOP only. No candidate
// loader, stop, close, or project write is exposed by these commands.
#[tauri::command]
pub fn activity_hot_main_scope(window:WebviewWindow,windows:State<'_,ActivityWindows>)->Result<String,String>{
    local_main(&window)?;
    let registered=windows.lock()?.values().any(|s|s.hot_owner_identity().is_some());
    if !registered{return Err("TOP hot owner transport not enabled".into());}
    windows.hot_main_scope()
}
#[tauri::command]
pub fn activity_hot_current(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,label:String,document_token:String)
    ->Result<Option<Value>,String>{
    local_main(&window)?;
    windows.hot_main(&document_token,||{
        let child=app.get_webview_window(&label).ok_or("TOP not current")?;
        local_child(&child)?;
        let mut slot=windows.lock()?;
        Ok(child_session(child.label(),&mut slot)?.hot_scope())
    })
}
#[tauri::command]
pub fn activity_hot_request(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,label:String,document_token:String,
    owner:crate::activity_hot_owner::Owner,operation:crate::activity_hot_owner::Operation,args:Value,request_id:String)->Result<String,String>{
    local_main(&window)?;
    windows.hot_main(&document_token,||{
        let child=app.get_webview_window(&label).ok_or("TOP not current")?;
        local_child(&child)?;
        let mut slot=windows.lock()?;
        child_session(child.label(),&mut slot)?.hot_request(&owner,operation,args,&request_id)
    })
}
#[tauri::command]
pub fn activity_hot_result(window:WebviewWindow,windows:State<'_,ActivityWindows>,label:String,document_token:String,ticket:String)
    ->Result<Option<Value>,String>{
    local_main(&window)?;
    windows.hot_main(&document_token,||{
        let mut slot=windows.lock()?;
        child_session(&label,&mut slot)?.hot_result(&ticket)
    })
}
#[tauri::command]
pub fn activity_hot_take(window:WebviewWindow,windows:State<'_,ActivityWindows>)->Result<Value,String>{
    local_child(&window)?;
    let mut slot=windows.lock()?;
    let session=child_session(window.label(),&mut slot)?;
    Ok(json!({"scope":session.hot_scope(),"job":session.hot_take()}))
}
#[tauri::command]
pub fn activity_hot_reply(window:WebviewWindow,windows:State<'_,ActivityWindows>,owner:crate::activity_hot_owner::Owner,ticket:String,value:Value)
    ->Result<(),String>{
    local_child(&window)?;
    let mut slot=windows.lock()?;
    child_session(window.label(),&mut slot)?.hot_reply(&owner,&ticket,value)
}

// The first versioned handoff is intentionally synthetic hosted CI only.
// It is never enabled for a real DKTS activity or a user's profile.
fn candidate_fixture_enabled()->bool{
    cfg!(all(windows,feature="top-ci"))&&std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&
        std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")&&
        matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("native-top-hot-candidate-proof"|"native-top-hot-registry-proof"))
}
fn candidate_registry_fixture()->bool{
    candidate_fixture_enabled()&&std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-top-hot-registry-proof")
}
#[cfg(windows)]
fn candidate_builtins()->std::collections::BTreeSet<String>{
    include_str!(concat!(env!("OUT_DIR"),"/tauri-builtin-plugin-ids.txt")).lines().map(str::to_owned).collect()
}
#[tauri::command]
pub async fn activity_hot_candidate_stage(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,
    installed:State<'_,crate::plugin_install::InstalledPlugins>,label:String,document_token:String,owner:crate::activity_hot_owner::Owner,
    checkpoint_receipt:String,artifact_revision:u64,workspace:Option<crate::activity_hot_candidate::WorkspaceWitness>,
    pending_version:Option<String>,pending_digest:Option<String>)->Result<Value,String>{
    local_main(&window)?;
    #[cfg(windows)]
    {
        use crate::activity_hot_candidate::{Descriptor,Trial};
        let product=owner.plugin_id!="org.dkds.fixture.nativetop";
        if owner.plugin_id=="com.dkds.tools.pulse-sampler"{pulse_owner_trace("candidate-stage-request");}
        if owner.session_id!=label||(!product&&!candidate_fixture_enabled())||
            (product&&!cfg!(feature="experimental-top")){return Err("Native TOP candidate scope invalid".into());}
        if product&&(!pending_version.as_ref().is_some_and(|v|semver::Version::parse(v).is_ok())||
            !pending_digest.as_ref().is_some_and(|v|v.len()==64&&v.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)))){
            return Err("Exact approved TOP ZIP identity missing".into());
        }
        if let Some(existing)=windows.hot_main(&document_token,||{
            let slot=windows.lock()?;
            let existing=slot.values().filter_map(Session::candidate_trial).find(|trial|trial.staged()&&
                trial.descriptor.previous_owner==owner&&trial.descriptor.checkpoint["receipt"].as_str()==Some(checkpoint_receipt.as_str())&&
                trial.descriptor.checkpoint["artifactRevision"].as_u64()==Some(artifact_revision));
            if let Some(trial)=existing{
                let old=slot.get(&label).ok_or("Old TOP owner missing")?;
                if product {
                    if trial.descriptor.pending["version"].as_str()!=pending_version.as_deref()||
                        trial.descriptor.pending["packageDigest"].as_str()!=pending_digest.as_deref(){return Err("Exact approved TOP ZIP changed".into());}
                    old.live_hot_workspace(&trial.descriptor.checkpoint,workspace.as_ref().ok_or("Live TOP workspace unavailable")?)?;
                }else if candidate_registry_fixture(){
                    old.fixture_validate_workspace(&trial.descriptor.checkpoint,workspace.as_ref().ok_or("Fixture authoritative workspace missing")?)?;
                }
                let mut status=trial.status();if slot.values().any(|s|s.signed_bundled_candidate()&&s.candidate_trial().is_some_and(|t|t.descriptor.ticket==trial.descriptor.ticket)){status["signedBundledFactory"]=json!(true);}
                return Ok(Some(status));
            }
            Ok(None)
        })?{return Ok(existing);}
        let mut profile=[0_u8;16];getrandom::fill(&mut profile).map_err(|_|"Candidate profile ID unavailable")?;
        let root=crate::plugin_stage_ipc::installed_dir(&app)?;
        let builtins=candidate_builtins();
        let (new_label,ticket,spec,status)=windows.hot_main(&document_token,||{
            let mut slot=windows.lock()?;
            if slot.len()>=MAX_WINDOWS{return Err("TOP candidate capacity reached".into());}
            if slot.iter().any(|(key,session)|key!=&label&&session.owns_plugin(&owner.plugin_id)){return Err("Another TOP owner has this plugin open".into());}
            let old=child_session(&label,&mut slot)?;
            if old.hot_owner_identity().as_ref()!=Some(&owner){return Err("Old TOP owner changed".into());}
            let checkpoint=old.hot_checkpoint(&checkpoint_receipt,artifact_revision).ok_or("Exact old checkpoint unavailable")?;
            let request=if product{old.live_candidate_request(&checkpoint,workspace.as_ref().ok_or("Live TOP workspace unavailable")?)?}
                else{old.fixture_candidate_request(&checkpoint,workspace.as_ref())?};
            let new_label=format!("{LABEL_PREFIX}{}",token()?);
            let grant=format!("{}{}",token()?,&token()?[..16]);
            if owner.plugin_id=="com.dkds.tools.pulse-sampler" {
                #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
                {
                    let stage=app.state::<crate::signed_bundled_tool::Authority>().pending(
                        pending_version.as_deref().ok_or("Missing signed version")?,pending_digest.as_deref().ok_or("Missing signed digest")?)?;
                    let mut main_owner=owner.clone();main_owner.session_id="main".into();main_owner.document_generation=document_token.clone();
                    let candidate=old.signed_bundled_staged_candidate(new_label.clone(),&stage,grant,&checkpoint_receipt,artifact_revision,
                        workspace.as_ref().ok_or("Live signed TOP workspace unavailable")?)?;
                    let ticket=stage.ticket().to_owned();
                    let spec=stage.verified().baseline().clone();
                    let mut status=candidate.candidate_trial().expect("verified candidate").status();status["signedBundledFactory"]=json!(true);
                    app.state::<crate::signed_bundled_main_factory::Host>().reserve(&stage,&main_owner,&document_token)?;
                    old.reserve_candidate(&ticket);slot.insert(new_label.clone(),candidate);
                    pulse_owner_trace("candidate-reserved");
                    return Ok((new_label,ticket,spec,status));
                }
                #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
                {return Err("Independent signed bundled channel unavailable".into());}
            }
            let (ticket,digest,external)=if product{
                installed.begin_approved_top_trial(&root,&builtins,&owner,pending_version.as_deref().ok_or("Missing approved version")?,pending_digest.as_deref().ok_or("Missing approved digest")?,grant)?
            }else{
                #[cfg(feature="top-ci")]
                {
                    use base64::{engine::general_purpose::STANDARD,Engine};
                    let bytes=STANDARD.decode(include_str!("../../tests/fixtures/tauri-format2-hot-candidate-sample.b64").trim()).map_err(|_|"fixture ZIP encoding")?;
                    let next=crate::plugin_stage::verify(bytes,&builtins)?;
                    if next.summary().sha256!="d4cad5c4b1d2299e786b49c6bf5c43e7e4eba496966638bca3e1fbb239f414b9"{return Err("Fixture ZIP digest mismatch".into());}
                    installed.top_fixture_begin(&root,&builtins,next,&owner,grant)?
                }
                #[cfg(not(feature="top-ci"))]
                {return Err("Native candidate fixture disabled".into());}
            };
            let spec=external.spec.clone();
            let result=(||->Result<(Session,Value),String>{
                let mut candidate=Session::new(new_label.clone(),request,spec.clone())?;
                let candidate_owner=candidate.hot_owner_identity().ok_or("Candidate native identity unavailable")?;
                candidate.attach_external(Some(external));
                let descriptor=Descriptor{ticket:ticket.clone(),owner:candidate_owner,previous_owner:owner.clone(),
                    pending:json!({"version":spec["version"],"packageDigest":digest}),checkpoint};
                let mut trial=if product{Trial::new_product(descriptor)?}else{Trial::new(descriptor)?};
                trial.bind_manifest(spec["packageManifest"].clone())?;
                let status=trial.status();candidate.attach_candidate(trial)?;Ok((candidate,status))
            })();
            match result{
                Ok((candidate,status))=>{
                    old.reserve_candidate(&ticket);slot.insert(new_label.clone(),candidate);Ok((new_label,ticket,spec,status))
                },
                // No renderer has been created yet. Retain the user's exact
                // approved ZIP for normal restart on a product preflight refusal.
                Err(error)=>{installed.finish_approved_top_trial(&root,&builtins,&ticket,&owner,false,product)?;Err(if product{format!("TOP_DEFER_RESTART: {error}")}else{error})}
            }
        })?;
        let data_dir=root.join(format!("candidate-webview-{new_label}"));
        let dimension=|key:&str|spec[key].as_u64().unwrap_or(0) as f64;
        let first_navigation=AtomicBool::new(true);
        let (builder,theme_revision)=crate::appearance_ipc::configure_child(&app,
            WebviewWindowBuilder::new(&app,new_label.clone(),WebviewUrl::App(PAGE.into())));
        let result=builder.title("DKDS isolated candidate").inner_size(dimension("width"),dimension("height"))
            .min_inner_size(dimension("minWidth"),dimension("minHeight")).visible(false).focused(false)
            .decorations(false).disable_drag_drop_handler().profile_identifier(profile).data_directory(data_dir).incognito(true)
            .on_navigation(move|url|local_child_url(url)&&first_navigation.swap(false,Ordering::AcqRel))
            .on_new_window(|_,_|NewWindowResponse::Deny).build();
        match result{
            Ok(child)=>{
                if status["signedBundledFactory"]==true{pulse_owner_trace("candidate-built");}
                crate::appearance_ipc::reconcile_child(&child,theme_revision);
                if product{
                    // The normal native builder created this exact hidden
                    // isolated profile. Candidate native/data rights remain
                    // denied by Session until publication.
                    let marked=windows.hot_main(&document_token,||{
                        let mut slot=windows.lock()?;
                        let trial=slot.get_mut(&new_label).and_then(Session::candidate_trial_mut).filter(|t|t.descriptor.ticket==ticket&&t.product).ok_or("Candidate native owner retired")?;
                        trial.isolation_proven=true;let mut value=trial.status();if status["signedBundledFactory"]==true{value["signedBundledFactory"]=json!(true);}Ok(value)
                    });
                    if marked.is_err(){let _=child.destroy();}
                    return marked;
                }
            },
            Err(error)=>{
                if status["signedBundledFactory"]==true{pulse_owner_trace("candidate-build-failed");}
                windows.hot_main(&document_token,||{
                    let mut slot=windows.lock()?;slot.remove(&new_label);
                    if let Some(old)=slot.get_mut(&label){old.clear_candidate_reservation(&ticket);}
                    if status["signedBundledFactory"]==true{app.state::<crate::signed_bundled_main_factory::Host>().finish(&ticket,&document_token);Ok(())}else{installed.finish_approved_top_trial(&root,&builtins,&ticket,&owner,false,false)}
                })?;
                return Err(error.to_string());
            }
        }
        Ok(status)
    }
    #[cfg(not(windows))]
    {let _=(app,windows,installed,label,document_token,owner,checkpoint_receipt,artifact_revision,workspace,pending_version,pending_digest);Err("Native TOP candidate unsupported".into())}
}
#[tauri::command]
pub fn activity_hot_candidate_ready(window:WebviewWindow,windows:State<'_,ActivityWindows>,
    receipt:crate::activity_hot_candidate::Ready)->Result<bool,String>{
    local_child(&window)?;
    let mut slot=windows.lock()?;
    let session=child_session(window.label(),&mut slot)?;
    if session.candidate_trial().is_none_or(|t|!t.product&&!candidate_fixture_enabled()){return Err("Native candidate disabled".into());}
    let signed=session.signed_bundled_candidate();
    let result=session.accept_candidate_ready(receipt);
    if signed{pulse_owner_trace(if result.as_ref().is_ok_and(|v|*v){"candidate-ready"}else{"candidate-ready-refused"});}
    result
}
#[tauri::command]
pub fn activity_hot_candidate_probe(window:WebviewWindow,windows:State<'_,ActivityWindows>,ticket:String,
    owner:crate::activity_hot_owner::Owner,isolated:bool,tcp_denied:bool)->Result<bool,String>{
    local_child(&window)?;
    if !candidate_fixture_enabled()||!isolated||!tcp_denied{return Err("Candidate fixture isolation proof rejected".into());}
    let mut slot=windows.lock()?;
    let trial=child_session(window.label(),&mut slot)?.candidate_trial_mut().ok_or("Not a candidate")?;
    if trial.product||trial.descriptor.ticket!=ticket||trial.descriptor.owner!=owner||!trial.staged(){return Err("Candidate fixture probe stale".into());}
    trial.isolation_proven=true;Ok(true)
}
#[tauri::command]
pub fn activity_hot_candidate_take(window:WebviewWindow,windows:State<'_,ActivityWindows>)->Result<Value,String>{
    local_child(&window)?;
    let mut slot=windows.lock()?;
    let session=child_session(window.label(),&mut slot)?;
    let trial=session.candidate_trial().ok_or("Not a candidate")?;
    if !trial.product&&!candidate_fixture_enabled(){return Err("Native candidate disabled".into());}
    Ok(json!({"status":trial.status(),"job":trial.command(),"observationEligible":session.signed_bundled_candidate()&&session.observation_identity().is_some()}))
}
#[tauri::command]
pub fn activity_hot_candidate_status(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,label:String,
    document_token:String,ticket:String)->Result<Value,String>{
    local_main(&window)?;
    windows.hot_main(&document_token,||{
        let mut slot=windows.lock()?;
        let signed_bundled=slot.get(&label).is_some_and(Session::signed_bundled_candidate);
        let mut status=if let Some(trial)=slot.get_mut(&label).and_then(Session::candidate_trial_mut).filter(|t|t.descriptor.ticket==ticket){
            trial.status()
        }else{
            let terminal=windows.2.lock().map_err(|_|"Candidate terminal unavailable")?;
            if let Some((_,_,status))=terminal.as_ref().filter(|(l,t,_)|l==&label&&t==&ticket){status.clone()}
            else{return Err("Native candidate ticket stale".into());}
        };
        if signed_bundled{status["signedBundledFactory"]=json!(true);}
        #[cfg(all(windows,feature="top-ci"))]
        if status["owner"]["pluginId"]=="org.dkds.fixture.nativetop" {
            let root=crate::plugin_stage_ipc::installed_dir(&app)?;
            let selected=crate::plugin_revision::read(&root.join("plugin-installed").join("org.dkds.fixture.nativetop"),
                "org.dkds.fixture.nativetop",&candidate_builtins())?.ok_or("Fixture selector unavailable")?;
            status["selectorDigest"]=json!(selected.summary().sha256);
            status["selectorVersion"]=json!(selected.summary().version);
        }
        let _=&app;
        Ok(status)
    })
}
#[derive(serde::Deserialize)]
#[serde(tag="operation",rename_all="camelCase",deny_unknown_fields)]
pub enum SignedBundledStartupRequest{List,Check,Install{version:String,sha256:String},Approved{version:String,sha256:String},Restart{version:String,sha256:String},CloseTransient{label:String,version:String,sha256:String},Settle{version:String,digest:String,#[serde(rename="scriptBase")]script_base:String,keep:bool}}
#[tauri::command]
pub async fn activity_signed_bundled_startup(app:AppHandle,window:WebviewWindow,request:SignedBundledStartupRequest)->Result<Value,String>{
    local_main(&window)?;
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    {let authority=app.state::<crate::signed_bundled_tool::Authority>();match request{
        SignedBundledStartupRequest::List=>{
            let mut value=authority.startup_list()?;
            value["productAvailable"]=json!(authority.product_available());Ok(value)
        },
        SignedBundledStartupRequest::Check=>crate::signed_bundled_tool::product_update(app.clone(),window,None).await,
        SignedBundledStartupRequest::Approved{version,sha256}=>Ok(json!(authority.product_available()&&authority.approved_candidate(&version,&sha256)?)),
        SignedBundledStartupRequest::CloseTransient{label,version,sha256}=>{
            if !authority.product_available(){return Ok(json!(false));}
            let windows=app.state::<ActivityWindows>();
            let action={let mut slot=windows.lock()?;
                let Some(session)=slot.get_mut(&label).filter(|s|s.close_automatic_pulse(&version,&sha256))else{return Ok(json!(false));};
                session.set_automatic_pulse(None);session.close(Instant::now())
            };
            if let Some(child)=app.get_webview_window(&label){apply_close_action(child,Ok(action));}
            Ok(json!(true))
        },
        SignedBundledStartupRequest::Restart{version,sha256}=>{
            if !authority.product_available()||!authority.approved_candidate(&version,&sha256)?{return Ok(json!(false));}
            // Do not close other workspaces or bypass the normal project
            // save/close guard. Selection is untouched until actual Exit.
            Ok(json!(crate::close_ipc::request_renderer(&window,crate::close_guard::CloseIntent::SignedPulseRestart{version,digest:sha256}).is_ok()))
        },
        SignedBundledStartupRequest::Install{version,sha256}=>crate::signed_bundled_tool::product_update(app.clone(),window,Some((version,sha256))).await,
        SignedBundledStartupRequest::Settle{version,digest,script_base,keep}=>authority.startup_settle(&version,&digest,&script_base,keep)
    }}
    #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
    {let _=app;match request{SignedBundledStartupRequest::List=>Ok(json!({"packages":[],"trialIds":[]})),_=>Err("Signed bundled startup unavailable".into())}}
}

// Retire only the exact ordinary transient we created for an approved ZIP.
// An ordinary explicit open clears the marker; existing user windows never
// qualify. Even an unready/failed transient uses the standard close action.
#[tauri::command]
pub async fn activity_hot_close_transient(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,
    label:String,plugin_id:String,version:String,sha256:String)->Result<bool,String>{
    local_main(&window)?;
    let action={let mut slot=windows.lock()?;
        let Some(session)=slot.get_mut(&label).filter(|s|s.close_automatic_external(&plugin_id,&version,&sha256))else{return Ok(false)};
        session.set_automatic_external(None);session.close(Instant::now())
    };
    if let Some(child)=app.get_webview_window(&label){apply_close_action(child,Ok(action));}
    Ok(true)
}

// Read-only metadata for an already reserved exact signed main factory.
// No IPC can construct a signed grant; the separate native selector owns it.
#[tauri::command]
pub fn activity_signed_bundled_main_package(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,label:String,document_token:String,ticket:String)->Result<Value,String>{
    local_main(&window)?;
    windows.hot_main(&document_token,||{
        let slot=windows.lock()?;
        let session=slot.get(&label).filter(|s|s.signed_bundled_candidate()).ok_or("Signed bundled candidate unavailable")?;
        let trial=session.candidate_trial().filter(|t|t.descriptor.ticket==ticket&&t.phase==crate::activity_hot_candidate::Phase::Ready&&t.isolation_proven)
            .ok_or("Signed bundled candidate not ready")?;
        let grant=app.state::<crate::signed_bundled_main_factory::Host>().read(&ticket,&document_token).ok_or("Signed bundled main grant unavailable")?;
        if grant["packageDigest"]!=trial.descriptor.pending["packageDigest"]||grant["mainOwner"]["version"]!=trial.descriptor.pending["version"]{
            return Err("Signed bundled main grant changed".into());
        }
        Ok(grant)
    })
}
#[tauri::command]
pub fn activity_signed_bundled_main_ack(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,label:String,document_token:String,ticket:String,
    owner:crate::activity_hot_owner::Owner,checkpoint_receipt:String)->Result<bool,String>{
    local_main(&window)?;
    windows.hot_main(&document_token,||{
        let slot=windows.lock()?;
        let session=slot.get(&label).filter(|s|s.signed_bundled_candidate()).ok_or("Signed bundled candidate unavailable")?;
        let _trial=session.candidate_trial().filter(|t|t.descriptor.ticket==ticket&&t.phase==crate::activity_hot_candidate::Phase::Ready&&t.isolation_proven)
            .ok_or("Signed bundled candidate not ready")?;
        Ok(app.state::<crate::signed_bundled_main_factory::Host>().acknowledge(&ticket,&document_token,&owner,&checkpoint_receipt))
    })
}
#[tauri::command]
pub fn activity_hot_candidate_commit(window:WebviewWindow,windows:State<'_,ActivityWindows>,label:String,
    document_token:String,ticket:String)->Result<Value,String>{
    local_main(&window)?;
    windows.hot_main(&document_token,||{
        let mut slot=windows.lock()?;
        let trial=slot.get(&label).and_then(Session::candidate_trial).filter(|t|t.descriptor.ticket==ticket)
            .ok_or("Native candidate ticket stale")?;
        if !trial.product&&!candidate_fixture_enabled(){return Err("Native candidate disabled".into());}
        if trial.phase==crate::activity_hot_candidate::Phase::Published{return Ok(trial.status());}
        let old=&trial.descriptor.previous_owner;
        let receipt=trial.descriptor.checkpoint["receipt"].as_str().ok_or("Missing checkpoint")?;
        let revision=trial.descriptor.checkpoint["artifactRevision"].as_u64().ok_or("Missing artifact revision")?;
        if !trial.isolation_proven||!slot.get(&old.session_id).is_some_and(|s|s.hot_owner_identity().as_ref()==Some(old)&&s.hot_verified(&ticket,receipt,revision)){
            return Err("Exact old checkpoint not verified for candidate CAS".into());
        }
        let trial=slot.get_mut(&label).and_then(Session::candidate_trial_mut).expect("validated candidate");
        trial.reserve_commit()?;Ok(trial.status())
    })
}
#[tauri::command]
pub fn activity_hot_candidate_reply(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,
    installed:State<'_,crate::plugin_install::InstalledPlugins>,ticket:String,owner:crate::activity_hot_owner::Owner,
    operation:String,checkpoint_receipt:String,ok:bool)->Result<bool,String>{
    local_child(&window)?;
    #[cfg(windows)]
    {
        use crate::activity_hot_candidate::Phase;
        let mut slot=windows.lock()?;
        let trial=child_session(window.label(),&mut slot)?.candidate_trial_mut().ok_or("Not a candidate")?;
        if !trial.product&&!candidate_fixture_enabled(){return Err("Native candidate disabled".into());}
        trial.reply(&operation,&ticket,&owner,&checkpoint_receipt,ok)?;
        if trial.phase==Phase::CommitAck{trial.reserve_publish()?;return Ok(false);}
        if trial.phase==Phase::Published{return Ok(!trial.product||trial.presentation_ready); }
        if trial.phase!=Phase::PublishAck{return Ok(false);}
        // Registry fixture: local publish approval is NOT live authority yet.
        // The bound main callback must first rekey and attest current data.
        if trial.product||candidate_registry_fixture(){return Ok(false);}
        let old=trial.descriptor.previous_owner.clone();
        let revision=trial.descriptor.checkpoint["artifactRevision"].as_u64().ok_or("Missing artifact revision")?;
        if !slot.get(&old.session_id).is_some_and(|s|s.hot_owner_identity().as_ref()==Some(&old)&&s.hot_verified(&ticket,&checkpoint_receipt,revision)){
            return Err("Old checkpoint changed before candidate publication".into());
        }
        // Final durable publication only after the exact Core publish ACK.
        // Both original and candidate were denied new acquisition until here.
        installed.finish_approved_top_trial(&crate::plugin_stage_ipc::installed_dir(&app)?,&candidate_builtins(),&ticket,&old,true,false)?;
        slot.get_mut(&old.session_id).expect("validated owner").retire_exact(&ticket);
        assert!(slot.get_mut(window.label()).expect("validated candidate").publish_candidate());
        drop(slot);
        if let Some(original)=app.get_webview_window(&old.session_id){let _=original.hide();}
        let _=window.show();
        return Ok(true);
    }
    #[cfg(not(windows))]
    {let _=(app,windows,installed,ticket,owner,operation,checkpoint_receipt,ok);Err("Native candidate fixture disabled".into())}
}
#[tauri::command]
pub fn activity_hot_candidate_publish(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,
    installed:State<'_,crate::plugin_install::InstalledPlugins>,label:String,document_token:String,ticket:String,
    workspace:crate::activity_hot_candidate::WorkspaceWitness)->Result<Value,String>{
    local_main(&window)?;
    #[cfg(windows)]
    {
        use crate::activity_hot_candidate::Phase;
        let (status,old_label)=windows.hot_main(&document_token,||{
            let mut slot=windows.lock()?;
            let signed=slot.get(&label).is_some_and(Session::signed_bundled_candidate);
            let trial=slot.get(&label).and_then(Session::candidate_trial).filter(|t|t.descriptor.ticket==ticket)
                .ok_or("Native candidate ticket stale")?;
            if !trial.product&&!candidate_registry_fixture(){return Err("Authoritative registry disabled".into());}
            if trial.phase==Phase::Published{return Ok((trial.status(),if trial.product&&!trial.presentation_ready{Some(trial.descriptor.previous_owner.session_id.clone())}else{None}));}
            if trial.phase!=Phase::PublishAck||!trial.isolation_proven{return Err("Candidate local publication not acknowledged".into());}
            let old=trial.descriptor.previous_owner.clone();
            let receipt=trial.descriptor.checkpoint["receipt"].as_str().ok_or("Missing checkpoint")?;
            let revision=trial.descriptor.checkpoint["artifactRevision"].as_u64().ok_or("Missing artifact revision")?;
            let old_session=slot.get(&old.session_id).filter(|s|s.hot_owner_identity().as_ref()==Some(&old)&&s.hot_verified(&ticket,receipt,revision))
                .ok_or("Exact old owner checkpoint changed before registry publication")?;
            if trial.product{old_session.live_hot_workspace(&trial.descriptor.checkpoint,&workspace)?;}else{old_session.fixture_validate_workspace(&trial.descriptor.checkpoint,&workspace)?;}
            // Main has rebound the exact original transfer callback; native
            // commits the durable selector only now, never on child ACK alone.
            if signed{
                #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
                {
                    let host=app.state::<crate::signed_bundled_main_factory::Host>();
                    let automatic=old_session.automatic_pulse();
                    pulse_owner_trace("candidate-publish-request");
                    let proof=app.state::<crate::signed_bundled_tool::Authority>().commit(&host,&document_token,&ticket,old_session,slot.get(&label).expect("validated candidate"),&workspace)?;
                    pulse_owner_trace("candidate-selector-published");
                    slot.get_mut(&old.session_id).expect("validated original owner").retire_exact(&ticket);
                    let candidate=slot.get_mut(&label).expect("validated candidate");
                    assert!(candidate.publish_signed_bundled_candidate(&proof));
                    candidate.set_automatic_pulse(automatic);
                    host.finish(&ticket,&document_token);
                    return Ok((candidate.candidate_trial().expect("published candidate").status(),Some(old.session_id)));
                }
                #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
                {return Err("Independent signed bundled channel unavailable".into());}
            }
            let automatic=old_session.automatic_external();
            installed.finish_approved_top_trial(&crate::plugin_stage_ipc::installed_dir(&app)?,&candidate_builtins(),&ticket,&old,true,false)?;
            slot.get_mut(&old.session_id).expect("validated original owner").retire_exact(&ticket);
            let candidate=slot.get_mut(&label).expect("validated candidate");
            assert!(candidate.publish_candidate());
            candidate.set_automatic_external(automatic);
            Ok((candidate.candidate_trial().expect("published candidate").status(),Some(old.session_id)))
        })?;
        if let Some(old)=old_label{
            // Durable authority is already exact; a visibility failure is
            // explicitly retryable, not grounds for resurrecting old code.
            // Show the new window first. Old stays visible/inhibited if the
            // new presentation cannot be established.
            if status.get("presentationReady").is_some(){
                let candidate=app.get_webview_window(&label).ok_or("Published TOP candidate window unavailable")?;
                candidate.show().map_err(|e|e.to_string())?;
                if !candidate.is_visible().unwrap_or(false){return Err("Published TOP candidate visibility unconfirmed".into());}
                let confirmed=windows.hot_main(&document_token,||{
                    let mut slot=windows.lock()?;
                    let trial=slot.get_mut(&label).and_then(Session::candidate_trial_mut).filter(|t|t.product&&t.descriptor.ticket==ticket&&t.phase==Phase::Published).ok_or("Published TOP candidate retired")?;
                    trial.presentation_ready=true;Ok(trial.status())
                })?;
                if let Some(original)=app.get_webview_window(&old){let _=original.hide();}
                return Ok(confirmed);
            }
            if let Some(original)=app.get_webview_window(&old){let _=original.hide();}
            if let Some(candidate)=app.get_webview_window(&label){let _=candidate.show();}
        }
        return Ok(status);
    }
    #[cfg(not(windows))]
    {let _=(app,windows,installed,label,document_token,ticket,workspace);Err("Authoritative registry fixture disabled".into())}
}
#[tauri::command]
pub fn activity_hot_registry_event(window:WebviewWindow,windows:State<'_,ActivityWindows>,message:String)->Result<(),String>{
    local_child(&window)?;
    let product_fixture=cfg!(all(windows,feature="top-ci"))&&std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")&&std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-cooperative-route-proof");
    if product_fixture{
        let generated=std::env::var("DKDS_GENERATED_ROUTE_PROOF").as_deref()==Ok("1");
        let expected=if generated{"generated.workflow.workflow.cooperative"}else{"com.example.cooperative-route-tool"};
        let slot=windows.lock()?;
        if generated&&(message.starts_with("generated-run-geometry:")||message.starts_with("generated-next-run-geometry:")){
            if message.len()>256{return Err("Generated fixture geometry too large".into());}
            let session=slot.get(window.label()).ok_or("Generated fixture owner missing")?;
            let next=message.starts_with("generated-next-run-geometry:");
            let exact_old=!next&&session.candidate_trial().is_none()&&session.hot_owner_identity().is_some_and(|o|o.plugin_id==expected&&o.session_id==window.label()&&o.version=="1.0.0");
            let exact_next=next&&!session.candidate_staged()&&session.candidate_trial().is_some_and(|t|t.product&&t.phase==crate::activity_hot_candidate::Phase::Published&&t.descriptor.owner.plugin_id==expected&&t.descriptor.owner.session_id==window.label()&&t.descriptor.owner.version=="1.2.0"&&!slot.contains_key(&t.descriptor.previous_owner.session_id));
            if !exact_old&&!exact_next{return Err("Generated run requires exact old or published owned child".into());}
            let prefix=if next{"generated-next-run-geometry:"}else{"generated-run-geometry:"};
            let row:Value=serde_json::from_str(message.strip_prefix(prefix).ok_or("Invalid generated fixture geometry")?).map_err(|_|"Invalid generated fixture geometry")?;
            let finite=|key:&str|row[key].as_f64().filter(|v|v.is_finite());
            if row.as_object().is_none_or(|obj|obj.len()!=5)||["x","y","width","height","scale"].iter().any(|key|finite(key).is_none()){return Err("Invalid generated fixture geometry".into());}
            if next{println!("DKDS_GENERATED_NEXT_RUN_READY {}",row);}else{println!("DKDS_GENERATED_RUN_READY {}",row);}return Ok(());
        }
        #[cfg(all(windows,feature="top-ci"))]
        if generated&&message=="generated-next-checkpoint-ack"{
            let session=slot.get(window.label()).ok_or("Generated fixture owner missing")?;
            let published=!session.candidate_staged()&&session.candidate_trial().is_some_and(|t|t.product&&t.phase==crate::activity_hot_candidate::Phase::Published&&t.descriptor.owner.plugin_id==expected&&t.descriptor.owner.session_id==window.label()&&t.descriptor.owner.version=="1.2.0"&&!slot.contains_key(&t.descriptor.previous_owner.session_id));
            if !published||!session.generated_fixture_completed_checkpoint("generated.workflow.workflow.cooperative.workflow-result-result.run-2"){return Err("Generated new result checkpoint not yet acknowledged".into());}
            println!("DKDS_GENERATED_ROUTE_NEXT_ARCHIVE_ACK");return Ok(());
        }
        if generated&&(message.starts_with("generated-stage:")||message.starts_with("generated-failure:")){
            let (kind,stage)=message.split_once(':').ok_or("Invalid generated fixture trace")?;
            if !matches!(stage,"script"|"bootstrap"|"page"|"field"|"action"|"task-click"|"task-trusted-click"|"task-other-click"|"task-admitted"|"task-completed"|"candidate-ready-wait"|"candidate-published"|"next-task-click"|"next-task-trusted-click"|"next-task-other-click"|"next-task-admitted"|"next-task-completed"){return Err("Invalid generated fixture trace stage".into());}
            let session=slot.get(window.label()).ok_or("Generated fixture session missing")?;
            let exact=session.hot_owner_identity().is_some_and(|o|o.plugin_id==expected&&o.session_id==window.label())||
                session.candidate_trial().is_some_and(|t|t.product&&t.descriptor.owner.plugin_id==expected&&t.descriptor.owner.session_id==window.label());
            if !exact{return Err("Generated fixture owner mismatch".into());}
            println!("DKDS_GENERATED_ROUTE_TRACE {kind}:{stage}");return Ok(());
        }
        let trial=slot.get(window.label()).and_then(Session::candidate_trial).filter(|t|t.product&&t.phase==crate::activity_hot_candidate::Phase::Published&&t.descriptor.owner.plugin_id==expected).ok_or("Product fixture candidate not published")?;
        if message!="product-owner-retired"||slot.contains_key(&trial.descriptor.previous_owner.session_id){return Err("Product old owner not retired".into());}
        if generated{println!("DKDS_GENERATED_ROUTE_CHILD_PUBLISHED exact published owner");}else{println!("DKDS_ROUTE_CHILD_PUBLISHED Artifact Counter exact published owner");}return Ok(());
    }
    if !candidate_registry_fixture()||message.len()>512||message.chars().any(char::is_control){return Err("Registry fixture event invalid".into());}
    let mut slot=windows.lock()?;
    let session=child_session(window.label(),&mut slot)?;
    if session.hot_owner_identity().is_none_or(|owner|owner.plugin_id!="org.dkds.fixture.nativetop"){
        return Err("Registry fixture event owner invalid".into());
    }
    println!("DKDS_HOT_REGISTRY_CHILD {message}");Ok(())
}
#[tauri::command]
pub fn activity_hot_retire_original(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,
    label:String,document_token:String,ticket:String)->Result<bool,String>{
    local_main(&window)?;
    let should_close=windows.hot_main(&document_token,||{
        let slot=windows.lock()?;
        if !slot.contains_key(&label)&&slot.values().filter_map(Session::candidate_trial).any(|t|
            t.product&&t.phase==crate::activity_hot_candidate::Phase::Published&&t.descriptor.ticket==ticket&&t.descriptor.previous_owner.session_id==label){return Ok(false);}
        if !slot.get(&label).is_some_and(|session|session.can_retire_exact(&ticket)&&(session.product_hot_owner()||candidate_registry_fixture())){
            return Err("Original owner retirement not acknowledged".into());
        }
        Ok(true)
    })?;
    if !should_close{return Ok(true);}
    // Resolve the exact unforgeable old label outside the Rows mutex. A
    // retired owner released its cooperative lease and cannot touch data.
    let child=app.get_webview_window(&label).ok_or("Original owner window absent")?;
    local_child(&child)?;child.close().map_err(|e|e.to_string())?;Ok(true)
}
#[tauri::command]
pub fn activity_hot_candidate_discard(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,
    installed:State<'_,crate::plugin_install::InstalledPlugins>,label:String,document_token:String,ticket:String)->Result<Value,String>{
    local_main(&window)?;
    #[cfg(windows)]
    {
        use crate::activity_hot_candidate::Phase;
        let result=windows.hot_main(&document_token,||{
            let mut slot=windows.lock()?;
            let mut terminal=windows.2.lock().map_err(|_|"Candidate terminal unavailable")?;
            if let Some((_,_,status))=terminal.as_ref().filter(|(l,t,_)|l==&label&&t==&ticket){return Ok(status.clone());}
            let signed=slot.get(&label).is_some_and(Session::signed_bundled_candidate);
            let trial=slot.get_mut(&label).and_then(Session::candidate_trial_mut).filter(|t|t.descriptor.ticket==ticket)
                .ok_or("Native candidate ticket stale")?;
            if !trial.product&&!candidate_fixture_enabled(){return Err("Native candidate disabled".into());}
            if matches!(trial.phase,Phase::Ready|Phase::CommitRejected|Phase::PublishRejected|Phase::RollbackReserved){
                trial.reserve_rollback()?;return Ok(trial.status());
            }
            if !matches!(trial.phase,Phase::Loading|Phase::Failed|Phase::RollbackAck|Phase::RollbackRejected|Phase::CommitReserved|Phase::PublishReserved|Phase::PublishAck){
                return Err("Candidate cannot be discarded in this phase".into());
            }
            let old=trial.descriptor.previous_owner.clone();
            // A never-published candidate has no device/data rights. Its
            // isolated renderer may be discarded without touching old runtime.
            if signed{
                #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
                {
                    let digest=trial.descriptor.pending["packageDigest"].as_str().ok_or("Missing signed digest")?;
                    app.state::<crate::signed_bundled_tool::Authority>().discard(&ticket,digest)?;
                    app.state::<crate::signed_bundled_main_factory::Host>().finish(&ticket,&document_token);
                }
                #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
                {return Err("Independent signed bundled channel unavailable".into());}
            }else{installed.finish_approved_top_trial(&crate::plugin_stage_ipc::installed_dir(&app)?,&candidate_builtins(),&ticket,&old,false,false)?;}
            let mut status=trial.status();status["state"]=json!("discarded");
            if let Some(s)=slot.get_mut(&old.session_id){s.clear_candidate_reservation(&ticket);}
            slot.remove(&label);*terminal=Some((label.clone(),ticket.clone(),status.clone()));
            Ok(status)
        })?;
        if result["state"]=="discarded"{if let Some(child)=app.get_webview_window(&label){let _=child.destroy();}}
        return Ok(result);
    }
    #[cfg(not(windows))]
    {let _=(app,windows,installed,label,document_token,ticket);Err("Native candidate fixture disabled".into())}
}

#[tauri::command]
pub async fn activity_window_bootstrap(window: WebviewWindow, windows: State<'_, ActivityWindows>) -> Result<Value, String> {
    local_child(&window)?;
    let mut slot = windows.lock()?;
    child_session(window.label(), &mut slot)?.bootstrap().map(Value::clone)
}

#[tauri::command]
pub async fn activity_window_ready(window: WebviewWindow, windows: State<'_, ActivityWindows>) -> Result<bool, String> {
    local_child(&window)?;
    let mut slot = windows.lock()?;
    let session=child_session(window.label(), &mut slot)?;
    #[cfg(all(windows,feature="top-ci",feature="preview-updater"))]
    let proof_identity=if std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("signed-bundled-pulse-proof")&&std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted"){
        session.bootstrap().ok().and_then(|b|{let p=&b["pluginWindow"];(p["pluginId"]=="com.dkds.tools.pulse-sampler"&&p["source"]=="override").then(||(p["version"].clone(),p["packageDigest"].clone()))})
    }else{None};
    if !session.start_result(true) {
        return Err("Repeated dedicated window ready signal".into());
    }
    if session.automatic_pulse().is_some(){pulse_owner_trace("automatic-owner-ready");}
    #[cfg(all(windows,feature="top-ci",feature="preview-updater"))]
    if let Some((version,digest))=proof_identity{println!("DKDS_SIGNED_PULSE_CHILD_READY {} {}",version.as_str().unwrap_or(""),digest.as_str().unwrap_or(""));}
    Ok(session.observation_identity().is_some())
}

#[tauri::command]
pub async fn activity_window_failed(window: WebviewWindow, windows: State<'_, ActivityWindows>, diagnostic:Option<String>) -> Result<(), String> {
    local_child(&window)?;
    let mut slot = windows.lock()?;
    let session=child_session(window.label(), &mut slot)?;
    if session.automatic_pulse().is_some(){pulse_owner_trace("automatic-owner-failed");}
    if session.start_result(false)&&session.signed_bundled_candidate(){
        pulse_owner_trace("candidate-child-failed");
        if let Some(trial)=session.candidate_trial_mut(){
            // Never report paths, plugin data, source code, or arbitrary
            // renderer exception messages. Only fixed failure classes.
            trial.failure_code=Some(match diagnostic.as_deref(){
                Some("page-not-mounted")=>"page-not-mounted",
                Some("checkpoint")=>"checkpoint",
                Some("ready")=>"ready",
                Some("activation")=>"activation",
                Some("package-script")=>"package-script",
                _=>"startup-other"
            });
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn activity_window_control(window: WebviewWindow, windows: State<'_, ActivityWindows>, action: String) -> Result<Value, String> {
    local_child(&window)?;
    {
        let mut slot = windows.lock()?;
        let session=child_session(window.label(),&mut slot)?;
        if action!="state"&&!session.live_permission(){return Err("TOP staged or retired owner cannot control the window".into());}
    }
    match action.as_str() {
        "state" => Ok(()),
        "minimize" => window.minimize(),
        "maximize" => {
            if window.is_maximized().map_err(|e| e.to_string())? { window.unmaximize() } else { window.maximize() }
        }
        "drag" => window.start_dragging(),
        "cancel-close" => {
            let mut slot = windows.lock()?;
            child_session(window.label(), &mut slot)?.cancel_capture();
            return Ok(json!({"cancelled":true}));
        }
        "close" => {
            start_close(window, &windows);
            return Ok(json!({"closing":true}));
        }
        _ => return Err("Unrecognized dedicated window action".into()),
    }.map_err(|err| err.to_string())?;
    Ok(json!({"maximized":window.is_maximized().map_err(|err| err.to_string())?}))
}

fn start_close(window: WebviewWindow, windows: &ActivityWindows) {
    let action = (|| {
        let mut slot = windows.lock()?;
        Ok::<_, String>(child_session(window.label(), &mut slot)?.close(Instant::now()))
    })();
    apply_close_action(window,action);
}
fn apply_close_action(window:WebviewWindow,action:Result<CloseAction,String>){
    match action {
        Ok(CloseAction::DestroyLoading) => { let _ = window.destroy(); }
        Ok(CloseAction::Capture) if local_child(&window).is_ok() => {
            let _ = window.eval("void window.DKDSTauriActivityHost?.requestClose?.()");
        }
        Ok(CloseAction::Wait) if local_child(&window).is_ok() => {
            let _ = window.eval("void window.DKDSTauriActivityHost?.resumeCheckpoint?.();void window.DKDSTauriActivityHost?.resumeOwnerImport?.()");
        }
        _ => {}
    }
}

pub fn on_native_close(window: &Window) {
    let app=window.app_handle().clone();
    let label=window.label().to_owned();
    tauri::async_runtime::spawn(async move {
        if let Some(child)=app.get_webview_window(&label) {
            let windows=app.state::<ActivityWindows>();
            start_close(child,&windows);
        }
    });
}

#[tauri::command]
pub async fn activity_window_submit_snapshot(window: WebviewWindow, windows: State<'_, ActivityWindows>, snapshot: FinalSnapshot) -> Result<(), String> {
    local_child(&window)?;
    let mut slot = windows.lock()?;
    child_session(window.label(), &mut slot)?.submit(token()?, snapshot)
}

#[tauri::command]
pub async fn activity_window_take_snapshot(window: WebviewWindow, windows: State<'_, ActivityWindows>, label: String) -> Result<Value, String> {
    local_main(&window)?;
    let (next,focus) = {
        let mut slot = windows.lock()?;
        match slot.get_mut(&label) {
            Some(session)=>{let checkpoint=session.take_checkpoint_focus();let import=session.take_owner_import_focus();(session.take(),checkpoint||import)},
            None=>(json!({"state":"closed"}),false),
        }
    };
    #[cfg(windows)]
    if focus && window.app_handle().get_webview_window(&label)
        .is_some_and(|child| exact_checkpoint_foreground(&child)) {
        // A one-shot explicit save may hand focus from the same owned child
        // to its main window. Never raise a window over unrelated foreground.
        let _=window.set_focus();
    }
    #[cfg(not(windows))]
    let _=focus;
    Ok(next)
}

#[cfg(windows)]
fn exact_checkpoint_foreground(window:&WebviewWindow)->bool {
    window.hwnd().ok().is_some_and(|h|crate::activity_focus::foreground().is_some_and(|f|f.is_exact(h.0 as usize)))
}
#[cfg(not(windows))]
fn exact_checkpoint_foreground(_window:&WebviewWindow)->bool {false}

#[tauri::command]
pub async fn activity_window_submit_checkpoint(window: WebviewWindow, windows: State<'_, ActivityWindows>, sequence:u64, nonce:String, snapshot: FinalSnapshot, save: bool) -> Result<String,String> {
    local_child(&window)?;
    let replay={
        let mut slot=windows.lock()?;
        child_session(window.label(),&mut slot)?.checkpoint_replay(sequence,&nonce)
    };
    if save&&!replay&&!exact_checkpoint_foreground(&window){return Err("请在当前独立窗口按 Ctrl+S 保存工程。".into());}
    let mut slot=windows.lock()?;
    child_session(window.label(),&mut slot)?.submit_checkpoint(sequence,nonce.clone(),snapshot,save)?;
    Ok(nonce)
}
#[tauri::command]
pub async fn activity_window_checkpoint_result(window: WebviewWindow, windows: State<'_, ActivityWindows>, token: String, consume: bool) -> Result<Value,String> {
    local_child(&window)?;
    let mut slot=windows.lock()?;
    child_session(window.label(),&mut slot)?.checkpoint_result(&token,consume)
}
#[tauri::command]
pub async fn activity_window_ack_checkpoint(app: AppHandle, window: WebviewWindow, windows: State<'_, ActivityWindows>, label:String, token:String, applied:bool, saved:bool) -> Result<(),String> {
    local_main(&window)?;
    let child=app.get_webview_window(&label).ok_or("TOP window no longer exists")?;
    local_child(&child)?;
    let mut slot=windows.lock()?;
    child_session(child.label(),&mut slot)?.ack_checkpoint(&token,applied,saved)
}
#[tauri::command]
pub async fn activity_window_request_owner_import(window:WebviewWindow,windows:State<'_,ActivityWindows>,sequence:u64,nonce:String)->Result<String,String>{
    validate_manual_io_child(&window,false,false)?;
    let replay={let mut slot=windows.lock()?;child_session(window.label(),&mut slot)?.owner_import_replay(sequence,&nonce)};
    if !replay&&!exact_checkpoint_foreground(&window){return Err("请在当前独立窗口执行导入。".into());}
    let mut slot=windows.lock()?;
    child_session(window.label(),&mut slot)?.request_owner_import(sequence,nonce.clone())?;
    Ok(nonce)
}
#[tauri::command]
pub async fn activity_window_owner_import_result(window:WebviewWindow,windows:State<'_,ActivityWindows>,token:String,consume:bool)->Result<Value,String>{
    local_child(&window)?;
    let mut slot=windows.lock()?;
    child_session(window.label(),&mut slot)?.owner_import_result(&token,consume)
}
#[tauri::command]
pub async fn activity_window_ack_owner_import(app:AppHandle,window:WebviewWindow,windows:State<'_,ActivityWindows>,label:String,token:String,applied:bool)->Result<(),String>{
    local_main(&window)?;
    let child=app.get_webview_window(&label).ok_or("TOP window no longer exists")?;
    local_child(&child)?;
    let mut slot=windows.lock()?;
    child_session(child.label(),&mut slot)?.ack_owner_import(&token,applied)
}

#[tauri::command]
pub async fn activity_window_push_owner_artifact(
    window: WebviewWindow, windows: State<'_, ActivityWindows>, label: String, sequence: u64, artifact: Value,
) -> Result<(), String> {
    local_main(&window)?;
    let mut slot = windows.lock()?;
    child_session(&label, &mut slot)?.push_owner_artifact(sequence, artifact)
}

#[tauri::command]
pub async fn activity_window_pull_owner_artifact(
    window: WebviewWindow, windows: State<'_, ActivityWindows>, applied: u64,
) -> Result<Value, String> {
    local_child(&window)?;
    let mut slot = windows.lock()?;
    child_session(window.label(), &mut slot)?.pull_owner_artifact(applied)
}

#[tauri::command]
pub async fn activity_window_ack_snapshot(
    app: AppHandle, window: WebviewWindow, windows: State<'_, ActivityWindows>,
    label: String, token: String, applied: bool,
) -> Result<(), String> {
    local_main(&window)?;
    let child = app.get_webview_window(&label).ok_or("TOP window no longer exists")?;
    local_child(&child)?;
    let destroy = {
        let mut slot = windows.lock()?;
        child_session(child.label(), &mut slot)?.ack(&token, applied)?
    };
    if destroy {
        child.destroy().map_err(|err| err.to_string())?;
    } else {
        child.eval("void window.DKDSTauriActivityHost?.rejectClose?.()").map_err(|err| err.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn child_cannot_navigate_to_a_main_or_external_document() {
        for good in ["tauri://localhost/src/plugin-window/index.html", "http://tauri.localhost/src/plugin-window/index.html"] {
            assert!(local_child_url(&good.parse().unwrap()));
        }
        for bad in ["http://tauri.localhost/src/index.html", "https://example.org/src/plugin-window/index.html",
            "https://tauri.localhost.example.org/src/plugin-window/index.html", "https://tauri.localhost/src/plugin-window/index.html?state=x"] {
            assert!(!local_child_url(&bad.parse().unwrap()));
        }
    }
}

// Focus is selected by the native host, never a renderer-provided HWND or label.
use crate::activity_observation::{Args as ObservationArgs, Broker as ObservationBroker, Ticket as ObservationTicket, DEADLINE as OBSERVATION_DEADLINE};

#[cfg(windows)]
fn focused_observation_window(app: &AppHandle) -> Option<WebviewWindow> {
    let foreground=crate::activity_focus::foreground()?;
    let exact=foreground.unique(app.webview_windows().into_values().filter_map(|w| {
        let handle=w.hwnd().ok()?.0 as usize;
        Some((handle,w))
    }))?;
    // Dispatching Tauri getters can yield. Reject a changed foreground rather
    // than falling back to a different app window or the previously focused one.
    (crate::activity_focus::foreground()==Some(foreground)).then_some(exact)
}
#[cfg(not(windows))]
fn focused_observation_window(app: &AppHandle) -> Option<WebviewWindow> {
    let mut focused = None;
    for (_, window) in app.webview_windows() {
        if !window.is_focused().ok()? { continue; }
        if focused.is_some() || !window.is_visible().ok()? || window.is_minimized().ok()? { return None; }
        focused = Some(window);
    }
    focused
}
fn remains_focused_observation_window(expected: &WebviewWindow) -> bool {
    let Some(current)=focused_observation_window(expected.app_handle()) else { return false; };
    if current.label()!=expected.label(){return false;}
    #[cfg(windows)]
    {
        let (Ok(a),Ok(b))=(current.hwnd(),expected.hwnd()) else {return false;};
        return a==b && crate::activity_focus::foreground().is_some_and(|f|f.is_exact(a.0 as usize));
    }
    #[cfg(not(windows))]
    true
}

#[cfg(all(windows, feature = "top-ci"))]
pub(crate) fn focus_fixture_window(app: &AppHandle, role: &str) -> Option<WebviewWindow> {
    if role=="main" {
        let window=app.get_webview_window("main")?;
        local_main(&window).ok()?;
        return Some(window);
    }
    if !matches!(role,"data-center"|"pulse-sampler-tool"){return None;}
    let windows=app.state::<ActivityWindows>();
    let slot=windows.lock().ok()?;
    let mut ready=slot.values().filter(|s|
        s.observation_identity().is_some_and(|(_,_,activity)|activity==role));
    let found=ready.next()?.label.clone();
    if ready.next().is_some(){return None;}
    drop(slot);
    let window=app.get_webview_window(&found)?;
    observation_child(&window).then_some(window)
}
fn observation_child(window: &WebviewWindow) -> bool {
    local_child(window).is_ok() && window.url().ok().is_some_and(|url| {
        url.fragment().is_none() && url.port().is_none() && url.username().is_empty() && url.password().is_none()
    })
}
#[derive(PartialEq, Eq)]
enum ObservationMain {
    Standard,
    #[cfg(windows)]
    StandardAttested(crate::activity_standard_owner::ObservationOwner),
    #[cfg(windows)]
    Lan(crate::lan_project_native::ObservationOwner),
}
async fn observation_main(window: &WebviewWindow, project: &str, tab: &str) -> Option<ObservationMain> {
    local_main(window).ok()?;
    let url = window.url().ok()?;
    if url.fragment().is_some() || url.port().is_some() || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    if url.query().is_none() {
        #[cfg(windows)]
        if let Some(witness)=crate::activity_standard_owner::read(window,project,tab).await {
            return Some(ObservationMain::StandardAttested(witness));
        }
        return Some(ObservationMain::Standard);
    }
    #[cfg(windows)]
    if url.as_str() == crate::lan_project_native::TARGET {
        return crate::lan_project_native::observation_owner(window, project, tab).await.map(ObservationMain::Lan);
    }
    #[cfg(not(windows))]
    let _ = (project, tab);
    None
}
fn presentation_selected() -> bool {
    #[cfg(all(windows,feature="experimental-top"))]
    { return crate::activity_standard_owner::selected() || crate::lan_project_native::production_selected() ||
        std::env::args_os().any(|arg|arg=="--experimental-top-presentation-action"); }
    #[cfg(not(all(windows,feature="experimental-top")))]
    { false }
}

// Only StandardAttested has a usable native mount generation. The
// read-only Standard fallback must never acquire a presentation lease.
fn presentation_scope(owner: &ObservationMain, project: &str, tab: &str, child: &str,
    epoch: u64, activity: &str) -> Option<crate::activity_presentation_action::Scope> {
    if !presentation_selected(){return None;}
    #[cfg(windows)]
    if activity=="data-center" {
        let generation=match owner{
            // Only the exact attested LAN owner may inherit the shipping TOP action.
            ObservationMain::Lan(owner) if crate::lan_project_native::production_selected()
                || std::env::args_os().any(|arg|arg=="--experimental-top-presentation-action")=>owner.presentation_generation(),
            ObservationMain::StandardAttested(owner) if crate::activity_standard_owner::selected()=>owner.presentation_generation(),
            _=>return None,
        };
        let (main_document,main_mount)=generation;
        return Some(crate::activity_presentation_action::Scope {main_document,main_mount,
            project:project.into(),tab:tab.into(),child:child.into(),activity:activity.into(),
            owner:"builtin.data-center".into(),focus_epoch:epoch});
    }
    let _=(owner,project,tab,child,epoch,activity);
    None
}
async fn live_presentation_scope(app:&AppHandle, project:&str, tab:&str)
    -> Option<crate::activity_presentation_action::Scope> {
    let main=app.get_webview_window("main")?;
    let broker=app.state::<ObservationBroker>();
    let epoch=broker.epoch()?;
    let child=focused_observation_window(app)?;
    if !observation_child(&child){return None;}
    let owner=observation_main(&main,project,tab).await?;
    let state=app.state::<ActivityWindows>();
    let activity={
        let slot=state.lock().ok()?;
        let session=slot.get(child.label())?;
        let (owned_tab,owned_project,activity)=session.data_center_presentation_identity()?;
        if owned_tab!=tab||owned_project!=project{return None;}
        activity.to_owned()
    };
    if !remains_focused_observation_window(&child)||broker.epoch()!=Some(epoch){return None;}
    presentation_scope(&owner,project,tab,child.label(),epoch,&activity)
}

fn unavailable(reason: &str) -> Value {
    json!({"state":"unavailable","reason":reason})
}

#[tauri::command]
pub async fn activity_controls_inspect(
    app: AppHandle, window: WebviewWindow, windows: State<'_, ActivityWindows>, broker: State<'_, ObservationBroker>,
    project_id: String, tab_id: String, args: ObservationArgs,
) -> Result<Value, String> {
    if project_id.is_empty() || project_id.len()>128 || tab_id.is_empty() || tab_id.len()>128
        || project_id.chars().chain(tab_id.chars()).any(char::is_control) { return Ok(unavailable("no-current-project")); }
    let Some(epoch) = broker.epoch() else { return Ok(unavailable("observer-unavailable")); };
    let Some(owner) = observation_main(&window, &project_id, &tab_id).await else {
        return Ok(unavailable("no-verified-observation-owner"));
    };
    if broker.epoch()!=Some(epoch) { return Ok(unavailable("focus-or-window-changed")); }

    let Some(target) = focused_observation_window(&app) else { return Ok(unavailable("no-focused-owned-window")); };
    if target.label()==window.label() {
        if !remains_focused_observation_window(&window) || broker.epoch()!=Some(epoch) {
            return Ok(unavailable("focus-or-window-changed"));
        }
        return Ok(json!({"state":"use-current"}));
    }
    let label = target.label().to_owned();
    if !observation_child(&target) { return Ok(unavailable("focused-window-not-owned")); }
    let presentation_identity = {
        let slot=windows.lock()?;
        let Some((tab,project,activity))=slot.get(&label).and_then(Session::observation_identity) else {
            return Ok(unavailable("focused-window-not-bundled-or-project-changed"));
        };
        if tab!=tab_id || project!=project_id { return Ok(unavailable("focused-window-not-bundled-or-project-changed")); }
        if args.semantic.as_deref().is_some_and(|s| !s.is_empty() && crate::activity_observation_registry::lookup(activity,s).is_none()) {
            return Ok(unavailable("unknown-static-semantic-filter"));
        }
        slot.get(&label).and_then(Session::data_center_presentation_identity).and_then(|(_,_,activity)|
            presentation_scope(&owner,&project_id,&tab_id,&label,epoch,activity))
    };
    if !remains_focused_observation_window(&target) || broker.epoch()!=Some(epoch) {
        return Ok(unavailable("focus-or-window-changed"));
    }
    let id=token()?;
    let initial_action=presentation_identity.as_ref().and_then(|scope|
        crate::activity_presentation_action::ObservationStart::bind(scope,id.clone()));
    let ticket=ObservationTicket{id:id.clone(),args:args.bounded()};
    let Some(receive)=broker.begin(epoch,label.clone(),ticket,Instant::now()) else { return Ok(unavailable("focus-changed-or-observer-busy")); };
    let answer=tokio::time::timeout(OBSERVATION_DEADLINE,receive).await;
    broker.cancel(&id);
    let Ok(Ok(Some(snapshot)))=answer else { return Ok(unavailable("no-verified-response")); };
    if broker.epoch()!=Some(epoch) ||
        observation_main(&window, &project_id, &tab_id).await.as_ref()!=Some(&owner) ||
        !observation_child(&target) || !remains_focused_observation_window(&target) {
        return Ok(unavailable("focus-or-window-changed"));
    }
    {
        let slot=windows.lock()?;
        if !slot.get(&label).and_then(Session::observation_identity)
            .is_some_and(|(tab,project,_)| tab==tab_id && project==project_id) { return Ok(unavailable("project-changed")); }
    }
    if !remains_focused_observation_window(&target) || broker.epoch()!=Some(epoch) {
        return Ok(unavailable("focus-or-window-changed"));
    }
    let display=snapshot.as_value().clone();
    let mut private_lease=None;
    if let Some(initial)=initial_action {
        if let Some(scope)=live_presentation_scope(&app,&project_id,&tab_id).await
            .filter(|scope|scope.child==label && scope.focus_epoch==epoch) {
            let nonce=token()?;
            if app.state::<crate::activity_presentation_action::Broker>()
                .note_observed(initial,&scope,nonce.clone(),snapshot,Instant::now()) {
                private_lease=Some(nonce);
            }
        }
    }
    if !remains_focused_observation_window(&target)||broker.epoch()!=Some(epoch) {
        return Ok(unavailable("focus-or-window-changed"));
    }
    Ok(json!({"state":"observed","snapshot":display,"presentationLease":private_lease}))
}

#[tauri::command]
pub async fn activity_controls_take(
    window: WebviewWindow, windows: State<'_, ActivityWindows>, broker: State<'_, ObservationBroker>,
) -> Result<Option<Value>,String> {
    if !observation_child(&window) || !remains_focused_observation_window(&window) {
        return Ok(None);
    }
    let (registry,presentation) = {
        let slot=windows.lock()?;
        let Some(session)=slot.get(window.label()) else{return Ok(None);};
        let Some((_,_,activity))=session.observation_identity() else { return Ok(None); };
        (crate::activity_observation_registry::entries(activity).collect::<Vec<_>>(),
            presentation_selected() && session.data_center_presentation_identity().is_some())
    };
    if !remains_focused_observation_window(&window) { return Ok(None); }
    #[cfg(windows)]
    let presentation=presentation && window.app_handle().get_webview_window("main")
        .and_then(|main|main.url().ok()).is_some_and(|url|url.as_str()==crate::lan_project_native::TARGET
            || (crate::activity_standard_owner::selected()&&url.as_str()==crate::activity_standard_owner::TARGET));
    Ok(broker.take(window.label(),Instant::now()).map(|ticket| {
        json!({"id":ticket.id,"args":ticket.args,"registry":registry,"presentation":presentation})
    }))
}

#[tauri::command]
pub async fn activity_controls_reply(
    window: WebviewWindow, windows: State<'_, ActivityWindows>, broker: State<'_, ObservationBroker>,
    ticket: String, snapshot: Value,
) -> Result<bool,String> {
    if ticket.len()!=32 || !ticket.bytes().all(|b| b.is_ascii_hexdigit()) ||
        !observation_child(&window) || !remains_focused_observation_window(&window) { return Ok(false); }
    let activity = {
        let slot=windows.lock()?;
        let Some((_,_,activity))=slot.get(window.label()).and_then(Session::observation_identity) else { return Ok(false); };
        activity.to_owned()
    };
    if !remains_focused_observation_window(&window) { return Ok(false); }
    Ok(broker.reply(window.label(),&ticket,&activity,snapshot,Instant::now()))
}

// Host-internal partner to the attested observer. The typed commands below
// can negotiate only the two fixed selection modes after private observation.
#[allow(dead_code)]
async fn run_attested_data_center_presentation(
    owner: &WebviewWindow,
    scope: &crate::activity_presentation_action::Scope,
    observed_nonce: &str,
    control_ref: &str,
    item_id: &'static str,
) -> Result<bool, &'static str> {
    use crate::activity_presentation_action::{Broker,Cancelled,MainAttempt};
    let app=owner.app_handle();
    local_main(owner).map_err(|_|"presentation-main-not-owned")?;
    if live_presentation_scope(app,&scope.project,&scope.tab).await.as_ref()!=Some(scope){
        return Err("presentation-owner-changed");
    }
    let state=app.state::<Broker>();
    let ticket=token().map_err(|_|"presentation-token-unavailable")?;
    let started=Instant::now();
    let ready=state.prepare(scope,observed_nonce,ticket.clone(),
        "data-center.selection.multi",item_id,control_ref,started).ok_or("no-fresh-presentation-observation")?;
    let mut attempt=MainAttempt::new(&state,scope,&ticket);
    let end=tokio::time::Instant::from_std(started+std::time::Duration::from_millis(3600));
    let cancelled=|retirement|match retirement{
        Some(Cancelled::OutcomeUnknown)=>"presentation-outcome-unknown",
        _=>"presentation-rejected-before-dispatch",
    };
    if !matches!(tokio::time::timeout_at(end,ready).await,Ok(Ok(true))){
        return Err(cancelled(attempt.cancel()));
    }
    if live_presentation_scope(app,&scope.project,&scope.tab).await.as_ref()!=Some(scope){
        return Err(cancelled(attempt.cancel()));
    }
    let Some(receipt)=state.commit(scope,&ticket,Instant::now()) else {
        return Err(cancelled(attempt.cancel()));
    };
    match tokio::time::timeout_at(end,receipt).await {
        Ok(Ok(report)) => {attempt.complete();Ok(report.0)},
        // Lifecycle invalidation can also drop a taken commit. Never claim
        // cancellation happened before dispatch once a release was possible.
        _=>{attempt.cancel();Err("presentation-outcome-unknown")}
    }
}

#[allow(dead_code)]
async fn checked_presentation_child(
    window:&WebviewWindow,
)->Option<crate::activity_presentation_action::Scope>{
    if !observation_child(window)||!remains_focused_observation_window(window){return None;}
    let app=window.app_handle();
    let state=app.state::<crate::activity_presentation_action::Broker>();
    let expected=state.active_scope_for_child(window.label(),Instant::now())?;
    let scope=live_presentation_scope(app,&expected.project,&expected.tab).await?;
    (scope==expected&&remains_focused_observation_window(window)).then_some(scope)
}

#[allow(dead_code)]
async fn take_attested_presentation(window:&WebviewWindow)->Option<crate::activity_presentation_action::Delivery>{
    let scope=checked_presentation_child(window).await?;
    window.state::<crate::activity_presentation_action::Broker>().take(&scope,window.label(),Instant::now())
}
#[allow(dead_code)]
async fn ack_attested_presentation(window:&WebviewWindow,ticket:&str,ready:bool)->bool{
    let Some(scope)=checked_presentation_child(window).await else{return false;};
    window.state::<crate::activity_presentation_action::Broker>().accept_prepared(&scope,window.label(),ticket,ready,Instant::now())
}
#[allow(dead_code)]
async fn finish_attested_presentation(window:&WebviewWindow,ticket:&str,ok:bool)->bool{
    let Some(scope)=checked_presentation_child(window).await else{return false;};
    window.state::<crate::activity_presentation_action::Broker>().finish(&scope,window.label(),ticket,ok,Instant::now())
}

async fn activity_presentation_set(window:WebviewWindow,project_id:String,tab_id:String,
    witness:String,control_ref:String,enabled:bool)->Result<Value,String>{
    local_main(&window)?;
    if !presentation_selected()||project_id.len()>128||tab_id.len()>128||witness.len()!=32||control_ref.len()>13{
        return Ok(json!({"ok":false,"code":"WINDOW_ACTION_UNAVAILABLE"}));
    }
    let Some(scope)=live_presentation_scope(window.app_handle(),&project_id,&tab_id).await else {
        return Ok(json!({"ok":false,"code":"WINDOW_ACTION_PROJECT_CHANGED"}));
    };
    let item_id=if enabled {"enable"} else {"disable"};
    Ok(match run_attested_data_center_presentation(&window,&scope,&witness,&control_ref,item_id).await{
        Ok(true)=>json!({"ok":true,"result":{"enabled":enabled}}),
        Err("presentation-outcome-unknown")=>json!({"ok":false,"code":"WINDOW_ACTION_OUTCOME_UNKNOWN"}),
        _=>json!({"ok":false,"code":"WINDOW_ACTION_REJECTED"}),
    })
}

#[tauri::command]
pub async fn activity_presentation_enable(window:WebviewWindow,project_id:String,tab_id:String,
    witness:String,control_ref:String)->Result<Value,String>{
    activity_presentation_set(window,project_id,tab_id,witness,control_ref,true).await
}

#[tauri::command]
pub async fn activity_presentation_disable(window:WebviewWindow,project_id:String,tab_id:String,
    witness:String,control_ref:String)->Result<Value,String>{
    activity_presentation_set(window,project_id,tab_id,witness,control_ref,false).await
}

#[tauri::command]
pub async fn activity_presentation_take(window:WebviewWindow)->Result<Option<Value>,String>{
    use crate::activity_presentation_action::Delivery;
    if !presentation_selected(){return Ok(None);}
    Ok(take_attested_presentation(&window).await.map(|delivery| match delivery {
        Delivery::Prepare{ticket,target}=>json!({"phase":"prepare","ticket":ticket,"controlRef":target.control_ref,"actionId":target.action_id,"itemId":target.item_id}),
        Delivery::Commit{ticket}=>json!({"phase":"commit","ticket":ticket}),
    }))
}

#[tauri::command]
pub async fn activity_presentation_reply(window:WebviewWindow,ticket:String,phase:String,ok:bool)->Result<bool,String>{
    if !presentation_selected()||ticket.len()!=32||!ticket.bytes().all(|b| b.is_ascii_hexdigit()){return Ok(false);}
    Ok(match phase.as_str(){
        "prepared"=>ack_attested_presentation(&window,&ticket,ok).await,
        "finished"=>finish_attested_presentation(&window,&ticket,ok).await,
        _=>false,
    })
}
