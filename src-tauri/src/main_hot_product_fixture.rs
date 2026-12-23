#[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
mod enabled{
// Hosted-only integration of actual DKTS signed selector with native main
// owner/window callbacks. No product command is enabled by this module.
use serde_json::{json,Value};
use std::{path::PathBuf,sync::Mutex};
use tauri::{AppHandle,Manager,WebviewUrl,WebviewWindow,WebviewWindowBuilder,webview::NewWindowResponse};
use crate::{connectivity_hot_idle::{self as connectivity,Gate,Witness},
    main_hot_native_documents::{NativeDocuments,OfflineAdmission},
    main_hot_callbacks::{MainCallbacks,NativeAdmission},main_hot_transaction::{MainOwner,Pending,Phase,ReadyReceipt,ProviderReady,Transaction,WorkspaceSnapshot},
    main_hot_connected_admission::{ConnectedAdmission,RuntimeAccess},tcp_runtime::{TcpRuntime,ExistingLease},tcp_existing_hot_receipts::ExistingReceiptPair,tcp_hot_receipt::{NativeGrant,Witness as TargetWitness,ProviderWitness},
    official_dkts_plugin::{MainHotPin,SignedMainSelector,MainHotRecoverySelector,pin_main_hot,verify_main_hot_pin,stage_disposable_pending}};
const ID:&str="com.dkts.keithley-4200";
const ACTIVITY:&str="dkts-keithley-4200";
const APP:&str="studio.dk.test.tauripreview";
const PREFIX:&str="dkds-main-hot-preview-";
type Probe=Box<dyn Fn()->Result<connectivity::Counts,String>+Send+Sync>;
struct RuntimeHandle(AppHandle);
impl RuntimeAccess for RuntimeHandle{fn with<T>(&self,callback:impl FnOnce(&TcpRuntime)->T)->T{callback(self.0.state::<TcpRuntime>().inner())}}
type Connected=ConnectedAdmission<RuntimeHandle,Probe>;
enum Admission{Offline(OfflineAdmission<Probe>),Connected(Connected)}
impl NativeAdmission for Admission{
 fn still_held(&self,old:&MainOwner)->bool{match self{Self::Offline(a)=>a.still_held(old),Self::Connected(a)=>a.still_held(old)}}
 fn exact_document(&self,owner:&MainOwner)->bool{match self{Self::Offline(a)=>a.exact_document(owner),Self::Connected(a)=>a.exact_document(owner)}}
 fn accepts_provider_ready(&self,r:&ReadyReceipt)->bool{match self{Self::Offline(a)=>a.accepts_provider_ready(r),Self::Connected(a)=>a.accepts_provider_ready(r)}}
 fn can_publish(&self,o:&MainOwner,t:&str,c:&str)->bool{match self{Self::Offline(a)=>a.can_publish(o,t,c),Self::Connected(a)=>a.can_publish(o,t,c)}}
 fn publish(&mut self,o:&MainOwner,t:&str,c:&str)->Result<(),String>{match self{Self::Offline(a)=>a.publish(o,t,c),Self::Connected(a)=>a.publish(o,t,c)}}
 fn defer(&mut self,o:&MainOwner)->Result<(),String>{match self{Self::Offline(a)=>a.defer(o),Self::Connected(a)=>a.defer(o)}}
}
type Callback=MainCallbacks<SignedMainSelector,Admission>;
fn connected()->bool{selected()&&std::env::var("DKDS_SIGNED_MAIN_CONNECTED_PROOF").as_deref()==Ok("1")}
fn preflight_required()->bool{connected()||std::env::var("DKDS_SIGNED_MAIN_PREFLIGHT_PROOF").as_deref()==Ok("1")}
fn actual_connected_snapshot(app:&AppHandle)->Result<connectivity::Counts,String>{connectivity::hosted_snapshot(app)}

pub(crate) fn selected()->bool{
    cfg!(all(windows,feature="top-ci",feature="preview-updater"))&&
    std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")&&
    std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-main-hot-signed-proof")
}
struct Source{owner:MainOwner,pin:MainHotPin,witness:Option<Witness>,documents:NativeDocuments,generation:u64,connected_lease:Option<ExistingLease>,pair:Option<ExistingReceiptPair>}
impl Source{
 fn witness(&self)->Result<&Witness,String>{self.witness.as_ref().ok_or("Native source not reserved".into())}
 fn verified(&self,app:&AppHandle)->bool{
   let Ok(witness)=self.witness()else{return false};
   match &self.connected_lease{Some(lease)=>app.state::<Gate>().verify_connected(witness,app.state::<TcpRuntime>().inner(),lease,||actual_connected_snapshot(app)),
     None=>app.state::<Gate>().verify_idle(witness,||connectivity::hosted_snapshot(app))}
 }
 fn abort(&self,app:&AppHandle)->Result<(),String>{
   let witness=self.witness()?;
   if let Some(lease)=self.connected_lease.as_ref(){app.state::<Gate>().abort_connected(witness,app.state::<TcpRuntime>().inner(),lease)}
   else{app.state::<Gate>().abort(witness)}
 }
}
struct Active{
    callbacks:Callback,documents:NativeDocuments,old:MainOwner,preview:MainOwner,next:MainOwner,rollback:Option<MainOwner>,
    label:String,main_generation:u64,preview_started:bool,main_nonce:Option<String>,failure:Option<String>,
}
#[derive(Default)]
pub(crate) struct Host{inner:Mutex<Inner>,denied:std::sync::atomic::AtomicBool,device_ops:std::sync::atomic::AtomicU64}
struct RecoveryActive{selector:MainHotRecoverySelector,owner:MainOwner,ticket:String,witness:Witness,generation:Option<u64>,completed:bool}
#[derive(Default)]
struct Inner{source:Option<Source>,active:Option<Active>,recovery:Option<RecoveryActive>,recovery_error:Option<String>,live:Option<(MainOwner,u64)>}
fn state(app:&AppHandle)->tauri::State<'_,Host>{app.state::<Host>()}
pub(crate) fn record_device_operation(app:&AppHandle){
    let enabled=selected();
    #[cfg(feature="official-hot-main-proof")]
    let enabled=enabled||crate::main_hot_product_e2e::selected(app);
    if enabled&&app.config().identifier==APP{state(app).device_ops.fetch_add(1,std::sync::atomic::Ordering::AcqRel);}
}
#[cfg(feature="official-hot-main-proof")]
pub(crate) fn device_operation_count(app:&AppHandle)->u64{state(app).device_ops.load(std::sync::atomic::Ordering::Acquire)}
fn error(e:impl std::fmt::Display)->String{e.to_string()}
fn nonce()->Result<String,String>{
    let mut b=[0u8;24];getrandom::fill(&mut b).map_err(|_|"Native signed main nonce unavailable")?;Ok(b.iter().map(|x|format!("{x:02x}")).collect())
}
fn owner_next(old:&MainOwner,version:&str)->Result<MainOwner,String>{
    let mut n=old.clone();n.version=version.into();n.session_id=nonce()?;n.document_generation=nonce()?;Ok(n)
}
fn scope(app:&AppHandle,w:&WebviewWindow)->Result<(),String>{
    if !selected()||app.config().identifier!=APP{return Err("Hosted signed main proof disabled".into());}
    let url=w.url().map_err(error)?;
    if !matches!((url.scheme(),url.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost")))||
      url.path()!="/src/index.html"||url.port().is_some()||!url.username().is_empty()||url.password().is_some()||url.fragment().is_some()||
      (w.label()!="main"&&!w.label().starts_with(PREFIX)){return Err("Hosted signed main document refused".into());}
    Ok(())
}
fn root(app:&AppHandle)->Result<PathBuf,String>{crate::plugin_stage_ipc::installed_dir(app)}
fn crash_mode(value:&str)->bool{std::env::var("DKDS_SIGNED_MAIN_CRASH_PHASE").as_deref()==Ok(value)}
fn recovery_exact(r:&RecoveryActive,w:&WebviewWindow,owner:&MainOwner)->bool{
    w.label()=="main"&&&r.owner==owner&&w.url().is_ok_and(|u|u.path()=="/src/index.html"&&u.query().is_none()&&u.fragment().is_none())&&
    r.generation.is_none_or(|g|native_generation(w.app_handle()).ok()==Some(g))
}
fn native_generation(app:&AppHandle)->Result<u64,String>{crate::preview_update::host_document_generation(app).ok_or("Native main document not complete".into())}
fn exact(a:&Active,w:&WebviewWindow,o:&MainOwner)->bool{
    if w.label()==a.label{return a.preview_started&&a.documents.scope(&a.label,1,o);}
    if w.label()!="main"{return false;}
    let actual=w.url().ok();let nonce=actual.as_ref().and_then(|url|url.query_pairs().find(|(k,_)|k=="dkdsMainHot").map(|(_,v)|v.into_owned()));
    if a.main_nonce!=nonce||actual.as_ref().is_none_or(|url|match a.main_nonce.as_ref(){
        Some(n)=>url.query()!=Some(format!("dkdsMainHot={n}").as_str()),None=>url.query().is_some()
    })||native_generation(w.app_handle()).ok().is_some_and(|g|g!=a.main_generation){return false;}
    a.documents.scope("main",a.main_generation,o)
}
fn descriptor(a:&Active,owner:&MainOwner,phase:&str)->Value{
    let t=a.callbacks.transaction();let j=t.journal();
    let mut value=if phase=="rollback"{
        json!({"kind":"main-workspace","phase":"rollback","ticket":j.rollback_ticket,"rollbackOfTicket":j.ticket,"owner":owner,"previousOwner":j.old,
          "pending":{"version":j.old.version,"packageDigest":j.old_package_digest},"checkpoint":{"owner":j.old,"oldPackageDigest":j.old_package_digest,
          "leaseId":j.lease_id,"receipt":j.checkpoint_receipt,"digest":j.checkpoint_digest,"snapshot":t.checkpoint()}})
    }else{
        json!({"kind":"main-workspace","phase":phase,"ticket":j.ticket,"owner":owner,"previousOwner":j.old,"pending":j.pending,
          "checkpoint":{"owner":j.old,"leaseId":j.lease_id,"receipt":j.checkpoint_receipt,"digest":j.checkpoint_digest,"snapshot":t.checkpoint()}})
    };
    if phase!="preview"{
       if let Admission::Connected(admission)=a.callbacks.admission(){
           if let Some(pair)=admission.candidate(owner){
              value["connectionLeaseId"]=json!(pair.target.lease_id);
              value["connectivityLeaseId"]=json!(pair.provider.lease_id);
              value["privateConnectionReceipt"]=json!(pair.target);
              value["privateConnectivityReceipt"]=json!(pair.provider);
           }
       }
    }
    value
}
fn args(value:&Value)->Result<(MainOwner,String,String),String>{
    let owner=serde_json::from_value(value["owner"].clone()).map_err(error)?;
    let ticket=value["ticket"].as_str().ok_or("Native signed main ticket missing")?.to_owned();
    let receipt=value["checkpointReceipt"].as_str().ok_or("Native signed main receipt missing")?.to_owned();Ok((owner,ticket,receipt))
}
pub(crate) fn rights_denied(app:&AppHandle,w:&WebviewWindow)->bool{
    if !selected()||app.config().identifier!=APP{return false;}
    if w.label().starts_with(PREFIX){return true;}
    w.label()=="main"&&state(app).denied.load(std::sync::atomic::Ordering::Acquire)
}
/// Called from actual Tauri native page-start observer, not renderer IPC.
pub(crate) fn page_started(app:&AppHandle,label:&str,url:&tauri::Url){
    if !selected()||app.config().identifier!=APP{return;}
    let state=state(app);let Ok(mut row)=state.inner.lock()else{return};
    if crash_mode("recover")&&label=="main"{
        state.denied.store(true,std::sync::atomic::Ordering::Release);
        if row.recovery.is_some()||row.recovery_error.is_some(){
            row.recovery_error=Some("Unexpected navigation during fresh-process signed recovery".into());app.state::<Gate>().revoke();return;
        }
        let recovery=(||{
            if url.path()!="/src/index.html"||url.query().is_some()||url.fragment().is_some()||url.port().is_some()||
               !url.username().is_empty()||url.password().is_some()||!matches!((url.scheme(),url.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost"))){
                return Err("Fresh-process signed recovery document refused".into());
            }
            let mut selector=MainHotRecoverySelector::open(app)?.ok_or("No exact interrupted signed hot transaction")?;
            let original=selector.original().clone();let owner=owner_next(&original,&original.version)?;
            let ticket=selector.arm(owner.clone())?;
            let provider=connectivity::Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()};
            let witness=match app.state::<Gate>().reserve(&owner,&provider,||connectivity::hosted_snapshot(app))?{
                connectivity::Reservation::Ready(w)=>w,connectivity::Reservation::Deferred=>return Err("Fresh-process native resources not idle".into())
            };
            selector.install_original(app,&owner,&ticket)?;
            Ok(RecoveryActive{selector,owner,ticket,witness,generation:None,completed:false})
        })();
        match recovery{Ok(r)=>{println!("MAIN_SIGNED_NATIVE fresh-process old selector recovery armed");row.recovery=Some(r);},Err(e)=>{row.recovery_error=Some(e);app.state::<Gate>().revoke();}}
        return;
    }
    let Some(a)=row.active.as_mut()else{
        if label=="main"&&row.source.is_some(){app.state::<Gate>().revoke();row.source.take();}
        return;
    };
    if a.callbacks.rights_published(){return;}
    let result=(||{
        if label==a.label{
            a.documents.preview_started(label,url.as_str(),1,true)?;
            a.preview_started=true;return Ok::<_,String>(());
        }
        if label!="main"{return Ok(());}
        let generation=a.main_generation.checked_add(1).ok_or("Native main document generation exhausted")?;
        let (owner,rollback)=a.documents.main_started(url.as_str(),generation)?;
        let nonce=url.query_pairs().find(|(k,_)|k=="dkdsMainHot").map(|(_,v)|v.into_owned()).ok_or("Native main nonce missing")?;
        if rollback{
            let ticket=a.callbacks.transaction().journal().rollback_ticket.clone().ok_or("Native rollback ticket absent")?;
            if let Admission::Connected(admission)=a.callbacks.admission_mut(){admission.observe_rollback(owner.clone(),&ticket)?;}
            a.callbacks.observe_rollback(&nonce,&a.next,owner)?;
        }else{
            let ticket=a.callbacks.transaction().journal().ticket.clone();
            if let Admission::Connected(admission)=a.callbacks.admission_mut(){admission.observe(&owner,&ticket,&nonce)?;}
            a.callbacks.observe_reload(&nonce,&a.old,owner)?;
        }
        a.main_generation=generation;a.main_nonce=Some(nonce);Ok(())
    })();
    if let Err(e)=result{a.failure=Some(e);a.documents.revoke();app.state::<Gate>().revoke();}
}
/// Exact actual PageLoad event after native document/receipt observer. The
/// default ordinary close_all remains unchanged for every other navigation.
pub(crate) fn preserve_tcp_on_page_start(app:&AppHandle,label:&str,url:&tauri::Url)->bool{
    if !connected()||label!="main"||app.config().identifier!=APP{return false;}
    let state=state(app);let Ok(row)=state.inner.lock()else{return false};
    let Some(a)=row.active.as_ref()else{return false};
    let Some(nonce)=a.main_nonce.as_ref()else{return false;};
    if a.failure.is_some()||url.path()!="/src/index.html"||url.query()!=Some(format!("dkdsMainHot={nonce}").as_str()){return false;}
    let owner=match a.callbacks.transaction().journal().phase{Phase::Reloading=>&a.next,Phase::RollingBack=>match a.rollback.as_ref(){Some(x)=>x,None=>return false},_=>return false};
    match a.callbacks.admission(){Admission::Connected(admission)=>admission.candidate(owner).is_some(),_=>false}
}
pub(crate) async fn rpc(app:AppHandle,w:WebviewWindow,op:String,request:Value)->Result<Value,String>{
    scope(&app,&w)?;
    let state=state(&app);
    match op.as_str(){
      "trace"=>{let stage=request["stage"].as_str().filter(|s|s.len()<=80).unwrap_or("unknown");println!("MAIN_SIGNED_NATIVE {stage}");Ok(json!(true))},
      "simulator-endpoint"=>{
        if !connected()||w.label()!="main"||state.denied.load(std::sync::atomic::Ordering::Acquire){return Err("Connected fixture endpoint unavailable".into());}
        let peer=app.state::<crate::device_fixture::Fixture>().peer();Ok(json!({"host":"127.0.0.1","port":peer.port()}))
      },
      "simulator-arm-delay"=>{
        if !connected()||w.label()!="main"||state.denied.load(std::sync::atomic::Ordering::Acquire){return Err("Connected fixture delay unavailable".into());}
        Ok(json!(app.state::<crate::device_fixture::Fixture>().arm_connected_delay()))
      },
      "simulator-stats"=>{
        if !connected()||w.label()!="main"{return Err("Connected fixture witness unavailable".into());}
        Ok(app.state::<crate::device_fixture::Fixture>().connected_witness())
      },
      "bootstrap"=>{
        let row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        if let Some(e)=row.recovery_error.as_ref(){return Err(e.clone());}
        if let Some(r)=row.recovery.as_ref(){
            if recovery_exact(r,&w,&r.owner){return r.selector.bootstrap();}
            return Err("Fresh-process signed recovery bootstrap scope stale".into());
        }
        let Some(a)=row.active.as_ref()else{return Ok(Value::Null)};
        if let Some(e)=a.failure.as_ref(){return Err(e.clone());}
        let j=a.callbacks.transaction().journal();
        if w.label()==a.label&&j.phase==Phase::Prepared&&exact(a,&w,&a.preview){return Ok(descriptor(a,&a.preview,"preview"));}
        if j.phase==Phase::Reloading&&exact(a,&w,&a.next){return Ok(descriptor(a,&a.next,"restore"));}
        if j.phase==Phase::RollingBack{
          let old=a.rollback.as_ref().ok_or("Native rollback document absent")?;
          if exact(a,&w,old){return Ok(descriptor(a,old,"rollback"));}
        }
        Err("Native signed main bootstrap scope stale".into())
      },
      "old-scope"=>{
        let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        if w.label()!="main"||row.source.is_some()||row.active.is_some()||app.webview_windows().keys().any(|k|k!="main"){
            return Err("Exclusive original signed main required".into());
        }
        let version=request["pendingVersion"].as_str().ok_or("Approved pending version absent")?;
        let digest=request["packageDigest"].as_str().ok_or("Approved pending digest absent")?;
        stage_disposable_pending(&app,&w,version,digest)?;
        let pin=pin_main_hot(&app,&w,version,digest)?;
        let field=|k:&str|request[k].as_str().filter(|v|!v.is_empty()&&v.len()<=128&&!v.chars().any(char::is_control)).map(str::to_owned).ok_or("Native original scope invalid");
        if request["activityId"].as_str()!=Some(ACTIVITY){return Err("Original DKTS activity not active".into());}
        let generation=native_generation(&app)?;
        let project=field("projectId")?;let tab=field("tabId")?;
        let owner=if let Some((known,g))=row.live.as_ref(){
           if *g!=generation||known.version!=pin.old_version()||known.project_id!=project||known.tab_id!=tab||known.activity_id!=ACTIVITY{return Err("Native repeated source owner scope stale".into());}
           known.clone()
        }else{
           let owner=MainOwner{plugin_id:ID.into(),owner_id:"main-workspace".into(),project_id:project,tab_id:tab,activity_id:ACTIVITY.into(),
               session_id:nonce()?,document_generation:nonce()?,version:pin.old_version().into()};
           if preflight_required(){row.live=Some((owner.clone(),generation));}owner
        };
        let documents=NativeDocuments::new(owner.clone(),generation,w.url().map_err(error)?.as_str())?;
        if preflight_required(){
          row.source=Some(Source{owner:owner.clone(),pin,witness:None,documents,generation,connected_lease:None,pair:None});
          println!("MAIN_SIGNED_NATIVE exact source only, native resources NOT held before local preflight");
          return Ok(json!({"owner":owner,"preflightRequired":true,"connected":connected()}));
        }
        let provider=connectivity::Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()};
        let witness=match app.state::<Gate>().reserve(&owner,&provider,||connectivity::hosted_snapshot(&app))?{
            connectivity::Reservation::Ready(w)=>w,connectivity::Reservation::Deferred=>return Err("Hosted connectivity resources not idle".into()),
        };
        row.source=Some(Source{owner:owner.clone(),pin,witness:Some(witness.clone()),documents,generation,connected_lease:None,pair:None});
        println!("MAIN_SIGNED_NATIVE zero resource source and signed pending selector verified");
        Ok(json!({"owner":owner,"connectivityWitness":witness}))
      },
      "preflight-reserve"=>{
        if !preflight_required()||w.label()!="main"{return Err("Native source preflight reservation disabled".into());}
        let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        if row.active.is_some(){return Err("Native preflight source changed".into());}
        let s=row.source.as_mut().ok_or("Native preflight source missing")?;
        let owner:MainOwner=serde_json::from_value(request["owner"].clone()).map_err(error)?;
        let token=request["preflightId"].as_str().filter(|x|!x.is_empty()&&x.len()<=128&&!x.chars().any(char::is_control)).ok_or("Exact local preflight receipt absent")?;
        if owner!=s.owner||s.witness.is_some()||native_generation(&app)?!=s.generation{return Err("Native source preflight identity stale".into());}
        verify_main_hot_pin(&app,&w,&s.pin)?;
        // This RPC is only the disposable fixture bridge after the actual
        // private synchronous Core preflight. Product IPC is not enabled.
        let _local_preflight=token;
        let provider=connectivity::Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()};
        if connected(){
           let stats=app.state::<crate::device_fixture::Fixture>().connected_witness();
           if stats["accepted"]!=1||stats["active"]!=1||stats["rejected"]!=0||stats["queries"].as_u64().unwrap_or(0)==0{return Err("Actual connected local simulator identity absent".into());}
           let session=&request["session"];
           let peer=app.state::<crate::device_fixture::Fixture>().peer();
           if session["remoteAddress"].as_str()!=Some(peer.ip().to_string().as_str())||session["remotePort"].as_u64()!=Some(peer.port() as u64)||session["settings"]["host"]!="127.0.0.1"{
               return Err("Connected fixture must use its exact in-process loopback".into());
           }
           let rt=app.state::<TcpRuntime>();let claim=rt.claim_existing_provider(owner.clone(),session)?;
           let (witness,lease)=match app.state::<Gate>().reserve_connected(&owner,&provider,rt.inner(),&claim,||actual_connected_snapshot(&app))?{
              connectivity::ConnectedReservation::Ready{witness,lease}=>(witness,lease),connectivity::ConnectedReservation::Deferred=>return Err("Hosted connectivity resources not idle".into()),
           };
           let grant=NativeGrant{token:claim.token,session_id:claim.session_id,claimed_plugin_id:owner.plugin_id.clone()};
           let response=json!({"owner":owner,"connectivityWitness":witness,"connectionProof":{"nativeGrant":grant,"connection":session,"leaseId":lease.lease_id}});
           s.witness=Some(witness);s.connected_lease=Some(lease);
           println!("MAIN_SIGNED_NATIVE actual native existing one socket reserved AFTER local preflight");
           return Ok(response);
        }
        let witness=match app.state::<Gate>().reserve(&owner,&provider,||connectivity::hosted_snapshot(&app))?{
            connectivity::Reservation::Ready(w)=>w,connectivity::Reservation::Deferred=>return Err("Hosted connectivity resources not idle".into()),
        };
        s.witness=Some(witness.clone());println!("MAIN_SIGNED_NATIVE zero resources reserved AFTER local preflight");Ok(json!({"owner":owner,"connectivityWitness":witness}))
      },
      "preflight-cancel-source"=>{
        let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        let s=row.source.as_ref().ok_or("Native preflight source absent")?;
        if row.active.is_some()||w.label()!="main"||native_generation(&app)?!=s.generation||
           serde_json::from_value::<MainOwner>(request["owner"].clone()).ok().as_ref()!=Some(&s.owner){return Err("Native preflight cancel scope stale".into());}
        if s.witness.is_some(){s.abort(&app)?;}else{println!("MAIN_SIGNED_NATIVE local-preflight-rejected-before-native-reservation");}
        row.source.take();println!("MAIN_SIGNED_NATIVE exact deferred source released");Ok(json!(true))
      },
      "connection-witnesses"=>{
        let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        let s=row.source.as_mut().ok_or("Native connected source absent")?;
        if !connected()||w.label()!="main"||native_generation(&app)?!=s.generation||!s.verified(&app)||s.pair.is_some(){return Err("Native connected source witnesses stale".into());}
        let target:TargetWitness=serde_json::from_value(request["target"].clone()).map_err(error)?;
        let provider:ProviderWitness=serde_json::from_value(request["provider"].clone()).map_err(error)?;
        s.pair=Some(ExistingReceiptPair::new(app.state::<TcpRuntime>().inner(),s.witness()?,s.connected_lease.as_ref().ok_or("Native connected lease missing")?,target,provider)?);
        Ok(json!(true))
      },
      "connectivity-abort"=>{
        let row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        let s=row.source.as_ref().ok_or("Native original source absent")?;
        if row.active.is_some()||w.label()!="main"||native_generation(&app)?!=s.generation{return Err("Native source abort scope stale".into());}
        s.abort(&app)?;Ok(json!(true))
      },
      "connectivity-retry"=>{
        let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        if row.active.is_some()||w.label()!="main"{return Err("Native retry scope stale".into());}
        let s=row.source.as_mut().ok_or("Native original source absent")?;
        let prior:Witness=serde_json::from_value(request).map_err(error)?;
        if s.witness.as_ref()!=Some(&prior)||s.connected_lease.is_some()||native_generation(&app)?!=s.generation||app.state::<Gate>().release_outcome(&prior)!=connectivity::Release::AbortResume{return Err("Native previous witness not released".into());}
        verify_main_hot_pin(&app,&w,&s.pin)?;
        let next=match app.state::<Gate>().reserve(&s.owner,&prior.provider,||connectivity::hosted_snapshot(&app))?{
          connectivity::Reservation::Ready(w)=>w,connectivity::Reservation::Deferred=>return Err("Hosted connectivity resources not idle".into()),
        };
        if next.lease_id==prior.lease_id{return Err("Native retry nonce repeated".into());}
        s.witness=Some(next.clone());Ok(json!({"owner":s.owner,"connectivityWitness":next}))
      },
      "checkpoint"=>{
        let (label,profile,dir)={
          let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
          if row.active.is_some()||w.label()!="main"{return Err("Original main checkpoint stale".into());}
          let source=row.source.as_ref().ok_or("Native signed original source absent")?;
          if native_generation(&app)?!=source.generation||serde_json::from_value::<MainOwner>(request["owner"].clone()).ok().as_ref()!=Some(&source.owner)||
            !source.verified(&app){
              return Err("Original signed source lease stale".into());
          }
          verify_main_hot_pin(&app,&w,&source.pin)?;
          let lease=request["leaseId"].as_str().ok_or("Core owner lease missing")?.to_owned();
          let receipt=request["receipt"].as_str().ok_or("Core checkpoint receipt missing")?.to_owned();
          let snapshot:WorkspaceSnapshot=serde_json::from_value(request["snapshot"].clone()).map_err(error)?;
          let pending=Pending{version:source.pin.candidate_version().into(),package_digest:source.pin.candidate_digest().into()};
          let mut t=Transaction::begin(&root(&app)?,source.owner.clone(),source.pin.old_digest().into(),pending.clone(),lease,receipt.clone(),snapshot)?;
          t.bind_signed_selector(source.pin.signed_evidence())?;
          let ticket=t.journal().ticket.clone();source.documents.bind(&ticket,&receipt)?;
          let preview=owner_next(&source.owner,&pending.version)?;let next=owner_next(&source.owner,&pending.version)?;
          let label=format!("{PREFIX}{}",nonce()?);
          let mut profile=[0u8;16];getrandom::fill(&mut profile).map_err(|_|"Isolated signed preview profile unavailable")?;
          let dir=root(&app)?.join(format!("preview-webview-{}",profile.iter().map(|x|format!("{x:02x}")).collect::<String>()));
          source.documents.expect_preview(&label,preview.clone(),&pending.version)?;
          let native_app=app.clone();let probe:Probe=Box::new(move||connectivity::hosted_snapshot(&native_app));
          let admission=if let Some(lease)=source.connected_lease.as_ref(){
             Admission::Connected(ConnectedAdmission::new(source.documents.clone(),app.state::<Gate>().inner().clone(),source.witness()?.clone(),
               lease.clone(),RuntimeHandle(app.clone()),probe,source.pair.clone().ok_or("Native private connection witnesses absent")?)?)
          }else{Admission::Offline(OfflineAdmission::new(source.documents.clone(),app.state::<Gate>().inner().clone(),source.witness()?.clone(),probe)?)};
          let selector=match SignedMainSelector::reserve(&app,&w,source.pin.clone(),&t){
            Ok(s)=>s,Err(e)=>{let old=source.owner.clone();let selected=t.journal().old_package_digest.clone();t.abort_before_reload(&old,&selected)?;return Err(e);}
          };
          state.denied.store(true,std::sync::atomic::Ordering::Release);
          let callbacks=MainCallbacks::new(t,selector,admission)?;
          let source=row.source.take().ok_or("Native original source missing")?;
          row.active=Some(Active{callbacks,documents:source.documents,old:source.owner,preview,next,rollback:None,label:label.clone(),
             main_generation:source.generation,preview_started:false,main_nonce:None,failure:None});
          (label,profile,dir)
        };
        let first=std::sync::atomic::AtomicBool::new(true);
        let child=WebviewWindowBuilder::new(&app,label,WebviewUrl::App("src/index.html".into())).title("Disposable signed main preview")
          .inner_size(1200.,760.).visible(false).focused(false).decorations(false).disable_drag_drop_handler()
          .profile_identifier(profile).data_directory(dir).incognito(true)
          .on_navigation(move|url|url.path()=="/src/index.html"&&matches!((url.scheme(),url.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost")))&&first.swap(false,std::sync::atomic::Ordering::AcqRel))
          .on_new_window(|_,_|NewWindowResponse::Deny).build().map_err(error)?;
        Ok(json!({"label":child.label()}))
      },
      "preview-ready"=>{
        if request["isolated"]!=true||request["tcpDenied"]!=true{return Err("Actual isolated native preview proof omitted".into());}
        let receipt:ReadyReceipt=serde_json::from_value(request["receipt"].clone()).map_err(error)?;
        let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;let a=row.active.as_mut().ok_or("Native signed transaction absent")?;
        if !exact(a,&w,&a.preview){return Err("Native signed preview scope stale".into());}
        a.callbacks.preview_ready(&a.label,&a.preview,receipt)?;Ok(json!(true))
      },
      "status"=>{
        let row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;let a=row.active.as_ref().ok_or("Native signed transaction absent")?;
        if let Some(e)=a.failure.as_ref(){return Err(e.clone());}
        if !exact(a,&w,&a.old){return Err("Native signed original status scope stale".into());}
        Ok(json!({"phase":a.callbacks.transaction().journal().phase}))
      },
      "reload"=>{
        let (nonce,label)={
          let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;let a=row.active.as_mut().ok_or("Native signed transaction absent")?;
          let j=a.callbacks.transaction().journal();
          if !exact(a,&w,&a.old)||request["verified"]!=true||request["leaseId"].as_str()!=Some(j.lease_id.as_str())||serde_json::from_value::<MainOwner>(request["owner"].clone()).ok().as_ref()!=Some(&a.old){return Err("Original signed Core checkpoint stale".into());}
          let receipt=request["receipt"].as_str().ok_or("Original checkpoint receipt missing")?;
          let nonce=a.callbacks.arm_reload(&a.old,receipt)?;
          a.documents.arm_main(&a.old,a.next.clone(),&nonce,&a.next.version,false)?;
          let ticket=a.callbacks.transaction().journal().ticket.clone();
          if let Admission::Connected(admission)=a.callbacks.admission(){admission.arm(a.next.clone(),&ticket,receipt,&nonce)?;}
          (nonce,a.label.clone())
        };
        if let Some(preview)=app.get_webview_window(&label){preview.destroy().map_err(error)?;}
        let mut url=w.url().map_err(error)?;url.set_query(Some(&format!("dkdsMainHot={nonce}")));w.navigate(url).map_err(error)?;Ok(json!(true))
      },
      "catalog"=>{
        let row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        let owner=serde_json::from_value::<MainOwner>(request["owner"].clone()).map_err(error)?;
        if let Some(r)=row.recovery.as_ref(){
            if !recovery_exact(r,&w,&owner){return Err("Fresh-process staged catalog scope stale".into());}
            return r.selector.staged_catalog(&app);
        }
        let a=row.active.as_ref().ok_or("Native signed transaction absent")?;
        if !exact(a,&w,&owner)||w.label()!="main"{return Err("Native staged catalog scope stale".into());}
        a.callbacks.selector().staged_catalog(a.callbacks.transaction())
      },
      "external-catalog"=>{
        let row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        let owner=serde_json::from_value::<MainOwner>(request["owner"].clone()).map_err(error)?;
        let permitted=if let Some(r)=row.recovery.as_ref(){recovery_exact(r,&w,&owner)}else{
            row.active.as_ref().is_some_and(|a|exact(a,&w,&owner)&&w.label()=="main")
        };
        if !permitted{return Err("Native staged external catalog scope stale".into());}
        let known=include_str!(concat!(env!("OUT_DIR"),"/tauri-builtin-plugin-ids.txt")).lines().map(str::to_owned).collect::<std::collections::BTreeSet<_>>();
        let external=app.state::<crate::plugin_install::InstalledPlugins>().list(&root(&app)?,&known)?;
        if !external.packages.is_empty()||!external.errors.is_empty(){return Err("Disposable signed fixture unexpectedly contains external plugins".into());}
        Ok(json!(external))
      },
      "ready"=>{
        if request["oldProfile"]!=true||request["tcpDenied"]!=true||request["inert"]!=true{return Err("Actual signed staged main isolation witness omitted".into());}
        let receipt:ReadyReceipt=serde_json::from_value(request["receipt"].clone()).map_err(error)?;
        let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        if let Some(r)=row.recovery.as_mut(){
            if !recovery_exact(r,&w,&receipt.owner)||r.generation.is_some()||!app.state::<Gate>().verify_idle(&r.witness,||connectivity::hosted_snapshot(&app)){
                return Err("Fresh-process signed recovery Ready scope stale".into());
            }
            let generation=native_generation(&app)?;r.selector.ready(receipt)?;r.generation=Some(generation);return Ok(json!(true));
        }
        let a=row.active.as_mut().ok_or("Native signed transaction absent")?;
        if !exact(a,&w,&receipt.owner)||w.label()!="main"||native_generation(&app)?!=a.main_generation{return Err("Native signed Ready scope stale".into());}
        if a.callbacks.transaction().journal().phase==Phase::RollingBack{a.callbacks.rollback_ready(receipt)?;}else{a.callbacks.ready(receipt)?;}
        Ok(json!(true))
      },
      "commit-ack"=>{
        let (owner,ticket,receipt)=args(&request)?;if request["ack"]!=true{return Err("Native signed local commit not acknowledged".into());}
        let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        if let Some(r)=row.recovery.as_mut(){
            if !recovery_exact(r,&w,&owner)||r.generation.is_none()||ticket!=r.ticket||!app.state::<Gate>().verify_idle(&r.witness,||connectivity::hosted_snapshot(&app)){
                return Err("Fresh-process signed recovery commit ACK stale".into());
            }
            r.selector.local_ack(&owner,&ticket,&receipt)?;return Ok(json!(true));
        }
        let a=row.active.as_mut().ok_or("Native signed transaction absent")?;
        if !exact(a,&w,&owner)||native_generation(&app)?!=a.main_generation{return Err("Native signed local commit stale".into());}
        if a.callbacks.transaction().journal().phase==Phase::RollbackReady{a.callbacks.rollback_local_ack(&owner,&ticket,&receipt)?;}else{a.callbacks.local_commit_ack(&owner,&ticket,&receipt)?;}
        if crash_mode("interrupt")&&a.callbacks.transaction().journal().phase==Phase::SelectorPublished {
            println!("PASS hosted signed selector CAS interrupted before final native ACK");
            drop(row);app.exit(77);return Ok(json!(false));
        }
        Ok(json!(true))
      },
      "publish-ack"=>{
        let (owner,ticket,receipt)=args(&request)?;if request["ack"]!=true{return Err("Native signed publication not acknowledged".into());}
        let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        if let Some(r)=row.recovery.as_mut(){
            if !recovery_exact(r,&w,&owner)||r.generation.is_none()||ticket!=r.ticket||!app.state::<Gate>().verify_idle(&r.witness,||connectivity::hosted_snapshot(&app)){
                return Err("Fresh-process signed recovery publication ACK stale".into());
            }
            r.selector.finish(&app,&owner,&ticket,&receipt)?;
            app.state::<Gate>().abort(&r.witness)?;
            r.completed=true;state.denied.store(false,std::sync::atomic::Ordering::Release);
            println!("PASS fresh-process signed original selector and exact restored workspace native ACK");
            return Ok(json!(true));
        }
        let a=row.active.as_mut().ok_or("Native signed transaction absent")?;
        if !exact(a,&w,&owner)||native_generation(&app)?!=a.main_generation{return Err("Native signed publication stale".into());}
        if let Admission::Connected(admission)=a.callbacks.admission_mut(){
           let provider:ProviderReady=serde_json::from_value(request["providerReady"].clone()).map_err(error)?;
           admission.acknowledge_provider(&provider)?;
        }
        if a.callbacks.transaction().journal().phase==Phase::RollbackLocalCommitted{a.callbacks.rollback_publication_ack(&owner,&ticket,&receipt)?;}else{a.callbacks.publication_ack(&owner,&ticket,&receipt)?;}
        a.documents.release(&owner)?;
        state.denied.store(false,std::sync::atomic::Ordering::Release);
        println!("PASS actual signed main selector native durable publication and exact final ACK (offline fixture)");
        Ok(json!(true))
      },
      "rollback"=>{
        let (owner,ticket,receipt)=args(&request)?;if request["ack"]!=true{return Err("Native signed rollback not acknowledged".into());}
        let nonce={
          let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;let a=row.active.as_mut().ok_or("Native signed transaction absent")?;
          if !exact(a,&w,&owner)||native_generation(&app)?!=a.main_generation{return Err("Native signed rollback scope stale".into());}
          let restored=owner_next(&a.old,&a.old.version)?;
          let nonce=a.callbacks.arm_rollback(&owner,&ticket,&receipt)?;
          let rollback=a.callbacks.transaction().journal().rollback_ticket.as_deref().ok_or("Native rollback ticket absent")?;
          a.documents.arm_main(&owner,restored.clone(),&nonce,&restored.version,true)?;
          a.documents.bind_rollback_ticket(&ticket,rollback)?;a.rollback=Some(restored);nonce
        };
        let mut url=w.url().map_err(error)?;url.set_query(Some(&format!("dkdsMainHot={nonce}")));w.navigate(url).map_err(error)?;Ok(json!(true))
      },
      "proof-complete"=>{
        let mut row=state.inner.lock().map_err(|_|"Native signed host lock poisoned")?;
        if let Some(r)=row.recovery.as_ref(){
            if !r.completed||!recovery_exact(r,&w,&r.owner)||request["workspaceVerified"]!=true||request["noDeviceOperations"]!=true||state.device_ops.load(std::sync::atomic::Ordering::Acquire)!=0{
                return Err("Fresh-process signed recovery completion witness missing".into());
            }
            println!("PASS hosted actual signed DKTS fresh-process original .264 recovery, complete raw/transient snapshot, no device calls");
            drop(row);app.exit(0);return Ok(json!(true));
        }
        let a=row.active.as_ref().ok_or("Native signed transaction absent")?;
        if w.label()!="main"||native_generation(&app)?!=a.main_generation||!a.callbacks.rights_published()||!a.callbacks.transaction().journal().native_authority_published||request["workspaceVerified"]!=true{
            return Err("Hosted signed main completion witness missing".into());
        }
        if connected(){
          let stats=app.state::<crate::device_fixture::Fixture>().connected_witness();
          let ids=app.state::<TcpRuntime>().owner_session_ids("desktop")?;
          if ids.len()!=1||request["sessionId"].as_str()!=Some(ids[0].as_str())||stats["accepted"]!=1||stats["active"]!=1||stats["rejected"]!=0||stats["queries"].as_u64().unwrap_or(0)==0{
             return Err("Actual connected signed completion same socket witness missing".into());
          }
          let (owner,generation)=a.documents.published_document().ok_or("Native repeated live owner absent")?;
          println!("PASS actual signed DKTS native connected publication same existing one local simulator socket and workspace");
          if owner.version=="0.8.265"{
             if let Ok(digest)=std::env::var("DKDS_SIGNED_MAIN_REPEAT_DIGEST"){
                if digest.len()!=64||!digest.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err("Native repeat package digest invalid".into());}
                row.active.take();row.live=Some((owner,generation));
                return Ok(json!({"next":{"pendingVersion":"0.8.266","packageDigest":digest}}));
             }
          }
          println!("PASS hosted signed DKTS actual connected native repeated main update, all tabs preserved and one simulator socket");
        }else{
          if request["noDeviceOperations"]!=true||state.device_ops.load(std::sync::atomic::Ordering::Acquire)!=0{return Err("Hosted signed offline device operation witness differs".into());}
          println!("PASS hosted signed DKTS actual offline native main hot-update workspace restoration and no device calls");
        }
        drop(row);app.exit(0);Ok(json!(true))
      },
      "failure"=>{
        if crash_mode("interrupt")&&state.inner.lock().is_ok_and(|row|row.active.as_ref().is_some_and(|a|a.callbacks.transaction().journal().phase==Phase::SelectorPublished)){return Ok(json!(false));}
        let message=request["message"].as_str().unwrap_or("unknown").chars().take(320).collect::<String>();eprintln!("FAIL hosted signed main fixture: {message}");app.exit(1);Ok(json!(false))
      },
      _=>Err("Unknown hosted signed main proof operation".into())
    }
}

}
#[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
pub(crate) use enabled::{Host,selected,rights_denied,page_started,record_device_operation,preserve_tcp_on_page_start};
#[cfg(not(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater")))]
pub(crate) fn selected()->bool{false}
#[cfg(all(windows,target_arch="x86_64",feature="official-hot-main-proof"))]
pub(crate) use enabled::device_operation_count;
#[tauri::command]
pub async fn main_hot_product_rpc(app:tauri::AppHandle,window:tauri::WebviewWindow,op:String,request:serde_json::Value)->Result<serde_json::Value,String>{
    #[cfg(all(windows,target_arch="x86_64",feature="official-hot-main-proof"))]
    if crate::main_hot_product_e2e::selected(&app){return crate::main_hot_product_e2e::report(app,window,&op,request).await;}
    #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
    return enabled::rpc(app,window,op,request).await;
    #[cfg(not(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater")))]
    {let _=(app,window,op,request);Err("Hosted signed main proof disabled".into())}
}
