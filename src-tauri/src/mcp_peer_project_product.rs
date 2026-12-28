//! Native product adapter for explicit authenticated current-project views.
//! Existing stored cards establish peer identity only. Share/receive each
//! open their own exact native consent; no startup, public HTTP/MCP or writes.
use super::{address,deny,parse_fp,scope_for,selected,Host};
use super::super::{dpapi,hex,Identity};
use super::super::direct_tls::endpoint::{Scope as NetScope,project::{self,ProjectEndpoint,ProjectPeer,ProjectReceiver}};
use crate::mcp_peer_ipc::ProjectRequest;
use crate::lan_project_snapshot::remote_receiver::RemoteRead;
use serde_json::{json,Value};
use std::{net::SocketAddrV4,path::PathBuf,sync::{Arc,Mutex,atomic::{AtomicBool,AtomicU64,Ordering}}};
use tauri::{AppHandle,Manager,WebviewWindow};

type Check=Arc<dyn Fn()->bool+Send+Sync>;
struct Gate(Arc<AtomicBool>);
impl Gate {
    fn new()->Self {Self(Arc::new(AtomicBool::new(true)))}
    fn token(&self)->Arc<AtomicBool>{self.0.clone()}
    fn close(&self){self.0.store(false,Ordering::Release)}
    fn active(&self)->bool{self.0.load(Ordering::Acquire)}
}
impl Drop for Gate {fn drop(&mut self){self.close()}}

#[derive(Clone)]
struct Owner {app:AppHandle,window:WebviewWindow,hwnd:isize,url:String}
impl Owner {
    fn capture(app:&AppHandle,window:&WebviewWindow)->Result<Self,String>{
        crate::local_main(window)?;
        let hwnd=window.hwnd().map_err(|_|deny())?.0 as isize;
        let url=window.url().map_err(|_|deny())?.to_string();
        let current=Self{app:app.clone(),window:window.clone(),hwnd,url};
        if hwnd==0 || !current.current(){return Err(deny())}
        Ok(current)
    }
    fn current(&self)->bool{
        // Independent of status/MCP attachment: project lease itself and
        // ReceiverScope additionally attest the exact mounted native owner.
        crate::local_main(&self.window).is_ok() &&
            self.window.hwnd().ok().map(|h|h.0 as isize)==Some(self.hwnd) &&
            self.window.url().ok().is_some_and(|u|u.as_str()==self.url.as_str()) &&
            self.app.get_webview_window("main").and_then(|w|w.hwnd().ok()).map(|h|h.0 as isize)==Some(self.hwnd) &&
            crate::lan_project_native::project_wide_selected()
    }
}
#[derive(Clone,PartialEq,Eq)]
struct Choice {
    peer:Identity,fingerprint:[u8;32],revision:u64,scope:NetScope,remote:SocketAddrV4,
}
struct Share {choice:Choice,gate:Gate,endpoint:ProjectEndpoint}
impl Share {
    fn active(&self)->bool{self.gate.active()&&self.endpoint.running()}
    async fn stop(self){self.gate.close();self.endpoint.stop().await}
}
struct View {choice:Choice,gate:Gate,receiver:Arc<ProjectReceiver>}
#[derive(Default)]
struct State {share:Option<Share>,view:Option<View>}

