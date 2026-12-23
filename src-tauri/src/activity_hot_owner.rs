//! A bounded, scoped handshake for cooperative TOP ownership. It does not
//! install, activate, reload or destroy a window and never changes project data.
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use std::collections::BTreeSet;

#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Owner {
    pub plugin_id:String,pub owner_id:String,pub project_id:String,pub tab_id:String,
    pub activity_id:String,pub session_id:String,pub document_generation:String,pub version:String,
}
#[derive(Clone,Copy,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="kebab-case")]
pub enum Operation { Prepare,Checkpoint,VerifyCheckpoint,Release }
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Job {
    pub ticket:String,pub request_id:String,pub operation:Operation,pub owner:Owner,pub args:Value,
}
#[derive(Default)]
pub struct Broker {
    pending:Option<Job>,leased:Option<String>,checkpoint:Option<Value>,verified:bool,
    result:Option<(String,Value)>,last_request:Option<Job>,last_result:Option<(String,Value)>,used_requests:BTreeSet<String>,taken:bool,orphaned:bool,
}
fn id(v:&Value)->Option<&str>{v.as_str().filter(|s|!s.is_empty()&&s.len()<=128&&!s.chars().any(char::is_control))}
pub fn token()->Result<String,String>{
    let mut bytes=[0_u8;24];getrandom::fill(&mut bytes).map_err(|_|"TOP hot owner token unavailable")?;
    Ok(bytes.iter().map(|b|format!("{b:02x}")).collect())
}
impl Broker {
    pub fn checkpoint(&self,receipt:&str,revision:u64)->Option<Value>{
        let row=self.checkpoint.as_ref()?;
        if self.leased.as_deref()!=id(&row["leaseId"])||id(&row["receipt"])!=Some(receipt)||
            row["artifactRevision"].as_u64()!=Some(revision)||self.pending.is_some()||self.result.is_some(){return None;}
        Some(row.clone())
    }
    pub fn verified_checkpoint(&self,receipt:&str,revision:u64)->bool{
        self.verified&&self.checkpoint(receipt,revision).is_some()
    }
    pub fn lease_held(&self)->bool{self.leased.is_some()}
    pub fn blocked(&self)->bool{self.pending.is_some()||self.leased.is_some()||self.result.is_some()}
    pub fn request(&mut self,owner:&Owner,op:Operation,args:Value,request_id:&str)->Result<String,String>{
        if request_id.len()!=32||!request_id.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){
            return Err("TOP hot owner request nonce invalid".into());
        }
        if let Some(old)=self.last_request.as_ref().filter(|j|j.request_id==request_id){
            if &old.owner==owner&&old.operation==op&&old.args==args{return Ok(old.ticket.clone());}
            return Err("TOP hot owner request nonce reused".into());
        }
        if self.used_requests.contains(request_id)||self.used_requests.len()>=256{return Err("TOP hot owner request nonce retired".into());}
        if self.pending.is_some()||self.result.is_some()||self.orphaned{return Err("TOP hot owner transaction pending".into());}
        let lease=id(&args["leaseId"]);
        let exact=args["owner"]==serde_json::to_value(owner).map_err(|_|"invalid owner")?;
        if !exact{return Err("TOP hot owner scope changed".into());}
        match op {
            Operation::Prepare if self.leased.is_none()&&args.as_object().is_some_and(|o|o.len()==1)=>(),
            Operation::Checkpoint|Operation::Release if self.leased.as_deref()==lease&&lease.is_some()
                && args.as_object().is_some_and(|o|o.len()==2)=>(),
            Operation::VerifyCheckpoint if self.leased.as_deref()==lease&&lease.is_some()
                && args.as_object().is_some_and(|o|o.len()==4)
                && self.checkpoint.as_ref().is_some_and(|row|id(&args["receipt"])==id(&row["receipt"])&&args["artifactRevision"].as_u64()==row["artifactRevision"].as_u64())=>(),
            _=>return Err("TOP hot owner lease or checkpoint receipt invalid".into()),
        }
        let ticket=token()?;
        let job=Job{ticket:ticket.clone(),request_id:request_id.to_owned(),operation:op,owner:owner.clone(),args};
        self.used_requests.insert(request_id.to_owned());
        self.pending=Some(job.clone());self.last_request=Some(job);self.last_result=None;
        self.taken=false;Ok(ticket)
    }
    pub fn take(&mut self,owner:&Owner)->Option<Job>{
        let job=self.pending.as_ref().filter(|job|&job.owner==owner)?;
        // Re-deliver the exact same job if the take response was lost. The
        // child bridge caches its synchronous controller result by ticket.
        self.taken=true;Some(job.clone())
    }
    pub fn reply(&mut self,owner:&Owner,ticket:&str,value:Value)->Result<(),String>{
        if self.result.as_ref().or(self.last_result.as_ref()).is_some_and(|(t,old)|t==ticket&&old==&value){return Ok(());}
        let job=self.pending.as_ref().filter(|j|&j.owner==owner&&j.ticket==ticket&&self.taken)
            .ok_or("TOP hot owner reply is stale")?;
        let same=value["owner"]==serde_json::to_value(owner).map_err(|_|"invalid owner")?;
        let op=job.operation;
        let lease=id(&value["leaseId"]).map(str::to_owned);
        if value.as_object().is_some_and(|o|o.len()==1)&&value["error"].as_str().is_some_and(|s|!s.is_empty()&&s.len()<=1024){
            self.pending=None;self.taken=false;
            if self.orphaned{
                if op!=Operation::Release{self.queue_orphan_release(owner)?;}
            }else{self.result=Some((ticket.to_owned(),value));}
            return Ok(());
        }
        match op {
            Operation::Prepare=>{
                if value["ready"]==true && same && lease.is_some(){
                    self.leased=lease;
                }else if value["ready"]==false && value["state"]=="reconcile-required" && same && lease.is_some(){
                    self.leased=lease; // preserve an unresolved cooperative lock
                }else if value["ready"]!=false || lease.is_some(){
                    return Err("Invalid TOP hot owner prepare receipt".into());
                }
            },
            Operation::Checkpoint=>{
                if !same||lease!=self.leased{return Err("Invalid TOP hot owner checkpoint lease".into());}
                let _receipt=id(&value["receipt"]).ok_or("Missing checkpoint receipt")?;
                let _revision=value["artifactRevision"].as_u64().filter(|n|*n<=9_007_199_254_740_991).ok_or("Invalid artifact revision")?;
                if value.get("pluginState").is_none(){return Err("Missing plugin state".into());}
                self.checkpoint=Some(value.clone());self.verified=false;
            },
            Operation::VerifyCheckpoint=>{
                if !value.is_boolean(){return Err("Invalid checkpoint verification".into());}
                self.verified=value==true;
            },
            Operation::Release=>{
                if value["state"]=="released"{self.leased=None;self.checkpoint=None;self.verified=false;}
                else if !matches!(value["state"].as_str(),Some("stale"|"reconcile-required")){
                    return Err("Invalid TOP hot owner release reply".into());
                }
            },
        }
        self.pending=None;self.taken=false;
        if self.orphaned{
            // Never drop a potentially held plugin lease on main navigation.
            // Schedule an explicit child release. A failed release keeps the
            // window/lease held; no forced destruction or candidate activation.
            if op==Operation::Release&&self.leased.is_some(){return Ok(());}
            self.queue_orphan_release(owner)?;
        }else{self.result=Some((ticket.to_owned(),value));}
        Ok(())
    }
    pub fn result(&mut self,ticket:&str)->Result<Option<Value>,String>{
        if self.pending.as_ref().is_some_and(|j|j.ticket==ticket){return Ok(None);}
        if self.last_result.as_ref().is_some_and(|(t,_)|t==ticket){
            return Ok(self.last_result.as_ref().map(|(_,v)|v.clone()));
        }
        let value=self.result.as_ref().filter(|(t,_)|t==ticket).map(|(_,v)|v.clone()).ok_or("TOP hot owner result is stale")?;
        self.last_result=self.result.take();Ok(Some(value))
    }
    pub fn orphan(&mut self,owner:&Owner)->Result<(),String>{
        self.orphaned=true;self.result=None;self.last_request=None;self.last_result=None;self.used_requests.clear();
        // A job may have reached the child already: let its authenticated reply
        // arrive, then request release using the exact returned lease.
        if self.pending.is_none(){self.queue_orphan_release(owner)?;}
        Ok(())
    }
    fn queue_orphan_release(&mut self,owner:&Owner)->Result<(),String>{
        if let Some(lease)=self.leased.clone(){
            self.pending=Some(Job{ticket:token()?,request_id:token()?,operation:Operation::Release,owner:owner.clone(),
                args:json!({"owner":owner,"leaseId":lease})});
            self.taken=false;
        }else{self.orphaned=false;}
        Ok(())
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn owner()->Owner{Owner{plugin_id:"fixture".into(),owner_id:"t".into(),project_id:"p".into(),tab_id:"t".into(),
        activity_id:"a".into(),session_id:"s".into(),document_generation:"g".into(),version:"1".into()}}
    #[test]
    fn exact_scope_and_one_use_checkpoint_release(){
        let o=owner();let mut b=Broker::default();
        let t=b.request(&o,Operation::Prepare,json!({"owner":o}),&"a".repeat(32)).unwrap();
        assert_eq!(b.request(&o,Operation::Prepare,json!({"owner":o}),&"a".repeat(32)).unwrap(),t);
        let mut stale=o.clone();stale.document_generation="next".into();
        assert!(b.take(&stale).is_none());
        assert!(b.reply(&o,&t,json!({"ready":false})).is_err());
        assert_eq!(b.take(&o).unwrap().ticket,t);
        assert!(b.reply(&stale,&t,json!({"ready":true,"owner":o,"leaseId":"lease"})).is_err());
        b.reply(&o,&t,json!({"ready":true,"owner":o,"leaseId":"lease"})).unwrap();
        assert!(b.result(&t).unwrap().is_some());assert!(b.result(&t).unwrap().is_some());assert!(b.blocked());
        b.reply(&o,&t,json!({"ready":true,"owner":o,"leaseId":"lease"})).unwrap();
        let args=json!({"owner":o,"leaseId":"lease"});
        let t=b.request(&o,Operation::Checkpoint,args.clone(),&"b".repeat(32)).unwrap();
        assert!(b.request(&o,Operation::Prepare,json!({"owner":o}),&"a".repeat(32)).is_err());b.take(&o);
        b.reply(&o,&t,json!({"owner":o,"leaseId":"lease","receipt":"checkpoint","artifactRevision":12,"pluginState":{"x":1}})).unwrap();
        b.result(&t).unwrap();
        assert!(b.request(&o,Operation::VerifyCheckpoint,json!({"owner":o,"leaseId":"lease","receipt":"wrong","artifactRevision":12}),&"c".repeat(32)).is_err());
        let t=b.request(&o,Operation::VerifyCheckpoint,json!({"owner":o,"leaseId":"lease","receipt":"checkpoint","artifactRevision":12}),&"c".repeat(32)).unwrap();
        b.take(&o);b.reply(&o,&t,true.into()).unwrap();assert_eq!(b.result(&t).unwrap(),Some(true.into()));
        let t=b.request(&o,Operation::Release,args,&"d".repeat(32)).unwrap();b.take(&o);
        b.reply(&o,&t,json!({"state":"released"})).unwrap();b.result(&t).unwrap();assert!(!b.blocked());
    }
    #[test]
    fn parent_navigation_explicitly_releases_real_child_lease(){
        let o=owner();let mut b=Broker::default();
        let t=b.request(&o,Operation::Prepare,json!({"owner":o}),&"a".repeat(32)).unwrap();b.take(&o);
        b.orphan(&o).unwrap();assert!(b.blocked());
        b.reply(&o,&t,json!({"ready":true,"owner":o,"leaseId":"lease"})).unwrap();
        assert!(b.result(&t).is_err());
        let r=b.take(&o).unwrap();assert_eq!(r.operation,Operation::Release);
        b.reply(&o,&r.ticket,json!({"state":"released"})).unwrap();
        assert!(!b.blocked());
    }
}
