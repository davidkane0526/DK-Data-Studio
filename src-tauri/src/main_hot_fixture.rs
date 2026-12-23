//! Hosted-only native main hot-update witness. No product IPC or hardware authority.
use serde_json::Value;
use tauri::{AppHandle,Manager,WebviewWindow};
pub fn selected()->bool{
    cfg!(all(windows,feature="top-ci"))&&std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&
        std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")&&
        std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-main-hot-proof")
}
#[cfg(all(windows,feature="top-ci"))]
mod hosted{
use super::*;
use crate::main_hot_transaction::{MainOwner,WorkspaceSnapshot,ReadyReceipt,Transaction,Pending,Phase};
use crate::tcp_hot_receipt::{Broker,NativeGrant,Witness,Receipt,SourceAdmission,SourceRelease};
use base64::{engine::general_purpose::STANDARD,Engine};
use std::{net::{TcpListener,Ipv4Addr},io::{Read,Write},thread,time::Duration};
use serde_json::json;
use std::{sync::Mutex,collections::BTreeSet,path::PathBuf};
use tauri::{WebviewUrl,WebviewWindowBuilder,webview::NewWindowResponse};
const ID:&str="org.dkds.fixture.mainhot";
const PREFIX:&str="dkds-main-hot-preview-";
#[derive(Default)]
pub struct Host(Mutex<Inner>);
#[derive(Default)]
struct Inner{old:Option<MainOwner>,preview:Option<MainOwner>,next:Option<MainOwner>,rollback:Option<MainOwner>,tx:Option<Transaction>,preview_label:Option<String>,nonce:Option<String>,failure:Option<String>,connection:Option<ConnectionProof>,connectivity:Option<crate::connectivity_hot_idle::Witness>}
struct ConnectionProof{
 broker:Broker,grant:NativeGrant,opened:Value,settings:Value,witness:Option<Witness>,candidate:Option<Receipt>,server:Option<thread::JoinHandle<Vec<String>>>,probed:bool,
}
fn receipt_mode()->bool{std::env::var("DKDS_MAIN_HOT_RECEIPT_PROOF").as_deref()==Ok("1")}
fn connectivity_mode()->bool{crate::connectivity_hot_idle::selected()}
fn verify_connectivity(app:&AppHandle,row:&Inner)->bool{
    row.connectivity.as_ref().is_none_or(|w|app.state::<crate::connectivity_hot_idle::Gate>().verify_idle(w,||crate::connectivity_hot_idle::hosted_snapshot(app)))
}
fn synthetic_exchange(id:&str,word:&str)->Result<crate::tcp_runtime::Exchange,String>{
 serde_json::from_value(json!({"sessionId":id,"base64":STANDARD.encode(format!("{word}\0")),"responseTerminator":"nul","readTimeoutMs":4000,"maxBytes":128})).map_err(error)
}
fn same_reply(value:Value,word:&str)->bool{
 value["base64"].as_str().and_then(|s|STANDARD.decode(s).ok()).is_some_and(|bytes|bytes==format!("{word}\0").as_bytes())
}
impl ConnectionProof{
 fn create(owner:&MainOwner)->Result<Self,String>{
  let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).map_err(error)?;let peer=listener.local_addr().map_err(error)?;
  let server=thread::spawn(move||{
   let mut rows=Vec::new();
   let Ok((mut io,_))=listener.accept()else{return rows};
   let _=io.set_read_timeout(Some(Duration::from_secs(145)));
   loop{let mut bytes=Vec::new();loop{let mut b=[0u8;1];match io.read(&mut b){Ok(1) if b[0]==0=>break,Ok(1)=>bytes.push(b[0]),_=>return rows,}}
    let Ok(word)=String::from_utf8(bytes)else{return rows};if !matches!(word.as_str(),"before"|"after"){return rows;}
    rows.push(word.clone());if io.write_all(format!("{word}\0").as_bytes()).is_err(){return rows;}
   }
  });
  let broker=Broker::new(owner.clone(),peer)?;let settings=json!({"host":"127.0.0.1","port":peer.port()});
  let request=serde_json::from_value(json!({"host":"127.0.0.1","port":peer.port(),"localAddress":"127.0.0.1","connectTimeoutMs":1000})).map_err(error)?;
  let (opened,grant)=broker.open(owner,request)?;
  if !same_reply(broker.exchange(owner,&grant,synthetic_exchange(&grant.session_id,"before")?)?,"before"){return Err("Synthetic native source socket echo failed".into());}
  if broker.prepare(owner)?!=(SourceAdmission::Ready{owner:owner.clone(),grant:grant.clone()}){return Err("Synthetic native source socket not idle".into());}
  Ok(Self{broker,grant,opened,settings,witness:None,candidate:None,server:Some(server),probed:false})
 }
 fn source_descriptor(&self)->Value{json!({"nativeGrant":self.grant,"connection":self.opened,"settings":self.settings})}
 fn verify(&self)->bool{self.witness.as_ref().is_some_and(|w|self.broker.verify_old_witness(w))}
 fn attach_private(&self,mut descriptor:Value)->Result<Value,String>{
  let receipt=self.candidate.as_ref().ok_or("Synthetic candidate receipt missing")?;
  let actual=self.broker.read_candidate(&receipt.owner,&receipt.ticket,&receipt.checkpoint_receipt,&receipt.lease_id).ok_or("Native private receipt no longer current")?;
  if &actual!=receipt{return Err("Native private receipt changed".into());}
  descriptor["connectionLeaseId"]=json!(receipt.lease_id);descriptor["privateConnectionReceipt"]=json!(receipt);Ok(descriptor)
 }
 fn published(&self)->bool{self.candidate.as_ref().is_some_and(|r|self.broker.is_published(r))}
}

