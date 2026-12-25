//! Standalone native project session. Only an exact locally approved
//! selection can activate a share or view. All operations are read-only,
//! pinned to current Book/interface and independently live native owner.
use super::{BoundProject,Current,ProjectEndpoint,receiver::{ProjectReceiverCore,OwnerCurrent},wire::ReadLease};
use super::parent::ParentLease;
pub(crate) use super::parent::ParentProjectionBridge;
use crate::{electron_native_consent::ConsentScope,electron_package_owner::NativeOwnerLife,mcp_peer_challenge::local_account::AuthorizedSelection,mcp_peer_project_scope::ParentScope,lan_project_snapshot::remote_receiver::RemoteRead};
use serde_json::{Value,json};
use std::{sync::{Arc,atomic::{AtomicBool,Ordering}},time::Duration};
use tokio::{sync::watch,time::Instant};
fn denied()->String{"配对工程不可读取，请刷新当前视图。".into()}

#[derive(Clone)]
pub(crate) struct OwnerContext{
    life:NativeOwnerLife,router:watch::Receiver<bool>,lease:ParentLease,
}
impl OwnerContext{
    pub(crate) fn from_bridge(life:NativeOwnerLife,router:watch::Receiver<bool>,bridge:&ParentProjectionBridge,scope:&ParentScope)->Option<Self>{
        let lease=bridge.lease();
        if lease.scope()!=scope{return None}
        let context=Self{life,router,lease};
        context.current().then_some(context)
    }
    pub(crate) fn scope(&self)->&ParentScope{self.lease.scope()}
    pub(crate) fn current(&self)->bool{
        self.life.current()&&self.router.has_changed().is_ok()&&!*self.router.borrow()&&self.lease.current()
    }
    pub(crate) async fn confirmed(&self)->bool{
        self.current()&&self.lease.confirmed(Instant::now()+Duration::from_secs(5)).await&&self.current()
    }
    fn matches(&self,scope:&ConsentScope)->bool{
        match scope{ConsentScope::Share{owner,..}|ConsentScope::Receive{owner,..}=>owner==self.scope(),_=>false}
    }
}
struct ShareGuard(Arc<AtomicBool>);
impl Drop for ShareGuard{fn drop(&mut self){self.0.store(false,Ordering::Release)}}
struct Share{selection:Arc<AuthorizedSelection>,gate:Arc<AtomicBool>,endpoint:ProjectEndpoint}
impl Share{
    fn current(&self)->bool{self.gate.load(Ordering::Acquire)&&self.selection.current()&&self.endpoint.running()}
    async fn stop(self){self.gate.store(false,Ordering::Release);self.endpoint.stop().await;}
}
struct View{selection:Arc<AuthorizedSelection>,gate:Arc<AtomicBool>,receiver:Arc<ProjectReceiverCore>}
impl View{
    fn retire(&self){self.gate.store(false,Ordering::Release);self.receiver.retire()}
    async fn active(&self)->bool{self.gate.load(Ordering::Acquire)&&self.selection.current()&&self.receiver.active().await&&self.gate.load(Ordering::Acquire)}
}
impl Drop for View{fn drop(&mut self){self.retire()}}
pub(crate) struct ProjectSession{
    owner:OwnerContext,share:Option<Share>,view:Option<View>,
}
impl ProjectSession{
    pub(crate) fn new(owner:OwnerContext)->Option<Self>{owner.current().then_some(Self{owner,share:None,view:None})}
    pub(crate) fn scope(&self)->&ParentScope{self.owner.scope()}
    pub(crate) fn owner_current(&self)->bool{self.owner.current()}
    pub(crate) async fn owner_confirmed(&self)->bool{self.owner.confirmed().await}
    fn current_check(&self,selection:Arc<AuthorizedSelection>,gate:Arc<AtomicBool>)->Current{
        let owner=self.owner.clone();
        Arc::new(move||gate.load(Ordering::Acquire)&&owner.current()&&selection.current()&&gate.load(Ordering::Acquire))
    }
    pub(crate) async fn already_active(&self,scope:&ConsentScope)->bool{
        if !self.owner.current()||!self.owner.matches(scope)||!self.owner.confirmed().await{return false}
        match scope{
            ConsentScope::Share{..}=>self.share.as_ref().is_some_and(|s|s.selection.consent()==scope&&s.current()),
            ConsentScope::Receive{..}=>if let Some(view)=self.view.as_ref().filter(|v|v.selection.consent()==scope){view.active().await}else{false},
            _=>false,
        }
    }
    pub(crate) async fn activate(&mut self,selection:AuthorizedSelection)->Result<Value,String>{
        if !self.owner.matches(selection.consent())||!selection.current()||!self.owner.confirmed().await||!selection.current(){return Err(denied())}
        if self.already_active(selection.consent()).await{return self.status().await}
        let selection=Arc::new(selection);
        let gate=Arc::new(AtomicBool::new(true));
        let current=self.current_check(selection.clone(),gate.clone());
        if !current(){return Err(denied())}
        match selection.consent(){
            ConsentScope::Share{..}=>{
                // No bind or listener before the exact native receipt.
                // Cancel before reaching this method leaves the old share.
                self.stop_share().await;
                if !current()||!self.owner.confirmed().await||!current(){return Err(denied())}
                let bound=BoundProject::reserve(selection.scope(),selection.remote().port(),selection.peer(),current.clone()).map_err(|_|denied())?;
                if !current()||!self.owner.confirmed().await||!current(){return Err(denied())}
                let endpoint=bound.activate(self.owner.lease.clone(),Instant::now()+Duration::from_secs(2*60*60),ShareGuard(gate.clone())).map_err(|_|denied())?;
                if !current(){endpoint.stop().await;return Err(denied())}
                self.share=Some(Share{selection,gate,endpoint});
            }
            ConsentScope::Receive{..}=>{
                let owner=self.owner.clone();
                let witness:OwnerCurrent=Arc::new(move||{let owner=owner.clone();Box::pin(async move{owner.confirmed().await})});
                let receiver=Arc::new(ProjectReceiverCore::from_approved(selection.scope(),selection.remote(),selection.peer(),current.clone(),witness).await.map_err(|_|denied())?);
                if !current(){receiver.retire();return Err(denied())}
                self.close_view();self.view=Some(View{selection,gate,receiver});
            }
            _=>return Err(denied()),
        }
        self.status().await
    }
    pub(crate) async fn status(&self)->Result<Value,String>{
        if !self.owner.current(){return Ok(json!({"supported":true,"sharing":null,"view":null}))}
        let share=self.share.as_ref().filter(|s|s.current()).and_then(|s|match s.selection.consent(){
            ConsentScope::Share{peer,fingerprint,..}=>Some(json!({"peer":peer,"fingerprint":fingerprint,"address":s.endpoint.addr().to_string()})),_=>None,
        });
        let view=if let Some(v)=&self.view{
            if v.active().await{
                match v.selection.consent(){ConsentScope::Receive{peer,fingerprint,..}=>Some(json!({"peer":peer,"fingerprint":fingerprint,"address":v.selection.remote().to_string(),"connected":v.receiver.connected()})),_=>None}
            }else{None}
        }else{None};
        Ok(json!({"supported":true,"sharing":share,"view":view}))
    }
    pub(crate) async fn read(&self,request:RemoteRead)->Result<Value,String>{
        let view=self.view.as_ref().ok_or_else(denied)?;
        if !self.owner.current()||!view.gate.load(Ordering::Acquire){return Err(denied())}
        let output=view.receiver.read(request).await.map_err(|_|denied())?;
        if !self.owner.current()||!view.active().await||!self.owner.current(){return Err(denied())}
        serde_json::to_value(output).map_err(|_|denied())
    }
    pub(crate) async fn select_table(&self,artifact:&str,lifetime:u64,revision:u64)->Result<Value,String>{
        let view=self.view.as_ref().ok_or_else(denied)?;
        if !self.owner.current()||!view.gate.load(Ordering::Acquire){return Err(denied())}
        view.receiver.select_table(artifact,lifetime,revision).await.map_err(|_|denied())?;
        if !self.owner.current()||!view.active().await{return Err(denied())}
        Ok(json!({"selected":true}))
    }
    pub(crate) async fn stop_share(&mut self){if let Some(share)=self.share.take(){share.stop().await;}}
    pub(crate) fn close_view(&mut self){if let Some(view)=self.view.take(){view.retire();}}
    pub(crate) async fn retire_all(&mut self){self.close_view();self.stop_share().await;}
}
impl Drop for ProjectSession{
    fn drop(&mut self){
        self.close_view();
        if let Some(share)=self.share.take(){share.gate.store(false,Ordering::Release);drop(share);}
    }
}
