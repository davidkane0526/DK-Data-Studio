//! Private native TCP identity adoption receipt broker. Test/top-ci only,
//! isolated loopback Gateway, never serializes connection state to disk.
use crate::{main_hot_transaction::MainOwner,tcp_hot_adoption::{Gateway,Lease,Preparation},tcp_routes::Open,tcp_runtime::Exchange};
use serde::{Deserialize,Serialize};
use serde_json::Value;
use std::{net::SocketAddr,sync::{Mutex,TryLockError}};
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct NativeGrant{pub token:String,pub session_id:String,pub claimed_plugin_id:String}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Witness{
 pub schema:u32,pub owner:MainOwner,pub lease_id:String,pub native_grant:NativeGrant,pub state:Value,pub runtime_state:Value,
}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Receipt{
 pub schema:u32,pub ticket:String,pub owner:MainOwner,pub previous_owner:MainOwner,pub checkpoint_receipt:String,pub lease_id:String,
 #[serde(skip_serializing_if="Option::is_none")] pub rollback_of_ticket:Option<String>,
 pub native_grant:NativeGrant,pub state:Value,pub runtime_state:Value,
}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProviderWitness{
 pub provider_owner:MainOwner,pub target_owner:MainOwner,pub lease_id:String,pub session:Value,
}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProviderReceipt{
 pub schema:u32,pub ticket:String,pub owner:MainOwner,pub previous_owner:MainOwner,pub checkpoint_receipt:String,
 pub provider:ProviderIdentity,pub lease_id:String,pub connection_lease_id:String,
 pub native_grant:NativeGrant,pub session:Value,
 #[serde(skip_serializing_if="Option::is_none")]pub rollback_of_ticket:Option<String>,
}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProviderIdentity{pub plugin_id:String,pub version:String}
#[derive(Clone,Debug,PartialEq,Eq)]
pub enum SourceRelease{Pending,AbortResume,TransferredRetire}
#[derive(Clone,Debug,PartialEq,Eq)]
pub enum SourceAdmission{Deferred,Ready{owner:MainOwner,grant:NativeGrant}}
enum Phase{Live,Reserved{native:Lease,witness:Option<Witness>},Staged{native:Lease,witness:Witness,receipt:Receipt},Revoked}
struct Requested{host:String,port:u16,network_mode:Option<String>,interface_name:Option<String>,local_address:Option<String>,connect_timeout_ms:Option<u64>,prefer_link_local_ethernet:bool}
impl Requested{
 fn capture(input:&Open)->Self{Self{host:input.host.clone(),port:input.port,network_mode:input.network_mode.clone(),interface_name:input.interface_name.clone(),
  local_address:input.local_address.clone(),connect_timeout_ms:input.connect_timeout_ms,prefer_link_local_ethernet:input.prefer_link_local_ethernet}}
 fn matches(&self,settings:&Value)->bool{
  let text=|key:&str,expected:Option<&str>|match settings.get(key){None|Some(Value::Null)=>expected.is_none(),Some(Value::String(s))=>Some(s.as_str())==expected,_=>false};
  let timeout=match settings.get("connectTimeoutMs"){None|Some(Value::Null)=>self.connect_timeout_ms.is_none(),Some(Value::Number(n))=>n.as_u64()==self.connect_timeout_ms,_=>false};
  let prefer=match settings.get("preferLinkLocalEthernet"){None=>!self.prefer_link_local_ethernet,Some(Value::Bool(v))=>*v==self.prefer_link_local_ethernet,_=>false};
  settings["host"].as_str()==Some(self.host.as_str())&&settings["port"].as_u64()==Some(self.port as u64)&&
   text("networkMode",self.network_mode.as_deref())&&text("interfaceName",self.interface_name.as_deref())&&text("localAddress",self.local_address.as_deref())&&timeout&&prefer
 }
}
struct Registry{
 owner:MainOwner,grant:Option<NativeGrant>,connection:Option<Value>,requested:Option<Requested>,phase:Phase,
 last:Option<(Witness,SourceRelease,Option<Receipt>)>,published:Option<Receipt>,
 provider_witness:Option<ProviderWitness>,provider_receipt:Option<ProviderReceipt>,provider_published:Option<ProviderReceipt>,
}
pub struct Broker{gateway:Gateway,row:Mutex<Registry>}
fn token()->Result<String,String>{
 let mut bytes=[0u8;24];getrandom::fill(&mut bytes).map_err(|_|"Native receipt token unavailable")?;
 Ok(bytes.iter().map(|b|format!("{b:02x}")).collect())
}
fn bounded(s:&str,n:usize)->bool{!s.is_empty()&&s.len()<=n&&!s.chars().any(char::is_control)}
fn new_grant(owner:&MainOwner,id:&str)->Result<NativeGrant,String>{
 Ok(NativeGrant{token:token()?,session_id:id.into(),claimed_plugin_id:owner.plugin_id.clone()})
}
fn witness_valid(row:&Registry,w:&Witness)->bool{
 if w.schema!=1||w.owner!=row.owner||!bounded(&w.lease_id,128)||row.grant.as_ref()!=Some(&w.native_grant)||
    w.state["phase"]!="connected"||w.state["connection"]["sessionId"].as_str()!=Some(w.native_grant.session_id.as_str())||
    w.state["identity"]["serial"].as_str().is_none_or(|s|!bounded(s,128))||
    !w.state["settings"].is_object()||!w.runtime_state.is_object()||
    w.runtime_state["sharedSessionIds"]!=serde_json::json!([w.native_grant.session_id])||
    w.state["inventoryTrace"].as_array().is_none_or(|a|a.len()>512)||
    w.state["inventoryError"].as_str().is_none()||w.state["diagnostic"].as_str().is_none()||
    (!w.state["inventory"].is_null()&&!w.state["inventory"].is_object()){
    return false;
 }
 let Some(opened)=row.connection.as_ref()else{return false};
 for key in ["sessionId","localAddress","localPort","remoteAddress","remotePort","interfaceName","networkMode","routeStrategy"]{
  if opened[key]!=w.state["connection"][key]{return false;}
 }
 let Some(requested)=row.requested.as_ref()else{return false};
 if w.state["settings"]["host"].as_str()!=Some(requested.host.as_str())||w.state["settings"]["port"].as_u64()!=Some(requested.port as u64){return false;}
 if ["topologyProfile","corunReceipt"].iter().any(|key|!w.runtime_state[*key].is_null()&&!w.runtime_state[*key].is_object()){return false;}
 serde_json::to_vec(w).is_ok_and(|v|v.len()<=512*1024)
}
fn provider_valid(row:&Registry,target:&Witness,w:&ProviderWitness)->bool{
 if w.target_owner!=target.owner||w.provider_owner.plugin_id!="builtin.connectivity-center"||w.provider_owner.version!="1.2.12"||
   w.provider_owner.owner_id!=target.owner.owner_id||w.provider_owner.project_id!=target.owner.project_id||
   w.provider_owner.tab_id!=target.owner.tab_id||w.provider_owner.session_id!=target.owner.session_id||
   w.provider_owner.document_generation!=target.owner.document_generation||!bounded(&w.lease_id,128)||
   target.owner.plugin_id!="com.dkts.keithley-4200"||w.session!=target.state["connection"]||
   w.session["sessionId"].as_str()!=Some(target.native_grant.session_id.as_str())||w.session["owner"].as_str()!=Some(target.owner.plugin_id.as_str())||
   !w.session["settings"].is_object(){return false;}
 let allowed=["sessionId","owner","settings","localAddress","localPort","remoteAddress","remotePort","interfaceName","networkMode","routeStrategy"];
 if w.session.as_object().is_none_or(|o|o.keys().any(|k|!allowed.contains(&k.as_str()))){return false;}
 let settings=&w.session["settings"];let allowed_settings=["host","port","networkMode","interfaceName","localAddress","connectTimeoutMs","preferLinkLocalEthernet"];
 if settings.as_object().is_none_or(|o|o.keys().any(|k|!allowed_settings.contains(&k.as_str()))){return false;}
 let Some(requested)=row.requested.as_ref()else{return false};
 if !requested.matches(settings){return false;}
 serde_json::to_vec(w).is_ok_and(|bytes|bytes.len()<=64*1024)
}
fn provider_candidate(w:&ProviderWitness,target:&Receipt)->ProviderReceipt{
 ProviderReceipt{schema:1,ticket:target.ticket.clone(),owner:target.owner.clone(),previous_owner:target.previous_owner.clone(),
  checkpoint_receipt:target.checkpoint_receipt.clone(),provider:ProviderIdentity{plugin_id:w.provider_owner.plugin_id.clone(),version:w.provider_owner.version.clone()},
  lease_id:w.lease_id.clone(),connection_lease_id:target.lease_id.clone(),native_grant:target.native_grant.clone(),session:w.session.clone(),rollback_of_ticket:target.rollback_of_ticket.clone()}
}
impl Broker{
 pub fn new(owner:MainOwner,fixture:SocketAddr)->Result<Self,String>{
  // Only the already scoped native owner creates this isolated fixture.
  Ok(Self{gateway:Gateway::new(owner.clone(),fixture)?,row:Mutex::new(Registry{owner,grant:None,connection:None,requested:None,phase:Phase::Live,last:None,published:None,provider_witness:None,provider_receipt:None,provider_published:None})})
 }
 pub fn open(&self,owner:&MainOwner,input:Open)->Result<(Value,NativeGrant),String>{
  let mut row=self.row.lock().map_err(|_|"TCP receipt state unavailable")?;
  if &row.owner!=owner||!matches!(row.phase,Phase::Live)||row.grant.is_some(){return Err("Native interactive owner unavailable".into());}
  let request=Requested::capture(&input);
  let opened=self.gateway.open(owner,input)?;
  let id=opened["sessionId"].as_str().ok_or("Native session missing")?;
  let grant=match new_grant(owner,id){Ok(g)=>g,Err(e)=>{let _=self.gateway.close(owner,id);return Err(e);}};
  row.connection=Some(opened.clone());row.requested=Some(request);row.grant=Some(grant.clone());Ok((opened,grant))
 }
 pub fn exchange(&self,owner:&MainOwner,grant:&NativeGrant,input:Exchange)->Result<Value,String>{
  {
   let row=self.row.lock().map_err(|_|"TCP receipt state unavailable")?;
   if &row.owner!=owner||row.grant.as_ref()!=Some(grant)||grant.session_id!=input.session_id||!matches!(row.phase,Phase::Live){return Err("TCP receipt owner denied".into());}
  }
  // Actual Gateway performs the same atomic admission check. If a lease
  // wins after this registry lookup, exchange still defers without writing.
  self.gateway.exchange(owner,input)
 }
 pub fn close(&self,owner:&MainOwner,grant:&NativeGrant)->Result<bool,String>{
  let mut row=self.row.lock().map_err(|_|"TCP receipt state unavailable")?;
  if &row.owner!=owner||row.grant.as_ref()!=Some(grant)||!matches!(row.phase,Phase::Live){return Err("TCP receipt owner denied".into());}
  let result=self.gateway.close(owner,&grant.session_id)?;
  row.grant=None;row.connection=None;row.requested=None;Ok(result)
 }
 // Native reserve before dispatching cooperative JS prepare. Existing
 // transport work defers; no disconnect, stop or forced idle transition.
 pub fn prepare(&self,owner:&MainOwner)->Result<SourceAdmission,String>{
  let mut row=match self.row.try_lock(){Ok(row)=>row,Err(TryLockError::WouldBlock)=>return Ok(SourceAdmission::Deferred),Err(_)=>return Err("TCP receipt state unavailable".into())};
  if &row.owner!=owner||!matches!(row.phase,Phase::Live){return Err("Native source scope stale".into());}
  let grant=row.grant.clone().ok_or("No natively owned interactive handle")?;
  let native=match self.gateway.prepare(owner)?{Preparation::DeferredActive=>return Ok(SourceAdmission::Deferred),Preparation::Held(l)=>l};
  if native.sessions!=vec![grant.session_id.clone()]{
    self.gateway.abort_before_navigation(&native)?;return Err("Native interactive handle inventory changed".into());
  }
  row.phase=Phase::Reserved{native,witness:None};row.last=None;row.provider_witness=None;row.provider_receipt=None;
  Ok(SourceAdmission::Ready{owner:owner.clone(),grant})
 }
 // Pure idempotent cached grant, not another acquisition. May be read by the
 // authenticated source controller while forming the private witness.
 pub fn can_lease(&self,owner:&MainOwner,id:&str)->Option<NativeGrant>{
  let row=self.row.lock().ok()?;
  let Phase::Reserved{native,..}=&row.phase else{return None};
  let grant=row.grant.as_ref()?;
  if &row.owner!=owner||grant.session_id!=id||!self.gateway.verify_reserved(native){return None;}
  Some(grant.clone())
 }
 // Independent native verification after source controller prepare returns.
 // Existing identity/inventory was validated by that old runtime; broker
 // verifies actual native route/handle/grant and pins full exact witness in
 // private memory, rather than issuing any extra instrument query.
 pub fn accept_witness(&self,w:Witness)->Result<(),String>{
  let mut row=self.row.lock().map_err(|_|"TCP receipt state unavailable")?;
  if !witness_valid(&row,&w){return Err("Native source private witness invalid".into());}
  let Phase::Reserved{native,witness}=&mut row.phase else{return Err("Native source not held".into());};
  if !self.gateway.verify_reserved(native)||witness.as_ref().is_some_and(|old|old!=&w){return Err("Native source witness changed".into());}
  *witness=Some(w);Ok(())
 }
 pub fn verify_old_witness(&self,w:&Witness)->bool{
  let Ok(row)=self.row.lock()else{return false};
  matches!(&row.phase,Phase::Reserved{native,witness:Some(held)} if held==w&&self.gateway.verify_reserved(native))
    &&witness_valid(&row,w)
 }
 // Exact independently verified private connectivity provider local facade.
 // The presentation session carries no native grant/credential fields.
 pub fn accept_provider_witness(&self,w:ProviderWitness)->Result<(),String>{
  let mut row=self.row.lock().map_err(|_|"Native provider receipt state unavailable")?;
  let Phase::Reserved{native,witness:Some(target)}=&row.phase else{return Err("Native target private witness absent".into());};
  if !self.gateway.verify_reserved(native)||!provider_valid(&row,target,&w)||row.provider_witness.as_ref().is_some_and(|old|old!=&w){return Err("Native provider session witness changed or invalid".into());}
  row.provider_witness=Some(w);Ok(())
 }
 pub fn verify_provider_witness(&self,w:&ProviderWitness)->bool{
  let Ok(row)=self.row.lock()else{return false};
  matches!(&row.phase,Phase::Reserved{native,witness:Some(target)} if self.gateway.verify_reserved(native)&&provider_valid(&row,target,w))&&row.provider_witness.as_ref()==Some(w)
 }
 pub fn abort(&self,w:&Witness)->Result<(),String>{
  let mut row=self.row.lock().map_err(|_|"TCP receipt state unavailable")?;
  let Phase::Reserved{native,witness:Some(held)}=&row.phase else{return Err("Native source not held".into());};
  if held!=w{return Err("Native abort witness stale".into());}
  self.gateway.abort_before_navigation(native)?;
  row.last=Some((w.clone(),SourceRelease::AbortResume,None));row.phase=Phase::Live;Ok(())
 }
 // Cooperative prepare can legitimately refuse before returning a private
 // witness. This native-only abort is scoped to the exact registered grant
 // and old owner, never to renderer-provided arbitrary session identifiers.
 pub fn defer_unbound(&self,owner:&MainOwner,grant:&NativeGrant)->Result<(),String>{
  let mut row=self.row.lock().map_err(|_|"TCP receipt state unavailable")?;
  let Phase::Reserved{native,witness:None}=&row.phase else{return Err("Native unbound lease stale".into());};
  if &row.owner!=owner||row.grant.as_ref()!=Some(grant){return Err("Native unbound scope stale".into());}
  self.gateway.abort_before_navigation(native)?;row.phase=Phase::Live;Ok(())
 }
 pub fn stage_candidate(&self,w:&Witness,next:MainOwner,ticket:String,checkpoint_receipt:String)->Result<Receipt,String>{
  let mut row=self.row.lock().map_err(|_|"TCP receipt state unavailable")?;
  let Phase::Reserved{native,witness:Some(held)}=&row.phase else{return Err("Native source witness absent".into());};
  if held!=w||!bounded(&ticket,128)||!bounded(&checkpoint_receipt,128)||!self.gateway.verify_reserved(native){return Err("Native candidate scope stale".into());}
  let native=native.clone();
  let receipt=Receipt{schema:1,ticket,owner:next.clone(),previous_owner:w.owner.clone(),checkpoint_receipt,lease_id:w.lease_id.clone(),
   rollback_of_ticket:None,native_grant:new_grant(&next,&w.native_grant.session_id)?,state:w.state.clone(),runtime_state:w.runtime_state.clone()};
  self.gateway.observe_candidate_navigation(&native,next)?;
  row.provider_receipt=row.provider_witness.as_ref().map(|w|provider_candidate(w,&receipt));
  row.provider_published=None;row.published=None;row.phase=Phase::Staged{native,witness:w.clone(),receipt:receipt.clone()};Ok(receipt)
 }
 pub fn stage_rollback(&self,failed:&Receipt,restored:MainOwner,ticket:String)->Result<Receipt,String>{
  let mut row=self.row.lock().map_err(|_|"TCP receipt state unavailable")?;
  let Phase::Staged{native,witness,receipt}=&row.phase else{return Err("Native candidate absent".into());};
  if receipt!=failed||receipt.rollback_of_ticket.is_some()||!bounded(&ticket,128)||ticket==failed.ticket||
    !self.gateway.verify_reserved(native){return Err("Native rollback receipt stale".into());}
  let native=native.clone();let witness=witness.clone();
  let receipt=Receipt{schema:1,ticket,owner:restored.clone(),previous_owner:witness.owner.clone(),checkpoint_receipt:failed.checkpoint_receipt.clone(),lease_id:witness.lease_id.clone(),
   rollback_of_ticket:Some(failed.ticket.clone()),native_grant:new_grant(&restored,&witness.native_grant.session_id)?,state:witness.state.clone(),runtime_state:witness.runtime_state.clone()};
  self.gateway.observe_rollback_navigation(&native,&failed.owner,restored)?;
  row.provider_receipt=row.provider_witness.as_ref().map(|w|provider_candidate(w,&receipt));
  row.phase=Phase::Staged{native,witness,receipt:receipt.clone()};Ok(receipt)
 }
 pub fn read_candidate(&self,owner:&MainOwner,ticket:&str,checkpoint:&str,connection_lease_id:&str)->Option<Receipt>{
  let row=self.row.lock().ok()?;
  let receipt=match &row.phase{
   Phase::Staged{native,receipt,..} if self.gateway.verify_reserved(native)=>receipt,
   Phase::Live if &row.owner==owner=>row.published.as_ref()?,
   _=>return None,
  };
  if &receipt.owner!=owner||receipt.ticket!=ticket||receipt.checkpoint_receipt!=checkpoint||receipt.lease_id!=connection_lease_id{return None;}
  Some(receipt.clone())
 }
 pub fn read_provider_candidate(&self,owner:&MainOwner,ticket:&str,checkpoint:&str,connection_lease_id:&str,provider_lease_id:&str)->Option<ProviderReceipt>{
  let row=self.row.lock().ok()?;
  let receipt=match &row.phase{
   Phase::Staged{native,..} if self.gateway.verify_reserved(native)=>row.provider_receipt.as_ref()?,
   Phase::Live if &row.owner==owner=>row.provider_published.as_ref()?,_=>return None,
  };
  if &receipt.owner!=owner||receipt.ticket!=ticket||receipt.checkpoint_receipt!=checkpoint||receipt.connection_lease_id!=connection_lease_id||receipt.lease_id!=provider_lease_id{return None;}
  Some(receipt.clone())
 }
 pub fn publish_ack(&self,receipt:&Receipt)->Result<(),String>{self.publish_both_ack(receipt,None)}
 pub fn publish_both_ack(&self,receipt:&Receipt,provider:Option<&ProviderReceipt>)->Result<(),String>{
  let mut row=self.row.lock().map_err(|_|"TCP receipt state unavailable")?;
  if matches!(row.phase,Phase::Live)&&row.owner==receipt.owner&&row.published.as_ref()==Some(receipt)&&row.provider_published.as_ref()==provider{return Ok(());}
  if row.provider_receipt.as_ref()!=provider{return Err("Native provider publication ACK missing or stale".into());}
  let Phase::Staged{native,witness,receipt:expected}=&row.phase else{return Err("Native candidate absent".into());};
  if expected!=receipt||!self.gateway.verify_reserved(native){return Err("Native candidate ACK stale".into());}
  let native=native.clone();let witness=witness.clone();
  self.gateway.publish_ack(&native,&receipt.owner,&native.sessions)?;
  row.owner=receipt.owner.clone();row.grant=Some(receipt.native_grant.clone());row.last=Some((witness,SourceRelease::TransferredRetire,Some(receipt.clone())));row.published=Some(receipt.clone());row.provider_published=provider.cloned();row.phase=Phase::Live;Ok(())
 }
 pub fn is_published(&self,receipt:&Receipt)->bool{
  let Ok(row)=self.row.lock()else{return false};
  matches!(row.phase,Phase::Live|Phase::Reserved{..})&&row.owner==receipt.owner&&row.published.as_ref()==Some(receipt)
 }
 pub fn provider_is_published(&self,receipt:&ProviderReceipt)->bool{
  let Ok(row)=self.row.lock()else{return false};
  matches!(row.phase,Phase::Live|Phase::Reserved{..})&&row.owner==receipt.owner&&row.provider_published.as_ref()==Some(receipt)
 }
 pub fn source_release(&self,w:&Witness)->SourceRelease{
  let Ok(row)=self.row.lock()else{return SourceRelease::Pending};
  row.last.as_ref().filter(|(old,_,_)|old==w).map(|(_,status,_)|status.clone()).unwrap_or(SourceRelease::Pending)
 }
 pub fn revoke(&self){
  if let Ok(mut row)=self.row.lock(){row.phase=Phase::Revoked;row.grant=None;row.connection=None;row.last=None;row.published=None;row.provider_witness=None;row.provider_receipt=None;row.provider_published=None;}
  self.gateway.revoke();
 }
}