pub(super) struct ProjectSlots {
    state:Mutex<State>,
    epoch:Arc<AtomicU64>,
    serial:tokio::sync::Mutex<()>,
}
impl Default for ProjectSlots {
    fn default()->Self{Self{state:Mutex::new(State::default()),epoch:Arc::new(AtomicU64::new(1)),serial:tokio::sync::Mutex::new(())}}
}
impl ProjectSlots {
    pub(super) fn hot_zero_other(&self)->Result<u32,String>{
        let _serial=self.serial.try_lock().map_err(|_|"Native paired project transition not idle")?;
        let state=self.state.try_lock().map_err(|_|"Native paired project owner not idle")?;
        Ok(u32::from(state.share.is_some())+u32::from(state.view.is_some()))
    }
    fn epoch(&self)->u64{self.epoch.load(Ordering::Acquire)}
    pub(super) fn invalidate(&self){
        let _=self.epoch.fetch_update(Ordering::AcqRel,Ordering::Acquire,|n|n.checked_add(1));
        if let Ok(mut state)=self.state.lock(){state.share.take();state.view.take();}
    }
    fn check(&self,epoch:u64,owner:Owner,root:PathBuf,owner_key:[u8;32],peer:Arc<ProjectPeer>,gate:&Gate,activity:Arc<()>)->Check {
        let candidate=gate.token();let current=self.epoch.clone();
        Arc::new(move || {
            let _activity=&activity;
            candidate.load(Ordering::Acquire) && epoch!=u64::MAX &&
            current.load(Ordering::Acquire)==epoch && owner.current() &&
            dpapi::load(&root,owner_key).ok().is_some_and(|book|peer.matches_book(&book)) &&
            candidate.load(Ordering::Acquire) && current.load(Ordering::Acquire)==epoch
        })
    }
    fn view(&self)->Result<(Arc<ProjectReceiver>,Arc<AtomicBool>),String>{
        let state=self.state.lock().map_err(|_|deny())?;
        let view=state.view.as_ref().filter(|v|v.gate.active()).ok_or("尚未打开配对工程视图。")?;
        Ok((view.receiver.clone(),view.gate.token()))
    }
    fn same_view(&self,receiver:&Arc<ProjectReceiver>,gate:&Arc<AtomicBool>)->bool{
        gate.load(Ordering::Acquire) && self.state.lock().is_ok_and(|state|
            state.view.as_ref().is_some_and(|view|Arc::ptr_eq(&view.receiver,receiver)&&Arc::ptr_eq(&view.gate.0,gate)&&view.gate.active()))
    }
    async fn status(&self)->Result<Value,String>{
        let (share,view)={
            let state=self.state.lock().map_err(|_|deny())?;
            let share=state.share.as_ref().filter(|s|s.active()).map(|s|json!({
                "peer":s.choice.peer.stable_peer,"fingerprint":hex(s.choice.fingerprint),"address":s.endpoint.addr().to_string()
            }));
            let view=state.view.as_ref().filter(|v|v.gate.active()).map(|v|(
                v.receiver.clone(),v.gate.token(),json!({"peer":v.choice.peer.stable_peer,
                    "fingerprint":hex(v.choice.fingerprint),"address":v.choice.remote.to_string(),"connected":v.receiver.connected()})
            ));
            (share,view)
        };
        let view=if let Some((receiver,gate,row))=view {
            if receiver.active().await && self.same_view(&receiver,&gate){Some(row)}else{None}
        }else{None};
        Ok(json!({"supported":true,"sharing":share,"view":view}))
    }
    async fn read(&self,request:RemoteRead)->Result<Value,String>{
        let (receiver,gate)=self.view()?;
        let output=receiver.read(request).await.map_err(|_|"配对工程不可读取，请刷新当前视图。".to_owned())?;
        let value=serde_json::to_value(output).map_err(|_|deny())?;
        if !self.same_view(&receiver,&gate) || !receiver.active().await || !self.same_view(&receiver,&gate){return Err(deny())}
        Ok(value)
    }
    pub(super) async fn command(&self,host:&Host,app:&AppHandle,window:&WebviewWindow,request:ProjectRequest)->Result<Value,String>{
        crate::local_main(window)?;
        if !crate::lan_project_native::project_wide_selected(){return Ok(json!({"supported":false}))}
        // Read/select/close do not depend on DKTS status or a running MCP
        // endpoint. Native view lease checks are independent from status.
        match &request {
            ProjectRequest::Status=>return self.status().await,
            ProjectRequest::ReadIndex{offset,revision}=>return self.read(RemoteRead::Index{offset:*offset,revision:*revision}).await,
            ProjectRequest::ReadWorkflows{offset,revision}=>return self.read(RemoteRead::Workflows{offset:*offset,revision:*revision}).await,
            ProjectRequest::ReadRows{start,limit}=>return self.read(RemoteRead::Rows{start:*start,limit:*limit}).await,
            ProjectRequest::SelectTable{artifact_id,lifetime,revision}=>{
                let (receiver,gate)=self.view()?;
                receiver.select_table(artifact_id,*lifetime,*revision).await.map_err(|_|deny())?;
                if !self.same_view(&receiver,&gate){return Err(deny())}
                return Ok(json!({"selected":true}));
            }
            ProjectRequest::StopShare=>{
                let _serial=self.serial.try_lock().map_err(|_|"正在处理工程共享。")?;
                let share=self.state.lock().map_err(|_|deny())?.share.take();
                if let Some(share)=share{share.stop().await;}
                return self.status().await;
            }
            ProjectRequest::CloseView=>{
                let _serial=self.serial.try_lock().map_err(|_|"正在处理工程共享。")?;
                self.state.lock().map_err(|_|deny())?.view.take();
                return self.status().await;
            }
            _=>{}
        }
        // Existing card import/revoke and this local consent are serialized;
        // no remotely supplied approval bit or key material can open access.
        let _pair_serial=host.serial.try_lock().map_err(|_|"正在处理配对设置。")?;
        let _serial=self.serial.try_lock().map_err(|_|"正在处理工程共享。")?;
        let epoch=self.epoch();
        if epoch==u64::MAX{return Err(deny())}
        let owner=Owner::capture(app,window)?;
        let root=Host::root(app)?;
        let key=host.store(&root,false)?.ok_or("请先生成本机配对卡。")?;
        let owner_key=key.public_key();
        let book=dpapi::load(&root,owner_key)?;
        let (peer_name,fp,revision,index,local,port,target)=match request {
            ProjectRequest::Share{peer,fingerprint,revision,index,address,port}=>
                (peer,fingerprint,revision,index,address,port,None),
            ProjectRequest::Receive{peer,fingerprint,revision,index,address,target,port}=>
                (peer,fingerprint,revision,index,address,port,Some(target)),
            _=>return Err(deny()),
        };
        if port<1024 || port==8766{return Err(deny())}
        let identity=selected(&book,revision,&peer_name,&fp)?;
        let fingerprint=parse_fp(&fp)?;
        let scope=scope_for(app,index,address(&local)?)?;
        let remote=SocketAddrV4::new(match &target{Some(ip)=>address(ip)?,None=>address(&local)?},port);
        let choice=Choice{peer:identity.clone(),fingerprint,revision,scope,remote};
        let peer=Arc::new(ProjectPeer::checked(&book,key,identity,revision,fingerprint).map_err(|_|deny())?);
        if !peer.matches_book(&book)||!owner.current(){return Err(deny())}
        let gate=Gate::new();
        let current=self.check(epoch,owner,root,owner_key,peer.clone(),&gate,host.activity()?);
        if !current(){return Err(deny())}
        if target.is_none(){
            // Replacing the chosen route is explicit. Close the previously
            // active sender first so the exact reserved port is available.
            let (same,previous)={
                let mut state=self.state.lock().map_err(|_|deny())?;
                if state.share.as_ref().is_some_and(|s|s.active()&&s.choice==choice){(true,None)}
                else{(false,state.share.take())}
            };
            if same{return self.status().await}
            if let Some(previous)=previous{previous.stop().await;}
            let Some(endpoint)=project::start_native(app,window,scope,port,peer,current.clone()).await.map_err(|_|deny())?
                else {return self.status().await};
            if !current(){endpoint.stop().await;return Err(deny())}
            let mut candidate=Some(Share{choice,gate,endpoint});
            let still=current();
            {
                let mut state=self.state.lock().map_err(|_|deny())?;
                if self.epoch()==epoch&&still{state.share=candidate.take();}
            }
            if let Some(candidate)=candidate{candidate.stop().await;return Err(deny())}
        }else{
            let existing={
                let state=self.state.lock().map_err(|_|deny())?;
                state.view.as_ref().filter(|v|v.choice==choice&&v.gate.active()).map(|v|v.receiver.clone())
            };
            if let Some(existing)=existing {if existing.active().await&&existing.connected(){return self.status().await}}
            let Some(receiver)=ProjectReceiver::open(app,scope,remote,peer,current.clone()).await.map_err(|_|deny())?
                else{return self.status().await};
            if !current(){return Err(deny())}
            let mut candidate=Some(View{choice,gate,receiver:Arc::new(receiver)});
            let still=current();
            {
                let mut state=self.state.lock().map_err(|_|deny())?;
                if self.epoch()==epoch&&still{state.view=candidate.take();}
            }
            if candidate.is_some(){return Err(deny())}
        }
        self.status().await
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn native_project_idle_witness_refuses_transition_or_owner_contention(){
        let slots=ProjectSlots::default();assert_eq!(slots.hot_zero_other().unwrap(),0);
        let guard=slots.serial.try_lock().unwrap();assert!(slots.hot_zero_other().is_err());drop(guard);
        let guard=slots.state.lock().unwrap();assert!(slots.hot_zero_other().is_err());drop(guard);
        assert_eq!(slots.hot_zero_other().unwrap(),0);
    }
    #[test]
    fn project_gate_close_and_drop_never_reenable_inflight_token(){
        let gate=Gate::new();let pending=gate.token();assert!(pending.load(Ordering::Acquire));
        gate.close();assert!(!pending.load(Ordering::Acquire));
        let replacement=Gate::new();let next=replacement.token();
        assert!(next.load(Ordering::Acquire));assert!(!pending.load(Ordering::Acquire));
        drop(replacement);assert!(!next.load(Ordering::Acquire));
    }
    #[test]
    fn project_epoch_invalidation_is_independent_from_status_stop(){
        let host=Host::default();let epoch=host.project.epoch();let status_epoch=host.epoch();
        host.take_active();assert_ne!(host.epoch(),status_epoch);assert_eq!(host.project.epoch(),epoch);
        host.project.invalidate();assert_ne!(host.project.epoch(),epoch);
        let next=host.project.epoch();host.invalidate();assert_ne!(host.project.epoch(),next);
    }
}
