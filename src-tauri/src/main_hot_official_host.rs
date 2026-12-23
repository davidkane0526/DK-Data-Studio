//! Native official DKTS main hot-update coordinator. Opt-in signed Windows
//! product feature; no hosted simulator, test marker, arbitrary URL, shell,
//! hardware probe or local package-path authority. Actual signed installer
//! must queue an approved exact package, Core must locally preflight BEFORE
//! this coordinator can reserve native resources.
use crate::{connectivity_hot_idle::{self as connectivity,Gate,Witness},main_hot_callbacks::{MainCallbacks,NativeAdmission},
 main_hot_native_documents::{NativeDocuments,OfflineAdmission},main_hot_connected_admission::{ConnectedAdmission,RuntimeAccess},
 main_hot_transaction::{MainOwner,Pending,Phase,ReadyReceipt,ProviderReady,Transaction,WorkspaceSnapshot},
 main_hot_official_scope::{QueryBroker,Selected,CoreScope,SupportResult},main_hot_live_owner::SourceScope,
 main_hot_status::{MainHotStatus,Approval,Reason,PublicStatus},tcp_runtime::{TcpRuntime,ExistingLease},
 tcp_existing_hot_receipts::ExistingReceiptPair,tcp_hot_wire::{NativeGrant,Witness as TargetWitness,ProviderWitness},
 official_dkts_plugin::{MainHotPin,SignedMainSelector,MainHotRecoverySelector,pin_main_hot,verify_main_hot_pin}};
