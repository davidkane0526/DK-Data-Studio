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
use serde_json::json;
use std::{sync::Mutex,collections::BTreeSet,path::PathBuf};
use tauri::{WebviewUrl,WebviewWindowBuilder,webview::NewWindowResponse};
const ID:&str="org.dkds.fixture.mainhot";
const PREFIX:&str="dkds-main-hot-preview-";
#[derive(Default)]
pub struct Host(Mutex<Inner>);
#[derive(Default)]
struct Inner{old:Option<MainOwner>,preview:Option<MainOwner>,next:Option<MainOwner>,rollback:Option<MainOwner>,tx:Option<Transaction>,preview_label:Option<String>,nonce:Option<String>,failure:Option<String>}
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
    window.label()=="main"&&row.tx.as_ref().is_some_and(|tx|matches!(tx.journal().phase,Phase::Prepared|Phase::PreviewReady|Phase::ReloadArmed|Phase::Reloading|Phase::CommitPrepared|Phase::SelectorPublished|Phase::RollbackArmed|Phase::RollingBack|Phase::RollbackReady|Phase::RollbackLocalCommitted))
}
pub fn allowed_catalog(app:&AppHandle,window:&WebviewWindow)->bool{
    if !selected()||window.label()!="main"{return false;}
    let state=state(app);let Ok(row)=state.0.lock()else{return false};
    row.tx.as_ref().is_some_and(|tx|matches!(tx.journal().phase,Phase::Reloading|Phase::CommitPrepared|Phase::SelectorPublished|Phase::RollingBack|Phase::RollbackReady|Phase::RollbackLocalCommitted))&&exact_new(window,&row).is_ok()
}
pub fn page_started(app:&AppHandle,label:&str,url:&tauri::Url){
    if !selected()||label!="main"{return;}
    let state=state(app);let Ok(mut row)=state.0.lock()else{return};
    let Some(tx)=row.tx.as_ref()else{return};
    if !matches!(tx.journal().phase,Phase::ReloadArmed|Phase::RollbackArmed){
       if !matches!(tx.journal().phase,Phase::Committed|Phase::Aborted|Phase::RolledBack){
          row.failure=Some("Unexpected native main navigation".into());
          let _=app.state::<crate::plugin_install::InstalledPlugins>().main_fixture_visibility(false);
       }
       return;
    }
    let rolling_back=tx.journal().phase==Phase::RollbackArmed;
    let nonce=tx.journal().navigation_nonce.clone().unwrap_or_default();
    if url.path()!="/src/index.html"||url.query_pairs().find(|(k,_)|k=="dkdsMainHot").is_none_or(|(_,v)|v!=nonce.as_str()){
       row.failure=Some("Wrong native main navigation nonce".into());return;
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
          exact_new(&window,&row)?;return Ok(descriptor(tx,row.next.as_ref().ok_or("Successor missing")?,"restore"));
        }
        if window.label()=="main"&&tx.journal().phase==Phase::RollingBack{
          exact_new(&window,&row)?;
          return Ok(rollback_descriptor(tx,row.rollback.as_ref().ok_or("Rollback owner missing")?));
        }
        Err("Unexpected duplicate main bootstrap".into())
      },
      "old-scope"=>{
        let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
        if window.label()!="main"||row.old.is_some()||row.tx.is_some(){return Err("Main fixture owner already assigned".into());}
        let field=|k:&str|request[k].as_str().filter(|s|!s.is_empty()&&s.len()<=128&&!s.chars().any(char::is_control)).map(str::to_owned).ok_or("Invalid old main fixture scope");
        let owner=MainOwner{plugin_id:ID.into(),owner_id:"main-workspace".into(),project_id:field("projectId")?,tab_id:field("tabId")?,
           activity_id:field("activityId")?,session_id:generation()?,document_generation:generation()?,version:"1.0.0".into()};
        row.old=Some(owner.clone());Ok(json!(owner))
      },
      "checkpoint"=>{
        if window.label()!="main"||app.webview_windows().keys().any(|k|k!="main"){return Err("Exclusive old native main required".into());}
        let root=root(&app)?;let builtins=builtins();
        let (label,profile,data_dir)={
          let mut row=state.0.lock().map_err(|_|"Main fixture lock poisoned")?;
          if row.tx.is_some(){return Err("Duplicate main checkpoint".into());}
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
          installed.main_fixture_finish(&root,&builtins,keep)?;row.preview_label.clone()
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
