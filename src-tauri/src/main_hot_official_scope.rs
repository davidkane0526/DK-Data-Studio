//! Private signed product capability-query broker. A native page-load
//! authority and verified currently selected signed package are mandatory.
//! This is a structural support query (not an idle/preflight lease).
use crate::{connectivity_hot_idle::Gate,main_hot_live_owner::{LiveAuthority,SourceScope},main_hot_transaction::MainOwner};
use serde::{Deserialize,Serialize};
const ID:&str="com.dkts.keithley-4200";const ACTIVITY:&str="dkts-keithley-4200";
fn token()->Result<String,String>{let mut b=[0u8;24];getrandom::fill(&mut b).map_err(|_|"Native capability query unavailable")?;Ok(b.iter().map(|x|format!("{x:02x}")).collect())}
fn hex(v:&str,n:usize)->bool{v.len()==n&&v.bytes().all(|x|x.is_ascii_digit()||(b'a'..=b'f').contains(&x))}
fn version(v:&str)->bool{semver::Version::parse(v).is_ok_and(|p|p.pre.is_empty()&&p.build.is_empty()&&p.to_string()==v)}
fn valid_url(url:&str)->bool{url==crate::main_hot_native_documents::NATIVE_SHARING_MAIN_URL||["tauri://localhost/src/index.html","http://tauri.localhost/src/index.html","https://tauri.localhost/src/index.html"].contains(&url)}
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct Selected{pub version:String,pub digest:String}
#[derive(Clone,Debug,PartialEq,Eq,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct CoreScope{pub plugin_id:String,pub version:String,pub project_id:String,pub tab_id:String,pub activity_id:String}
#[derive(Clone,Debug,PartialEq,Eq,Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct QueryToken{pub token:String,pub version:String}
#[derive(Clone,Debug,PartialEq,Eq,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct SupportResult{pub supported:bool,#[serde(default)]pub reason:Option<String>}
impl SupportResult{
 fn valid(&self)->bool{if self.supported{return self.reason.is_none();}
   self.reason.as_deref().is_some_and(|r|matches!(r,"main-owner-not-current"|"target-not-active"|"old-target-rollback-unsupported"|"local-preflight-unsupported"|"cooperative-lease-unsupported"|"main-support-unavailable"))
 }
}
struct Query{token:String,generation:u64,selected:Selected,source:Option<SourceScope>}
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct Support{pub source:SourceScope,pub selected:Selected,pub generation:u64,pub result:SupportResult}
#[derive(Default)]
pub(crate) struct QueryBroker{pub live:LiveAuthority,query:Option<Query>,confirmed:Option<Support>}
impl QueryBroker{
 /// Actual native current finished document and verified package selector.
 /// No renderer can supply selected version/hash to this native constructor.
 pub(crate) fn issue(&mut self,generation:u64,url:&str,selected:Selected,gate:&Gate)->Result<QueryToken,String>{
  if generation==0||!valid_url(url)||!version(&selected.version)||!hex(&selected.digest,64)||self.live.busy(){return Err("Native current signed support query unavailable".into());}
  match self.live.current_generation(){Some(g) if g==generation=>(),Some(_)=>return Err("Native current support generation stale".into()),None=>self.live.ordinary_ready(generation,url,&selected.version,gate)?}
  let nonce=token()?;let result=QueryToken{token:nonce.clone(),version:selected.version.clone()};
  self.confirmed=None;self.query=Some(Query{token:nonce,generation,selected,source:None});Ok(result)
 }
 /// Private Core controller.currentScope() returns this exact five-field
 /// object; the native bridge authenticates document/token before binding.
 pub(crate) fn bind(&mut self,token:&str,generation:u64,url:&str,selected:&Selected,scope:CoreScope)->Result<MainOwner,String>{
  let q=self.query.as_mut().ok_or("Native support query absent")?;
  if q.token!=token||q.generation!=generation||&q.selected!=selected||!valid_url(url)||q.source.is_some()||
     scope.plugin_id!=ID||scope.activity_id!=ACTIVITY||scope.version!=selected.version{return Err("Native current Core scope query stale".into());}
  let source=self.live.source_scope(generation,url,&selected.version,&scope.project_id,&scope.tab_id,&scope.activity_id)?;
  let owner=source.owner.clone();q.source=Some(source);Ok(owner)
 }
 /// Core supports(owner) private synchronous structural result. No local
 /// start inhibit or resource hold is accepted from this query.
 pub(crate) fn confirm(&mut self,token:&str,generation:u64,url:&str,selected:&Selected,owner:&MainOwner,result:SupportResult)->Result<bool,String>{
  let q=self.query.as_ref().ok_or("Native support query absent")?;
  let source=q.source.as_ref().ok_or("Native support query scope absent")?;
  if q.token!=token||q.generation!=generation||&q.selected!=selected||!valid_url(url)||&source.owner!=owner||!result.valid(){
     return Err("Native support capability acknowledgement stale".into());}
  let actual=self.live.source_scope(generation,url,&selected.version,&owner.project_id,&owner.tab_id,&owner.activity_id)?;
  if &actual!=source{return Err("Native current support owner changed".into());}
  let supported=result.supported;self.confirmed=Some(Support{source:source.clone(),selected:selected.clone(),generation,result});self.query=None;Ok(supported)
 }
 pub(crate) fn read(&self,generation:u64,url:&str,selected:&Selected)->Option<&Support>{
  let support=self.confirmed.as_ref()?;
  (support.generation==generation&&&support.selected==selected&&valid_url(url)&&self.live.current_generation()==Some(generation)&&!self.live.busy()).then_some(support)
 }
 /// Native signed install consumes one exact confirmed support. Subsequent
 /// actual apply must query the Core scope again and acquire preflight.
 pub(crate) fn consume(&mut self,generation:u64,url:&str,selected:&Selected)->Result<Support,String>{
  if !self.read(generation,url,selected).is_some_and(|s|s.result.supported){return Err("Native current cooperative plugin support unavailable".into());}
  self.confirmed.take().ok_or("Native support already consumed".into())
 }
 /// Actual native ordinary document start. The caller retains existing
 /// ordinary teardown and can retire the prior Gate only after exact idle.
 pub(crate) fn ordinary_started(&mut self,generation:u64)->Result<Option<MainOwner>,String>{
  self.query=None;self.confirmed=None;self.live.ordinary_started(generation)
 }
 pub(crate) fn invalidate_queries(&mut self){self.query=None;self.confirmed=None;}
}
#[cfg(test)]
mod tests{
 use super::*;
 const URL:&str="tauri://localhost/src/index.html";
 fn selected()->Selected{Selected{version:"0.8.264".into(),digest:"a".repeat(64)}}
 fn scope()->CoreScope{CoreScope{plugin_id:ID.into(),version:"0.8.264".into(),project_id:"project".into(),tab_id:"tab".into(),activity_id:ACTIVITY.into()}}
 #[test]
 fn structural_support_query_exact_current_native_scope_and_one_use_no_resource_hold(){
   let mut q=QueryBroker::default();let gate=Gate::default();let s=selected();
   let first=q.issue(1,URL,s.clone(),&gate).unwrap();let fresh=q.issue(1,URL,s.clone(),&gate).unwrap();assert_ne!(first.token,fresh.token);
   assert!(q.bind(&first.token,1,URL,&s,scope()).is_err());let mut bad=scope();bad.plugin_id="other".into();assert!(q.bind(&fresh.token,1,URL,&s,bad).is_err());
   let owner=q.bind(&fresh.token,1,URL,&s,scope()).unwrap();assert!(q.bind(&fresh.token,1,URL,&s,scope()).is_err());assert!(gate.unbound_live());
   let mut wrong=owner.clone();wrong.project_id="forged".into();assert!(q.confirm(&fresh.token,1,URL,&s,&wrong,SupportResult{supported:true,reason:None}).is_err());
   assert!(q.confirm(&fresh.token,1,URL,&s,&owner,SupportResult{supported:false,reason:Some("arbitrary text".into())}).is_err());
   assert!(q.confirm(&fresh.token,1,URL,&s,&owner,SupportResult{supported:true,reason:None}).unwrap());assert!(gate.unbound_live());
   assert!(q.read(2,URL,&s).is_none());assert!(q.consume(1,URL,&s).is_ok());assert!(q.consume(1,URL,&s).is_err());
 }
 #[test]
 fn stale_document_and_unsupported_actual_hook_query_never_enable_product(){
   let mut q=QueryBroker::default();let gate=Gate::default();let s=selected();let query=q.issue(1,URL,s.clone(),&gate).unwrap();
   let owner=q.bind(&query.token,1,URL,&s,scope()).unwrap();assert!(!q.confirm(&query.token,1,URL,&s,&owner,SupportResult{supported:false,reason:Some("local-preflight-unsupported".into())}).unwrap());assert!(q.consume(1,URL,&s).is_err());
   assert!(q.ordinary_started(2).unwrap().is_none());assert!(q.read(1,URL,&s).is_none());assert!(q.issue(1,URL,s.clone(),&gate).is_err());
   let query=q.issue(2,URL,s.clone(),&gate).unwrap();let fresh=q.bind(&query.token,2,URL,&s,scope()).unwrap();
   assert_ne!(owner.session_id,fresh.session_id);assert_ne!(owner.document_generation,fresh.document_generation);assert!(q.confirm(&query.token,2,URL,&s,&owner,SupportResult{supported:true,reason:None}).is_err());
 }
}