use serde_json::{Value,json};
use std::{path::PathBuf,sync::{Mutex,atomic::{AtomicBool,Ordering}}};
use tauri::{AppHandle,Manager,Emitter,WebviewWindow,WebviewWindowBuilder,WebviewUrl,webview::NewWindowResponse};
const APP:&str="studio.dk.test.tauripreview";const ID:&str="com.dkts.keithley-4200";const ACTIVITY:&str="dkts-keithley-4200";const PREFIX:&str="dkds-main-hot-preview-";
type Probe=Box<dyn Fn()->Result<connectivity::Counts,String>+Send+Sync>;
struct RuntimeHandle(AppHandle);
impl RuntimeAccess for RuntimeHandle{fn with<T>(&self,cb:impl FnOnce(&TcpRuntime)->T)->T{cb(self.0.state::<TcpRuntime>().inner())}}
type Connected=ConnectedAdmission<RuntimeHandle,Probe>;
enum Admission{Offline(OfflineAdmission<Probe>),Connected(Connected)}
impl NativeAdmission for Admission{
 fn still_held(&self,o:&MainOwner)->bool{match self{Self::Offline(a)=>a.still_held(o),Self::Connected(a)=>a.still_held(o)}}
 fn exact_document(&self,o:&MainOwner)->bool{match self{Self::Offline(a)=>a.exact_document(o),Self::Connected(a)=>a.exact_document(o)}}
 fn accepts_provider_ready(&self,r:&ReadyReceipt)->bool{match self{Self::Offline(a)=>a.accepts_provider_ready(r),Self::Connected(a)=>a.accepts_provider_ready(r)}}
 fn can_publish(&self,o:&MainOwner,t:&str,c:&str)->bool{match self{Self::Offline(a)=>a.can_publish(o,t,c),Self::Connected(a)=>a.can_publish(o,t,c)}}
 fn publish(&mut self,o:&MainOwner,t:&str,c:&str)->Result<(),String>{match self{Self::Offline(a)=>a.publish(o,t,c),Self::Connected(a)=>a.publish(o,t,c)}}
 fn defer(&mut self,o:&MainOwner)->Result<(),String>{match self{Self::Offline(a)=>a.defer(o),Self::Connected(a)=>a.defer(o)}}
}
type Callback=MainCallbacks<SignedMainSelector,Admission>;
#[derive(Clone)]
struct Queued{token:String,approval:Approval,source:SourceScope,retries:u8}
struct Source{queued:Queued,pin:MainHotPin,docs:NativeDocuments,witness:Option<Witness>,lease:Option<ExistingLease>,pair:Option<ExistingReceiptPair>}
impl Source{
 fn owner(&self)->&MainOwner{&self.queued.approval.owner}
 fn witness(&self)->Result<&Witness,String>{self.witness.as_ref().ok_or("Native hot source not reserved".into())}
 fn verified(&self,app:&AppHandle)->bool{let Ok(w)=self.witness()else{return false};match self.lease.as_ref(){Some(l)=>app.state::<Gate>().verify_connected(w,app.state::<TcpRuntime>().inner(),l,||connectivity::hosted_snapshot(app)),None=>app.state::<Gate>().verify_idle(w,||connectivity::hosted_snapshot(app))}}
 fn abort(&self,app:&AppHandle)->Result<(),String>{let w=self.witness()?;match self.lease.as_ref(){Some(l)=>app.state::<Gate>().abort_connected(w,app.state::<TcpRuntime>().inner(),l),None=>app.state::<Gate>().abort(w)}}
}
struct Active{approval:Approval,source_token:String,witness:Witness,callbacks:Callback,docs:NativeDocuments,old:MainOwner,preview:MainOwner,next:MainOwner,rollback:Option<MainOwner>,label:String,generation:u64,preview_started:bool,nonce:Option<String>,failed:bool}
#[derive(Clone)]
struct Visible{approval:Option<Approval>,owner:MainOwner,generation:u64,ticket:String,receipt:String,native_url:String,journal_ticket:String,connected:bool}
struct Recovery{selector:MainHotRecoverySelector,owner:MainOwner,ticket:String,witness:Witness,generation:Option<u64>,publish_pending:Option<String>}
#[derive(Default)]
struct Inner{query:QueryBroker,status:MainHotStatus,queued:Option<Queued>,source:Option<Source>,active:Option<Active>,recovery:Option<Recovery>,visible:Option<Visible>,last_visible:Option<Visible>,recovery_failed:bool,retiring:Option<MainOwner>,defer_detail:Option<String>}
#[derive(Default)]
pub(crate) struct Host{row:Mutex<Inner>,denied:AtomicBool}
pub(crate) fn enabled(app:&AppHandle)->bool{
    #[cfg(feature="top-ci")]
    if crate::main_hot_product_fixture::selected()||crate::main_hot_fixture::selected(){return false;}
    app.config().identifier==APP&&crate::preview_update::ui_hot_key(app).is_some()
}
fn state(app:&AppHandle)->tauri::State<'_,Host>{app.state::<Host>()}
fn error(e:impl std::fmt::Display)->String{e.to_string()}
fn token()->Result<String,String>{let mut b=[0u8;24];getrandom::fill(&mut b).map_err(|_|"Native official owner nonce unavailable")?;Ok(b.iter().map(|x|format!("{x:02x}")).collect())}
fn fresh(old:&MainOwner,v:&str)->Result<MainOwner,String>{let mut o=old.clone();o.version=v.into();o.session_id=token()?;o.document_generation=token()?;Ok(o)}
fn generation(app:&AppHandle)->Result<u64,String>{crate::preview_update::host_document_generation(app).ok_or("Native main document not ready".into())}
fn selected(app:&AppHandle)->Result<Selected,String>{let(v,d)=crate::official_dkts_plugin::current_signed_main_identity(app)?;Ok(Selected{version:v,digest:d})}
fn ordinary_url(app:&AppHandle,url:&str)->bool{
 if crate::lan_project_native::selected(){return url==crate::lan_project_native::TARGET;}
 ["tauri://localhost/src/index.html","http://tauri.localhost/src/index.html","https://tauri.localhost/src/index.html"].contains(&url)
}
fn normal_url(w:&WebviewWindow)->Result<String,String>{
 let u=w.url().map_err(error)?;
 if w.label()!="main"||!ordinary_url(w.app_handle(),u.as_str()){return Err("Native official main document refused".into());}Ok(u.to_string())
}
fn successor_url(base:&str,nonce:&str)->String{format!("{base}{}dkdsMainHot={nonce}",if base==crate::lan_project_native::TARGET{"&"}else{"?"})}
/// Native COM observer uses the exact already armed one-use native nonce.
pub(crate) fn lan_hot_navigation_authorized(app:&AppHandle,url:&str)->bool{
 if !enabled(app)||!crate::lan_project_native::selected(){return false;}
 state(app).row.try_lock().is_ok_and(|r|r.active.as_ref().is_some_and(|a|!a.failed&&a.docs.authorized_native_sharing_navigation(url))||r.visible.as_ref().is_some_and(|v|v.native_url==url&&generation(app).ok()==Some(v.generation)))
}
fn scoped_window(app:&AppHandle,w:&WebviewWindow)->Result<(),String>{
 if !enabled(app){return Err("Official native hot update disabled".into());}let u=w.url().map_err(error)?;
 if u.path()!="/src/index.html"||u.fragment().is_some()||u.port().is_some()||!u.username().is_empty()||u.password().is_some()||
 !matches!((u.scheme(),u.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost")))||
 (w.label()!="main"&&!w.label().starts_with(PREFIX)){return Err("Native official hot document refused".into());}Ok(())
}
fn root(app:&AppHandle)->Result<PathBuf,String>{crate::plugin_stage_ipc::installed_dir(app)}
fn external_empty(app:&AppHandle)->Result<bool,String>{
 let known=include_str!(concat!(env!("OUT_DIR"),"/tauri-builtin-plugin-ids.txt")).lines().map(str::to_owned).collect::<std::collections::BTreeSet<_>>();
 let rows=app.state::<crate::plugin_install::InstalledPlugins>().list(&root(app)?,&known)?;
 Ok(rows.packages.is_empty()&&rows.errors.is_empty())
}
fn emit_status(app:&AppHandle,view:&PublicStatus){
 use crate::main_hot_status::Status;
 crate::startup_trace::mark(match view.state{Status::Staged=>"official-hot-staged",Status::DeferredActive=>"official-hot-deferred-active",Status::DeferredUnsupported=>"official-hot-deferred-unsupported",Status::Applying=>"official-hot-applying",Status::Applied=>"official-hot-applied",Status::Rollback=>"official-hot-rollback",Status::ReconcileRequired=>"official-hot-reconcile"});
 if let Some(reason)=view.reason{crate::startup_trace::mark(match reason{Reason::LocalActive=>"official-hot-reason-local-active",Reason::LocalUnsupported=>"official-hot-reason-local-unsupported",Reason::NativeResourcesBusy=>"official-hot-reason-native-resources-busy",Reason::UnknownResourceScope=>"official-hot-reason-unknown-resource-scope",Reason::ExternalCatalogUnsupported=>"official-hot-reason-external-catalog-unsupported",Reason::OwnerChanged=>"official-hot-reason-owner-changed",Reason::Reconciliation=>"official-hot-reason-reconciliation"});}
 // Scope to the existing native main window, no generic renderer event permission.
 if let (Some(w),Ok(value))=(app.get_webview_window("main"),serde_json::to_string(view)){
   let _=w.eval(format!("window.DKDSTauriMainHotUpdateHost?.acceptNativeStatus({value})"));
 }
}
fn provider()->connectivity::Provider{connectivity::Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()}}
fn unknown_resources(app:&AppHandle)->bool{connectivity::hosted_snapshot(app).is_err()}
pub(crate) fn rights_denied(app:&AppHandle,w:&WebviewWindow)->bool{
 enabled(app)&&(w.label().starts_with(PREFIX)||w.label()=="main"&&state(app).denied.load(Ordering::Acquire))
}
/// Native official Check only, after private Core query confirmation.
pub(crate) fn capability(app:&AppHandle,w:&WebviewWindow)->bool{
 if !enabled(app)||rights_denied(app,w){return false;}
 let Ok(url)=normal_url(w)else{return false};let Ok(g)=generation(app)else{return false};let Ok(selected)=selected(app)else{return false};
 if crate::lan_project_native::selected()&&!crate::lan_project_native::hot_document_attested(app){return false;}
 state(app).row.lock().is_ok_and(|r|r.queued.is_none()&&r.source.is_none()&&r.active.is_none()&&r.recovery.is_none()&&!r.recovery_failed&&r.query.read(g,&url,&selected).is_some_and(|s|s.result.supported))
}
/// Finite code naming what deferred the last attempt, so the user can end it.
pub(crate) fn deferred_reason(app:&AppHandle)->Option<String>{
 use crate::main_hot_status::Status;
 if !enabled(app){return None;}
 let host=state(app);let row=host.row.lock().ok()?;let view=row.status.read()?;
 if !matches!(view.state,Status::DeferredActive|Status::DeferredUnsupported){return None;}
 row.defer_detail.clone().or_else(||serde_json::to_value(view.reason?).ok()?.as_str().map(str::to_owned))
}
fn finite_code(value:Option<&Value>)->Option<String>{
 value.and_then(Value::as_str).filter(|v|!v.is_empty()&&v.len()<=64&&v.bytes().all(|b|b.is_ascii_alphabetic()||b==b'-'||b==b'_')).map(str::to_owned)
}
pub(crate) fn public_status(app:&AppHandle)->Option<PublicStatus>{if !enabled(app){return None;}state(app).row.lock().ok()?.status.read()}
/// The user approved this version and it is already selected on disk. What
/// keeps the page from handing over (a service, an open window, a draft) must
/// not keep the update waiting: close as usual, with the usual measurement and
/// project checks, and start again in the new version.
pub(crate) fn restart_into_pending(app:&AppHandle){
 let app=app.clone();
 tauri::async_runtime::spawn(async move{
   // Let the page finish releasing the attempt first.
   tokio::time::sleep(std::time::Duration::from_millis(400)).await;
   for (label,window) in app.webview_windows(){if label!="main"{let _=window.close();}}
   for _ in 0..60{
     if app.webview_windows().keys().all(|label|label=="main")&&!app.state::<crate::activity_windows::ActivityWindows>().busy(){break;}
     tokio::time::sleep(std::time::Duration::from_millis(250)).await;
   }
   if let Some(main)=app.get_webview_window("main"){
     crate::startup_trace::mark("official-hot-restart-requested");
     let _=crate::close_ipc::request_renderer(&main,crate::close_guard::CloseIntent::Restart);
   }
 });
}
/// Cancel only a still-queued approval in the same actual native document.
/// No source lease, native resource hold, transaction or unrelated token can
/// be canceled by this delivery watchdog. Signed pending archive stays intact.
fn cancel_queued_delivery(app:&AppHandle,w:&WebviewWindow,token:&str,reason:Reason)->Result<bool,String>{
 let _url=normal_url(w)?;let g=generation(app)?;let host=state(app);
 let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
 let Some(view)=row.cancel_unconsumed(token,g,host.denied.load(Ordering::Acquire),reason)? else{return Ok(false)};
 drop(row);crate::startup_trace::mark("official-hot-queued-delivery-deferred");emit_status(app,&view);restart_into_pending(app);Ok(true)
}
impl Inner{
 fn cancel_unconsumed(&mut self,token:&str,g:u64,denied:bool,reason:Reason)->Result<Option<PublicStatus>,String>{
   if self.source.is_some()||self.active.is_some()||self.recovery.is_some()||self.visible.is_some()||self.recovery_failed||denied{return Ok(None);}
   let Some(approval)=self.queued.as_ref().filter(|q|q.token==token&&q.approval.native_generation==g).map(|q|q.approval.clone())else{return Ok(None)};
   let view=self.status.defer(&approval,reason)?;self.queued=None;Ok(Some(view))
 }
}
fn watch_queued_delivery(w:&WebviewWindow,token:String){
 let expiry=w.clone();
 tauri::async_runtime::spawn(async move{
   tokio::time::sleep(std::time::Duration::from_secs(30)).await;
   let _=cancel_queued_delivery(expiry.app_handle(),&expiry,&token,Reason::OwnerChanged);
 });
}
/// Invoked solely by successful existing native signed Install, not renderer
/// IPC. The authorized exact pending archive remains staged until Core idle.
pub(crate) fn schedule(app:&AppHandle,w:&WebviewWindow,v:&str,digest:&str)->Result<bool,String>{
 if !capability(app,w){return Ok(false);}
 let url=normal_url(w)?;let g=generation(app)?;let selected=selected(app)?;let state=state(app);
 let queued={
   let mut row=state.row.lock().map_err(|_|"Native official hot state unavailable")?;
   if row.queued.is_some()||row.source.is_some()||row.active.is_some(){return Ok(false);}
   let support=row.query.consume(g,&url,&selected)?;
   let approval=Approval{owner:support.source.owner.clone(),native_generation:g,old_digest:selected.digest,version:v.into(),package_digest:digest.into()};
   let view=row.status.stage(approval.clone())?;row.defer_detail=None;
   let queued=Queued{token:token()?,approval,source:support.source,retries:0};row.queued=Some(queued.clone());(queued,view)
 };
 emit_status(app,&queued.1);
 let w=w.clone();let nonce=queued.0.token;
 // Exact queued-delivery watchdog only: after any Source/lease acquisition
 // it is powerless. Never stop an active plugin/project/measurement.
 watch_queued_delivery(&w,nonce.clone());
 // The signed Install Promise returns first. Actual local preflight is still
 // mandatory and may defer if a UI callback or measurement remains active.
 tauri::async_runtime::spawn(async move{tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    if normal_url(&w).is_err(){return;}
    let token=serde_json::to_string(&nonce).unwrap_or_default();
    if token.is_empty()||w.eval(format!("window.DKDSTauriMainHotUpdateHost?.acceptNativeApply({token});")).is_err(){
       crate::startup_trace::mark("official-hot-native-apply-eval-failed");
       let _=cancel_queued_delivery(w.app_handle(),&w,&nonce,Reason::OwnerChanged);
    }else{crate::startup_trace::mark("official-hot-native-apply-dispatched");}
 });
 Ok(true)
}
fn exact(a:&Active,w:&WebviewWindow,o:&MainOwner)->bool{
 if w.label()==a.label{return a.preview_started&&a.docs.scope(&a.label,1,o);}
 if w.label()!="main"{return false;}
 let Ok(url)=w.url()else{return false};
 let Some(base)=a.docs.base_url()else{return false};let expected=a.nonce.as_ref().map(|n|successor_url(&base,n)).unwrap_or(base);
 if url.as_str()!=expected||generation(w.app_handle()).ok().is_some_and(|g|g!=a.generation){return false;}
 a.docs.scope("main",a.generation,o)
}
fn descriptor(a:&Active,owner:&MainOwner,phase:&str)->Result<Value,String>{
 let j=a.callbacks.transaction().journal();let mut value=if phase=="rollback"{
   json!({"kind":"main-workspace","publicationProtocol":"private-ack-v1","visibilityProtocol":"durable-ui-v1","phase":phase,"ticket":j.rollback_ticket,"rollbackOfTicket":j.ticket,"owner":owner,"previousOwner":j.old,
   "pending":{"version":j.old.version,"packageDigest":j.old_package_digest},"checkpoint":{"owner":j.old,"oldPackageDigest":j.old_package_digest,
   "leaseId":j.lease_id,"receipt":j.checkpoint_receipt,"digest":j.checkpoint_digest,"snapshot":a.callbacks.transaction().checkpoint()}})
 }else{json!({"kind":"main-workspace","publicationProtocol":"private-ack-v1","visibilityProtocol":"durable-ui-v1","phase":phase,"ticket":j.ticket,"owner":owner,"previousOwner":j.old,"pending":j.pending,
    "checkpoint":{"owner":j.old,"leaseId":j.lease_id,"receipt":j.checkpoint_receipt,"digest":j.checkpoint_digest,"snapshot":a.callbacks.transaction().checkpoint()}})};
 if phase!="preview"{if let Admission::Connected(admission)=a.callbacks.admission(){
   let p=admission.candidate(owner).ok_or("Native connected candidate receipt unavailable")?;
   value["connectionLeaseId"]=json!(p.target.lease_id);value["connectivityLeaseId"]=json!(p.provider.lease_id);
   value["privateConnectionReceipt"]=json!(p.target);value["privateConnectivityReceipt"]=json!(p.provider);
 }}
 Ok(value)
}
fn args(request:&Value)->Result<(MainOwner,String,String),String>{
 Ok((serde_json::from_value(request["owner"].clone()).map_err(error)?,request["ticket"].as_str().ok_or("Native hot ticket missing")?.into(),
 request["checkpointReceipt"].as_str().ok_or("Native checkpoint receipt missing")?.into()))
}
fn recovery_exact(r:&Recovery,w:&WebviewWindow,owner:&MainOwner)->bool{
 &r.owner==owner&&normal_url(w).is_ok()&&r.generation.is_none_or(|g|generation(w.app_handle()).ok()==Some(g))
}
/// Actual native page-start observer. true means the native existing socket
/// is still privately held and may not be closed by generic navigation.
pub(crate) fn page_started(app:&AppHandle,label:&str,url:&tauri::Url)->bool{
 if !enabled(app){return false;}
 let host=state(app);let Ok(mut row)=host.row.lock()else{return false};
 if let Some(a)=row.active.as_mut(){
   if label==a.label{if a.docs.preview_started(label,url.as_str(),1,true).is_ok(){a.preview_started=true;crate::startup_trace::mark("official-hot-preview-native-start-attested");}else{a.failed=true;crate::startup_trace::mark("official-hot-preview-native-start-refused");}return false;}
   if label!="main"{return false;}
   let preserve=matches!(a.callbacks.admission(),Admission::Connected(_));
   let result=(||{
      let g=a.generation.checked_add(1).ok_or("Native document generation exhausted")?;
      let(owner,rollback)=a.docs.main_started(url.as_str(),g)?;
      let nonce=url.query_pairs().find(|(k,_)|k=="dkdsMainHot").map(|(_,v)|v.into_owned()).ok_or("Native hot navigation nonce absent")?;
      if rollback{
         let ticket=a.callbacks.transaction().journal().rollback_ticket.clone().ok_or("Native rollback ticket absent")?;
         if let Admission::Connected(c)=a.callbacks.admission_mut(){c.observe_rollback(owner.clone(),&ticket)?;}
         a.callbacks.observe_rollback(&nonce,&a.next,owner)?;
      }else{
         let ticket=a.callbacks.transaction().journal().ticket.clone();
         if let Admission::Connected(c)=a.callbacks.admission_mut(){c.observe(&owner,&ticket,&nonce)?;}
         a.callbacks.observe_reload(&nonce,&a.old,owner)?;
      }
      a.generation=g;a.nonce=Some(nonce);Ok::<(),String>(())
   })();
   if result.is_err(){
      // Unknown document cannot act. Keep any already-held idle socket
      // reserved rather than silently disconnect it; require reconciliation.
      a.failed=true;a.docs.revoke();let approval=a.approval.clone();let _=row.status.reconcile(&approval).map(|v|emit_status(app,&v));
   }
   return preserve;
 }
 if label!="main"{return false;}
 let ordinary=ordinary_url(app,url.as_str());
 // Native selector may be committed, but a prior local UI callback did not
 // acknowledge itself. Reconcile its displayed status, do not force-close.
 row.last_visible=None;
 if let Some(v)=row.visible.take(){
    if let Some(a)=v.approval.as_ref(){let _=row.status.reconcile(a).map(|v|emit_status(app,&v));}
    // No ordinary startup or socket teardown from an unexpected navigation
    // in the final-authorized-but-undelivered transaction interval.
    host.denied.store(true,Ordering::Release);row.recovery_failed=true;row.query.invalidate_queries();return v.connected;
 }
 if row.source.as_ref().is_some_and(|s|s.witness.is_none()){row.source.take();}
 if row.source.is_some()||row.recovery.is_some(){
    host.denied.store(true,Ordering::Release);row.recovery_failed=true;row.query.invalidate_queries();return row.source.as_ref().is_some_and(|s|s.lease.is_some());
 }
 if let Some(q)=row.queued.take(){let _=row.status.defer(&q.approval,Reason::OwnerChanged).map(|v|emit_status(app,&v));}
 let next=row.query.live.current_generation().unwrap_or(0).saturating_add(1);
 if let Ok(old)=row.query.ordinary_started(next){row.retiring=old;}
 // On a fresh process, automatically inspect the native signed interruption
 // journal before ordinary Core startup. No socket from an old process is
 // inherited and no device reconnect is attempted.
 if ordinary&&row.query.live.current_generation().is_none()&&row.retiring.is_none()&&!row.recovery_failed{
   match MainHotRecoverySelector::open(app){
    Ok(None)=>{if crate::official_dkts_plugin::promote_higher_baseline(app).is_err(){host.denied.store(true,Ordering::Release);row.recovery_failed=true;}},
    Ok(Some(mut selector))=>{
      host.denied.store(true,Ordering::Release);
      let result:Result<Recovery,String>=(||{let old=selector.original().clone();let owner=fresh(&old,selector.target_version())?;let ticket=selector.arm(owner.clone())?;
        let w=match app.state::<Gate>().reserve(&owner,&provider(),||connectivity::hosted_snapshot(app))?{connectivity::Reservation::Ready(w)=>w,_=>return Err("Native recovery resources not idle".into())};
        selector.install_original(app,&owner,&ticket)?;Ok(Recovery{selector,owner,ticket,witness:w,generation:None,publish_pending:None})
      })();
      match result{Ok(r)=>row.recovery=Some(r),Err(_)=>row.recovery_failed=true}
    },
    Err(_)=>{host.denied.store(true,Ordering::Release);row.recovery_failed=true;}
   }
 }
 false
}
pub(crate) fn preview_finished(app:&AppHandle,label:&str,url:&tauri::Url){
 if !label.starts_with(PREFIX)||!enabled(app){return;}
 let host=state(app);let Ok(row)=host.row.lock()else{return};
 if let Some(a)=row.active.as_ref().filter(|a|a.label==label){
   if !a.failed&&a.preview_started&&a.docs.scope(label,1,&a.preview)&&url.path()=="/src/index.html"&&url.query().is_none()&&url.fragment().is_none()&&url.port().is_none()&&url.username().is_empty()&&url.password().is_none()&&matches!((url.scheme(),url.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost"))){
      crate::startup_trace::mark("official-hot-preview-native-finished");
   }else{crate::startup_trace::mark("official-hot-preview-native-finish-refused");}
 }
}
/// Call AFTER existing normal navigation cleanup and actual delegate
/// PageLoad finished. No generic session termination is performed here.
pub(crate) fn navigation_finished(app:&AppHandle){
 if !enabled(app){return;}let host=state(app);let Ok(mut row)=host.row.lock()else{return};
 if let Some(old)=row.retiring.as_ref(){
   if app.state::<Gate>().retire_live_document(old,||connectivity::hosted_snapshot(app)).unwrap_or(false){row.retiring=None;}
 }
}

#[cfg(test)]
mod queued_delivery_tests{
 use super::*;
 #[test]
 fn only_exact_unconsumed_delivery_can_defer_and_keep_signed_pending_version(){
   use crate::main_hot_status::Status;
   let mut row=Inner::default();let gate=Gate::default();
   let url="tauri://localhost/src/index.html";let selection=Selected{version:"0.8.264".into(),digest:"a".repeat(64)};
   let q=row.query.issue(1,url,selection.clone(),&gate).unwrap();
   let scope=CoreScope{plugin_id:ID.into(),version:selection.version.clone(),project_id:"p".into(),tab_id:"t".into(),activity_id:ACTIVITY.into()};
   let owner=row.query.bind(&q.token,1,url,&selection,scope).unwrap();
   row.query.confirm(&q.token,1,url,&selection,&owner,SupportResult{supported:true,reason:None}).unwrap();
   let source=row.query.consume(1,url,&selection).unwrap().source;
   let approval=Approval{owner,native_generation:1,old_digest:selection.digest,version:"0.8.265".into(),package_digest:"b".repeat(64)};
   row.status.stage(approval.clone()).unwrap();row.queued=Some(Queued{token:"one-use".into(),approval,source,retries:0});
   assert!(row.cancel_unconsumed("another",1,false,Reason::OwnerChanged).unwrap().is_none());
   assert!(row.cancel_unconsumed("one-use",2,false,Reason::OwnerChanged).unwrap().is_none());
   assert!(row.cancel_unconsumed("one-use",1,true,Reason::OwnerChanged).unwrap().is_none());
   assert_eq!(row.status.read().unwrap().state,Status::Staged);
   let view=row.cancel_unconsumed("one-use",1,false,Reason::OwnerChanged).unwrap().unwrap();
   assert_eq!(view.state,Status::DeferredUnsupported);assert_eq!(view.current_version,"0.8.264");assert_eq!(view.pending_version.as_deref(),Some("0.8.265"));
   assert!(row.queued.is_none());assert!(row.cancel_unconsumed("one-use",1,false,Reason::OwnerChanged).unwrap().is_none());assert!(gate.unbound_live());
 }
}
include!("main_hot_official_rpc.rs");
