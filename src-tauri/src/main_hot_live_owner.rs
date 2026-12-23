//! Native live main-document authority across multiple signed hot updates.
//! Private foundation: call only from actual native page-load/selector and
//! transaction callbacks. Never derive a native identity from renderer data.
use crate::{connectivity_hot_idle::{Gate,Witness,Release,Provider},main_hot_native_documents::NativeDocuments,main_hot_transaction::MainOwner};
const ID:&str="com.dkts.keithley-4200";
const ACTIVITY:&str="dkts-keithley-4200";
const OWNER:&str="main-workspace";
const PAGE:&str="/src/index.html";
fn fixed_origin(url:&str)->bool{url==crate::main_hot_native_documents::NATIVE_SHARING_MAIN_URL||["tauri://localhost","http://tauri.localhost","https://tauri.localhost"].iter().any(|origin|url==format!("{origin}{PAGE}"))}
fn bounded(value:&str)->bool{!value.is_empty()&&value.len()<=128&&!value.chars().any(char::is_control)}
fn version(v:&str)->bool{semver::Version::parse(v).is_ok_and(|n|n.pre.is_empty()&&n.build.is_empty()&&n.to_string()==v)}
fn token()->Result<String,String>{let mut raw=[0u8;24];getrandom::fill(&mut raw).map_err(|_|"Native live main identity unavailable")?;Ok(raw.iter().map(|b|format!("{b:02x}")).collect())}
struct Live{base_url:String,generation:u64,version:String,session:String,document:String,bound:Option<MainOwner>}
struct Held{owner:MainOwner,witness:Witness}
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct SourceScope{pub(crate) previous:Option<MainOwner>,pub(crate) owner:MainOwner,generation:u64}
#[derive(Default)]
pub(crate) struct LiveAuthority{current:Option<Live>,held:Option<Held>,last_generation:u64,invalidated:bool}
impl LiveAuthority{
 pub(crate) fn current_generation(&self)->Option<u64>{self.current.as_ref().map(|v|v.generation).filter(|_|!self.invalidated)}
 pub(crate) fn busy(&self)->bool{self.held.is_some()||self.invalidated}
 /// Native ordinary PageLoad finished only, actual fixed bundled URL and
 /// verified selected package version. Existing ordinary teardown must have
 /// retired the previous Gate owner. No user/process/device termination.
 pub(crate) fn ordinary_ready(&mut self,generation:u64,url:&str,selected_version:&str,gate:&Gate)->Result<(),String>{
   if self.held.is_some()||self.current.is_some()||self.invalidated||generation<=self.last_generation||
      !fixed_origin(url)||!version(selected_version)||!gate.unbound_live(){
      return Err("Native ordinary main identity not ready".into());
   }
   self.current=Some(Live{base_url:url.into(),generation,version:selected_version.into(),session:token()?,document:token()?,bound:None});
   self.last_generation=generation;Ok(())
 }
 /// Any unrelated navigation while an update owns the document is a fault.
 /// Ordinary navigation invalidates only this update ledger, not existing
 /// application teardown or the actual device state. The host may release
 /// the old Gate owner only after the ordinary resource teardown is idle.
 pub(crate) fn ordinary_started(&mut self,generation:u64)->Result<Option<MainOwner>,String>{
   if generation<=self.last_generation{return Err("Native ordinary navigation generation stale".into());}
   if self.held.is_some(){self.invalidated=true;return Err("Unexpected ordinary navigation during held native transaction".into());}
   let old=self.current.take().and_then(|v|v.bound);self.last_generation=generation-1;Ok(old)
 }
 /// The project/tab parameters are from authenticated current Core scope,
 /// not a free-form native IPC owner. The native session and document nonce
 /// are privately generated and stable across project/tab changes.
 pub(crate) fn source_scope(&self,generation:u64,url:&str,selected_version:&str,project:&str,tab:&str,activity:&str)->Result<SourceScope,String>{
   let live=self.current.as_ref().ok_or("Native live main document absent")?;
   if self.invalidated||self.held.is_some()||generation!=live.generation||url!=live.base_url||!fixed_origin(url)||selected_version!=live.version||
      !bounded(project)||!bounded(tab)||activity!=ACTIVITY{return Err("Native live main source scope stale".into());}
   let owner=MainOwner{plugin_id:ID.into(),owner_id:OWNER.into(),project_id:project.into(),tab_id:tab.into(),activity_id:ACTIVITY.into(),
      session_id:live.session.clone(),document_generation:live.document.clone(),version:live.version.clone()};
   Ok(SourceScope{previous:live.bound.clone(),owner,generation})
 }
 fn matches_source(&self,source:&SourceScope)->bool{
   let Some(live)=self.current.as_ref()else{return false};self.source_scope(source.generation,&live.base_url,&source.owner.version,&source.owner.project_id,&source.owner.tab_id,&source.owner.activity_id).is_ok_and(|v|v==*source)
 }
 /// Native Gate reservation must be actual exact zero-resource witness;
 /// losing or deferring a proposed scope leaves this live identity intact.
 pub(crate) fn hold(&mut self,source:SourceScope,witness:Witness,gate:&Gate,provider:&Provider)->Result<(),String>{
   if !self.matches_source(&source)||witness.owner!=source.owner||&witness.provider!=provider||!witness.counts.empty()||
      gate.read_idle(&source.owner,provider).as_ref()!=Some(&witness){return Err("Native source hold not attested".into());}
   self.current.as_mut().ok_or("Native live main vanished")?.bound=Some(source.owner.clone());
   self.held=Some(Held{owner:source.owner,witness});Ok(())
 }
 pub(crate) fn hold_connected(&mut self,source:SourceScope,witness:Witness,gate:&Gate,provider:&Provider,runtime:&crate::tcp_runtime::TcpRuntime,lease:&crate::tcp_runtime::ExistingLease,snapshot:impl FnOnce()->Result<crate::connectivity_hot_idle::Counts,String>)->Result<(),String>{
   if !self.matches_source(&source)||witness.owner!=source.owner||&witness.provider!=provider||
      !gate.verify_connected(&witness,runtime,lease,snapshot){return Err("Native connected source hold not attested".into());}
   self.current.as_mut().ok_or("Native live main vanished")?.bound=Some(source.owner.clone());self.held=Some(Held{owner:source.owner,witness});Ok(())
 }
 /// Native fresh-process journal recovery already produced the exact
 /// restored owner, signed selector and final Gate live authority. No prior
 /// device grant or old process/native identity is accepted.
 pub(crate) fn adopt_recovered(&mut self,owner:MainOwner,generation:u64,url:&str,gate:&Gate)->Result<(),String>{
   if self.invalidated||self.held.is_some()||self.current.is_some()||generation<=self.last_generation||!fixed_origin(url)||
      owner.plugin_id!=ID||owner.owner_id!=OWNER||owner.activity_id!=ACTIVITY||!version(&owner.version)||gate.live_owner().as_ref()!=Some(&owner){
      return Err("Native fresh-process restored live authority mismatch".into());}
   self.current=Some(Live{base_url:url.into(),generation,version:owner.version.clone(),session:owner.session_id.clone(),document:owner.document_generation.clone(),bound:Some(owner)});
   self.last_generation=generation;Ok(())
 }
 pub(crate) fn defer(&mut self,owner:&MainOwner,witness:&Witness,gate:&Gate)->Result<(),String>{
   let held=self.held.as_ref().ok_or("Native live owner lease absent")?;
   if self.invalidated||&held.owner!=owner||&held.witness!=witness||gate.release_outcome(witness)!=Release::AbortResume||
      gate.live_owner().as_ref()!=Some(owner){return Err("Native live owner release not attested".into());}
   self.held=None;Ok(())
 }
 /// Actual durable selector and final Core publish ACK have already caused
 /// NativeDocuments.release and Gate.publish_successor. These two exact
 /// private witnesses plus actual current page generation are mandatory.
 pub(crate) fn publish(&mut self,generation:u64,selected_version:&str,document:&NativeDocuments,gate:&Gate)->Result<MainOwner,String>{
   let held=self.held.as_ref().ok_or("Native live owner lease absent")?;
   let (owner,actual_generation)=document.published_document().ok_or("Native successor has not released")?;
   if self.invalidated||actual_generation!=generation||generation<=self.last_generation||owner.version!=selected_version||
      gate.release_outcome(&held.witness)!=Release::Retired||gate.live_owner().as_ref()!=Some(&owner)||
      owner.plugin_id!=held.owner.plugin_id||owner.owner_id!=held.owner.owner_id||owner.project_id!=held.owner.project_id||owner.tab_id!=held.owner.tab_id||
      owner.activity_id!=held.owner.activity_id||owner.session_id==held.owner.session_id||owner.document_generation==held.owner.document_generation{
      return Err("Native live successor authority mismatch".into());
   }
   self.current=Some(Live{base_url:document.base_url().ok_or("Native successor base URL absent")?,generation,version:owner.version.clone(),session:owner.session_id.clone(),document:owner.document_generation.clone(),bound:Some(owner.clone())});
   self.held=None;self.last_generation=generation;Ok(owner)
 }
}
#[cfg(test)]
mod tests{
 use super::*;use crate::connectivity_hot_idle::{Counts,Operation,Reservation};use crate::main_hot_callbacks::NativeAdmission;use crate::main_hot_native_documents::OfflineAdmission;
 const URL:&str="tauri://localhost/src/index.html";
 fn zero()->Result<Counts,String>{Ok(Counts::default())}
 fn provider()->Provider{Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()}}
 fn fresh(old:&MainOwner,version:&str)->MainOwner{let mut n=old.clone();n.version=version.into();n.session_id=token().unwrap();n.document_generation=token().unwrap();n}
 fn reserve(gate:&Gate,scope:&SourceScope)->Witness{
  let value=match scope.previous.as_ref(){Some(prior)=>gate.reserve_same_live_document(prior,&scope.owner,&provider(),zero),None=>gate.reserve(&scope.owner,&provider(),zero)}.unwrap();
  let Reservation::Ready(w)=value else{panic!()};w
 }
 #[test]
 fn repeated_publication_adopts_actual_new_document_and_changes_tabs_without_fabricating_generations(){
  let mut live=LiveAuthority::default();let gate=Gate::default();live.ordinary_ready(7,URL,"0.8.264",&gate).unwrap();
  let a=live.source_scope(7,URL,"0.8.264","p","tab",ACTIVITY).unwrap();let b=live.source_scope(7,URL,"0.8.264","q","other",ACTIVITY).unwrap();
  assert_eq!(a.owner.document_generation,b.owner.document_generation);assert_eq!(a.owner.session_id,b.owner.session_id);
  let w=reserve(&gate,&a);live.hold(a.clone(),w.clone(),&gate,&provider()).unwrap();
  assert!(live.source_scope(7,URL,"0.8.264","p","tab",ACTIVITY).is_err());
  let docs=NativeDocuments::new(a.owner.clone(),7,URL).unwrap();let tk=token().unwrap();docs.bind(&tk,"receipt").unwrap();
  let mut admission=OfflineAdmission::new(docs.clone(),gate.clone(),w,zero).unwrap();
  let preview=fresh(&a.owner,"0.8.265");let label=format!("dkds-main-hot-preview-{}",token().unwrap());
  docs.expect_preview(&label,preview,"0.8.265").unwrap();docs.preview_started(&label,URL,1,true).unwrap();
  let next=fresh(&a.owner,"0.8.265");let nonce=token().unwrap();docs.arm_main(&a.owner,next.clone(),&nonce,"0.8.265",false).unwrap();
  docs.main_started(&format!("{URL}?dkdsMainHot={nonce}"),8).unwrap();
  assert!(live.publish(8,"0.8.265",&docs,&gate).is_err());
  admission.publish(&next,&tk,"receipt").unwrap();
  assert!(live.publish(8,"0.8.265",&docs,&gate).is_err());docs.release(&next).unwrap();
  assert!(live.publish(7,"0.8.265",&docs,&gate).is_err());assert_eq!(live.publish(8,"0.8.265",&docs,&gate).unwrap(),next);
  assert!(live.source_scope(7,URL,"0.8.264","p","tab",ACTIVITY).is_err());
  let switched=live.source_scope(8,URL,"0.8.265","q","other",ACTIVITY).unwrap();
  assert_eq!(switched.previous,Some(next.clone()));assert_eq!(switched.owner.session_id,next.session_id);
  let w2=reserve(&gate,&switched);live.hold(switched.clone(),w2.clone(),&gate,&provider()).unwrap();
  assert!(live.defer(&switched.owner,&w2,&gate).is_err());gate.abort(&w2).unwrap();live.defer(&switched.owner,&w2,&gate).unwrap();
  let op=gate.admit(Operation::Ai).unwrap();let old=live.ordinary_started(9).unwrap().unwrap();assert_eq!(old,switched.owner);
  assert!(live.ordinary_ready(9,URL,"0.8.265",&gate).is_err());assert!(!gate.retire_live_document(&old,zero).unwrap());drop(op);
  assert!(gate.retire_live_document(&old,zero).unwrap());live.ordinary_ready(9,URL,"0.8.265",&gate).unwrap();
  let newest=live.source_scope(9,URL,"0.8.265","q","other",ACTIVITY).unwrap();assert_ne!(newest.owner.document_generation,next.document_generation);assert!(newest.previous.is_none());
 }
 #[test]
 fn unknown_or_unsolicited_document_cannot_inherit_old_native_scope(){
  let mut live=LiveAuthority::default();let gate=Gate::default();assert!(live.ordinary_ready(1,"https://example.com/src/index.html","0.8.264",&gate).is_err());
  live.ordinary_ready(1,URL,"0.8.264",&gate).unwrap();
  assert!(live.source_scope(1,URL,"0.8.265","p","tab",ACTIVITY).is_err());
  assert!(live.source_scope(1,"tauri://localhost/src/index.html?q=bad","0.8.264","p","tab",ACTIVITY).is_err());
  let a=live.source_scope(1,URL,"0.8.264","p","tab",ACTIVITY).unwrap();let w=reserve(&gate,&a);
  let mut changed=w.clone();changed.resource_epoch+=1;assert!(live.hold(a.clone(),changed,&gate,&provider()).is_err());
  live.hold(a.clone(),w.clone(),&gate,&provider()).unwrap();
  assert!(live.ordinary_started(2).is_err());assert!(live.defer(&a.owner,&w,&gate).is_err());assert!(gate.admit(Operation::Tcp).is_err());
 }
}