#[cfg(test)]
mod tests{
 use super::*;
 use base64::{engine::general_purpose::STANDARD,Engine};
 use serde_json::json;
 use std::{net::{TcpListener,Ipv4Addr},io::{Read,Write},thread,time::Duration};
 fn owner(g:char,version:&str)->MainOwner{
  MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main-workspace".into(),project_id:"project".into(),tab_id:"tab".into(),
   activity_id:"4200".into(),session_id:format!("document-{g}"),document_generation:g.to_string().repeat(48),version:version.into()}
 }
 fn open(peer:SocketAddr)->Open{serde_json::from_value(json!({"host":"127.0.0.1","port":peer.port(),"localAddress":"127.0.0.1","connectTimeoutMs":1000})).unwrap()}
 fn exchange(id:&str,word:&str)->Exchange{serde_json::from_value(json!({"sessionId":id,"base64":STANDARD.encode(format!("{word}\0")),"responseTerminator":"nul","readTimeoutMs":4000,"maxBytes":128})).unwrap()}
 fn assert_reply(reply:Value,word:&str){assert_eq!(STANDARD.decode(reply["base64"].as_str().unwrap()).unwrap(),format!("{word}\0").as_bytes());}
 fn server()->(SocketAddr,thread::JoinHandle<Vec<String>>){
  let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();let peer=listener.local_addr().unwrap();
  let t=thread::spawn(move||{
    let (mut io,_)=listener.accept().unwrap();io.set_read_timeout(Some(Duration::from_secs(5))).unwrap();let mut rows=Vec::new();
    loop{let mut bytes=Vec::new();loop{let mut b=[0u8;1];match io.read(&mut b){Ok(1) if b[0]==0=>break,Ok(1)=>bytes.push(b[0]),_=>return rows,}}
      let word=String::from_utf8(bytes).unwrap();rows.push(word.clone());io.write_all(format!("{word}\0").as_bytes()).unwrap();
    }
  });(peer,t)
 }
 fn witness(owner:&MainOwner,opened:Value,grant:&NativeGrant,peer:SocketAddr)->Witness{
  Witness{schema:1,owner:owner.clone(),lease_id:"private-connection-lease".into(),native_grant:grant.clone(),
   state:json!({"phase":"connected","connection":opened,"identity":{"model":"synthetic","serial":"loopback"},
    "settings":{"host":"127.0.0.1","port":peer.port()},"inventory":null,"inventoryTrace":[],"inventoryError":"","diagnostic":""}),
   runtime_state:json!({"sharedSessionIds":[grant.session_id],"topologyProfile":null,"corunReceipt":null})}
 }
 fn reserve(b:&Broker,o:&MainOwner,g:&NativeGrant)->SourceAdmission{
  let prepared=b.prepare(o).unwrap();
  assert_eq!(prepared,SourceAdmission::Ready{owner:o.clone(),grant:g.clone()});prepared
 }
 #[test]
 fn native_grant_and_private_witness_exact_then_same_socket_adopt_only_after_ack(){
  let (peer,t)=server();let old=owner('a',"1.0.0");let new=owner('b',"1.1.0");let broker=Broker::new(old.clone(),peer).unwrap();
  let (opened,grant)=broker.open(&old,open(peer)).unwrap();assert_reply(broker.exchange(&old,&grant,exchange(&grant.session_id,"old")).unwrap(),"old");
  reserve(&broker,&old,&grant);assert_eq!(broker.can_lease(&old,&grant.session_id),Some(grant.clone()));assert_eq!(broker.can_lease(&old,&grant.session_id),Some(grant.clone()));
  assert!(broker.exchange(&old,&grant,exchange(&grant.session_id,"forbidden")).is_err());
  let w=witness(&old,opened,&grant,peer);let mut bad=w.clone();bad.state["connection"]["remotePort"]=json!(1);
  assert!(broker.accept_witness(bad).is_err());assert!(!broker.verify_old_witness(&w));
  broker.accept_witness(w.clone()).unwrap();assert!(broker.verify_old_witness(&w));
  let mut altered=w.clone();altered.state["identity"]["serial"]=json!("wrong");assert!(broker.accept_witness(altered.clone()).is_err());assert!(!broker.verify_old_witness(&altered));
  let receipt=broker.stage_candidate(&w,new.clone(),"ticket".into(),"checkpoint".into()).unwrap();
  assert_eq!(receipt.native_grant.session_id,grant.session_id);assert_ne!(receipt.native_grant.token,grant.token);
  assert!(broker.read_candidate(&new,"ticket","checkpoint","wronglease").is_none());
  assert_eq!(broker.read_candidate(&new,"ticket","checkpoint",&w.lease_id),Some(receipt.clone()));
  assert!(!broker.is_published(&receipt));assert!(broker.exchange(&new,&receipt.native_grant,exchange(&grant.session_id,"early")).is_err());
  let mut wrong=receipt.clone();wrong.ticket="other".into();assert!(broker.publish_ack(&wrong).is_err());
  broker.publish_ack(&receipt).unwrap();broker.publish_ack(&receipt).unwrap();assert!(broker.is_published(&receipt));
  assert_eq!(broker.source_release(&w),SourceRelease::TransferredRetire);
  assert!(broker.exchange(&old,&grant,exchange(&grant.session_id,"retired")).is_err());
  assert_reply(broker.exchange(&new,&receipt.native_grant,exchange(&grant.session_id,"new")).unwrap(),"new");
  reserve(&broker,&new,&receipt.native_grant);
  assert!(broker.is_published(&receipt));broker.defer_unbound(&new,&receipt.native_grant).unwrap();assert!(broker.is_published(&receipt));
  assert!(broker.close(&new,&receipt.native_grant).unwrap());assert!(broker.is_published(&receipt)); // document ACK isn't socket health
  assert_eq!(t.join().unwrap(),vec!["old","new"]);
 }
 #[test]
 fn rollback_private_receipt_distinct_ticket_owner_and_token_retains_socket(){
  let (peer,t)=server();let old=owner('a',"1.0.0");let failed=owner('b',"1.1.0");let restored=owner('c',"1.0.0");let broker=Broker::new(old.clone(),peer).unwrap();
  let (opened,grant)=broker.open(&old,open(peer)).unwrap();reserve(&broker,&old,&grant);let w=witness(&old,opened,&grant,peer);
  broker.accept_witness(w.clone()).unwrap();
  let candidate=broker.stage_candidate(&w,failed.clone(),"candidate".into(),"checkpoint".into()).unwrap();
  assert!(broker.stage_rollback(&candidate,restored.clone(),"candidate".into()).is_err());
  let rollback=broker.stage_rollback(&candidate,restored.clone(),"rollback".into()).unwrap();
  assert_eq!(rollback.rollback_of_ticket.as_deref(),Some("candidate"));assert_eq!(rollback.previous_owner,old);
  assert_ne!(rollback.native_grant.token,candidate.native_grant.token);assert_eq!(rollback.native_grant.session_id,grant.session_id);
  assert!(broker.publish_ack(&candidate).is_err());assert!(!broker.is_published(&rollback));
  assert!(broker.exchange(&restored,&rollback.native_grant,exchange(&grant.session_id,"before")).is_err());
  broker.publish_ack(&rollback).unwrap();assert_eq!(broker.source_release(&w),SourceRelease::TransferredRetire);
  assert_reply(broker.exchange(&restored,&rollback.native_grant,exchange(&grant.session_id,"rollback")).unwrap(),"rollback");
  assert!(broker.close(&restored,&rollback.native_grant).unwrap());assert_eq!(t.join().unwrap(),vec!["rollback"]);
 }
 #[test]
 fn native_abort_before_navigation_restores_exact_old_grant_and_unbound_deferral(){
  let (peer,t)=server();let old=owner('a',"1.0.0");let broker=Broker::new(old.clone(),peer).unwrap();
  let (opened,grant)=broker.open(&old,open(peer)).unwrap();
  reserve(&broker,&old,&grant);broker.defer_unbound(&old,&grant).unwrap();
  assert_reply(broker.exchange(&old,&grant,exchange(&grant.session_id,"unbound-resume")).unwrap(),"unbound-resume");
  reserve(&broker,&old,&grant);let w=witness(&old,opened,&grant,peer);broker.accept_witness(w.clone()).unwrap();broker.abort(&w).unwrap();
  assert_eq!(broker.source_release(&w),SourceRelease::AbortResume);
  assert_reply(broker.exchange(&old,&grant,exchange(&grant.session_id,"old-resume")).unwrap(),"old-resume");
  assert!(broker.close(&old,&grant).unwrap());assert_eq!(t.join().unwrap(),vec!["unbound-resume","old-resume"]);
 }
 #[test]
 fn ordinary_document_revoke_destroys_scoped_handle_and_private_receipt(){
  let (peer,t)=server();let old=owner('a',"1.0.0");let next=owner('b',"1.1.0");let broker=Broker::new(old.clone(),peer).unwrap();
  let (opened,grant)=broker.open(&old,open(peer)).unwrap();reserve(&broker,&old,&grant);
  let w=witness(&old,opened,&grant,peer);broker.accept_witness(w.clone()).unwrap();
  let receipt=broker.stage_candidate(&w,next.clone(),"ticket".into(),"checkpoint".into()).unwrap();
  broker.revoke();
  assert!(broker.read_candidate(&next,"ticket","checkpoint",&w.lease_id).is_none());
  assert!(broker.publish_ack(&receipt).is_err());assert!(!broker.is_published(&receipt));
  assert_eq!(broker.source_release(&w),SourceRelease::Pending);
  assert!(broker.exchange(&old,&grant,exchange(&grant.session_id,"forbidden")).is_err());
  assert_eq!(t.join().unwrap().len(),0);
 }

 #[test]
 fn connected_provider_receipt_cross_checks_actual_session_and_both_exact_acks(){
  let (peer,t)=server();let old=owner('a',"1.0.0");let next=owner('b',"1.1.0");let broker=Broker::new(old.clone(),peer).unwrap();
  let (opened,grant)=broker.open(&old,open(peer)).unwrap();reserve(&broker,&old,&grant);
  let mut target=witness(&old,opened.clone(),&grant,peer);
  let mut presentation=opened;presentation["owner"]=json!(old.plugin_id);
  presentation["settings"]=json!({"host":"127.0.0.1","port":peer.port(),"localAddress":"127.0.0.1","connectTimeoutMs":1000});
  target.state["connection"]=presentation.clone();
  broker.accept_witness(target.clone()).unwrap();
  let mut provider_owner=old.clone();provider_owner.plugin_id="builtin.connectivity-center".into();provider_owner.version="1.2.12".into();
  let provider=ProviderWitness{provider_owner,target_owner:old.clone(),lease_id:"provider-private-lease".into(),session:presentation};
  let mut bad=provider.clone();bad.session["nativeGrant"]=json!(grant);assert!(broker.accept_provider_witness(bad).is_err());
  let mut bad=provider.clone();bad.session["settings"]["connectTimeoutMs"]=json!(9000);assert!(broker.accept_provider_witness(bad).is_err());
  broker.accept_provider_witness(provider.clone()).unwrap();assert!(broker.verify_provider_witness(&provider));
  let receipt=broker.stage_candidate(&target,next.clone(),"target-ticket".into(),"checkpoint".into()).unwrap();
  assert!(broker.read_provider_candidate(&next,"target-ticket","checkpoint","wrong",&provider.lease_id).is_none());
  let p=broker.read_provider_candidate(&next,"target-ticket","checkpoint",&target.lease_id,&provider.lease_id).unwrap();
  assert_eq!(p.native_grant,receipt.native_grant);assert_eq!(p.connection_lease_id,receipt.lease_id);assert_eq!(p.session,provider.session);
  assert!(p.session["nativeGrant"].is_null());assert!(!broker.provider_is_published(&p));
  assert!(broker.publish_ack(&receipt).is_err());let mut stale=p.clone();stale.lease_id="wrong".into();
  assert!(broker.publish_both_ack(&receipt,Some(&stale)).is_err());
  broker.publish_both_ack(&receipt,Some(&p)).unwrap();assert!(broker.provider_is_published(&p));assert!(broker.is_published(&receipt));
  assert_reply(broker.exchange(&next,&receipt.native_grant,exchange(&grant.session_id,"provider")).unwrap(),"provider");
  assert!(broker.close(&next,&receipt.native_grant).unwrap());assert_eq!(t.join().unwrap(),vec!["provider"]);
 }

}
