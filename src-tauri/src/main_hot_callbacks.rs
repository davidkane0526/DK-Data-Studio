//! Native main hot-update callback ordering. This is not renderer IPC: the
//! authenticated native owner/window transport supplies the exact callbacks.
//! A selector and durable checkpoint are not themselves device authority.
use crate::main_hot_transaction::{MainOwner,Phase,ReadyReceipt,Transaction};
pub(crate) trait Selector {
    fn stage_candidate(&mut self,tx:&Transaction)->Result<(),String>;
    fn publish_selector(&mut self,tx:&Transaction)->Result<String,String>;
    fn finish(&mut self,tx:&Transaction)->Result<(),String>;
    fn defer(&mut self,tx:&Transaction)->Result<(),String>;
    fn stage_rollback(&mut self,tx:&Transaction)->Result<String,String>;
    fn finish_rollback(&mut self,tx:&Transaction)->Result<(),String>;
}
/// This admission must be backed by the native transport, not by JS or
/// an in-memory workspace snapshot. Native Gate implementations keep the
/// source lease and candidate deny state until the exact final ACK.
pub(crate) trait NativeAdmission {
    fn still_held(&self,old:&MainOwner)->bool;
    fn exact_document(&self,owner:&MainOwner)->bool;
    fn accepts_provider_ready(&self,receipt:&ReadyReceipt)->bool;
    fn can_publish(&self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->bool;
    fn publish(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>;
    fn defer(&mut self,old:&MainOwner)->Result<(),String>;
}
pub(crate) struct MainCallbacks<S:Selector,A:NativeAdmission>{
    tx:Transaction,selector:S,admission:A,rights_published:bool,publication_prepared:bool,
}
impl<S:Selector,A:NativeAdmission>MainCallbacks<S,A>{
    pub(crate) fn new(tx:Transaction,selector:S,admission:A)->Result<Self,String>{
        if tx.journal().phase!=Phase::Prepared||tx.journal().signed_selector.is_none()||
            !admission.still_held(&tx.journal().old)||!admission.exact_document(&tx.journal().old){
            return Err("Native main owner or signed checkpoint not held".into());
        }
        Ok(Self{tx,selector,admission,rights_published:false,publication_prepared:false})
    }
    pub(crate) fn transaction(&self)->&Transaction{&self.tx}
    pub(crate) fn selector(&self)->&S{&self.selector}
    pub(crate) fn admission(&self)->&A{&self.admission}
    pub(crate) fn admission_mut(&mut self)->&mut A{&mut self.admission}
    pub(crate) fn rights_published(&self)->bool{self.rights_published}
    pub(crate) fn preview_ready(&mut self,label:&str,owner:&MainOwner,receipt:ReadyReceipt)->Result<(),String>{
        if !self.admission.still_held(&self.tx.journal().old)||!self.admission.exact_document(owner){return Err("Native preview scope stale".into());}
        self.tx.preview_ready(label,owner,receipt)
    }
    pub(crate) fn arm_reload(&mut self,old:&MainOwner,checkpoint_receipt:&str)->Result<String,String>{
        let j=self.tx.journal();if &j.old!=old||j.checkpoint_receipt!=checkpoint_receipt||
            !self.admission.still_held(old)||!self.admission.exact_document(old){return Err("Native source checkpoint no longer held".into());}
        let selected=j.old_package_digest.clone();self.tx.arm_reload(old,&selected)
    }
    pub(crate) fn observe_reload(&mut self,nonce:&str,old:&MainOwner,new:MainOwner)->Result<(),String>{
        if !self.admission.still_held(old)||!self.admission.exact_document(&new){return Err("Native new-main document not attested".into());}
        self.tx.observe_reload(nonce,old,new)?;
        self.selector.stage_candidate(&self.tx)
    }
    /// Exact new-main Ready is an actual serialized all-tab readback, plus
    /// separately attested native provider state if a socket was adopted.
    pub(crate) fn ready(&mut self,receipt:ReadyReceipt)->Result<(),String>{
        let j=self.tx.journal();
        if !self.admission.still_held(&j.old)||!self.admission.exact_document(&receipt.owner)||
          !self.admission.accepts_provider_ready(&receipt){return Err("Native candidate Ready scope stale".into());}
        let selected=j.old_package_digest.clone();self.tx.prepare_commit(receipt,&selected)
    }
    pub(crate) fn local_commit_ack(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        let j=self.tx.journal();if j.phase!=Phase::CommitPrepared||j.new_main.as_ref()!=Some(owner)||j.ticket!=ticket||
          j.checkpoint_receipt!=checkpoint_receipt||!self.admission.still_held(&j.old)||!self.admission.exact_document(owner){return Err("Native candidate local commit ACK stale".into());}
        let actual=self.selector.publish_selector(&self.tx)?;
        self.tx.selector_published(&actual)
    }
    /// Actual native selector and provider handoff, while the OUTER product
    /// data/device admission remains denied. Product caller must obtain the
    /// exact private Core publication callback ACK before finish_publication.
    pub(crate) fn prepare_publication_ack(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        let j=self.tx.journal();
        if self.publication_prepared||self.rights_published||!self.admission.exact_document(owner)||!self.admission.can_publish(owner,ticket,checkpoint_receipt){return Err("Native publication authority not attested".into());}
        let actual=j.pending.package_digest.clone();
        self.tx.complete_commit(owner,ticket,checkpoint_receipt,&actual)?;
        self.selector.finish(&self.tx)?;
        self.admission.publish(owner,ticket,checkpoint_receipt)?;
        self.publication_prepared=true;Ok(())
    }
    pub(crate) fn finish_publication(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        if !self.publication_prepared||self.rights_published||!self.admission.exact_document(owner){return Err("Native final publication acknowledgement stale".into());}
        self.tx.finish_native_authority(owner,ticket,checkpoint_receipt)?;
        self.rights_published=true;Ok(())
    }
    pub(crate) fn publication_ack(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        self.prepare_publication_ack(owner,ticket,checkpoint_receipt)?;
        self.finish_publication(owner,ticket,checkpoint_receipt)
    }
    pub(crate) fn defer(&mut self,old:&MainOwner,checkpoint_receipt:&str)->Result<(),String>{
        let j=self.tx.journal();if &j.old!=old||j.checkpoint_receipt!=checkpoint_receipt||!self.admission.still_held(old)||!self.admission.exact_document(old){return Err("Native original owner is no longer current".into());}
        let selected=j.old_package_digest.clone();
        self.tx.abort_before_reload(old,&selected)?;
        self.selector.defer(&self.tx)?;
        self.admission.defer(old)
    }
    pub(crate) fn arm_rollback(&mut self,current:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<String,String>{
        let j=self.tx.journal();if j.new_main.as_ref()!=Some(current)||j.ticket!=ticket||j.checkpoint_receipt!=checkpoint_receipt||
            !self.admission.still_held(&j.old)||!self.admission.exact_document(current){return Err("Native failed candidate scope stale".into());}
        let selected=self.selector.stage_rollback(&self.tx)?;
        self.tx.arm_rollback(current,&selected)
    }
    pub(crate) fn observe_rollback(&mut self,nonce:&str,current:&MainOwner,restored:MainOwner)->Result<(),String>{
        if !self.admission.still_held(&self.tx.journal().old)||!self.admission.exact_document(&restored){return Err("Native original-version successor not attested".into());}
        self.tx.observe_rollback(nonce,current,restored)
    }
    pub(crate) fn rollback_ready(&mut self,receipt:ReadyReceipt)->Result<(),String>{
        let j=self.tx.journal();if !self.admission.still_held(&j.old)||!self.admission.exact_document(&receipt.owner)||
          !self.admission.accepts_provider_ready(&receipt){return Err("Native rollback Ready scope stale".into());}
        let selected=j.old_package_digest.clone();self.tx.prepare_rollback_ready(receipt,&selected)
    }
    pub(crate) fn rollback_local_ack(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        let j=self.tx.journal();if !self.admission.still_held(&j.old)||!self.admission.exact_document(owner){return Err("Native original-version local commit stale".into());}
        let selected=j.old_package_digest.clone();self.tx.rollback_local_commit(owner,ticket,checkpoint_receipt,&selected)
    }
    pub(crate) fn prepare_rollback_publication_ack(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        if self.publication_prepared||self.rights_published||!self.admission.exact_document(owner)||!self.admission.can_publish(owner,ticket,checkpoint_receipt){return Err("Native rollback publication not attested".into());}
        let selected=self.tx.journal().old_package_digest.clone();
        self.tx.complete_rollback(owner,ticket,checkpoint_receipt,&selected)?;
        self.selector.finish_rollback(&self.tx)?;
        self.admission.publish(owner,ticket,checkpoint_receipt)?;
        self.publication_prepared=true;Ok(())
    }
    pub(crate) fn rollback_publication_ack(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        self.prepare_rollback_publication_ack(owner,ticket,checkpoint_receipt)?;
        self.finish_publication(owner,ticket,checkpoint_receipt)
    }
}

#[cfg(test)]
mod tests{
use super::*;
use crate::main_hot_transaction::{Pending,SignedSelectorEvidence,WorkspaceSnapshot};
use serde_json::json;
use std::{cell::RefCell,rc::Rc};
type Log=Rc<RefCell<Vec<&'static str>>>;
struct S(Log);
impl Selector for S{
 fn stage_candidate(&mut self,tx:&Transaction)->Result<(),String>{assert_eq!(tx.journal().phase,Phase::Reloading);self.0.borrow_mut().push("stage");Ok(())}
 fn publish_selector(&mut self,tx:&Transaction)->Result<String,String>{assert_eq!(tx.journal().phase,Phase::CommitPrepared);self.0.borrow_mut().push("selector");Ok(tx.journal().pending.package_digest.clone())}
 fn finish(&mut self,tx:&Transaction)->Result<(),String>{assert_eq!(tx.journal().phase,Phase::Committed);assert!(!tx.journal().native_authority_published);self.0.borrow_mut().push("watermark");Ok(())}
 fn defer(&mut self,tx:&Transaction)->Result<(),String>{assert_eq!(tx.journal().phase,Phase::Aborted);self.0.borrow_mut().push("defer-selector");Ok(())}
 fn stage_rollback(&mut self,tx:&Transaction)->Result<String,String>{self.0.borrow_mut().push("restore-selector");Ok(tx.journal().old_package_digest.clone())}
 fn finish_rollback(&mut self,tx:&Transaction)->Result<(),String>{assert_eq!(tx.journal().phase,Phase::RolledBack);self.0.borrow_mut().push("restore-selector-ack");Ok(())}
}
struct A{log:Log,old:MainOwner,doc:MainOwner,held:bool,can_publish:bool}
impl NativeAdmission for A{
 fn still_held(&self,old:&MainOwner)->bool{self.held&&old==&self.old}
 fn exact_document(&self,owner:&MainOwner)->bool{owner==&self.doc}
 fn accepts_provider_ready(&self,receipt:&ReadyReceipt)->bool{receipt.provider_ready.is_none()}
 fn can_publish(&self,owner:&MainOwner,_:&str,_:&str)->bool{self.can_publish&&self.held&&owner==&self.doc}
 fn publish(&mut self,_:&MainOwner,_:&str,_:&str)->Result<(),String>{assert!(self.can_publish&&self.held);self.log.borrow_mut().push("native-grant");self.held=false;Ok(())}
 fn defer(&mut self,old:&MainOwner)->Result<(),String>{assert!(self.still_held(old));self.log.borrow_mut().push("defer-owner");self.held=false;Ok(())}
}
fn owner(g:char,version:&str)->MainOwner{MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main".into(),project_id:"p".into(),tab_id:"t".into(),activity_id:"dkts-keithley-4200".into(),session_id:g.to_string(),document_generation:g.to_string().repeat(48),version:version.into()}}
fn snapshot()->WorkspaceSnapshot{serde_json::from_value(json!({"schema":1,"activeTabId":"t","activityId":"dkts-keithley-4200","tabs":[{"id":"t","projectId":"p","title":"unsaved","projectPath":null,"dirty":true,"mainView":{},"pluginState":{},"host":{"projectId":"p"},"dataModel":{"schema":2,"artifacts":[{"id":"raw","y":[1,2,3]},{"id":"transient","transient":true,"y":[4,5]}]},"artifactRevision":5,"savedProject":null}]})).unwrap()}
fn session(root:&std::path::Path)->MainCallbacks<S,A>{
 let old=owner('a',"1.0.0");let mut tx=Transaction::begin(root,old.clone(),"a".repeat(64),Pending{version:"1.1.0".into(),package_digest:"b".repeat(64)},"core-lease".into(),"checkpoint".into(),snapshot()).unwrap();
 tx.bind_signed_selector(SignedSelectorEvidence{original_watermark:None,candidate_watermark:"c".repeat(64)}).unwrap();
 let log=Rc::new(RefCell::new(Vec::new()));
 MainCallbacks::new(tx,S(log.clone()),A{log,doc:old.clone(),old,held:true,can_publish:false}).unwrap()
}
fn receipt(c:&MainCallbacks<S,A>,owner:MainOwner,rollback:bool)->ReadyReceipt{
 let j=c.tx.journal();let ticket=if rollback{j.rollback_ticket.clone().unwrap()}else{j.ticket.clone()};
 ReadyReceipt{provider_ready:None,ticket,owner,package_digest:if rollback{j.old_package_digest.clone()}else{j.pending.package_digest.clone()},checkpoint_receipt:j.checkpoint_receipt.clone(),checkpoint_digest:j.checkpoint_digest.clone(),restored:Some(true),artifact_revision:Some(5),rollback_of_ticket:rollback.then_some(j.ticket.clone()),snapshot:snapshot()}
}
fn reach_reload(c:&mut MainCallbacks<S,A>)->MainOwner{
 let old=c.admission.old.clone();let preview=owner('b',"1.1.0");let new=owner('c',"1.1.0");
 let r=receipt(c,preview.clone(),false);
 assert!(c.preview_ready("dkds-main-hot-preview",&preview,r.clone()).is_err());
 c.admission.doc=preview.clone();c.preview_ready("dkds-main-hot-preview",&preview,r).unwrap();
 c.admission.doc=old.clone();assert!(c.arm_reload(&old,"wrong").is_err());let nonce=c.arm_reload(&old,"checkpoint").unwrap();
 c.admission.doc=new.clone();assert!(c.observe_reload("wrong",&old,new.clone()).is_err());
 c.observe_reload(&nonce,&old,new.clone()).unwrap();new
}
#[test]fn durable_selector_and_native_grant_order_with_exact_readback(){
 let dir=tempfile::tempdir().unwrap();let mut c=session(dir.path());let new=reach_reload(&mut c);
 let mut bad=receipt(&c,new.clone(),false);bad.snapshot.tabs[0].data_model["artifacts"][0]["y"][0]=json!(999);
 assert!(c.ready(bad).is_err());c.ready(receipt(&c,new.clone(),false)).unwrap();
 let ticket=c.tx.journal().ticket.clone();
 assert!(c.local_commit_ack(&new,"wrong","checkpoint").is_err());c.local_commit_ack(&new,&ticket,"checkpoint").unwrap();
 assert!(!c.rights_published());assert!(c.publication_ack(&new,&ticket,"checkpoint").is_err());assert!(!c.tx.journal().native_authority_published);
 c.admission.can_publish=true;c.publication_ack(&new,&ticket,"checkpoint").unwrap();
 assert!(c.rights_published());assert!(c.tx.journal().native_authority_published);assert_eq!(c.tx.checkpoint(),&snapshot());
 assert_eq!(*c.admission.log.borrow(),vec!["stage","selector","watermark","native-grant"]);
 assert!(Transaction::interrupted(dir.path()).unwrap().is_none());
}
#[test]fn failed_candidate_reverts_old_and_stays_denied_until_fresh_old_ack(){
 let dir=tempfile::tempdir().unwrap();let mut c=session(dir.path());let new=reach_reload(&mut c);
 c.ready(receipt(&c,new.clone(),false)).unwrap();let ticket=c.tx.journal().ticket.clone();c.local_commit_ack(&new,&ticket,"checkpoint").unwrap();
 let nonce=c.arm_rollback(&new,&ticket,"checkpoint").unwrap();let restored=owner('d',"1.0.0");
 c.admission.doc=restored.clone();c.observe_rollback(&nonce,&new,restored.clone()).unwrap();
 c.rollback_ready(receipt(&c,restored.clone(),true)).unwrap();let rollback=c.tx.journal().rollback_ticket.clone().unwrap();
 c.rollback_local_ack(&restored,&rollback,"checkpoint").unwrap();assert!(c.rollback_publication_ack(&restored,&rollback,"checkpoint").is_err());assert!(!c.rights_published());
 c.admission.can_publish=true;c.rollback_publication_ack(&restored,&rollback,"checkpoint").unwrap();
 assert!(c.rights_published());assert_eq!(c.tx.checkpoint(),&snapshot());
 assert_eq!(*c.admission.log.borrow(),vec!["stage","selector","restore-selector","restore-selector-ack","native-grant"]);
}
#[test]fn idle_deferral_keeps_old_selector_and_never_starts_new_runtime(){
 let dir=tempfile::tempdir().unwrap();let mut c=session(dir.path());let old=c.admission.old.clone();
 c.defer(&old,"checkpoint").unwrap();assert!(!c.rights_published());assert_eq!(*c.admission.log.borrow(),vec!["defer-selector","defer-owner"]);
}
#[test]fn product_local_ui_ack_split_never_marks_native_authority_before_exact_callback(){
 let dir=tempfile::tempdir().unwrap();let mut c=session(dir.path());let new=reach_reload(&mut c);
 c.ready(receipt(&c,new.clone(),false)).unwrap();let ticket=c.tx.journal().ticket.clone();c.local_commit_ack(&new,&ticket,"checkpoint").unwrap();
 c.admission.can_publish=true;c.prepare_publication_ack(&new,&ticket,"checkpoint").unwrap();
 assert!(!c.rights_published());assert!(!c.tx.journal().native_authority_published);assert_eq!(c.tx.journal().phase,Phase::Committed);
 // Process interruption or failed local UI callback is still recoverable.
 let journal=Transaction::interrupted(dir.path()).unwrap().unwrap();assert_eq!(journal.journal().ticket,ticket);assert!(!journal.journal().native_authority_published);drop(journal);
 assert!(c.finish_publication(&new,"wrong","checkpoint").is_err());assert!(c.finish_publication(&new,&ticket,"wrong").is_err());assert!(!c.rights_published());
 c.finish_publication(&new,&ticket,"checkpoint").unwrap();assert!(c.rights_published());assert!(c.tx.journal().native_authority_published);
 assert!(Transaction::interrupted(dir.path()).unwrap().is_none());
}

}
