//! Fixed native owner command dispatcher. No renderer approval, shell,
//! arbitrary URL or write route; only existing local pair/current-project
//! actions. Native package entry remains separately gated.
use crate::{
    electron_local_control::{NativeControl,AcceptedCommand,LocalCommand},
    electron_native_consent::{ConsentScope,ConsentReceipt},
    electron_owner_router::{LocalLink,ProjectionLink},
    mcp_peer_challenge::{local_account::{LocalAccount,PairPreparation},standalone_project::{ProjectSession,OwnerContext,ParentProjectionBridge}},
    mcp_peer_project_scope::ParentScope,
    mcp_peer_requests::{Request,ProjectRequest},
    lan_project_snapshot::remote_receiver::RemoteRead,
};
use serde::Serialize;
use serde_json::{Value,json};
use std::time::Duration;
use tokio::{sync::mpsc,time::{Instant,timeout}};
fn denied()->String{"配对工程或本机授权已变更。".into()}
#[derive(Serialize)]
#[serde(tag="kind",rename_all="snake_case")]
enum CommandResult{Ok{value:Value},Error{message:String}}
#[derive(Serialize)]
struct CommandReply{nonce:[u8;32],sequence:u64,result:CommandResult}

pub(crate) struct LocalHost{
    control:NativeControl,
    account:LocalAccount,
    project:Option<ProjectSession>,
    bridges:mpsc::Sender<ParentProjectionBridge>,
}
impl LocalHost{
    pub(crate) fn new(control:NativeControl,account:LocalAccount,bridges:mpsc::Sender<ParentProjectionBridge>)->Self{
        Self{control,account,project:None,bridges}
    }
    async fn consent(&mut self,link:&mut LocalLink,sequence:u64,scope:ConsentScope)->Result<ConsentReceipt,String>{
        let gate=self.control.begin_consent(sequence,scope).ok_or_else(denied)?;
        let prompt=gate.envelope().ok_or_else(denied)?;
        if !link.prompt(prompt){self.control.close();return Err(denied())}
        let reply=match timeout(Duration::from_secs(120),link.consent()).await{Ok(Some(bytes))=>bytes,_=>{self.control.close();return Err(denied())}};
        self.control.finish_consent(sequence,gate,&reply).ok_or_else(denied)
    }
    async fn ensure_owner(&mut self,link:&LocalLink,scope:ParentScope)->Result<(),String>{
        if !self.control.current()||!scope.valid(){return Err(denied())}
        if let Some(project)=&self.project{
            if project.scope()!=&scope{self.control.close();link.close();return Err(denied())}
            if !project.owner_confirmed().await{return Err(denied())}
            return Ok(())
        }
        let bridge=ParentProjectionBridge::open(scope.clone(),Instant::now()+Duration::from_secs(2*60*60)).ok_or_else(denied)?;
        let owner=OwnerContext::from_bridge(self.control.life(),link.retired(),&bridge,&scope).ok_or_else(denied)?;
        let project=ProjectSession::new(owner).ok_or_else(denied)?;
        if self.bridges.try_send(bridge).is_err(){self.control.close();link.close();return Err(denied())}
        if !project.owner_confirmed().await||!self.control.current(){self.control.close();link.close();return Err(denied())}
        self.project=Some(project);Ok(())
    }
    async fn retire(&mut self){if let Some(project)=self.project.as_mut(){project.retire_all().await;}}
    async fn execute(&mut self,link:&mut LocalLink,row:AcceptedCommand)->Result<Value,String>{
        let sequence=row.sequence;
        if !self.control.current(){return Err(denied())}
        match row.command{
            LocalCommand::Peer(request)=>match request{
                Request::Status{}=>self.account.status(),
                Request::Initialize{}=>{let control=&self.control;self.account.initialize(||control.current())},
                Request::Pair{card}=>{
                    let control=&self.control;
                    let pending=match self.account.prepare_pair(&card,||control.current())?{
                        PairPreparation::Existing(rows)=>return Ok(rows),
                        PairPreparation::Pending(pending)=>pending,
                    };
                    let receipt=self.consent(link,sequence,pending.scope()).await?;
                    let control=&self.control;let project=&mut self.project;
                    self.account.commit_pair(pending,receipt,||control.current(),||async{if let Some(project)=project.as_mut(){project.retire_all().await;}Ok(())}).await
                }
                Request::Revoke{peer,fingerprint,revision}=>{
                    let control=&self.control;let project=&mut self.project;
                    self.account.revoke(&peer,&fingerprint,revision,||control.current(),||async{if let Some(project)=project.as_mut(){project.retire_all().await;}Ok(())}).await
                }
                _=>Err(denied()),
            },
            LocalCommand::Project(request)=>{
                match &request{
                    ProjectRequest::Status{}=>return match &self.project{Some(project)=>project.status().await,None=>Ok(json!({"supported":true,"sharing":null,"view":null}))},
                    ProjectRequest::ReadIndex{offset,revision}=>return self.project.as_ref().ok_or_else(denied)?.read(RemoteRead::Index{offset:*offset,revision:*revision}).await,
                    ProjectRequest::ReadWorkflows{offset,revision}=>return self.project.as_ref().ok_or_else(denied)?.read(RemoteRead::Workflows{offset:*offset,revision:*revision}).await,
                    ProjectRequest::ReadRows{start,limit}=>return self.project.as_ref().ok_or_else(denied)?.read(RemoteRead::Rows{start:*start,limit:*limit}).await,
                    ProjectRequest::SelectTable{artifact_id,lifetime,revision}=>return self.project.as_ref().ok_or_else(denied)?.select_table(artifact_id,*lifetime,*revision).await,
                    ProjectRequest::StopShare{}=>{
                        if let Some(project)=self.project.as_mut(){project.stop_share().await;}
                        return match &self.project{Some(project)=>project.status().await,None=>Ok(json!({"supported":true,"sharing":null,"view":null}))}
                    }
                    ProjectRequest::CloseView{}=>{
                        if let Some(project)=self.project.as_mut(){project.close_view();}
                        return match &self.project{Some(project)=>project.status().await,None=>Ok(json!({"supported":true,"sharing":null,"view":null}))}
                    }
                    _=>{}
                }
                let scope=row.owner_scope.ok_or_else(denied)?;
                let control=&self.control;
                let selection=self.account.select_project(&request,scope.clone(),||control.current())?;
                self.ensure_owner(link,scope).await?;
                if self.project.as_ref().ok_or_else(denied)?.already_active(&selection.consent()).await{return self.project.as_ref().ok_or_else(denied)?.status().await}
                let receipt=self.consent(link,sequence,selection.consent()).await?;
                let control=&self.control;let project=self.project.as_mut().ok_or_else(denied)?;
                match selection.authorize(receipt,||control.current()&&project.owner_current())?{
                    Some(approved)=>project.activate(approved).await,
                    None=>project.status().await,
                }
            }
        }
    }
    pub(crate) async fn run(mut self,mut link:LocalLink){
        while let Some(bytes)=link.command().await{
            let Some(row)=self.control.accept(&bytes) else{break};
            let sequence=row.sequence;
            let result=match self.execute(&mut link,row).await{
                Ok(value)=>CommandResult::Ok{value},
                Err(message)=>CommandResult::Error{message:message.chars().take(512).collect()},
            };
            if !self.control.complete(sequence){break}
            let reply=CommandReply{nonce:self.control.nonce(),sequence,result};
            let Ok(bytes)=serde_json::to_vec(&reply) else{break};
            if !link.reply(bytes){break}
        }
        self.control.close();link.close();self.retire().await;
    }
}

pub(crate) async fn drive_projection(mut link:ProjectionLink,mut bridges:mpsc::Receiver<ParentProjectionBridge>){
    let mut retired=link.retired();
    let bridge=tokio::select!{biased;_=retired.wait_for(|v|*v)=>None,bridge=bridges.recv()=>bridge};
    let Some(mut bridge)=bridge else{link.close();return};
    while let Some(request)=tokio::select!{biased;_=retired.wait_for(|v|*v)=>None,request=bridge.next_request()=>request}{
        if !link.request(request){break}
        let Some(reply)=link.reply().await else{break};
        if !bridge.reply(reply){break}
    }
    bridge.stop();link.close();
}
