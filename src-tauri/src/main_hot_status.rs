//! Private native signed main hot-update status. The ordinary plugin update
//! UI observes only this finite status, never transaction grants or project
//! state. A staged archive is not an applied plugin.
use crate::main_hot_transaction::{MainOwner,Transaction,Phase};
use serde::Serialize;
fn digest(v:&str)->bool{v.len()==64&&v.bytes().all(|x|x.is_ascii_digit()||(b'a'..=b'f').contains(&x))}
fn version(v:&str)->bool{semver::Version::parse(v).is_ok_and(|n|n.pre.is_empty()&&n.build.is_empty()&&n.to_string()==v)}
#[derive(Clone,Copy,Debug,PartialEq,Eq,Serialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum Status{Staged,DeferredActive,DeferredUnsupported,Applying,Applied,Rollback,ReconcileRequired}
#[derive(Clone,Copy,Debug,PartialEq,Eq,Serialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum Reason{LocalActive,LocalUnsupported,NativeResourcesBusy,UnknownResourceScope,ExternalCatalogUnsupported,OwnerChanged,Reconciliation}
#[derive(Clone,Debug,PartialEq,Eq,Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct PublicStatus{
 pub state:Status,pub version:String,pub current_version:String,pub pending_version:Option<String>,
 #[serde(skip_serializing_if="Option::is_none")]pub reason:Option<Reason>,
}
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct Approval{pub owner:MainOwner,pub native_generation:u64,pub old_digest:String,pub version:String,pub package_digest:String}
struct Record{approval:Approval,view:PublicStatus,ticket:Option<String>,published:Option<(MainOwner,u64)>,terminal:Option<PublicStatus>}
#[derive(Default)]
pub(crate) struct MainHotStatus{row:Option<Record>}
impl MainHotStatus{
 /// Called only after the real signed installer staged verified bytes and
 /// actual local native main document scope was authenticated. No activation.
 pub(crate) fn stage(&mut self,approval:Approval)->Result<PublicStatus,String>{
  if approval.owner.plugin_id!="com.dkts.keithley-4200"||approval.native_generation==0||!version(&approval.owner.version)||!version(&approval.version)||
     semver::Version::parse(&approval.version).ok()<=semver::Version::parse(&approval.owner.version).ok()||!digest(&approval.old_digest)||
     !digest(&approval.package_digest)||approval.old_digest==approval.package_digest{return Err("Native signed update approval identity invalid".into());}
  if let Some(row)=self.row.as_ref(){
     if row.approval==approval&&!matches!(row.view.state,Status::Applied|Status::Rollback|Status::ReconcileRequired){return Ok(row.view.clone());}
     if matches!(row.view.state,Status::Applied|Status::Rollback){
       // A new staged approval must originate from the actual successor
       // native document, or a fresh verified ordinary native generation.
       let (live,generation)=row.published.as_ref().ok_or("Native signed last publication owner missing")?;
       if row.view.current_version!=approval.owner.version||approval.native_generation<*generation||
         (approval.native_generation==*generation&&(approval.owner.session_id!=live.session_id||approval.owner.document_generation!=live.document_generation))||
         (approval.native_generation>*generation&&(approval.owner.session_id==live.session_id||approval.owner.document_generation==live.document_generation)){
           return Err("Native signed successor origin stale".into());
       }
     }else{
       // The native signed installer may re-authorize the exact same pending
       // archive, or a strictly newer signed archive, from a fresh actual
       // current Core scope after a preflight-only deferral. No transaction
       // ticket, held owner or reconciliation may be superseded.
       let old=&row.approval;
       let same_pending=old.version==approval.version&&old.package_digest==approval.package_digest;
       let newer=semver::Version::parse(&approval.version).ok()>semver::Version::parse(&old.version).ok();
       if row.ticket.is_some()||!matches!(row.view.state,Status::DeferredActive|Status::DeferredUnsupported)||
          old.owner.version!=approval.owner.version||old.old_digest!=approval.old_digest||(!same_pending&&!newer)||
          approval.native_generation<old.native_generation||
          (approval.native_generation==old.native_generation&&(approval.owner.session_id!=old.owner.session_id||approval.owner.document_generation!=old.owner.document_generation))||
          (approval.native_generation>old.native_generation&&(approval.owner.session_id==old.owner.session_id||approval.owner.document_generation==old.owner.document_generation)){
          return Err("Another exact native signed update is unresolved".into());
       }
     }
  }
  let view=PublicStatus{state:Status::Staged,version:approval.version.clone(),current_version:approval.owner.version.clone(),pending_version:Some(approval.version.clone()),reason:None};
  self.row=Some(Record{approval,view:view.clone(),ticket:None,published:None,terminal:None});Ok(view)
 }
 pub(crate) fn read(&self)->Option<PublicStatus>{self.row.as_ref().map(|r|r.view.clone())}
 fn exact(&mut self,a:&Approval)->Result<&mut Record,String>{self.row.as_mut().filter(|r|&r.approval==a).ok_or("Exact native update approval stale".into())}
 /// A refused local preflight must not have a native transaction ticket.
 /// These finite states report delay/unsupported without a forced restart.
 pub(crate) fn defer(&mut self,a:&Approval,reason:Reason)->Result<PublicStatus,String>{
  let r=self.exact(a)?;
  if r.ticket.is_some()||!matches!(r.view.state,Status::Staged|Status::DeferredActive|Status::DeferredUnsupported){return Err("Native signed preflight status stale".into());}
  r.view.state=match reason{Reason::LocalActive|Reason::NativeResourcesBusy=>Status::DeferredActive,
    Reason::LocalUnsupported|Reason::UnknownResourceScope|Reason::ExternalCatalogUnsupported|Reason::OwnerChanged=>Status::DeferredUnsupported,
    Reason::Reconciliation=>Status::ReconcileRequired};r.view.reason=Some(reason);Ok(r.view.clone())
 }
 /// Called after the private, exact actual local preflight + native resource
 /// hold and durable all-tab checkpoint are acquired. Not renderer approval.
 pub(crate) fn applying(&mut self,a:&Approval,tx:&Transaction)->Result<PublicStatus,String>{
  let r=self.exact(a)?;let j=tx.journal();
  if r.ticket.is_some()||!matches!(r.view.state,Status::Staged|Status::DeferredActive)||j.phase!=Phase::Prepared||j.old!=a.owner||
     j.old_package_digest!=a.old_digest||j.pending.version!=a.version||j.pending.package_digest!=a.package_digest||j.signed_selector.is_none(){
      return Err("Native signed applying checkpoint identity differs".into());}
  r.ticket=Some(j.ticket.clone());r.view.state=Status::Applying;r.view.reason=None;Ok(r.view.clone())
 }
 /// The authoritative native durable SELECTOR + ACK, not a renderer
 /// callback return, determines final public state. Retain exact transaction
 /// history privately; do not expose ticket, grant, artifact or user paths.
 pub(crate) fn attest_terminal(&mut self,a:&Approval,tx:&Transaction,current:&MainOwner,actual_generation:u64,selected_digest:&str)->Result<(),String>{
  let r=self.exact(a)?;let j=tx.journal();
  if r.terminal.is_some()||r.view.state!=Status::Applying||r.ticket.as_ref()!=Some(&j.ticket)||j.old!=a.owner||
     !j.native_authority_published||actual_generation<=a.native_generation||current.session_id==a.owner.session_id||current.document_generation==a.owner.document_generation{
      return Err("Native signed terminal authority not published".into());}
  let mut terminal=r.view.clone();match j.phase{
   Phase::Committed if j.new_main.as_ref()==Some(current)&&current.version==a.version&&selected_digest==a.package_digest=>{
      terminal.state=Status::Applied;terminal.current_version=a.version.clone();terminal.pending_version=None;
   },
   Phase::RolledBack if j.rollback_main.as_ref()==Some(current)&&current.version==a.owner.version&&selected_digest==a.old_digest=>{
      terminal.state=Status::Rollback;terminal.current_version=a.owner.version.clone();terminal.pending_version=None;
   },
   _=>return Err("Native signed terminal selection differs".into()),
  }
  r.published=Some((current.clone(),actual_generation));terminal.reason=None;r.terminal=Some(terminal);Ok(())
 }
 pub(crate) fn confirm_ui_visible(&mut self,a:&Approval,owner:&MainOwner,generation:u64)->Result<PublicStatus,String>{
   let r=self.exact(a)?;if r.view.state!=Status::Applying||r.published.as_ref()!=Some(&(owner.clone(),generation)){return Err("Native final UI receipt stale".into());}
   r.view=r.terminal.take().ok_or("Native final authority not attested")?;Ok(r.view.clone())
 }
 #[cfg(test)]
 pub(crate) fn settle(&mut self,a:&Approval,tx:&Transaction,current:&MainOwner,generation:u64,digest:&str)->Result<PublicStatus,String>{self.attest_terminal(a,tx,current,generation,digest)?;self.confirm_ui_visible(a,current,generation)}
 /// Native abort before main document navigation retained the exact old
 /// selector/owner and restored native admission, so the same verified
 /// pending package may be retried with a fresh source lease.
 pub(crate) fn abort_before_reload(&mut self,a:&Approval,tx:&Transaction,current:&MainOwner,generation:u64,selected_digest:&str)->Result<PublicStatus,String>{
   let r=self.exact(a)?;let j=tx.journal();
   if r.ticket.as_ref()!=Some(&j.ticket)||r.view.state!=Status::Applying||j.phase!=Phase::Aborted||current!=&a.owner||generation!=a.native_generation||
      selected_digest!=a.old_digest{return Err("Native signed source abort not attested".into());}
   r.ticket=None;r.view.state=Status::DeferredActive;r.view.reason=Some(Reason::LocalActive);Ok(r.view.clone())
 }
 pub(crate) fn reconcile_visible_failure(&mut self,a:&Approval,owner:&MainOwner,generation:u64)->Result<PublicStatus,String>{
   let r=self.exact(a)?;if !matches!(r.view.state,Status::Applied|Status::Rollback)||r.published.as_ref()!=Some(&(owner.clone(),generation)){return Err("Native terminal reveal failure receipt stale".into());}
   // Selector stays committed; this explicitly reports local UI failure,
   // rather than falsely claiming the published runtime became usable.
   r.view.state=Status::ReconcileRequired;r.view.reason=Some(Reason::Reconciliation);Ok(r.view.clone())
 }
 pub(crate) fn reconcile(&mut self,a:&Approval)->Result<PublicStatus,String>{
  let r=self.exact(a)?;if matches!(r.view.state,Status::Applied|Status::Rollback){return Err("Native terminal publication cannot be relabeled".into());}
  r.terminal=None;r.view.state=Status::ReconcileRequired;r.view.reason=Some(Reason::Reconciliation);Ok(r.view.clone())
 }
}
#[cfg(test)]
mod tests{
 use super::*;
 fn approval()->Approval{Approval{owner:MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main-workspace".into(),project_id:"p".into(),tab_id:"t".into(),activity_id:"dkts-keithley-4200".into(),session_id:"s".into(),document_generation:"a".repeat(48),version:"0.8.264".into()},native_generation:1,old_digest:"a".repeat(64),version:"0.8.265".into(),package_digest:"b".repeat(64)}}
 #[test]
 fn staged_deferred_reconcile_status_never_implies_applied_or_grant(){
   let mut status=MainHotStatus::default();let a=approval();let mut wrong=a.clone();wrong.owner.project_id="other".into();assert_eq!(status.stage(a.clone()).unwrap().state,Status::Staged);
   assert!(status.stage(wrong.clone()).is_err());assert!(status.defer(&wrong,Reason::LocalActive).is_err());
   let v=status.defer(&a,Reason::LocalActive).unwrap();assert_eq!(v.state,Status::DeferredActive);assert_eq!(v.current_version,"0.8.264");assert_eq!(v.pending_version.as_deref(),Some("0.8.265"));
   assert_eq!(status.stage(a.clone()).unwrap(),v);
   let raw=serde_json::to_string(&v).unwrap();for forbidden in ["ticket","grant","owner","digest","project"]{assert!(!raw.contains(forbidden));}
   assert_eq!(status.reconcile(&a).unwrap().state,Status::ReconcileRequired);assert!(status.stage(a.clone()).is_err());
 }
 #[test]
 fn actual_durable_journal_publication_is_required_before_applied_and_next_exact_generation(){
   use crate::main_hot_transaction::{Pending,SignedSelectorEvidence,WorkspaceSnapshot,ReadyReceipt};
   use serde_json::json;
   let dir=tempfile::tempdir().unwrap();let a=approval();let mut status=MainHotStatus::default();status.stage(a.clone()).unwrap();
   let mut failure=MainHotStatus::default();failure.stage(a.clone()).unwrap();let mut reveal=MainHotStatus::default();reveal.stage(a.clone()).unwrap();
   let snapshot:WorkspaceSnapshot=serde_json::from_value(json!({"schema":1,"activeTabId":"t","activityId":a.owner.activity_id,
    "tabs":[{"id":"t","projectId":"p","title":"A","projectPath":null,"dirty":true,"mainView":{},"pluginState":{},"host":{"projectId":"p"},
      "dataModel":{"schema":2,"artifacts":[{"id":"raw","x":[0],"y":[31]}]},"artifactRevision":3,"savedProject":null}]})).unwrap();
   let mut tx=Transaction::begin(dir.path(),a.owner.clone(),a.old_digest.clone(),Pending{version:a.version.clone(),package_digest:a.package_digest.clone()},"lease".into(),"checkpoint".into(),snapshot).unwrap();
   assert!(status.applying(&a,&tx).is_err());tx.bind_signed_selector(SignedSelectorEvidence{original_watermark:None,candidate_watermark:"c".repeat(64)}).unwrap();status.applying(&a,&tx).unwrap();failure.applying(&a,&tx).unwrap();reveal.applying(&a,&tx).unwrap();
   let mut preview=a.owner.clone();preview.version=a.version.clone();preview.document_generation="b".repeat(48);preview.session_id="preview".into();
   let ready=|tx:&Transaction,owner:MainOwner|ReadyReceipt{provider_ready:None,ticket:tx.journal().ticket.clone(),owner,package_digest:a.package_digest.clone(),checkpoint_receipt:tx.journal().checkpoint_receipt.clone(),
      checkpoint_digest:tx.journal().checkpoint_digest.clone(),restored:Some(true),artifact_revision:Some(3),rollback_of_ticket:None,snapshot:tx.checkpoint().clone()};
   tx.preview_ready("dkds-main-hot-preview",&preview,ready(&tx,preview.clone())).unwrap();let nonce=tx.arm_reload(&a.owner,&a.old_digest).unwrap();
   let mut new=a.owner.clone();new.version=a.version.clone();new.session_id="new".into();new.document_generation="c".repeat(48);tx.observe_reload(&nonce,&a.owner,new.clone()).unwrap();
   tx.prepare_commit(ready(&tx,new.clone()),&a.old_digest).unwrap();tx.selector_published(&a.package_digest).unwrap();
   assert!(status.settle(&a,&tx,&new,2,&a.package_digest).is_err());let ticket=tx.journal().ticket.clone();
   tx.complete_commit(&new,&ticket,"checkpoint",&a.package_digest).unwrap();assert!(status.settle(&a,&tx,&new,2,&a.package_digest).is_err());
   tx.finish_native_authority(&new,&ticket,"checkpoint").unwrap();assert!(status.settle(&a,&tx,&new,2,&a.old_digest).is_err());assert!(status.settle(&a,&tx,&new,1,&a.package_digest).is_err());
   failure.attest_terminal(&a,&tx,&new,2,&a.package_digest).unwrap();assert_eq!(failure.read().unwrap().state,Status::Applying);
   assert_eq!(failure.reconcile(&a).unwrap().state,Status::ReconcileRequired);assert!(failure.confirm_ui_visible(&a,&new,2).is_err());
   reveal.attest_terminal(&a,&tx,&new,2,&a.package_digest).unwrap();reveal.confirm_ui_visible(&a,&new,2).unwrap();assert!(reveal.reconcile_visible_failure(&a,&new,3).is_err());assert_eq!(reveal.reconcile_visible_failure(&a,&new,2).unwrap().state,Status::ReconcileRequired);
   status.attest_terminal(&a,&tx,&new,2,&a.package_digest).unwrap();assert_eq!(status.read().unwrap().state,Status::Applying);
   assert!(status.confirm_ui_visible(&a,&new,3).is_err());let applied=status.confirm_ui_visible(&a,&new,2).unwrap();assert_eq!(applied.state,Status::Applied);assert_eq!(applied.current_version,a.version);assert!(applied.pending_version.is_none());
   let mut next=Approval{owner:new.clone(),native_generation:2,old_digest:a.package_digest,version:"0.8.266".into(),package_digest:"d".repeat(64)};
   next.owner.session_id="forged".into();assert!(status.stage(next.clone()).is_err());next.owner=new;assert_eq!(status.stage(next).unwrap().state,Status::Staged);
 }

}
