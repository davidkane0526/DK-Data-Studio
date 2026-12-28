//! Actual Tauri/WebView2 fixed mailbox, exact hosted synthetic proof only.
//! The provider is the native broker and the local renderer uses real DKTS
//! compiler/runtime against its deterministic in-memory KXCI fixture.
//! Not a production instrument route; no arbitrary command or real data.
use std::{collections::{BTreeMap,VecDeque},io,sync::{Arc,Mutex,atomic::{AtomicBool,Ordering}},time::Duration};
use serde_json::{json,Value};
use ring::rand::{SecureRandom,SystemRandom};
use tauri::{AppHandle,Manager,WebviewWindow};
use tokio::sync::Notify;
type Result<T>=std::result::Result<T,Box<dyn std::error::Error+Send+Sync>>;
fn reject()->io::Error{io::Error::new(io::ErrorKind::PermissionDenied,"Scoped synthetic renderer unavailable")}
fn fail<T>()->Result<T>{Err(reject().into())}
#[path="mcp_peer_run_control_ledger.rs"]mod run_control_ledger;
#[path="mcp_peer_run_control_codec.rs"]mod codec;
#[path="mcp_peer_run_control_journal.rs"]mod run_control_journal;
#[path="mcp_peer_run_control_ticket_broker.rs"]mod broker;
#[path="mcp_peer_run_control_native_actor.rs"]mod actor;
use actor::{FixtureActor,NativeAttestation};
type Live=Arc<dyn Fn()->bool+Send+Sync>;
const WAIT:Duration=Duration::from_secs(10);
static SAW_NEXT:AtomicBool=AtomicBool::new(false);
fn trace(stage:&str){println!("RUN_RENDERER_BRIDGE_TRACE {}",stage)}
fn error_kind(e:&(dyn std::error::Error+Send+Sync+'static))->&'static str{
    if let Some(e)=e.downcast_ref::<io::Error>(){match e.kind(){
        io::ErrorKind::PermissionDenied=>"permission-denied",io::ErrorKind::InvalidData=>"invalid-data",
        io::ErrorKind::NotFound=>"not-found",io::ErrorKind::AlreadyExists=>"already-exists",
        io::ErrorKind::WouldBlock=>"would-block",io::ErrorKind::TimedOut=>"timed-out",_=>"io-other"
    }}else if e.downcast_ref::<serde_json::Error>().is_some(){"typed-json"}else{"other"}
}

fn token()->Result<String>{
    let mut bytes=[0u8;16];SystemRandom::new().fill(&mut bytes).map_err(|_|reject())?;
    Ok(actor::th(run_control_ledger::Token::from_bytes(bytes).map_err(|_|reject())?))
}
fn valid_token(v:&Value)->Option<&str>{
    let s=v.as_str()?;if s.len()==32&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))&&s.bytes().any(|b|b!=b'0'){Some(s)}else{None}
}
struct Delivery{token:String,complete:Option<(String,bool,Value)>}
struct State{
    actor:FixtureActor,queue:VecDeque<Value>,waiting:BTreeMap<String,Option<(bool,Value)>>,
    local_reads:BTreeMap<String,String>,delivery:Option<Delivery>,lease_token:Option<String>,selected:Option<codec::SelectedRoutine>,
    live:Option<Live>,retiring:bool,finished:bool,
}
#[derive(Default)]
pub(crate) struct RendererRunHost{source:Mutex<Option<RendererRunSource>>}
impl RendererRunHost{
    fn install(&self,source:RendererRunSource)->Result<()>{
        let mut slot=self.source.lock().map_err(|_|reject())?;
        if slot.is_some(){return fail()}*slot=Some(source);Ok(())
    }
    fn current(&self)->Result<Option<RendererRunSource>>{Ok(self.source.lock().map_err(|_|reject())?.clone())}
    fn clear(&self,source:&RendererRunSource)->Result<()>{
        let mut slot=self.source.lock().map_err(|_|reject())?;
        if !slot.as_ref().is_some_and(|other|Arc::ptr_eq(&other.state,&source.state)){return fail()}
        slot.take();Ok(())
    }
}
#[derive(Clone)]
pub(crate) struct RendererRunSource{
    app:AppHandle,owner:Arc<crate::lan_project_native::ReceiverScope>,attestation:NativeAttestation,
    state:Arc<tokio::sync::Mutex<State>>,notify:Arc<Notify>,activity:Arc<()>,
}
impl RendererRunSource{
    pub(crate) async fn capture(app:&AppHandle,peer:[u8;32],epoch:u64,revision:u64,activity:Arc<()>)->Result<Self>{
        if !crate::lan_project_native::paired_run_renderer_fixture_selected(){return fail()}
        trace("capture-before");
        let owner=Arc::new(crate::lan_project_native::ReceiverScope::capture_tracked(app,Some(activity.clone())).await.ok_or_else(reject)?);
        let attestation=NativeAttestation{peer,owner:owner.run_fixture_owner_hash().ok_or_else(reject)?,epoch,revision};
        let actor=FixtureActor::new_attested(attestation)?;trace("capture-ready");
        Ok(Self{app:app.clone(),owner,attestation,state:Arc::new(tokio::sync::Mutex::new(State{
            actor,queue:VecDeque::new(),waiting:BTreeMap::new(),local_reads:BTreeMap::new(),delivery:None,
            lease_token:None,selected:None,live:None,retiring:false,finished:false,
        })),notify:Arc::new(Notify::new()),activity})
    }
    // Before provider install, capture owner only; after install, exact
    // native purpose lease/trust/revision must also still be current.
    pub(crate) async fn current(&self)->bool{
        let live=self.state.lock().await.live.clone();
        live.as_ref().is_none_or(|f|f())&&self.owner.current_tracked(Some(self.activity.clone())).await&&live.as_ref().is_none_or(|f|f())
    }
    fn queue(state:&mut State,packet:Value,wait:bool)->Result<String>{
        let ticket=valid_token(&packet["ticket"]).ok_or_else(reject)?.to_owned();
        if state.queue.len()>=8||wait&&state.waiting.len()>=8{return fail()}
        if wait&&state.waiting.insert(ticket.clone(),None).is_some(){return fail()}
        state.queue.push_back(packet);Ok(ticket)
    }
    async fn wait(&self,ticket:&str)->Result<Value>{
        tokio::time::timeout(WAIT,async{
            loop{
                let notice=self.notify.notified();
                {let mut s=self.state.lock().await;
                 if let Some(slot)=s.waiting.get_mut(ticket){
                    if let Some((ok,value))=slot.take(){s.waiting.remove(ticket);return if ok{Ok(value)}else{fail()}}
                 }else{return fail()}}
                tokio::select!{_=notice=>{},_=tokio::time::sleep(Duration::from_millis(25))=>{}};
            }
        }).await?
    }
    pub(crate) async fn initialize(&self,live:Live)->Result<()>{
        trace("initialize-before");
        if !live()||!self.current().await{trace("initialize-not-current");return fail()}
        let ticket={
            let mut s=self.state.lock().await;
            if s.live.is_some(){return fail()}s.live=Some(live);
            let(packet,_)=s.actor.action("controllerOpen",&json!({}))?;
            Self::queue(&mut s,packet,true)?
        };
        self.app.state::<RendererRunHost>().install(self.clone())?;
        trace("initialize-open-queued");
        let value=match self.wait(&ticket).await{Ok(v)=>v,Err(e)=>{println!("RUN_RENDERER_BRIDGE_TRACE initialize-wait-{}",error_kind(e.as_ref()));return Err(e)}};
        trace("initialize-open-complete");
        let selected:codec::SelectedRoutine=serde_json::from_value(value)?;
        let s=self.state.lock().await;
        if !selected.checked()||s.selected.as_ref()!=Some(&selected)||s.lease_token.is_none(){trace("initialize-selected-mismatch");return fail()}trace("initialize-ready");Ok(())
    }
    async fn run_controller(&self,action:&str,payload:Value)->Result<Value>{
        if !self.current().await{return fail()}
        let (receipt,ticket)={
            let mut s=self.state.lock().await;
            if s.retiring||s.finished||!s.live.as_ref().is_some_and(|f|f()){return fail()}
            let (value,_)=s.actor.action(action,&payload)?;
            let receipt=value["receipt"].clone();
            let ticket=if value["packet"].is_null(){None}else{Some(Self::queue(&mut s,value["packet"].clone(),true)?)};
            (receipt,ticket)
        };
        if let Some(t)=ticket{
            self.wait(&t).await?;
            // The renderer completion is not the authoritative remote status.
            // Read the native ledger after its durably accepted callbacks.
            let status=if action=="controllerStart"{json!({"startRequestId":payload["requestId"]})}else{json!({"runToken":payload["runToken"]})};
            let mut state=self.state.lock().await;
            let (value,_)=state.actor.action("controllerStatus",&status)?;
            Ok(value)
        }else{Ok(receipt)}
    }
    pub(crate) async fn selected(&self)->Result<Value>{
        if !self.current().await{return fail()}
        let t=token()?;
        {
            let mut s=self.state.lock().await;let lease=s.lease_token.clone().ok_or_else(reject)?;
            if s.retiring||s.finished||s.selected.is_none(){return fail()}
            s.local_reads.insert(t.clone(),lease.clone());
            Self::queue(&mut s,json!({"kind":"selected","ticket":t,"leaseToken":lease}),true)?;
        }
        self.wait(&t).await
    }
    pub(crate) async fn start(&self,request:&str,selection:&str)->Result<Value>{
        self.run_controller("controllerStart",json!({"requestId":request,"selectionToken":selection})).await
    }
    pub(crate) async fn stop(&self,request:&str,run:&str)->Result<Value>{
        self.run_controller("controllerStop",json!({"requestId":request,"runToken":run})).await
    }
    pub(crate) async fn status(&self,payload:Value)->Result<Value>{
        if !self.current().await{return fail()}
        let mut s=self.state.lock().await;let (value,_)=s.actor.action("controllerStatus",&payload)?;Ok(value)
    }
    async fn next(&self)->Result<Value>{
        if !self.owner.run_fixture_document_current(){return fail()}
        let mut s=self.state.lock().await;
        if let Some(packet)=s.queue.pop_front(){
            let kind=match packet["kind"].as_str(){Some("open")=>"open",Some("selected")=>"selected",Some("start")=>"start",Some("stop")=>"stop",Some("revoke")=>"revoke",_=>"invalid"};
            println!("RUN_RENDERER_BRIDGE_TRACE next-{}",kind);
            return Ok(json!({"session":actor::th(s.actor.session()),"packet":packet}))
        }
        Ok(Value::Null)
    }
    async fn renderer_action(&self,action:&str,payload:Value)->Result<Value>{
        if !self.owner.run_fixture_document_current(){trace("action-document-before-false");return fail()}
        let current=self.current().await.then_some(self.attestation);
        if !self.owner.run_fixture_document_current(){trace("action-document-after-false");return fail()}
        println!("RUN_RENDERER_BRIDGE_TRACE action-{}-current-{}",action,current.is_some());
        let mut s=self.state.lock().await;
        if s.delivery.is_some()||s.finished{trace("action-pending-or-finished");return fail()}
        let delivery_token=token()?;
        let mut completion=None;
        // The fixture native modal specifies exactly these two synthetic
        // stages/loops; do not accept a different local prepared shape.
        if action=="approve"&&(payload["steps"]!=json!(["dc-system","dc-point-by-point"])||payload["loops"]!=2){return fail()}
        let local_read=action=="complete"&&valid_token(&payload["ticket"]).is_some_and(|t|s.local_reads.contains_key(t));
        let result=if local_read{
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
        if let Some(packet)=s.actor.take_pending_revoke(){Self::queue(&mut s,packet,false)?;s.retiring=true;}
        // Do not retire actor callbacks when the Rust command merely returns.
        // The actual WebView2 Promise resolves before the fixed delivered ACK.
        s.delivery=Some(Delivery{token:delivery_token.clone(),complete:completion});
        Ok(match result{Ok(value)=>{println!("RUN_RENDERER_BRIDGE_TRACE action-{}-ok",action);json!({"ok":true,"value":value,"deliveryToken":delivery_token})},Err(e)=>{println!("RUN_RENDERER_BRIDGE_TRACE action-{}-{}",action,error_kind(e.as_ref()));json!({"ok":false,"value":Value::Null,"deliveryToken":delivery_token})}})
    }
    async fn delivered(&self,payload:Value)->Result<Value>{
        if !self.owner.run_fixture_document_current(){return fail()}
        actor::exact(&payload,&["deliveryToken"])?;
        let token=valid_token(&payload["deliveryToken"]).ok_or_else(reject)?;
        let mut s=self.state.lock().await;
        if !s.delivery.as_ref().is_some_and(|d|d.token==token){return fail()}
        s.actor.after_delivery()?;
        let delivery=s.delivery.take().ok_or_else(reject)?;
        if let Some((ticket,ok,value))=delivery.complete{
            if let Some(slot)=s.waiting.get_mut(&ticket){*slot=Some((ok,value));}
        }
        trace("actual-delivery-ack");self.notify.notify_waiters();Ok(json!(true))
    }
    pub(crate) async fn retire(&self)->Result<()>{
        // Called after native transport has invalidated its lease and
        // closed its socket; historical same-document local receipts drain.
        {
            let mut s=self.state.lock().await;
            if s.finished{return Ok(())}
            if !s.retiring{
                if let Some(packet)=s.actor.observe_current_attestation(None)?{Self::queue(&mut s,packet,false)?;}
                s.retiring=true;
            }
        }
        let summary=tokio::time::timeout(Duration::from_secs(30),async{
            loop{
                {
                    let mut s=self.state.lock().await;
                    let (summary,_)=s.actor.action("controllerSummary",&json!({}))?;
                    if summary["busy"]==false&&s.delivery.is_none()&&s.queue.is_empty()&&s.local_reads.is_empty()&&s.waiting.values().all(|v|v.is_some()){
                        let (value,exit)=s.actor.action("controllerExit",&json!({}))?;
                        if !exit||value["historyVerified"]!=true||value["recoveryOnly"]!=true{return fail()}
                        s.finished=true;break Ok(value)
                    }
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }).await??;
        println!("RUN_RENDERER_NATIVE_SUMMARY {}",serde_json::to_string(&summary)?);
        self.app.state::<RendererRunHost>().clear(self)?;
        Ok(())
    }
}
// Fixed command request only. No bridge exists outside the exact hosted
// synthetic provider and no controller_* method is exposed to renderer.
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RendererRequest{action:String,payload:Value}
pub(crate) async fn command(app:AppHandle,window:WebviewWindow,request:RendererRequest)->std::result::Result<Value,String>{
    crate::local_main(&window)?;
    if !crate::lan_project_native::paired_run_renderer_fixture_selected()||
        std::env::var("DKDS_TOP_QA_PHASE").as_deref()!=Ok("mcp-peer-run-renderer-provider"){return Err(reject().to_string())}
    let host=app.state::<RendererRunHost>();
    let action=request.action.as_str();
    if action=="rendererTrace"{
        let p=&request.payload;actor::exact(p,&["stage"]).map_err(|_|reject().to_string())?;
        let stage=p["stage"].as_str().ok_or_else(||reject().to_string())?;
        let fixed=["fixture-ready","pump-started","mailbox-empty","mailbox-open","bridge-created","callback-failed","delivery-failed","pump-failed","report",
          "before-approve","before-claimStart","before-claimStop","before-record","before-complete",
          "response-approve","response-claimStart","response-claimStop","response-record","response-complete",
          "delivered-approve","delivered-claimStart","delivered-claimStop","delivered-record","delivered-complete"];
        if !fixed.contains(&stage){return Err(reject().to_string())}
        println!("RUN_RENDERER_BRIDGE_TRACE js-{}",stage);return Ok(json!(true))
    }
    if action=="rendererReport"{
        let p=&request.payload;
        actor::exact(p,&["starts","completed","stopped","archived","legacyUnchanged","busy"]).map_err(|_|reject().to_string())?;
        if ["starts","completed","stopped","archived"].iter().any(|k|p[*k].as_u64().is_none_or(|n|n>1000))||
           p["legacyUnchanged"].as_bool().is_none()||p["busy"].as_bool().is_none(){return Err(reject().to_string())}
        println!("RUN_RENDERER_LOCAL_SUMMARY {}",p);
        return Ok(json!(true))
    }
    let source=host.current().map_err(|_|reject().to_string())?;
    let out=match action{
        "next"=>{
            actor::exact(&request.payload,&[]).map_err(|_|reject().to_string())?;
            if !SAW_NEXT.swap(true,Ordering::Relaxed){trace("first-native-next");}
            if let Some(source)=source{source.next().await}else{Ok(Value::Null)}
        }
        "delivered"=>if let Some(source)=source{source.delivered(request.payload).await}else{fail()},
        "approve"|"claimStart"|"claimStop"|"record"|"complete"=>if let Some(source)=source{source.renderer_action(action,request.payload).await}else{fail()},
        _=>fail(),
    };
    out.map_err(|_|reject().to_string())
}
