//! Exact zero-resource connectivity-provider admission foundation. Test/top-ci
//! only until all native resource entry points are audited and bound.
use crate::main_hot_transaction::MainOwner;
use serde::{Deserialize,Serialize};
use std::sync::{Arc,Mutex,TryLockError};
const MAX_EPOCH:u64=9_007_199_254_740_991;
#[derive(Clone,Debug,Default,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Counts{
 pub tcp_sessions:u32,pub tcp_operations:u32,pub smb_operations:u32,pub mcp_servers:u32,
 pub mcp_clients:u32,pub mcp_requests:u32,pub ai_requests:u32,pub other:u32,
}
impl Counts{
 pub fn empty(&self)->bool{self==&Self::default()}
 fn add_operations(&mut self,ops:&[u32;6]){
  self.tcp_operations=self.tcp_operations.saturating_add(ops[0]);
  self.smb_operations=self.smb_operations.saturating_add(ops[1]);
  self.mcp_clients=self.mcp_clients.saturating_add(ops[2]);
  self.mcp_requests=self.mcp_requests.saturating_add(ops[3]);
  self.ai_requests=self.ai_requests.saturating_add(ops[4]);
  self.other=self.other.saturating_add(ops[5]);
 }
}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Provider{pub plugin_id:String,pub version:String}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Witness{pub schema:u32,pub owner:MainOwner,pub provider:Provider,pub lease_id:String,pub resource_epoch:u64,pub counts:Counts,
 #[serde(default,skip_serializing_if="Option::is_none")] pub allowed_session:Option<AllowedSession>}
#[derive(Clone,Copy,Debug)]
pub enum Operation{Tcp=0,Smb=1,McpClient=2,McpRequest=3,Ai=4,Other=5}
#[derive(Clone,Debug,PartialEq,Eq)]
pub enum Release{Pending,AbortResume,Retired}
#[derive(Debug,PartialEq,Eq)]
pub enum Reservation{Deferred,Ready(Witness)}
enum Phase{Live,Held(Witness),Revoked}
struct State{phase:Phase,owner:Option<MainOwner>,epoch:u64,operations:[u32;6],last:Option<(Witness,Release)>}
#[derive(Clone)]
pub struct Gate(Arc<Mutex<State>>);
impl Default for Gate{fn default()->Self{Self(Arc::new(Mutex::new(State{phase:Phase::Live,owner:None,epoch:0,operations:[0;6],last:None})))}}
pub struct OperationGuard{gate:Gate,operation:Operation}
impl Drop for OperationGuard{
 fn drop(&mut self){if let Ok(mut s)=self.gate.0.lock(){let k=self.operation as usize;s.operations[k]=s.operations[k].saturating_sub(1);if s.epoch<MAX_EPOCH{s.epoch+=1;}else{s.phase=Phase::Revoked;}}}
}
fn nonce()->Result<String,String>{let mut b=[0u8;24];getrandom::fill(&mut b).map_err(|_|"Native connectivity lease nonce unavailable")?;Ok(b.iter().map(|v|format!("{v:02x}")).collect())}
fn valid_owner(owner:&MainOwner)->bool{
 crate::plugin_stage::wire_id(&owner.plugin_id)&&semver::Version::parse(&owner.version).is_ok()&&
 [&owner.owner_id,&owner.project_id,&owner.tab_id,&owner.activity_id,&owner.session_id].iter().all(|s|!s.is_empty()&&s.len()<=128&&!s.chars().any(char::is_control))&&
 owner.document_generation.len()==48&&owner.document_generation.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))
}
fn valid_provider(provider:&Provider)->bool{provider.plugin_id=="builtin.connectivity-center"&&provider.version=="1.2.12"}
fn related(old:&MainOwner,next:&MainOwner)->bool{
 valid_owner(next)&&old.plugin_id==next.plugin_id&&old.owner_id==next.owner_id&&old.project_id==next.project_id&&old.tab_id==next.tab_id&&old.activity_id==next.activity_id&&
 old.session_id!=next.session_id&&old.document_generation!=next.document_generation
}
impl Gate{
 pub fn admit(&self,operation:Operation)->Result<OperationGuard,String>{
  let mut row=self.0.lock().map_err(|_|"Native connectivity admission unavailable")?;
  if !matches!(row.phase,Phase::Live)||row.epoch>=MAX_EPOCH{return Err("Native connectivity owner held or revoked".into());}
  let k=operation as usize;row.operations[k]=row.operations[k].checked_add(1).ok_or("Native connectivity activity overflow")?;
  row.epoch+=1;Ok(OperationGuard{gate:self.clone(),operation})
 }
 // All native entry points in a participating fixture use admit() before
 // starting their work. Reserve atomically inhibits new operations and takes
 // native resource count snapshots while holding that same admission mutex.
 // Unknown state or any live resource defers without cancellation or stop.
 pub fn reserve(&self,owner:&MainOwner,provider:&Provider,snapshot:impl FnOnce()->Result<Counts,String>)->Result<Reservation,String>{
  self.reserve_impl(owner,provider,None,snapshot)
 }
 // Native coordinator only: a new project/tab can be bound in the SAME live
 // authenticated document. The previous native owner is mandatory; no
 // renderer request or arbitrary generation is accepted by this foundation.
 // Unlike a rebind followed by reserve, checking the new scope and reserving
 // its resources are one atomic operation. Busy leaves old authority unchanged.
 pub(crate) fn reserve_same_live_document(&self,previous:&MainOwner,owner:&MainOwner,provider:&Provider,snapshot:impl FnOnce()->Result<Counts,String>)->Result<Reservation,String>{
  if !valid_owner(previous)||previous.plugin_id!=owner.plugin_id||previous.owner_id!=owner.owner_id||previous.activity_id!=owner.activity_id||
     previous.session_id!=owner.session_id||previous.document_generation!=owner.document_generation||previous.version!=owner.version{
    return Err("Native live document rebind identity differs".into());
  }
  self.reserve_impl(owner,provider,Some(previous),snapshot)
 }
 fn reserve_impl(&self,owner:&MainOwner,provider:&Provider,previous:Option<&MainOwner>,snapshot:impl FnOnce()->Result<Counts,String>)->Result<Reservation,String>{
  if !valid_owner(owner)||!valid_provider(provider){return Err("Native connectivity provider scope invalid".into());}
  let mut row=match self.0.try_lock(){Ok(row)=>row,Err(TryLockError::WouldBlock)=>return Ok(Reservation::Deferred),Err(_)=>return Err("Native connectivity admission unavailable".into())};
  if !matches!(row.phase,Phase::Live)||row.epoch>=MAX_EPOCH||match previous{Some(old)=>row.owner.as_ref()!=Some(old),None=>row.owner.as_ref().is_some_and(|o|o!=owner)}{
    return Err("Native connectivity lease already held, revoked or wrong generation".into());
  }
  if row.operations.iter().any(|n|*n!=0){return Ok(Reservation::Deferred);}
  let mut counts=match snapshot(){Ok(c)=>c,Err(_)=>return Ok(Reservation::Deferred)};
  counts.add_operations(&row.operations);if !counts.empty(){return Ok(Reservation::Deferred);}
  let witness=Witness{schema:1,owner:owner.clone(),provider:provider.clone(),lease_id:nonce()?,resource_epoch:row.epoch,counts,allowed_session:None};
  row.last=None;row.owner=Some(owner.clone());row.phase=Phase::Held(witness.clone());Ok(Reservation::Ready(witness))
 }
 pub fn read_idle(&self,owner:&MainOwner,provider:&Provider)->Option<Witness>{
  let row=self.0.lock().ok()?;match &row.phase{Phase::Held(w) if &w.owner==owner&&&w.provider==provider=>Some(w.clone()),_=>None}
 }
 pub fn verify_idle(&self,witness:&Witness,snapshot:impl FnOnce()->Result<Counts,String>)->bool{
  let Ok(row)=self.0.lock()else{return false};
  if !matches!(&row.phase,Phase::Held(w) if w==witness)||row.epoch!=witness.resource_epoch||!witness.counts.empty()||row.operations.iter().any(|n|*n!=0){return false;}
  snapshot().is_ok_and(|c|c.empty())
 }
 // Native abort or final publication only. Never stop a resource to make the
 // counts fit, never accept a fabricated renderer witness or arbitrary owner.
 pub fn abort(&self,witness:&Witness)->Result<(),String>{
  if witness.allowed_session.is_some(){return Err("Connected provider must release exact existing TCP lease".into());}
  let mut row=self.0.lock().map_err(|_|"Native connectivity admission unavailable")?;
  if matches!(row.phase,Phase::Live)&&row.last.as_ref().is_some_and(|(w,outcome)|w==witness&&*outcome==Release::AbortResume){return Ok(());}
  if !matches!(&row.phase,Phase::Held(w) if w==witness)||row.epoch!=witness.resource_epoch{return Err("Native connectivity abort scope stale".into());}
  row.last=Some((witness.clone(),Release::AbortResume));row.phase=Phase::Live;Ok(())
 }
 pub fn publish_successor(&self,witness:&Witness,next:&MainOwner,snapshot:impl FnOnce()->Result<Counts,String>)->Result<(),String>{
  if witness.allowed_session.is_some(){return Err("Connected provider requires exact target and provider ACK".into());}
  let mut row=self.0.lock().map_err(|_|"Native connectivity admission unavailable")?;
  if !matches!(&row.phase,Phase::Held(w) if w==witness)||row.epoch!=witness.resource_epoch||!related(&witness.owner,next)||
    row.operations.iter().any(|n|*n!=0)||!snapshot()?.empty(){return Err("Native connectivity publication scope stale or active".into());}
  row.last=Some((witness.clone(),Release::Retired));row.owner=Some(next.clone());row.phase=Phase::Live;Ok(())
 }
 pub fn release_outcome(&self,witness:&Witness)->Release{
  let Ok(row)=self.0.lock()else{return Release::Pending};
  row.last.as_ref().filter(|(w,_)|w==witness).map(|(_,o)|o.clone()).unwrap_or(Release::Pending)
 }
 // Ordinary native navigation uses existing teardown first. A private
 // coordinator may retire this owner only after the exact previous owner and
 // complete current resource ledger attest zero. No stop/reconnect is done.
 pub(crate) fn retire_live_document(&self,old:&MainOwner,snapshot:impl FnOnce()->Result<Counts,String>)->Result<bool,String>{
  let mut row=match self.0.try_lock(){Ok(row)=>row,Err(TryLockError::WouldBlock)=>return Ok(false),Err(_)=>return Err("Native connectivity admission unavailable".into())};
  if !matches!(row.phase,Phase::Live)||row.owner.as_ref()!=Some(old)||row.epoch>=MAX_EPOCH{return Err("Native live document retirement stale".into());}
  if row.operations.iter().any(|n|*n!=0)||!snapshot().is_ok_and(|c|c.empty()){return Ok(false);}
  row.owner=None;row.last=None;row.epoch+=1;Ok(true)
 }
 pub(crate) fn unbound_live(&self)->bool{
  self.0.lock().is_ok_and(|row|matches!(row.phase,Phase::Live)&&row.owner.is_none())
 }
 pub(crate) fn live_owner(&self)->Option<MainOwner>{
  let row=self.0.lock().ok()?;matches!(row.phase,Phase::Live).then(||row.owner.clone()).flatten()
 }
 pub fn revoke(&self){if let Ok(mut row)=self.0.lock(){row.phase=Phase::Revoked;row.last=None;}}
}
include!("connectivity_hot_connected.rs");
#[cfg(all(windows,feature="top-ci"))]
pub fn selected()->bool{(crate::main_hot_fixture::selected()&&std::env::var("DKDS_MAIN_HOT_CONNECTIVITY_PROOF").as_deref()==Ok("1"))||crate::main_hot_product_fixture::selected()}
#[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
pub fn hosted_admit(window:&tauri::WebviewWindow,operation:Operation)->Result<Option<OperationGuard>,String>{
 use tauri::Manager;
 #[cfg(feature="top-ci")] let fixture=selected();
 #[cfg(not(feature="top-ci"))] let fixture=false;
 #[cfg(all(target_arch="x86_64",feature="official-hot-main"))]
 let product=crate::main_hot_official_host::enabled(window.app_handle());
 #[cfg(not(all(target_arch="x86_64",feature="official-hot-main")))]
 let product=false;
 #[cfg(all(target_arch="x86_64",feature="official-hot-main"))]
 if product&&crate::main_hot_official_host::rights_denied(window.app_handle(),window){return Err("Main hot staged owner has no native rights".into());}
 if !fixture&&!product{return Ok(None);}
 window.state::<Gate>().admit(operation).map(Some)
}
#[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="preview-updater"))))]
pub fn hosted_snapshot(app:&tauri::AppHandle)->Result<Counts,String>{
 use tauri::Manager;
 #[cfg(not(feature="official-hot-main"))]
 if crate::lan_project_native::selected(){return Err("Optional native sharing scope not known idle".into());}
 let tcp_sessions=app.state::<crate::tcp_runtime::TcpRuntime>().hot_zero_sessions()?;
 let (mcp_servers,mcp_requests)=app.state::<crate::mcp_host::McpHost>().hot_zero_counts()?;
 let ai_requests=app.state::<crate::agent_transport::AgentTransport>().hot_zero_requests()?;
 let smb_operations=app.state::<crate::smb_files_ipc::SmbFiles>().hot_zero_operations();
 let other=app.state::<crate::lan_web_ipc::LanWeb>().hot_zero_other()?;
 #[cfg(feature="paired-peer")]
 let other=other.checked_add(app.state::<crate::mcp_peer_ipc::PeerHost>().hot_zero_other()?).ok_or("Native paired inventory overflow")?;
 #[cfg(feature="official-hot-main")]
 let other=other.checked_add(if crate::lan_project_native::selected(){crate::lan_project_native::hot_zero_other(app)?}else{0}).ok_or("Native sharing inventory overflow")?;
 Ok(Counts{tcp_sessions,smb_operations,mcp_servers,mcp_requests,ai_requests,other,..Counts::default()})
}
#[cfg(test)]
mod tests{
 use super::*;
 fn owner(g:char,version:&str)->MainOwner{MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main".into(),project_id:"project".into(),tab_id:"tab".into(),activity_id:"4200".into(),session_id:format!("session-{g}"),document_generation:g.to_string().repeat(48),version:version.into()}}
 fn provider()->Provider{Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()}}
 fn empty()->Result<Counts,String>{Ok(Counts::default())}
 fn held(g:&Gate,o:&MainOwner,p:&Provider)->Witness{match g.reserve(o,p,empty).unwrap(){Reservation::Ready(w)=>w,_=>panic!("unexpected busy")}}
 #[cfg(all(windows,feature="paired-peer"))]
 #[test]
 fn actual_paired_inventory_and_atomic_admission_allow_only_idle(){
  let g=Gate::default();let o=owner('a',"1.0.0");let p=provider();
  let host=crate::mcp_peer_ipc::PeerHost::default();
  let probe=||host.hot_zero_other().map(|other|Counts{other,..Counts::default()});
  let operation=g.admit(Operation::Other).unwrap();assert_eq!(g.reserve(&o,&p,probe).unwrap(),Reservation::Deferred);
  let live_receipt=host.activity().unwrap();drop(operation);
  assert_eq!(g.reserve(&o,&p,probe).unwrap(),Reservation::Deferred);
  host.invalidate();
  assert_eq!(g.reserve(&o,&p,probe).unwrap(),Reservation::Deferred);
  drop(live_receipt);
  let w=match g.reserve(&o,&p,probe).unwrap(){Reservation::Ready(w)=>w,_=>panic!("retired paired inventory must become idle")};
  assert!(g.admit(Operation::McpClient).is_err());assert!(g.admit(Operation::Other).is_err());
  assert!(g.verify_idle(&w,probe));g.abort(&w).unwrap();assert!(g.admit(Operation::Other).is_ok());
 }
 #[test]
 fn a_busy_or_unknown_resource_defers_untouched(){
  let g=Gate::default();let o=owner('a',"1.0.0");let p=provider();
  let op=g.admit(Operation::Tcp).unwrap();assert_eq!(g.reserve(&o,&p,empty).unwrap(),Reservation::Deferred);drop(op);
  assert_eq!(g.reserve(&o,&p,||Ok(Counts{tcp_sessions:1,..Counts::default()})).unwrap(),Reservation::Deferred);
  assert_eq!(g.reserve(&o,&p,||Ok(Counts{mcp_servers:1,..Counts::default()})).unwrap(),Reservation::Deferred);
  assert_eq!(g.reserve(&o,&p,||Err("unknown".into())).unwrap(),Reservation::Deferred);
  let w=held(&g,&o,&p);assert!(g.verify_idle(&w,empty));
 }
 #[test]
 fn zero_witness_is_exact_pure_read_and_all_mutating_operations_block_until_abort(){
  let g=Gate::default();let o=owner('a',"1.0.0");let p=provider();let w=held(&g,&o,&p);
  assert_eq!(g.read_idle(&o,&p),Some(w.clone()));assert_eq!(g.read_idle(&o,&p),Some(w.clone()));
  for op in [Operation::Tcp,Operation::Smb,Operation::McpClient,Operation::McpRequest,Operation::Ai,Operation::Other]{assert!(g.admit(op).is_err());}
  let mut changed=w.clone();changed.resource_epoch+=1;assert!(!g.verify_idle(&changed,empty));assert!(g.abort(&changed).is_err());
  assert!(!g.verify_idle(&w,||Ok(Counts{ai_requests:1,..Counts::default()})));
  g.abort(&w).unwrap();g.abort(&w).unwrap();assert_eq!(g.release_outcome(&w),Release::AbortResume);
  assert!(g.admit(Operation::Ai).is_ok());assert!(!g.verify_idle(&w,empty));
 }
 #[test]
 fn exact_fresh_successor_or_rollback_owner_only_after_native_idle_ack(){
  let g=Gate::default();let old=owner('a',"1.0.0");let p=provider();let w=held(&g,&old,&p);
  let mut wrong=owner('b',"1.1.0");wrong.project_id="other".into();assert!(g.publish_successor(&w,&wrong,empty).is_err());
  assert!(g.publish_successor(&w,&old,empty).is_err());
  let restored=owner('c',"1.0.0");assert!(g.publish_successor(&w,&restored,||Ok(Counts{other:1,..Counts::default()})).is_err());
  g.publish_successor(&w,&restored,empty).unwrap();assert_eq!(g.release_outcome(&w),Release::Retired);
  assert!(g.reserve(&old,&p,empty).is_err());assert!(g.admit(Operation::Smb).is_ok());g.revoke();assert!(g.admit(Operation::Tcp).is_err());assert_eq!(g.release_outcome(&w),Release::Pending);
 }
 #[test]
 fn repeated_updates_preserve_native_document_and_only_rebind_project_when_zero(){
  let g=Gate::default();let old=owner('a',"1.0.0");let p=provider();let w=held(&g,&old,&p);
  let next=owner('b',"1.1.0");g.publish_successor(&w,&next,empty).unwrap();assert_eq!(g.live_owner(),Some(next.clone()));
  let mut switched=next.clone();switched.project_id="other-project".into();switched.tab_id="other-tab".into();
  let op=g.admit(Operation::Tcp).unwrap();assert_eq!(g.reserve_same_live_document(&next,&switched,&p,empty).unwrap(),Reservation::Deferred);
  assert_eq!(g.live_owner(),Some(next.clone()));drop(op);
  assert_eq!(g.reserve_same_live_document(&next,&switched,&p,||Ok(Counts{tcp_sessions:1,..Counts::default()})).unwrap(),Reservation::Deferred);
  assert!(g.reserve(&switched,&p,empty).is_err());
  let mut wrong=switched.clone();wrong.document_generation="c".repeat(48);assert!(g.reserve_same_live_document(&next,&wrong,&p,empty).is_err());
  wrong=switched.clone();wrong.version="1.2.0".into();assert!(g.reserve_same_live_document(&next,&wrong,&p,empty).is_err());
  assert!(g.reserve_same_live_document(&old,&switched,&p,empty).is_err());
  let Reservation::Ready(w2)=g.reserve_same_live_document(&next,&switched,&p,empty).unwrap()else{panic!()};
  assert!(g.retire_live_document(&switched,empty).is_err());g.abort(&w2).unwrap();assert_eq!(g.live_owner(),Some(switched.clone()));
  let w3=held(&g,&switched,&p);let mut v3=switched.clone();v3.version="1.2.0".into();v3.session_id="session-c".into();v3.document_generation="c".repeat(48);
  g.publish_successor(&w3,&v3,empty).unwrap();assert_eq!(g.live_owner(),Some(v3.clone()));
  assert!(g.retire_live_document(&switched,empty).is_err());
  assert!(!g.retire_live_document(&v3,||Ok(Counts{mcp_servers:1,..Counts::default()})).unwrap());assert_eq!(g.live_owner(),Some(v3.clone()));
  assert!(g.retire_live_document(&v3,empty).unwrap());assert_eq!(g.live_owner(),None);
  let new=owner('e',"1.2.0");assert!(matches!(g.reserve(&new,&p,empty).unwrap(),Reservation::Ready(_)));
 }

 #[test]
 fn lan_server_consent_or_active_read_defers_without_revoking_existing_owner(){
   use std::sync::atomic::{AtomicU32,Ordering};
   let gate=Gate::default();let o=owner('a',"1.0.0");let p=provider();let active=AtomicU32::new(0);
   let snapshot=||Ok(Counts{other:active.load(Ordering::Acquire),..Counts::default()});
   let opening=gate.admit(Operation::Other).unwrap();
   assert_eq!(gate.reserve(&o,&p,snapshot).unwrap(),Reservation::Deferred);
   active.store(3,Ordering::Release);drop(opening);
   assert_eq!(gate.reserve(&o,&p,snapshot).unwrap(),Reservation::Deferred);assert_eq!(active.load(Ordering::Acquire),3);
   active.store(0,Ordering::Release);let w=match gate.reserve(&o,&p,snapshot).unwrap(){Reservation::Ready(w)=>w,_=>panic!("idle native sharing should reserve")};
   assert!(gate.admit(Operation::Other).is_err());assert!(gate.verify_idle(&w,snapshot));gate.abort(&w).unwrap();
   assert!(gate.admit(Operation::Other).is_ok());
 }

}
