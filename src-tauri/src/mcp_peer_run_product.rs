//! Independent selected-routine product candidate; no implicit listener.
//! Native owns exact paired identity, explicit local consent and durable actor.
//! Local DKTS SDK receives only an exact original signed main mount mailbox.
use std::{collections::{BTreeMap,VecDeque},io,sync::{Arc,Mutex,atomic::{AtomicBool,Ordering}},time::{Duration,Instant}};
use serde_json::{json,Value};
use ring::rand::{SecureRandom,SystemRandom};
use tauri::{AppHandle,Manager,WebviewWindow};
use serde::{Deserialize,Serialize};
use tokio::sync::Notify;
type Result<T>=std::result::Result<T,Box<dyn std::error::Error+Send+Sync>>;
fn reject()->io::Error{io::Error::new(io::ErrorKind::PermissionDenied,"Paired selected routine unavailable")}
fn fail<T>()->Result<T>{Err(reject().into())}
#[path="mcp_peer_run_control_ledger.rs"]mod run_control_ledger;
#[path="mcp_peer_run_control_codec.rs"]mod codec;
#[path="mcp_peer_run_product_journal.rs"]mod journal;
#[cfg(test)]
#[path="mcp_peer_run_control_journal.rs"]mod run_control_journal;
#[path="mcp_peer_run_product_manager.rs"]mod manager;
#[path="mcp_peer_run_product_private_fs.rs"]mod private_fs;
#[path="mcp_peer_run_control_ticket_broker.rs"]mod broker;
#[path="mcp_peer_run_control_product_actor.rs"]mod actor;
use actor::{ProductActor,NativeAttestation};
#[path="mcp_peer_run_product_progress.rs"]mod progress_poll;
use progress_poll::{ProgressRead,ProgressPoll};
type Live=Arc<dyn Fn()->bool+Send+Sync>;
const WAIT:Duration=Duration::from_secs(10);
const STARTUP_WAIT:Duration=Duration::from_secs(10);
#[derive(Clone,Debug,PartialEq,Eq,Deserialize,Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct MountIdentity{
    plugin_id:String,version:String,digest:String,document_token:String,owner_token:String,
}
impl MountIdentity{
    fn checked(&self)->bool{
        self.plugin_id=="com.dkts.keithley-4200"&&valid_digest(&self.digest)&&valid_digest(&self.document_token)&&valid_digest(&self.owner_token)&&
            self.version.split('.').count()==3&&self.version.split('.').all(|n|!n.is_empty()&&n.bytes().all(|b|b.is_ascii_digit())&&n.parse::<u16>().is_ok())
    }
}
fn valid_digest(v:&str)->bool{v.len()==64&&v.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))&&v.bytes().any(|b|b!=b'0')}
fn hex(v:&[u8])->String{v.iter().map(|b|format!("{b:02x}")).collect()}
fn proof_trace(stage:&str){
    #[cfg(feature="paired-run-product-branded-proof")]
    if crate::lan_project_native::paired_run_branded_fixture_selected(){println!("BRANDED_PRODUCT_TRACE init-{stage}");}
    #[cfg(not(feature="paired-run-product-branded-proof"))]
    let _=stage;
}