fn generation()->Result<String,String>{
    let mut bytes=[0_u8;24];getrandom::fill(&mut bytes).map_err(|_|"Fixture random generation unavailable")?;
    Ok(bytes.iter().map(|b|format!("{b:02x}")).collect())
}
fn child_owner(old:&MainOwner,version:&str)->Result<MainOwner,String>{
    let mut target=old.clone();target.session_id=generation()?;target.document_generation=generation()?;target.version=version.into();Ok(target)
}
fn scope(app:&AppHandle,window:&WebviewWindow)->Result<(),String>{
    if !selected()||app.config().identifier!="com.dk.datastudio.tauripreview"{return Err("Native main hot fixture disabled".into());}
    let url=window.url().map_err(|e|e.to_string())?;
    if !matches!((url.scheme(),url.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost")))||url.path()!="/src/index.html"{return Err("Native main fixture document refused".into());}
    if window.label()!="main"&&!window.label().starts_with(PREFIX){return Err("Native main fixture label refused".into());}Ok(())
}
fn root(app:&AppHandle)->Result<PathBuf,String>{crate::plugin_stage_ipc::installed_dir(app)}
fn builtins()->BTreeSet<String>{include_str!(concat!(env!("OUT_DIR"),"/tauri-builtin-plugin-ids.txt")).lines().map(str::to_owned).collect()}
fn state(app:&AppHandle)->tauri::State<'_,Host>{app.state::<Host>()}
fn error(e:impl std::fmt::Display)->String{e.to_string()}
fn descriptor(tx:&Transaction,owner:&MainOwner,phase:&str)->Value{
    let j=tx.journal();
    json!({"kind":"main-workspace","phase":phase,"ticket":j.ticket,"owner":owner,"previousOwner":j.old,"pending":j.pending,
        "checkpoint":{"owner":j.old,"leaseId":j.lease_id,"receipt":j.checkpoint_receipt,"digest":j.checkpoint_digest,"snapshot":tx.checkpoint()}})
}
fn rollback_descriptor(tx:&Transaction,owner:&MainOwner)->Value{
    let j=tx.journal();
    json!({"kind":"main-workspace","phase":"rollback","ticket":j.rollback_ticket,"rollbackOfTicket":j.ticket,"owner":owner,"previousOwner":j.old,
      "pending":{"version":j.old.version,"packageDigest":j.old_package_digest},
      "checkpoint":{"owner":j.old,"oldPackageDigest":j.old_package_digest,"leaseId":j.lease_id,"receipt":j.checkpoint_receipt,"digest":j.checkpoint_digest,"snapshot":tx.checkpoint()}})
}
fn exact_request(args:&Value,tx:&Transaction,owner:&MainOwner)->bool{
    let rollback=matches!(tx.journal().phase,Phase::RollingBack|Phase::RollbackReady|Phase::RollbackLocalCommitted|Phase::RolledBack);
    let ticket=if rollback{tx.journal().rollback_ticket.as_deref()}else{Some(tx.journal().ticket.as_str())};
    let origin=rollback.then_some(tx.journal().ticket.as_str());
    args["ticket"].as_str()==ticket&&args["rollbackOfTicket"].as_str()==origin&&args["checkpointReceipt"].as_str()==Some(tx.journal().checkpoint_receipt.as_str())&&
      serde_json::from_value::<MainOwner>(args["owner"].clone()).ok().as_ref()==Some(owner)
}
fn exact_new(window:&WebviewWindow,row:&Inner)->Result<(),String>{
    if window.label()!="main"||row.next.is_none(){return Err("Main successor not current".into());}
    let url=window.url().map_err(error)?;
    if row.nonce.as_ref().is_none_or(|n|url.query_pairs().find(|(k,_)|k=="dkdsMainHot").is_none_or(|(_,v)|v!=n.as_str())){
      return Err("Main successor navigation nonce stale".into());
    }Ok(())
}
pub fn rights_denied(app:&AppHandle,window:&WebviewWindow)->bool{
    if !selected(){return false;}
    let state=state(app);let Ok(row)=state.0.lock()else{return true};
    if window.label().starts_with(PREFIX){return true;}
    window.label()=="main"&&row.tx.as_ref().is_some_and(|tx|matches!(tx.journal().phase,Phase::Prepared|Phase::PreviewReady|Phase::ReloadArmed|Phase::Reloading|Phase::CommitPrepared|Phase::SelectorPublished|Phase::RollbackArmed|Phase::RollingBack|Phase::RollbackReady|Phase::RollbackLocalCommitted)||
      row.connection.as_ref().is_some_and(|proof|!proof.published())||
      row.connectivity.as_ref().is_some_and(|w|app.state::<crate::connectivity_hot_idle::Gate>().release_outcome(w)!=crate::connectivity_hot_idle::Release::Retired))
}
pub fn allowed_catalog(app:&AppHandle,window:&WebviewWindow)->bool{
    if !selected()||window.label()!="main"{return false;}
    let state=state(app);let Ok(row)=state.0.lock()else{return false};
    row.tx.as_ref().is_some_and(|tx|matches!(tx.journal().phase,Phase::Reloading|Phase::CommitPrepared|Phase::SelectorPublished|Phase::RollingBack|Phase::RollbackReady|Phase::RollbackLocalCommitted))&&exact_new(window,&row).is_ok()
}
pub fn page_started(app:&AppHandle,label:&str,url:&tauri::Url){
    if !selected()||label!="main"{return;}
    let state=state(app);let Ok(mut row)=state.0.lock()else{return};
    let Some(tx)=row.tx.as_ref()else{
        if let Some(proof)=row.connection.as_ref(){proof.broker.revoke();row.failure=Some("Unexpected main navigation during source socket reservation".into());}
        if row.connectivity.is_some(){app.state::<crate::connectivity_hot_idle::Gate>().revoke();row.failure=Some("Unexpected main navigation during connectivity reservation".into());}
        return;
    };
    if !matches!(tx.journal().phase,Phase::ReloadArmed|Phase::RollbackArmed){
       if !matches!(tx.journal().phase,Phase::Committed|Phase::Aborted|Phase::RolledBack){
          row.failure=Some("Unexpected native main navigation".into());
          if let Some(proof)=row.connection.as_ref(){proof.broker.revoke();}
          if row.connectivity.is_some(){app.state::<crate::connectivity_hot_idle::Gate>().revoke();}
          let _=app.state::<crate::plugin_install::InstalledPlugins>().main_fixture_visibility(false);
       }
       return;
    }
    let rolling_back=tx.journal().phase==Phase::RollbackArmed;
    let nonce=tx.journal().navigation_nonce.clone().unwrap_or_default();
    if url.path()!="/src/index.html"||url.query_pairs().find(|(k,_)|k=="dkdsMainHot").is_none_or(|(_,v)|v!=nonce.as_str()){
       row.failure=Some("Wrong native main navigation nonce".into());
       if let Some(proof)=row.connection.as_ref(){proof.broker.revoke();}
       if row.connectivity.is_some(){app.state::<crate::connectivity_hot_idle::Gate>().revoke();}return;
    }
    let result=(||{
        let old=row.old.clone().ok_or("Old main missing")?;let new=row.next.clone().ok_or("Successor missing")?;
        if rolling_back{
          let rollback=row.rollback.clone().ok_or("Rollback successor missing")?;
          row.tx.as_mut().ok_or("Main transaction missing")?.observe_rollback(&nonce,&new,rollback)?;
        }else{
          row.tx.as_mut().ok_or("Main transaction missing")?.observe_reload(&nonce,&old,new)?;
        }
        let installed=app.state::<crate::plugin_install::InstalledPlugins>();
        if rolling_back{installed.main_fixture_restore_old_grant(&root(app)?,&builtins())?;}else{installed.main_fixture_visibility(true)?;}
        let journal=row.tx.as_ref().ok_or("Main transaction missing")?.journal().clone();
        if let Some(proof)=row.connection.as_mut(){
          let receipt=if rolling_back{
            let failed=proof.candidate.as_ref().ok_or("Failed private receipt missing")?;
            proof.broker.stage_rollback(failed,journal.rollback_main.clone().ok_or("Rollback main missing")?,journal.rollback_ticket.clone().ok_or("Rollback ticket missing")?)?
          }else{
            proof.broker.stage_candidate(proof.witness.as_ref().ok_or("Source private witness missing")?,journal.new_main.clone().ok_or("Main successor missing")?,journal.ticket,journal.checkpoint_receipt)?
          };
          proof.candidate=Some(receipt);
        }
        Ok::<_,String>(())
    })();
    if let Err(e)=result{row.failure=Some(e);}
}
pub async fn rpc(app:AppHandle,window:WebviewWindow,op:String,request:Value)->Result<Value,String>{
    scope(&app,&window)?;
    let state=state(&app);
    match op.as_str(){
      "bootstrap"=>{
        let row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
        if let Some(e)=&row.failure{return Err(e.clone());}
        let Some(tx)=row.tx.as_ref()else{return Ok(Value::Null)};
        if row.preview_label.as_deref()==Some(window.label())&&tx.journal().phase==Phase::Prepared{
          return Ok(descriptor(tx,row.preview.as_ref().ok_or("Preview identity missing")?,"preview"));
        }
        if window.label()=="main"&&tx.journal().phase==Phase::Reloading{
          exact_new(&window,&row)?;let d=descriptor(tx,row.next.as_ref().ok_or("Successor missing")?,"restore");
          return if let Some(proof)=row.connection.as_ref(){proof.attach_private(d)}else{Ok(d)};
        }
        if window.label()=="main"&&tx.journal().phase==Phase::RollingBack{
          exact_new(&window,&row)?;
          let d=rollback_descriptor(tx,row.rollback.as_ref().ok_or("Rollback owner missing")?);
          return if let Some(proof)=row.connection.as_ref(){proof.attach_private(d)}else{Ok(d)};
        }
        Err("Unexpected duplicate main bootstrap".into())
      },
      "old-scope"=>{
        let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
        if window.label()!="main"||row.old.is_some()||row.tx.is_some(){return Err("Main fixture owner already assigned".into());}
        let field=|k:&str|request[k].as_str().filter(|s|!s.is_empty()&&s.len()<=128&&!s.chars().any(char::is_control)).map(str::to_owned).ok_or("Invalid old main fixture scope");
        let owner=MainOwner{plugin_id:ID.into(),owner_id:"main-workspace".into(),project_id:field("projectId")?,tab_id:field("tabId")?,
           activity_id:field("activityId")?,session_id:generation()?,document_generation:generation()?,version:"1.0.0".into()};
        if receipt_mode()&&connectivity_mode(){return Err("Connected and zero-resource fixture modes are mutually exclusive".into());}
        if connectivity_mode(){
          let provider=crate::connectivity_hot_idle::Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()};
          let gate=app.state::<crate::connectivity_hot_idle::Gate>();
          let witness=match gate.reserve(&owner,&provider,||crate::connectivity_hot_idle::hosted_snapshot(&app))?{
             crate::connectivity_hot_idle::Reservation::Ready(w)=>w,
             crate::connectivity_hot_idle::Reservation::Deferred=>return Err("Hosted connectivity resources not idle".into()),
          };
          row.old=Some(owner.clone());row.connectivity=Some(witness.clone());
          println!("MAIN_HOT_CONNECTIVITY native zero-resource admission held");
          return Ok(json!({"owner":owner,"connectivityWitness":witness}));
        }
        row.old=Some(owner.clone());
        if receipt_mode(){
          let proof=ConnectionProof::create(&owner)?;
          let descriptor=proof.source_descriptor();row.connection=Some(proof);
          Ok(json!({"owner":owner,"connectionProof":descriptor}))
        }else{Ok(json!(owner))}
      },
      "connectivity-abort"=>{
        if !connectivity_mode()||window.label()!="main"{return Err("Connectivity abort scope denied".into());}
        let row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
        let witness=row.connectivity.as_ref().ok_or("Connectivity witness absent")?;
        app.state::<crate::connectivity_hot_idle::Gate>().abort(witness)?;Ok(json!(true))
      },
      "connectivity-retry"=>{
        if !connectivity_mode()||window.label()!="main"{return Err("Connectivity retry scope denied".into());}
        let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
        if row.tx.is_some()||row.failure.is_some()||row.connection.is_some(){return Err("Connectivity retry not on original idle document".into());}
        let prior:crate::connectivity_hot_idle::Witness=serde_json::from_value(request).map_err(error)?;
        if row.old.as_ref()!=Some(&prior.owner)||row.connectivity.as_ref()!=Some(&prior){return Err("Connectivity retry witness stale".into());}
        let gate=app.state::<crate::connectivity_hot_idle::Gate>();
        if gate.release_outcome(&prior)!=crate::connectivity_hot_idle::Release::AbortResume{return Err("Connectivity source was not released before retry".into());}
        let next=match gate.reserve(&prior.owner,&prior.provider,||crate::connectivity_hot_idle::hosted_snapshot(&app))?{
          crate::connectivity_hot_idle::Reservation::Ready(w)=>w,
          crate::connectivity_hot_idle::Reservation::Deferred=>return Err("Hosted connectivity resources not idle".into()),
        };
        if next.lease_id==prior.lease_id{return Err("Connectivity retry nonce reused".into());}
        row.connectivity=Some(next.clone());println!("MAIN_HOT_CONNECTIVITY fresh native zero-resource admission held");
        Ok(json!({"owner":prior.owner,"connectivityWitness":next}))
      },
      "connection-witness"=>{
        if window.label()!="main"||!receipt_mode(){return Err("Private witness source refused".into());}
        let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
        if row.tx.is_some(){return Err("Private witness must precede all-tab checkpoint".into());}
        let witness:Witness=serde_json::from_value(request).map_err(error)?;
        let proof=row.connection.as_mut().ok_or("Source native socket missing")?;
        proof.broker.accept_witness(witness.clone())?;
        proof.witness=Some(witness);if !proof.verify(){return Err("Native source witness not independently verified".into());}
        println!("MAIN_HOT_CONNECTION native source witness verified");Ok(json!(true))
      },
      "connection-abort"=>{
        if window.label()!="main"||!receipt_mode(){return Err("Private witness abort source refused".into());}
        let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
        let old=row.old.clone().ok_or("Old main missing")?;
        let proof=row.connection.as_mut().ok_or("Source native socket missing")?;
        if let Some(w)=proof.witness.as_ref(){proof.broker.abort(w)?;}else{proof.broker.defer_unbound(&old,&proof.grant)?;}
        Ok(json!(true))
      },
      "checkpoint"=>{
        if window.label()!="main"||app.webview_windows().keys().any(|k|k!="main"){return Err("Exclusive old native main required".into());}
        let root=root(&app)?;let builtins=builtins();
        let (label,profile,data_dir)={
          let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
          if row.tx.is_some()||row.connection.as_ref().is_some_and(|proof|!proof.verify())||!verify_connectivity(&app,&row){return Err("Duplicate main checkpoint or private socket witness stale".into());}
          let old=row.old.clone().ok_or("Old owner missing")?;
          if serde_json::from_value::<MainOwner>(request["owner"].clone()).ok().as_ref()!=Some(&old){return Err("Old owner checkpoint stale".into());}
          let lease=request["leaseId"].as_str().ok_or("Lease missing")?.to_owned();let receipt=request["receipt"].as_str().ok_or("Checkpoint receipt missing")?.to_owned();
          let snapshot:WorkspaceSnapshot=serde_json::from_value(request["snapshot"].clone()).map_err(error)?;
          // Hosted fixture expects two actual distinct tabs and exact witnesses.
          if snapshot.tabs.len()!=2{return Err("Fixture all-tab checkpoint omitted a tab".into());}
          let mut values=Vec::new();
          for t in &snapshot.tabs{for artifact in t.data_model["artifacts"].as_array().ok_or("Missing fixture artifacts")?{
             if artifact["id"].as_str().is_some_and(|id|id.starts_with("main-hot-")){values.push(artifact["y"][0].as_i64().unwrap_or(-1));}
          }}
          values.sort_unstable();if values!=vec![31,41]{return Err("Fixture exact pre-existing row witness missing".into());}
          let candidate=crate::plugin_stage::prepare(&root.join("main-hot-candidate.dkplugin"),&builtins)?;
          let installed=app.state::<crate::plugin_install::InstalledPlugins>();
          let (old_digest,new_digest,version)=installed.main_fixture_begin(&root,&builtins,candidate)?;
          let tx=Transaction::begin(&root,old.clone(),old_digest,Pending{version:version.clone(),package_digest:new_digest},lease,receipt,snapshot);
          let tx=match tx{Ok(t)=>t,Err(e)=>{installed.main_fixture_finish(&root,&builtins,false)?;return Err(e);}};
          let preview=child_owner(&old,&version)?;let successor=child_owner(&old,&version)?;
          let label=format!("{PREFIX}{}",generation()?);
          let mut profile=[0_u8;16];getrandom::fill(&mut profile).map_err(|_|"Preview profile nonce unavailable")?;
          let profile_key=profile.iter().map(|b|format!("{b:02x}")).collect::<String>();
          let data_dir=root.join(format!("preview-webview-{profile_key}"));
          row.preview=Some(preview);row.next=Some(successor);row.preview_label=Some(label.clone());row.tx=Some(tx);
          (label,profile,data_dir)
        };
        let first=std::sync::atomic::AtomicBool::new(true);
        let child=WebviewWindowBuilder::new(&app,label,WebviewUrl::App("src/index.html".into()))
           .title("DKDS isolated main hot preview").inner_size(1200.,760.).visible(false).focused(false).decorations(false)
           .disable_drag_drop_handler().profile_identifier(profile).data_directory(data_dir).incognito(true)
           .on_navigation(move|url|url.path()=="/src/index.html"&&matches!((url.scheme(),url.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost")))&&first.swap(false,std::sync::atomic::Ordering::AcqRel))
           .on_new_window(|_,_|NewWindowResponse::Deny).build().map_err(error)?;
        Ok(json!({"label":child.label()}))
      },
      "preview-ready"=>{
        if request["isolated"]!=true||request["tcpDenied"]!=true{return Err("Native preview isolation witness missing".into());}
        let receipt:ReadyReceipt=serde_json::from_value(request["receipt"].clone()).map_err(error)?;
        let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
        if row.preview_label.as_deref()!=Some(window.label()){return Err("Wrong native preview owner".into());}
        let owner=row.preview.clone().ok_or("Preview identity missing")?;
        row.tx.as_mut().ok_or("Main transaction missing")?.preview_ready(window.label(),&owner,receipt)?;
        Ok(json!(true))
      },
      "status"=>{
        let row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
        if let Some(e)=&row.failure{return Err(e.clone());}
        let tx=row.tx.as_ref().ok_or("No main candidate")?;
        if window.label()!="main"{return Err("Main status scope refused".into());}
        Ok(json!({"phase":tx.journal().phase,"ticket":tx.journal().ticket,"checkpointReceipt":tx.journal().checkpoint_receipt,"owner":row.next}))
      },
      "reload"=>{
        if window.label()!="main"{return Err("Original main owner required".into());}
        let nonce={
          let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
          let old=row.old.clone().ok_or("Old scope missing")?;
          if row.connection.as_ref().is_some_and(|proof|!proof.verify())||!verify_connectivity(&app,&row){return Err("Native private witness stale before reload".into());}
          let tx=row.tx.as_mut().ok_or("Main transaction missing")?;
          if request["receipt"].as_str()!=Some(tx.journal().checkpoint_receipt.as_str())||request["leaseId"].as_str()!=Some(tx.journal().lease_id.as_str())||
            serde_json::from_value::<MainOwner>(request["owner"].clone()).ok().as_ref()!=Some(&old)||request["verified"]!=true{return Err("Old main checkpoint verification stale".into());}
          let selected=app.state::<crate::plugin_install::InstalledPlugins>().main_fixture_selected(&root(&app)?,&builtins())?;
          let nonce=tx.arm_reload(&old,&selected)?;row.nonce=Some(nonce.clone());nonce
        };
        let mut url=window.url().map_err(error)?;url.set_query(None);url.query_pairs_mut().append_pair("dkdsMainHot",&nonce);
        window.navigate(url).map_err(error)?;Ok(json!(true))
      },
      "ready"=>{
        if request["oldProfile"]!=true||request["tcpDenied"]!=true||request["inert"]!=true{return Err("Main successor staged witness missing".into());}
        let receipt:ReadyReceipt=serde_json::from_value(request["receipt"].clone()).map_err(error)?;
        let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;exact_new(&window,&row)?;
        let tx=row.tx.as_mut().ok_or("Main transaction missing")?;
        let selected=app.state::<crate::plugin_install::InstalledPlugins>().main_fixture_selected(&root(&app)?,&builtins())?;
        if tx.journal().phase==Phase::RollingBack{tx.prepare_rollback_ready(receipt,&selected)?;}
        else{tx.prepare_commit(receipt,&selected)?;}Ok(json!(true))
      },
      "commit-ack"=>{
        let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;exact_new(&window,&row)?;
        let owner=row.rollback.as_ref().or(row.next.as_ref()).ok_or("Successor missing")?.clone();
        let tx=row.tx.as_mut().ok_or("Main transaction missing")?;
        if !exact_request(&request,tx,&owner)||request["ack"]!=true{return Err("Local commit acknowledgement refused".into());}
        let installed=app.state::<crate::plugin_install::InstalledPlugins>();let root=root(&app)?;let builtins=builtins();
        if tx.journal().phase==Phase::RollbackReady{
          let selected=installed.main_fixture_selected(&root,&builtins)?;
          tx.rollback_local_commit(&owner,request["ticket"].as_str().unwrap_or(""),request["checkpointReceipt"].as_str().unwrap_or(""),&selected)?;
        }else{
          if tx.journal().phase!=Phase::CommitPrepared{return Err("Candidate commit phase stale".into());}
          let selected=installed.main_fixture_publish(&root,&builtins,true)?;
          tx.selector_published(&selected)?;
        }
        Ok(json!(true))
      },
      "publish-ack"=>{
        let preview={
          let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;exact_new(&window,&row)?;
          let owner=row.rollback.as_ref().or(row.next.as_ref()).ok_or("Successor missing")?.clone();
          let tx=row.tx.as_mut().ok_or("Main transaction missing")?;
          if !exact_request(&request,tx,&owner)||request["ack"]!=true{return Err("Local publish acknowledgement refused".into());}
          let installed=app.state::<crate::plugin_install::InstalledPlugins>();let root=root(&app)?;let builtins=builtins();
          let selected=installed.main_fixture_selected(&root,&builtins)?;
          let keep=if tx.journal().phase==Phase::RollbackLocalCommitted{
            tx.complete_rollback(&owner,request["ticket"].as_str().unwrap_or(""),request["checkpointReceipt"].as_str().unwrap_or(""),&selected)?;false
          }else{
            if tx.journal().phase!=Phase::SelectorPublished{return Err("Candidate publish phase stale".into());}
            tx.complete_commit(&owner,request["ticket"].as_str().unwrap_or(""),request["checkpointReceipt"].as_str().unwrap_or(""),&selected)?;true
          };
          installed.main_fixture_finish(&root,&builtins,keep)?;
          if let Some(proof)=row.connection.as_ref(){
            let receipt=proof.candidate.as_ref().ok_or("Private publication receipt missing")?;
            proof.broker.publish_ack(receipt)?;
          }
          if let Some(witness)=row.connectivity.as_ref(){
            app.state::<crate::connectivity_hot_idle::Gate>().publish_successor(witness,&owner,||crate::connectivity_hot_idle::hosted_snapshot(&app))?;
            println!("PASS native connectivity provider zero-resource lease exact publication");
          }
          row.preview_label.clone()
        };
        if let Some(child)=preview.and_then(|label|app.get_webview_window(&label)){child.destroy().map_err(error)?;}
        Ok(json!(true))
      },
      "rollback"=>{
        let nonce={
          let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;exact_new(&window,&row)?;
          if row.rollback.is_some(){return Err("Repeated rollback request refused".into());}
          let failed=row.next.clone().ok_or("Failed candidate missing")?;
          let old=row.old.clone().ok_or("Old main owner missing")?;
          let tx=row.tx.as_mut().ok_or("Main transaction missing")?;
          if !exact_request(&request,tx,&failed)||request["ack"]!=true||!matches!(tx.journal().phase,Phase::CommitPrepared|Phase::SelectorPublished){
            return Err("Failed candidate rollback request refused".into());
          }
          let installed=app.state::<crate::plugin_install::InstalledPlugins>();let root=root(&app)?;let builtins=builtins();
          // Restore only the old package selector with the exact held revision
          // lock. Device/data rights remain denied through native rollback reload.
          let selected=installed.main_fixture_publish(&root,&builtins,false)?;
          let nonce=tx.arm_rollback(&failed,&selected)?;
          row.rollback=Some(child_owner(&old,&old.version)?);row.nonce=Some(nonce.clone());nonce
        };
        let mut url=window.url().map_err(error)?;url.set_query(None);url.query_pairs_mut().append_pair("dkdsMainHot",&nonce).append_pair("rollback","1");
        window.navigate(url).map_err(error)?;Ok(json!(true))
      },
      "connection-probe"=>{
        let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;exact_new(&window,&row)?;
        let tx=row.tx.as_ref().ok_or("Main transaction missing")?;
        if !matches!(tx.journal().phase,Phase::Committed|Phase::RolledBack){return Err("Native connection publication not complete".into());}
        let proof=row.connection.as_mut().ok_or("Synthetic private socket missing")?;
        if proof.probed{return Err("Synthetic private socket probe already consumed".into());}
        let receipt=proof.candidate.as_ref().ok_or("Private publication receipt missing")?;
        if serde_json::from_value::<Receipt>(request).ok().as_ref()!=Some(receipt)||!proof.broker.is_published(receipt)||
          proof.broker.source_release(proof.witness.as_ref().ok_or("Source witness absent")?)!=SourceRelease::TransferredRetire{return Err("Private native publication receipt stale".into());}
        let grant=&receipt.native_grant;
        if !same_reply(proof.broker.exchange(&receipt.owner,grant,synthetic_exchange(&grant.session_id,"after")?)?,"after")||!proof.broker.close(&receipt.owner,grant)?{
          return Err("Synthetic adopted same-socket echo failed".into());
        }
        let observed=proof.server.take().ok_or("Synthetic server witness missing")?.join().map_err(|_|"Synthetic server failed")?;
        if observed!=vec!["before","after"]{return Err("Synthetic native same socket failed before/after witness".into());}
        proof.probed=true;println!("PASS native private same-socket source/candidate receipt and exact publication ACK");
        Ok(json!(true))
      },
      "trace"=>{
         let stage=request["stage"].as_str().filter(|s|!s.is_empty()&&s.len()<=80&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_')).ok_or("Invalid fixture trace stage")?;
         let detail=request["detail"].as_str().unwrap_or("").chars().filter(|c|!c.is_control()).take(240).collect::<String>();
         println!("MAIN_HOT_JS {} {stage} {detail}",if window.label()=="main"{"main"}else{"preview"});Ok(json!(true))
      },
      "failure"=>{
         if window.label()!="main"{return Err("Fixture failure scope refused".into());}
         eprintln!("FAIL native main hot fixture: {}",request["message"].as_str().unwrap_or("unknown"));
         app.exit(1);Ok(json!(false))
      },
      _=>Err("Unknown native fixture command".into())
    }
}
}
#[cfg(all(windows,feature="top-ci"))]
pub use hosted::{Host,rights_denied,page_started,allowed_catalog};
#[cfg(not(all(windows,feature="top-ci")))]
#[derive(Default)]
pub struct Host;
#[tauri::command]
pub async fn main_hot_fixture_rpc(app:AppHandle,window:WebviewWindow,op:String,request:Value)->Result<Value,String>{
    #[cfg(all(windows,feature="top-ci"))]
    if selected(){
        let label=if window.label()=="main"{"main"}else{"preview"};
        let operation=op.chars().filter(|c|c.is_ascii_alphanumeric()||*c=='-').take(48).collect::<String>();
        if operation!="trace"{println!("MAIN_HOT_RPC {label} {operation} begin");}
        let result=hosted::rpc(app,window,op,request).await;
        match &result{
          Err(e)=>eprintln!("MAIN_HOT_RPC {label} {operation} error {}",e.chars().filter(|c|!c.is_control()).take(240).collect::<String>()),
          Ok(_)=>if operation!="trace"{println!("MAIN_HOT_RPC {label} {operation} ok");},
        }
        return result;
    }
    let _=(app,window,request);
    if op=="bootstrap"{Ok(Value::Null)}else{Err("Native main hot fixture disabled".into())}
}
