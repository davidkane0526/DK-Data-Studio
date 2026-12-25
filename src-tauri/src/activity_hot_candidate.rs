//! Native authority for the isolated synthetic TOP candidate. Publication is
//! two-phase: reserve CAS, receive exact Core commit acknowledgement, then
//! publish native capabilities/selector. No candidate can use the live owner
//! privileges in the tentative phase.
use crate::activity_hot_owner::Owner;
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};

// Current authoritative main tab witness, not child-supplied data. In
// the first registry fixture the native initial snapshot must still match
// exactly; a changed artifact epoch defers rather than losing data.
#[derive(Clone,Debug,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct WorkspaceWitness {
    pub project_id:String,pub project_tab_id:String,pub plugin_id:String,pub activity_id:String,
    pub artifact_revision:u64,pub artifact_snapshot:Vec<Value>,pub plugin_state:Value,
}
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Descriptor {
    pub ticket:String,pub owner:Owner,pub previous_owner:Owner,pub pending:Value,pub checkpoint:Value,
}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Ready {
    pub ticket:String,pub owner:Owner,pub package_digest:String,pub checkpoint_receipt:String,
    pub artifact_revision:u64,pub restored:bool,
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub enum Phase{Loading,Ready,CommitReserved,CommitAck,CommitRejected,PublishReserved,PublishAck,PublishRejected,RollbackReserved,RollbackAck,RollbackRejected,Published,Failed}
pub struct Trial {
    pub descriptor:Descriptor,pub phase:Phase,ready:Option<Ready>,pub isolation_proven:bool,pub product:bool,pub presentation_ready:bool,manifest:Value,pub failure_code:Option<&'static str>,
}
impl Trial {
    pub fn new(descriptor:Descriptor)->Result<Self,String>{
        let a=&descriptor.owner;let b=&descriptor.previous_owner;
        if a.plugin_id!=b.plugin_id||a.owner_id!=b.owner_id||a.project_id!=b.project_id||a.tab_id!=b.tab_id||
            a.activity_id!=b.activity_id||a.session_id==b.session_id||a.document_generation==b.document_generation||
            a.version==b.version||descriptor.pending["version"].as_str()!=Some(a.version.as_str())||
            !descriptor.pending["packageDigest"].as_str().is_some_and(|d|d.len()==64&&d.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)))||
            descriptor.checkpoint["owner"]!=serde_json::to_value(b).map_err(|_|"invalid old scope")?||
            descriptor.checkpoint["receipt"].as_str().is_none()||descriptor.checkpoint["artifactRevision"].as_u64().is_none(){
            return Err("Candidate owner/checkpoint mismatch".into());
        }
        Ok(Self{descriptor,phase:Phase::Loading,ready:None,isolation_proven:false,product:false,presentation_ready:false,manifest:Value::Null,failure_code:None})
    }
    pub fn new_product(descriptor:Descriptor)->Result<Self,String>{let mut t=Self::new(descriptor)?;t.product=true;Ok(t)}
    pub fn bind_manifest(&mut self,manifest:Value)->Result<(),String>{
        let owner=&self.descriptor.owner;
        if !self.manifest.is_null()||manifest["id"].as_str()!=Some(owner.plugin_id.as_str())||
            manifest["version"].as_str()!=Some(owner.version.as_str())||
            manifest["window"]["activity"].as_str()!=Some(owner.activity_id.as_str())||
            manifest["defaultSuper"]==true||manifest["workspace"]["defaultSuper"]==true{
            return Err("Native staged candidate manifest identity mismatch".into());
        }
        self.manifest=manifest;Ok(())
    }
    pub fn staged(&self)->bool{self.phase!=Phase::Published}
    pub fn ready(&mut self,receipt:Ready)->Result<bool,String>{
        if self.ready.as_ref()==Some(&receipt){return Ok(true);}
        if self.phase!=Phase::Loading||receipt.ticket!=self.descriptor.ticket||receipt.owner!=self.descriptor.owner||
            receipt.package_digest!=self.descriptor.pending["packageDigest"].as_str().unwrap_or("")||
            receipt.checkpoint_receipt!=self.descriptor.checkpoint["receipt"].as_str().unwrap_or("")||
            Some(receipt.artifact_revision)!=self.descriptor.checkpoint["artifactRevision"].as_u64()||!receipt.restored{
            return Err("Candidate Ready receipt mismatch".into());
        }
        self.ready=Some(receipt);self.phase=Phase::Ready;Ok(true)
    }
    pub fn reserve_commit(&mut self)->Result<(),String>{
        if self.phase==Phase::CommitReserved||self.phase==Phase::CommitAck||self.phase==Phase::PublishReserved||self.phase==Phase::PublishAck||self.phase==Phase::Published{return Ok(());}
        if self.phase!=Phase::Ready{return Err("Candidate not ready".into());}
        self.phase=Phase::CommitReserved;Ok(())
    }
    pub fn reserve_publish(&mut self)->Result<(),String>{
        if self.phase==Phase::PublishReserved||self.phase==Phase::PublishAck||self.phase==Phase::Published{return Ok(());}
        if self.phase!=Phase::CommitAck{return Err("Candidate local commit not acknowledged".into());}
        self.phase=Phase::PublishReserved;Ok(())
    }
    pub fn reserve_rollback(&mut self)->Result<(),String>{
        if matches!(self.phase,Phase::RollbackReserved|Phase::RollbackAck){return Ok(());}
        if !matches!(self.phase,Phase::Ready|Phase::CommitRejected|Phase::PublishRejected|Phase::RollbackRejected){return Err("Candidate cannot rollback cooperatively".into());}
        self.phase=Phase::RollbackReserved;Ok(())
    }
    pub fn command(&self)->Option<Value>{
        let operation=match self.phase{Phase::CommitReserved=>"commit",Phase::PublishReserved=>"publish",Phase::RollbackReserved=>"rollback",_=>return None};
        Some(json!({"operation":operation,"request":{"ticket":self.descriptor.ticket,"owner":self.descriptor.owner,
            "checkpointReceipt":self.descriptor.checkpoint["receipt"]}}))
    }
    pub fn reply(&mut self,operation:&str,ticket:&str,owner:&Owner,receipt:&str,ok:bool)->Result<(),String>{
        if ticket!=self.descriptor.ticket||owner!=&self.descriptor.owner||self.descriptor.checkpoint["receipt"].as_str()!=Some(receipt){
            return Err("Candidate reply scope stale".into());
        }
        self.phase=match (self.phase,operation,ok){
            (Phase::CommitReserved,"commit",true)=>Phase::CommitAck,
            (Phase::CommitReserved,"commit",false)=>Phase::CommitRejected,
            (Phase::PublishReserved,"publish",true)=>Phase::PublishAck,
            (Phase::PublishReserved,"publish",false)=>Phase::PublishRejected,
            (Phase::RollbackReserved,"rollback",true)=>Phase::RollbackAck,
            (Phase::RollbackReserved,"rollback",false)=>Phase::RollbackRejected,
            (Phase::CommitAck|Phase::PublishReserved|Phase::PublishAck|Phase::Published,"commit",true)=>self.phase,
            (Phase::PublishAck|Phase::Published,"publish",true)=>self.phase,
            (Phase::RollbackAck,"rollback",true)=>self.phase,
            _=>return Err("Candidate reply operation stale".into()),
        };Ok(())
    }
    pub fn publish(&mut self)->bool{
        if self.phase!=Phase::PublishAck{return false;}
        self.phase=Phase::Published;true
    }
    pub fn status(&self)->Value{
        let state=match self.phase{
            Phase::Loading=>"loading",Phase::Ready=>"ready",Phase::CommitReserved=>"commit-reserved",
            Phase::CommitAck=>"commit-ack",Phase::CommitRejected=>"commit-rejected",
            Phase::PublishReserved=>"publish-reserved",Phase::PublishAck=>"publish-ack",Phase::PublishRejected=>"publish-rejected",
            Phase::RollbackReserved=>"rollback-reserved",Phase::RollbackAck=>"rollback-ack",
            Phase::RollbackRejected=>"rollback-rejected",Phase::Published=>"published",Phase::Failed=>"failed",
        };
        let mut status=json!({"state":state,"owner":self.descriptor.owner,"previousOwner":self.descriptor.previous_owner,"ready":self.ready,"ticket":self.descriptor.ticket,"isolationProven":self.isolation_proven,"packageDigest":self.descriptor.pending["packageDigest"],"checkpointReceipt":self.descriptor.checkpoint["receipt"],"artifactRevision":self.descriptor.checkpoint["artifactRevision"],"manifest":self.manifest});
        if self.product{status["presentationReady"]=json!(self.presentation_ready);}
        if let Some(code)=self.failure_code{status["failureCode"]=json!(code);}
        status
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn trial()->Trial{
        let old=Owner{plugin_id:"p".into(),owner_id:"t".into(),project_id:"x".into(),tab_id:"t".into(),activity_id:"a".into(),session_id:"old".into(),document_generation:"g1".into(),version:"1".into()};
        let mut owner=old.clone();owner.session_id="new".into();owner.document_generation="g2".into();owner.version="2".into();
        Trial::new(Descriptor{ticket:"ticket".into(),owner,previous_owner:old.clone(),pending:json!({"version":"2","packageDigest":"a".repeat(64)}),checkpoint:json!({"owner":old,"receipt":"r","artifactRevision":9,"pluginState":null})}).unwrap()
    }
    fn ready(t:&Trial)->Ready{Ready{ticket:"ticket".into(),owner:t.descriptor.owner.clone(),package_digest:"a".repeat(64),checkpoint_receipt:"r".into(),artifact_revision:9,restored:true}}
    #[test]
    fn ready_reservation_and_ack_are_not_publication(){
        let mut t=trial();let r=ready(&t);let mut wrong=r.clone();wrong.artifact_revision=10;
        assert!(t.ready(wrong).is_err());assert!(t.staged());t.ready(r.clone()).unwrap();
        assert!(t.ready(r.clone()).unwrap());assert!(!t.publish());t.reserve_commit().unwrap();
        assert!(t.staged());assert!(!t.publish());
        let owner=t.descriptor.owner.clone();t.reply("commit","ticket",&owner,"r",true).unwrap();
        assert!(t.staged());assert!(!t.publish());t.reserve_publish().unwrap();
        t.reply("publish","ticket",&owner,"r",true).unwrap();assert!(t.staged());assert!(t.publish());assert!(!t.staged());
        t.reply("commit","ticket",&owner,"r",true).unwrap();
    }
    #[test]
    fn rejected_commit_can_only_rollback_not_publish(){
        let mut t=trial();let r=ready(&t);t.ready(r).unwrap();t.reserve_commit().unwrap();
        let owner=t.descriptor.owner.clone();t.reply("commit","ticket",&owner,"r",false).unwrap();
        assert!(t.staged());assert!(!t.publish());t.reserve_rollback().unwrap();
        t.reply("rollback","ticket",&owner,"r",true).unwrap();assert!(t.staged());assert!(!t.publish());
    }
}