pub(crate) fn supported()->bool{
    crate::lan_project_native::production_selected()&&!crate::lan_project_native::paired_run_fixture_selected()
}
pub(crate) fn provider_ready(app:&AppHandle)->bool{
    supported()&&crate::official_dkts_plugin::current_signed_run_identity(app).is_ok()
}
#[derive(Clone)]
pub(crate) struct Prompt{pub peer:String,pub fingerprint:String,pub address:String}
impl Prompt{
    fn message(&self,steps:&[codec::RoutineStep],loops:u16)->String{
        let stages=steps.iter().map(|x|match x{
            codec::RoutineStep::DcSystem=>"DC 系统扫描",codec::RoutineStep::DcPointByPoint=>"DC 逐点扫描"
        }).collect::<Vec<_>>().join(" → ");
        format!("设备：{}\n指纹：{}\n本机接口：{}\n当前已保存流程：{}\n循环 {} 次\n仅允许指定电脑重复启动这个原样流程、查询和停止它自己开启的运行。不允许改参数、接线、设备或删除/修改既有数据。切换工程、修改流程或撤销时失效。",self.peer,self.fingerprint,self.address,stages,loops)
    }
}
struct WaitEntry{value:Option<(bool,Value)>,live:Arc<AtomicBool>}
struct WaitTicket{ticket:String,live:Arc<AtomicBool>}
impl Drop for WaitTicket{fn drop(&mut self){self.live.store(false,Ordering::Release)}}
fn token()->Result<String>{
    let mut bytes=[0u8;16];SystemRandom::new().fill(&mut bytes).map_err(|_|reject())?;
    Ok(actor::th(run_control_ledger::Token::from_bytes(bytes).map_err(|_|reject())?))
}
fn valid_token(v:&Value)->Option<&str>{
    let s=v.as_str()?;if s.len()==32&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))&&s.bytes().any(|b|b!=b'0'){Some(s)}else{None}
}
struct Delivery{token:String,complete:Option<(String,bool,Value)>}
struct State{
    actor:ProductActor,queue:VecDeque<Value>,waiting:BTreeMap<String,WaitEntry>,
    local_reads:BTreeMap<String,String>,progress:ProgressPoll,delivery:Option<Delivery>,lease_token:Option<String>,selected:Option<codec::SelectedRoutine>,
    live:Option<Live>,retiring:bool,finished:bool,open_seen:bool,confirming:bool,drain_started:bool,
}
#[derive(Default)]
pub(crate) struct ProductRunHost{source:Mutex<Option<ProductRunSource>>}
impl ProductRunHost{
    fn install(&self,source:ProductRunSource)->Result<()>{
        let mut slot=self.source.lock().map_err(|_|reject())?;
        if slot.is_some(){return fail()}*slot=Some(source);Ok(())
    }
    fn current(&self)->Result<Option<ProductRunSource>>{Ok(self.source.lock().map_err(|_|reject())?.clone())}
    fn clear(&self,source:&ProductRunSource)->Result<()>{
        let mut slot=self.source.lock().map_err(|_|reject())?;
        if !slot.as_ref().is_some_and(|other|Arc::ptr_eq(&other.state,&source.state)){return fail()}
        slot.take();Ok(())
    }
}
#[derive(Clone)]
pub(crate) struct ProductRunSource{
    app:AppHandle,owner:Arc<crate::lan_project_native::ReceiverScope>,attestation:NativeAttestation,
    state:Arc<tokio::sync::Mutex<State>>,notify:Arc<Notify>,activity:Arc<()>,identity:MountIdentity,prompt:Prompt,
}
impl ProductRunSource{
    pub(crate) async fn capture(app:&AppHandle,peer:[u8;32],epoch:u64,revision:u64,activity:Arc<()>,prompt:Prompt)->Result<Self>{
        // Fixed stage labels ONLY in the exact isolated hosted build.
        let trace=|stage:&str|{
            #[cfg(feature="paired-run-product-branded-proof")]
            if crate::lan_project_native::paired_run_branded_fixture_selected(){println!("BRANDED_PRODUCT_TRACE capture-{stage}");}
            #[cfg(not(feature="paired-run-product-branded-proof"))]
            let _=stage;
        };
        if !provider_ready(app)||app.state::<ProductRunHost>().current()?.is_some(){trace("provider-or-old-scope-refused");return fail()}
        trace("provider-ready");
        let owner=Arc::new(crate::lan_project_native::ReceiverScope::capture_tracked(app,Some(activity.clone())).await.ok_or_else(||{trace("native-owner-unavailable");reject()})?);
        trace("native-owner-attested");
        let (owner_hash,document_hash)=owner.run_product_hashes().ok_or_else(||{trace("native-owner-hash-refused");reject()})?;
        let attestation=NativeAttestation{peer,owner:owner_hash,epoch,revision};
        let (version,digest)=crate::official_dkts_plugin::current_signed_run_identity(app).map_err(|_|{trace("signed-plugin-identity-refused");reject()})?;
        let identity=MountIdentity{plugin_id:"com.dkts.keithley-4200".into(),version,digest,document_token:hex(&document_hash),owner_token:hex(&owner_hash)};
        if !identity.checked(){trace("mount-identity-refused");return fail()}
        trace("mount-identity-attested");
        let root=app.path().app_local_data_dir().map_err(|_|{trace("native-profile-path-refused");reject()})?;
        #[cfg(feature="paired-run-product-branded-proof")]
        let root=if crate::lan_project_native::paired_run_branded_fixture_selected(){
            let r=crate::lan_project_native::paired_run_branded_fixture_root(app).ok_or_else(reject)?.join("product-native-private-profile");
            // Created as a new app-owned descendant, with native trusted-base
            // verification by the unchanged production manager below.
            std::fs::create_dir_all(&r)?;r
        }else{root};
        // Manager retains its private exclusive profile lock and refuses
        // unresolved previous scopes before preflight/consent.
        trace("profile-path-resolved");
        let actor=ProductActor::new_product(attestation,&root).map_err(|error|{
            #[cfg(feature="paired-run-product-branded-proof")]
            if crate::lan_project_native::paired_run_branded_fixture_selected(){
                let reason=error.to_string();
                let kind=if reason=="trusted profile base grants unrelated mutation rights"{"profile-dacl-unrelated-mutation"}
                    else if reason=="trusted profile base owner not user or recognized token-default-owner"{"profile-owner-refused"}
                    else if reason.contains("unresolved prior"){"profile-unresolved-history"}
                    else if reason.contains("profile journal manager owns"){"profile-concurrent-owner"}
                    else if reason.contains("ACL")||reason.contains("DACL")||reason.contains("owner"){"profile-other-rights-refused"}
                    else if error.downcast_ref::<io::Error>().is_some_and(|e|e.kind()==io::ErrorKind::PermissionDenied){"profile-other-permission-refused"}
                    else{"product-actor-initialization-refused"};
                trace(kind);
            }
            error
        })?;
        trace("profile-manager-ready");
        Ok(Self{app:app.clone(),owner,attestation,state:Arc::new(tokio::sync::Mutex::new(State{
            actor,queue:VecDeque::new(),waiting:BTreeMap::new(),local_reads:BTreeMap::new(),progress:ProgressPoll::default(),delivery:None,
            lease_token:None,selected:None,live:None,retiring:false,finished:false,open_seen:false,confirming:false,drain_started:false,
        })),notify:Arc::new(Notify::new()),activity,identity,prompt})
    }
    fn document_current(&self)->bool{
        supported()&&self.owner.run_product_document_current()&&
        crate::official_dkts_plugin::current_signed_run_identity(&self.app).ok()==Some((self.identity.version.clone(),self.identity.digest.clone()))
    }
    pub(crate) async fn current(&self)->bool{
        let (live,retiring)={let s=self.state.lock().await;(s.live.clone(),s.retiring||s.finished)};
        if retiring{proof_trace("owner-retiring");return false}
        if !self.document_current(){proof_trace("owner-document-not-current");return false}
        if !live.as_ref().is_none_or(|f|f()){proof_trace("owner-purpose-not-live");return false}
        if !self.owner.current_product_tracked(Some(self.activity.clone())).await{proof_trace("owner-com-scope-not-current");return false}
        if !self.document_current(){proof_trace("owner-document-after-com-not-current");return false}
        let s=self.state.lock().await;let ok=!s.retiring&&!s.finished&&live.as_ref().is_none_or(|f|f());
        if !ok{proof_trace("owner-final-not-current");}ok
    }
    fn signal(&self,kind:&str,session:&str)->Result<()>{
        if !self.owner.run_product_document_current(){return fail()}
        let window=self.owner.window();
        let event=serde_json::to_string(&json!({"kind":kind,"identity":self.identity,"session":session}))?;
        window.eval(format!("window.__DKDSPairedRoutineScopeAccept?.({event})"))?;
        Ok(())
    }
    fn prune_waiting(state:&mut State){state.waiting.retain(|_,row|row.live.load(Ordering::Acquire));}
    fn queue(state:&mut State,packet:Value,wait:bool)->Result<Option<WaitTicket>>{
        let ticket=valid_token(&packet["ticket"]).ok_or_else(reject)?.to_owned();
        Self::prune_waiting(state);
        if matches!(packet["kind"].as_str(),Some("stop"|"revoke")){state.progress.remove_unsent(&mut state.queue);}
        if state.queue.len()>=8||wait&&state.waiting.len()>=8{return fail()}
        let handle=if wait{
            let live=Arc::new(AtomicBool::new(true));
            if state.waiting.insert(ticket.clone(),WaitEntry{value:None,live:live.clone()}).is_some(){return fail()}
            Some(WaitTicket{ticket,live})
        }else{None};
        state.queue.push_back(packet);Ok(handle)
    }
    async fn wait(&self,ticket:WaitTicket,opening:bool)->Result<Value>{
        let until=Instant::now()+if opening{STARTUP_WAIT}else{WAIT};
        loop{
            let notice=self.notify.notified();
            let seen={
                let mut s=self.state.lock().await;
                let slot=s.waiting.get_mut(&ticket.ticket).ok_or_else(reject)?;
                if let Some((ok,value))=slot.value.take(){s.waiting.remove(&ticket.ticket);if opening{proof_trace(if ok{"open-completion-ok"}else{"open-completion-refused"});}else{proof_trace(if ok{"controller-completion-ok"}else{"controller-completion-refused"});}return if ok{Ok(value)}else{fail()}}
                s.open_seen
            };
            // Bound a missing WebView handshake or an individual RPC, never
            // a local explicit consent dialog/physical test duration.
            if (!opening||!seen)&&Instant::now()>=until{if opening{proof_trace("pending-open-timeout-no-mailbox");}else{proof_trace("controller-mailbox-timeout");}return Err(io::Error::new(io::ErrorKind::TimedOut,"Paired mailbox unavailable").into())}
            if opening&&!self.current().await{proof_trace("pending-open-owner-or-lease-changed");return fail()}
            tokio::select!{_=notice=>{},_=tokio::time::sleep(Duration::from_millis(50))=>{}};
        }
    }
    pub(crate) async fn initialize(&self,live:Live)->Result<()>{
        proof_trace("entered");
        if !live(){proof_trace("purpose-lease-refused");return fail()}
        proof_trace("purpose-lease-current");
        if !self.current().await{proof_trace("native-owner-recheck-refused");return fail()}
        proof_trace("native-owner-rechecked");
        let (ticket,session)={
            let mut s=self.state.lock().await;
            if s.live.is_some(){proof_trace("old-live-refused");return fail()}s.live=Some(live);
            let(packet,_)=s.actor.action("controllerOpen",&json!({})).map_err(|e|{proof_trace("actor-open-refused");e})?;
            proof_trace("actor-open-created");
            let ticket=Self::queue(&mut s,packet,true).map_err(|e|{proof_trace("mailbox-queue-refused");e})?.ok_or_else(reject)?;
            proof_trace("mailbox-open-queued");
            (ticket,actor::th(s.actor.session()))
        };
        self.app.state::<ProductRunHost>().install(self.clone()).map_err(|e|{proof_trace("native-host-slot-refused");e})?;
        proof_trace("native-host-slot-installed");
        self.signal("open",&session).map_err(|e|{proof_trace("native-signal-refused");e})?;
        proof_trace("native-signal-issued");
        let value=self.wait(ticket,true).await?;
        let selected:codec::SelectedRoutine=serde_json::from_value(value)?;
        let s=self.state.lock().await;
        if !selected.checked()||s.selected.as_ref()!=Some(&selected)||s.lease_token.is_none(){proof_trace("selected-receipt-mismatch");return fail()}
        proof_trace("selected-receipt-attested");Ok(())
    }
    async fn run_controller(&self,action:&str,payload:Value)->Result<Value>{
        if !self.current().await{return fail()}
        let (receipt,ticket)={
            let mut s=self.state.lock().await;
            if s.retiring||s.finished||!s.live.as_ref().is_some_and(|f|f()){return fail()}
            let (value,_)=s.actor.action(action,&payload).map_err(|e|{proof_trace("controller-actor-dispatch-refused");e})?;
            proof_trace(if value["packet"].is_null(){"controller-actor-replay"}else{"controller-actor-issued"});
            let receipt=value["receipt"].clone();
            let ticket=if value["packet"].is_null(){None}else{Self::queue(&mut s,value["packet"].clone(),true)?};
            (receipt,ticket)
        };
        if let Some(t)=ticket{
            self.wait(t,false).await?;
            // The renderer completion is not the authoritative remote status.
            // Read the native ledger after its durably accepted callbacks.
            let status=if action=="controllerStart"{json!({"startRequestId":payload["requestId"]})}else{json!({"runToken":payload["runToken"]})};
            let mut state=self.state.lock().await;
            let (value,_)=state.actor.action("controllerStatus",&status).map_err(|e|{proof_trace("controller-actor-final-status-refused");e})?;
            proof_trace("controller-actor-final-status-ok");Ok(value)
        }else{Ok(receipt)}
    }
    pub(crate) async fn selected(&self)->Result<Value>{
        if !self.current().await{return fail()}
        let t=token()?;
        let queued={
            let mut s=self.state.lock().await;let lease=s.lease_token.clone().ok_or_else(reject)?;
            if s.retiring||s.finished||s.selected.is_none(){return fail()}
            s.local_reads.insert(t.clone(),lease.clone());
            Self::queue(&mut s,json!({"kind":"selected","ticket":t,"leaseToken":lease}),true)?.ok_or_else(reject)?
        };
        self.wait(queued,false).await
    }
    pub(crate) async fn start(&self,request:&str,selection:&str)->Result<Value>{
        self.run_controller("controllerStart",json!({"requestId":request,"selectionToken":selection})).await
    }
    pub(crate) async fn stop(&self,request:&str,run:&str)->Result<Value>{
        self.run_controller("controllerStop",json!({"requestId":request,"runToken":run})).await
    }
    pub(crate) async fn status(&self,payload:Value)->Result<Value>{
        if !self.current().await{return fail()}
        let mut s=self.state.lock().await;
        let (value,_)=s.actor.action("controllerStatus",&payload).map_err(|e|{proof_trace("controller-status-refused");e})?;
        let now=Instant::now();
        // A query schedules a bounded refresh only when the command mailbox
        // is empty. Return the native authoritative receipt immediately.
        // Frequent polling cannot grow the queue. Unsent observations
        // are removed before the original exact Stop or revoke is queued.
        if !s.retiring&&!s.finished&&!s.confirming&&s.delivery.is_none()&&s.queue.is_empty()&&s.progress.due(now){
            if let Some((start,run))=s.actor.progress_target(&payload)?{
                let read=ProgressRead{ticket:token()?,lease:s.lease_token.clone().ok_or_else(reject)?,start,run};
                Self::queue(&mut s,json!({"kind":"status","ticket":read.ticket,"leaseToken":read.lease,"startRequestId":read.start}),false)?;
                s.progress.issue(read,now);
            }
        }
        Ok(value)
    }
    async fn next(&self)->Result<Value>{
        if !self.document_current(){return fail()}
        let mut s=self.state.lock().await;
        if let Some(packet)=s.queue.pop_front(){
            let stage=match packet["kind"].as_str(){Some("open")=>"actual-renderer-mailbox-open-read",Some("selected")=>"actual-renderer-mailbox-selected-read",Some("start")=>"actual-renderer-mailbox-start-read",Some("stop")=>"actual-renderer-mailbox-stop-read",Some("revoke")=>"actual-renderer-mailbox-revoke-read",Some("status")=>"actual-renderer-mailbox-status-read",_=>"actual-renderer-mailbox-invalid-read"};
            proof_trace(stage);
            if packet["kind"]=="open"{s.open_seen=true;self.notify.notify_waiters();}
            return Ok(json!({"session":actor::th(s.actor.session()),"packet":packet}))
        }
        Ok(Value::Null)
    }
    async fn renderer_action(&self,action:&str,payload:Value)->Result<Value>{
        if !self.document_current(){return fail()}
        if action=="complete"{proof_trace(if payload["ok"]==true{"renderer-complete-reported-ok"}else{"renderer-complete-reported-refused"});}
        if action=="record"{
            let state=match payload["receipt"]["state"].as_str(){Some("reserved")=>"reserved",Some("committed")=>"committed",Some("running")=>"running",Some("stopping")=>"stopping",Some("terminal")=>"terminal",Some("rejected")=>"rejected",Some("uncertain")=>"uncertain",_=>"invalid"};
            let archive=match payload["receipt"]["archive"].as_str(){Some("pending")=>"pending",Some("archived")=>"archived",Some("not-applicable")=>"none",_=>"invalid"};
            #[cfg(feature="paired-run-product-branded-proof")] if crate::lan_project_native::paired_run_branded_fixture_selected(){println!("BRANDED_ROUTE_TRACE renderer-record state={state} archive={archive}");}
            #[cfg(not(feature="paired-run-product-branded-proof"))] let _=(state,archive);
        }
        // Approval is a native foreground modal for the exact local prepared
        // routine and already paired peer. No listener exists until it succeeds.
        let mut consent=true;
        if action=="approve"{
            #[cfg(feature="paired-run-product-branded-proof")] if crate::lan_project_native::paired_run_branded_fixture_selected(){println!("BRANDED_PRODUCT_TRACE native-approve-enter");}
            if !self.current().await{return fail()}
            let (steps,loops)={
                let mut s=self.state.lock().await;
                if s.confirming||s.delivery.is_some()||s.retiring||s.finished{return fail()}
                let shape=s.actor.approval_shape(&payload)?;s.confirming=true;shape
            };
            let prompt=crate::confirm::Prompt::new("授权选定流程 MCP",self.prompt.message(&steps,loops),"授权");
            let w=self.owner.window().clone();
            #[cfg(feature="paired-run-product-branded-proof")] if crate::lan_project_native::paired_run_branded_fixture_selected(){println!("BRANDED_PRODUCT_TRACE native-approve-prompt-ready");}
            consent=if w.is_focused().unwrap_or(false){crate::confirm::ask(&w,prompt).await.unwrap_or(false)}else{false};
            #[cfg(feature="paired-run-product-branded-proof")] if crate::lan_project_native::paired_run_branded_fixture_selected(){println!("BRANDED_PRODUCT_TRACE native-approve-accepted {}",consent);}
            self.state.lock().await.confirming=false;
        }
        let current=self.current().await.then_some(self.attestation);
        if !self.document_current(){return fail()}
        let mut s=self.state.lock().await;
        if s.delivery.is_some()||s.finished{return fail()}
        let delivery_token=token()?;
        let mut completion=None;
        let local_read=action=="complete"&&valid_token(&payload["ticket"]).is_some_and(|t|s.local_reads.contains_key(t));
        let progress_read=action=="complete"&&valid_token(&payload["ticket"]).is_some_and(|t|s.progress.pending.as_ref().is_some_and(|read|read.ticket==t));
        let result=if action=="approve"&&!consent{fail()}else if progress_read{
            // Even a refused sample is a delivered, retired read. Never
            // route its completion into the durable execution actor.
            actor::exact(&payload,&["session","ticket","ok","value"])?;
            if payload["session"]!=actor::th(s.actor.session()){return fail()}
            let read=s.progress.take(valid_token(&payload["ticket"]).ok_or_else(reject)?).ok_or_else(reject)?;
            let ok=payload["ok"].as_bool().ok_or_else(reject)?;
            if !ok&&!payload["value"].is_null(){fail()}
            else if !ok||s.retiring||s.lease_token.as_deref()!=Some(read.lease.as_str()){Ok(json!(true))}
            else{s.actor.observe_progress(&read.start,&read.run,&payload["value"],current).map(|_|json!(true))}
        }else if action=="retire"{
            actor::exact(&payload,&["session","leaseToken"])?;
            if payload["session"]!=actor::th(s.actor.session())||valid_token(&payload["leaseToken"])!=s.lease_token.as_deref(){return fail()}
            if !s.retiring{if let Some(packet)=s.actor.observe_current_attestation(None)?{Self::queue(&mut s,packet,false)?;}s.retiring=true;}
            Ok(json!(true))
        }else if local_read{
            actor::exact(&payload,&["session","ticket","ok","value"])?;
            if payload["session"]!=actor::th(s.actor.session()){return fail()}
            let t=valid_token(&payload["ticket"]).ok_or_else(reject)?.to_owned();
            let ok=payload["ok"].as_bool().ok_or_else(reject)?;
            let value=payload["value"].clone();
            if ok{
                let r:codec::SelectedRoutine=serde_json::from_value(value.clone())?;
                let initial=s.selected.as_ref().ok_or_else(reject)?;
                if !r.checked()||r.selection_token!=initial.selection_token||r.steps!=initial.steps||r.loop_count!=initial.loop_count{return fail()}
            }else if !value.is_null(){return fail()}
            s.local_reads.remove(&t);completion=Some((t,ok,value));Ok(json!(true))
        }else{
            let value=s.actor.renderer_action(action,&payload,current);
            #[cfg(feature="paired-run-product-branded-proof")] if crate::lan_project_native::paired_run_branded_fixture_selected(){
                let label=match action{"claimStart"=>"claim-start","claimStop"=>"claim-stop","record"=>"record","complete"=>"complete","approve"=>"approve",_=>"invalid"};
                println!("BRANDED_ROUTE_TRACE native-actor {label} ok={} current={}",value.is_ok(),current.is_some());
            }
            if let Ok(ref accepted)=value{
                if action=="approve"{
                    s.lease_token=Some(valid_token(&accepted["leaseToken"]).ok_or_else(reject)?.to_owned());
                }
                if action=="complete"&&*accepted==true{
                    let t=valid_token(&payload["ticket"]).ok_or_else(reject)?.to_owned();
                    let ok=payload["ok"].as_bool().ok_or_else(reject)?;
                    let v=payload["value"].clone();
                    if s.selected.is_none()&&ok{
                        let row:codec::SelectedRoutine=serde_json::from_value(v.clone())?;
                        if !row.checked(){return fail()}s.selected=Some(row);
                    }
                    if s.waiting.contains_key(&t){completion=Some((t,ok,v));}
                }
            }
            value
        };
        if let Some(packet)=s.actor.take_pending_revoke(){proof_trace("native-actor-enqueued-revoke");Self::queue(&mut s,packet,false)?;s.retiring=true;}
        // Do not retire actor callbacks when the Rust command merely returns.
        // The actual WebView2 Promise resolves before the fixed delivered ACK.
        s.delivery=Some(Delivery{token:delivery_token.clone(),complete:completion});
        Ok(match result{Ok(value)=>{json!({"ok":true,"value":value,"deliveryToken":delivery_token})},Err(e)=>{let _=e;json!({"ok":false,"value":Value::Null,"deliveryToken":delivery_token})}})
    }
    async fn delivered(&self,payload:Value)->Result<Value>{
        if !self.document_current(){return fail()}
        actor::exact(&payload,&["deliveryToken"])?;
        let token=valid_token(&payload["deliveryToken"]).ok_or_else(reject)?;
        let mut s=self.state.lock().await;
        if !s.delivery.as_ref().is_some_and(|d|d.token==token){return fail()}
        s.actor.after_delivery().map_err(|e|{proof_trace("native-delivery-retire-refused");e})?;
        let delivery=s.delivery.take().ok_or_else(reject)?;
        if let Some((ticket,ok,value))=delivery.complete{
            if let Some(slot)=s.waiting.get_mut(&ticket){slot.value=Some((ok,value));}
        }
        self.notify.notify_waiters();Ok(json!(true))
    }
    pub(crate) async fn retire(&self)->Result<()>{
        // Close transport immediately. Original document callbacks may
        // finish later (e.g. user reopens originating project). A retained
        // activity receipt blocks false idle; no 30-second archive deadline.
        {
            let mut s=self.state.lock().await;
            if s.finished||s.drain_started{return Ok(())}
            if !s.retiring{
                if let Some(packet)=s.actor.observe_current_attestation(None)?{Self::queue(&mut s,packet,false)?;}
                s.retiring=true;
            }
            // An unsent observation has no launch/stop/archival side
            // effect, and must not postpone the original revoke.
            let state=&mut *s;state.progress.remove_unsent(&mut state.queue);
            s.drain_started=true;
        }
        let source=self.clone();
        tauri::async_runtime::spawn(async move{let _=source.drain().await;});Ok(())
    }
    async fn drain(&self)->Result<()>{
        loop{
            let session={
                let mut s=self.state.lock().await;Self::prune_waiting(&mut s);
                if !s.actor.has_scope()&&!s.confirming&&s.delivery.is_none(){
                    s.queue.clear();s.local_reads.clear();s.waiting.clear();s.finished=true;Some(actor::th(s.actor.session()))
                }else if s.confirming||s.delivery.is_some()||!s.queue.is_empty()||!s.local_reads.is_empty()||s.waiting.values().any(|v|v.value.is_none()){None}
                else{
                    let (summary,_)=s.actor.action("controllerSummary",&json!({}))?;
                    if summary["busy"]==false{
                        let (value,exit)=s.actor.action("controllerExit",&json!({}))?;
                        if !exit||value["historyVerified"]!=true||value["recoveryOnly"]!=true{return fail()}
                        s.finished=true;Some(actor::th(s.actor.session()))
                    }else{None}
                }
            };
            if let Some(session)=session{let _=self.signal("closed",&session);return self.app.state::<ProductRunHost>().clear(self)}
            // If the real document disappears, retain durable history and
            // block further local scopes. Do not falsely recover/relaunch.
            if !self.document_current(){return fail()}
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ProductRequest{identity:MountIdentity,session:String,action:String,payload:Value}
pub(crate) async fn command(app:AppHandle,window:WebviewWindow,request:ProductRequest)->std::result::Result<Value,String>{
    crate::local_main(&window)?;
    if !supported()||!request.identity.checked(){return Err(reject().to_string())}
    let source=app.state::<ProductRunHost>().current().map_err(|_|reject().to_string())?.ok_or_else(||reject().to_string())?;
    if source.identity!=request.identity||!source.document_current()||request.session!=actor::th(source.state.lock().await.actor.session()){return Err(reject().to_string())}
    let result=match request.action.as_str(){
        "next"=>{actor::exact(&request.payload,&[]).map_err(|_|reject().to_string())?;source.next().await},
        "delivered"=>source.delivered(request.payload).await,
        action@("approve"|"claimStart"|"claimStop"|"record"|"complete"|"retire")=>source.renderer_action(action,request.payload).await,
        _=>fail(),
    };
    result.map_err(|_|reject().to_string())
}
