//! Private receipt pair for the actual existing TcpRuntime session. No
//! socket operation, renderer command or persistent project field here.
//! Native source uses an authenticated local start-inhibit preflight FIRST;
//! the private Gate + runtime reservation must already be exact.
use crate::{connectivity_hot_idle::{Witness as GateWitness,ConnectedProviderAck,Provider},
    tcp_hot_receipt::{NativeGrant,Witness as TargetWitness,ProviderWitness,Receipt,ProviderReceipt,ProviderIdentity},
    tcp_runtime::{ExistingClaim,ExistingLease,ExistingAdoption,TcpRuntime},main_hot_transaction::{MainOwner,ProviderReady}};
use serde_json::Value;
fn bounded(value:&str,max:usize)->bool{!value.is_empty()&&value.len()<=max&&!value.chars().any(char::is_control)}
fn same_renderer(a:&MainOwner,b:&MainOwner)->bool{a.owner_id==b.owner_id&&a.project_id==b.project_id&&a.tab_id==b.tab_id&&a.session_id==b.session_id&&a.document_generation==b.document_generation}
fn grant(claim:&ExistingClaim)->NativeGrant{NativeGrant{token:claim.token.clone(),session_id:claim.session_id.clone(),claimed_plugin_id:claim.owner.plugin_id.clone()}}
fn exact_provider_session(claim:&ExistingClaim,session:&Value)->bool{
 let allowed=["owner","settings","sessionId","localAddress","localPort","remoteAddress","remotePort","interfaceName","networkMode","routeStrategy"];
 if session["owner"].as_str()!=Some(claim.owner.plugin_id.as_str())||session["sessionId"].as_str()!=Some(claim.session_id.as_str())||
    session.as_object().is_none_or(|o|o.len()!=allowed.len()||o.keys().any(|k|!allowed.contains(&k.as_str()))){return false;}
 let mut raw=session.clone();let Some(fields)=raw.as_object_mut()else{return false;};
 let settings=fields.remove("settings").and_then(|x|serde_json::from_value::<crate::tcp_routes::Open>(x).ok());
 fields.remove("owner");settings.as_ref()==Some(&claim.requested)&&raw==claim.opened
}
fn target_valid(claim:&ExistingClaim,lease:&ExistingLease,w:&TargetWitness,session:&Value)->bool{
 let g=grant(claim);
 if w.schema!=1||w.owner!=claim.owner||w.lease_id!=lease.lease_id||w.native_grant!=g||w.state["phase"]!="connected"||
   w.state["connection"]!=*session||w.state["identity"]["serial"].as_str().is_none_or(|s|!bounded(s,128))||
   w.state["inventoryTrace"].as_array().is_none_or(|a|a.len()>512)||w.state["inventoryError"].as_str().is_none()||
   w.state["diagnostic"].as_str().is_none()||(!w.state["inventory"].is_null()&&!w.state["inventory"].is_object())||
   w.runtime_state["sharedSessionIds"]!=serde_json::json!([g.session_id])||!w.runtime_state.is_object(){return false;}
 let settings=&w.state["settings"];if !settings.is_object()||settings["host"].as_str()!=Some(claim.requested.host.as_str())||
    settings["port"].as_u64()!=Some(claim.requested.port as u64){return false;}
 let text=|key:&str,expected:&str|settings[key].as_str().is_some_and(|value|value==expected);
 if !text("networkMode",claim.requested.network_mode.as_deref().unwrap_or("auto"))||
    !text("interfaceName",claim.requested.interface_name.as_deref().unwrap_or(""))||
    !text("localAddress",claim.requested.local_address.as_deref().unwrap_or("")){return false;}
 if ["topologyProfile","corunReceipt"].iter().any(|key|!w.runtime_state[*key].is_null()&&!w.runtime_state[*key].is_object()){return false;}
 serde_json::to_vec(w).is_ok_and(|v|v.len()<=512*1024)
}
#[derive(Clone,Debug,PartialEq)]
pub(crate) struct ExistingReceiptPair{gate:GateWitness,target:TargetWitness,provider:ProviderWitness,claim:ExistingClaim,lease:ExistingLease}
#[derive(Clone,Debug,PartialEq)]
pub(crate) struct CandidatePair{pub target:Receipt,pub provider:ProviderReceipt,adoption:ExistingAdoption}
impl ExistingReceiptPair{
 pub(crate) fn new(runtime:&TcpRuntime,gate:&GateWitness,lease:&ExistingLease,target:TargetWitness,provider:ProviderWitness)->Result<Self,String>{
   let claim=&lease.claim;
   let mut other=gate.counts.clone();other.tcp_sessions=0;
   if gate.counts.tcp_sessions!=1||!other.empty()||gate.schema!=1||gate.owner!=claim.owner||gate.provider.plugin_id!="builtin.connectivity-center"||gate.provider.version!="1.2.12"||
     gate.allowed_session.as_ref().is_none_or(|g|g.session_id!=claim.session_id||g.claimed_plugin_id!=claim.owner.plugin_id||g.token!=claim.token)||
     provider.target_owner!=claim.owner||provider.lease_id!=gate.lease_id||
     provider.provider_owner.plugin_id!=gate.provider.plugin_id||provider.provider_owner.version!=gate.provider.version||!same_renderer(&provider.provider_owner,&claim.owner)||
     !exact_provider_session(claim,&provider.session)||!target_valid(claim,lease,&target,&provider.session)||!runtime.verify_existing_lease(lease){
       return Err("Native actual target/provider source receipts differ".into());
   }
   Ok(Self{gate:gate.clone(),target,provider,claim:claim.clone(),lease:lease.clone()})
 }
 pub(crate) fn candidate(&self,runtime:&TcpRuntime,adoption:ExistingAdoption)->Result<CandidatePair,String>{
   if adoption.previous_owner!=self.claim.owner||adoption.lease_id!=self.lease.lease_id||adoption.session_id!=self.claim.session_id||
      adoption.token==self.claim.token||!runtime.verify_existing_candidate(&adoption){return Err("Native actual existing socket candidate differs".into());}
   let g=NativeGrant{token:adoption.token.clone(),session_id:adoption.session_id.clone(),claimed_plugin_id:adoption.owner.plugin_id.clone()};
   let target=Receipt{schema:1,ticket:adoption.ticket.clone(),owner:adoption.owner.clone(),previous_owner:adoption.previous_owner.clone(),
     checkpoint_receipt:adoption.checkpoint_receipt.clone(),lease_id:self.target.lease_id.clone(),rollback_of_ticket:adoption.rollback_of_ticket.clone(),
     native_grant:g.clone(),state:self.target.state.clone(),runtime_state:self.target.runtime_state.clone()};
   let provider=ProviderReceipt{schema:1,ticket:adoption.ticket.clone(),owner:adoption.owner.clone(),previous_owner:adoption.previous_owner.clone(),
     checkpoint_receipt:adoption.checkpoint_receipt.clone(),provider:ProviderIdentity{plugin_id:self.gate.provider.plugin_id.clone(),version:self.gate.provider.version.clone()},
     lease_id:self.provider.lease_id.clone(),connection_lease_id:self.target.lease_id.clone(),native_grant:g,session:self.provider.session.clone(),
     rollback_of_ticket:adoption.rollback_of_ticket.clone()};
   Ok(CandidatePair{target,provider,adoption})
 }
 pub(crate) fn source_owner(&self)->&MainOwner{&self.claim.owner}
}
impl CandidatePair{
 pub(crate) fn accepts_ready(&self,receipt:&ProviderReady,runtime:&TcpRuntime)->bool{
   receipt.owner==self.provider.owner&&receipt.provider.plugin_id==self.provider.provider.plugin_id&&receipt.provider.version==self.provider.provider.version&&
      receipt.lease_id==self.provider.lease_id&&receipt.connection_lease_id==self.provider.connection_lease_id&&receipt.session_id==self.provider.native_grant.session_id&&
      receipt.ticket==self.provider.ticket&&receipt.checkpoint_receipt==self.provider.checkpoint_receipt&&runtime.verify_existing_candidate(&self.adoption)
 }
 pub(crate) fn final_ack(&self,receipt:&ProviderReady,runtime:&TcpRuntime)->Result<ConnectedProviderAck,String>{
   if !self.accepts_ready(receipt,runtime){return Err("Native actual provider publication acknowledgement differs".into());}
   Ok(ConnectedProviderAck{owner:self.adoption.owner.clone(),provider:Provider{plugin_id:self.provider.provider.plugin_id.clone(),version:self.provider.provider.version.clone()},
      lease_id:self.provider.lease_id.clone(),connection_lease_id:self.adoption.lease_id.clone(),session_id:self.adoption.session_id.clone(),token:self.adoption.token.clone(),
      ticket:self.adoption.ticket.clone(),checkpoint_receipt:self.adoption.checkpoint_receipt.clone()})
 }
 pub(crate) fn adoption(&self)->&ExistingAdoption{&self.adoption}
}
#[cfg(test)]
mod tests{
 use super::*;use crate::{connectivity_hot_idle::{Gate,Counts,ConnectedReservation},tcp_runtime::Exchange};use std::{net::{TcpListener,Ipv4Addr},thread,io::{Read,Write},time::Duration};use base64::{engine::general_purpose::STANDARD,Engine};use serde_json::json;
 fn owner(g:char,v:&str)->MainOwner{MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main-workspace".into(),project_id:"p".into(),tab_id:"t".into(),activity_id:"dkts-keithley-4200".into(),session_id:g.to_string(),document_generation:g.to_string().repeat(48),version:v.into()}}
 fn one()->Result<Counts,String>{Ok(Counts{tcp_sessions:1,..Counts::default()})}
 fn req(id:&str)->Exchange{serde_json::from_value(json!({"sessionId":id,"base64":STANDARD.encode(b"test\0"),"responseTerminator":"nul","readTimeoutMs":500,"maxBytes":64})).unwrap()}
 #[test]
 fn actual_existing_provider_target_receipt_pair_and_native_final_ack()->Result<(),String>{
   let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();let peer=listener.local_addr().unwrap();
   let worker=thread::spawn(move||{let(mut s,_)=listener.accept().unwrap();s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();for _ in 0..2{let mut b=[0;5];s.read_exact(&mut b).unwrap();assert_eq!(&b,b"test\0");s.write_all(&b).unwrap();}});
   let rt=TcpRuntime::default();let input=json!({"host":"127.0.0.1","port":peer.port(),"localAddress":"127.0.0.1","networkMode":"auto","interfaceName":""});
   let opened=rt.open("desktop".into(),serde_json::from_value(input.clone()).unwrap(),Some(peer))?;let id=opened["sessionId"].as_str().unwrap().to_owned();rt.exchange("desktop",req(&id))?;
   let old=owner('a',"0.8.264");let mut session=opened;session["owner"]=json!(old.plugin_id);session["settings"]=input.clone();
   let claim=rt.claim_existing_provider(old.clone(),&session)?;let gate=Gate::default();let p=Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()};
   let ConnectedReservation::Ready{witness,lease}=gate.reserve_connected(&old,&p,&rt,&claim,one)?else{panic!()};
   let target=TargetWitness{schema:1,owner:old.clone(),lease_id:lease.lease_id.clone(),native_grant:grant(&claim),
      state:json!({"phase":"connected","connection":session,"identity":{"serial":"LOCAL"},"settings":input,"inventoryTrace":[],"inventoryError":"","diagnostic":"","inventory":null}),
      runtime_state:json!({"sharedSessionIds":[id],"topologyProfile":null,"corunReceipt":null})};
   let mut provider_owner=old.clone();provider_owner.plugin_id=p.plugin_id.clone();provider_owner.version=p.version.clone();
   let provider=ProviderWitness{provider_owner,target_owner:old.clone(),lease_id:witness.lease_id.clone(),session:session.clone()};
   let mut bad=target.clone();bad.native_grant.token="wrong".into();assert!(ExistingReceiptPair::new(&rt,&witness,&lease,bad,provider.clone()).is_err());
   let mut bad=provider.clone();bad.session["remotePort"]=json!(0);assert!(ExistingReceiptPair::new(&rt,&witness,&lease,target.clone(),bad).is_err());
   let pair=ExistingReceiptPair::new(&rt,&witness,&lease,target,provider)?;assert_eq!(pair.source_owner(),&old);
   let next=owner('b',"0.8.265");let ticket="c".repeat(48);let nonce="d".repeat(48);rt.arm_existing_navigation(&lease,next.clone(),&ticket,"receipt",&nonce)?;
   let adopted=rt.preserve_existing_on_navigation(&lease,&next,&ticket,&nonce)?;let receipt=pair.candidate(&rt,adopted)?;
   assert_eq!(receipt.target.state["connection"],session);assert_eq!(receipt.provider.session,session);assert_ne!(receipt.target.native_grant.token,claim.token);
   let mut ack:ProviderReady=serde_json::from_value(json!({"provider":{"pluginId":p.plugin_id,"version":p.version},"leaseId":witness.lease_id,
      "connectionLeaseId":lease.lease_id,"sessionId":id,"ticket":ticket,"checkpointReceipt":"receipt","owner":next})).unwrap();
   ack.connection_lease_id="wrong".into();assert!(receipt.final_ack(&ack,&rt).is_err());ack.connection_lease_id=lease.lease_id.clone();
   let native=receipt.final_ack(&ack,&rt)?;let published=gate.publish_connected(&witness,&rt,&lease,receipt.adoption(),&native,one)?;
   assert_eq!(published.session_id,id);assert_eq!(rt.exchange("desktop",req(&id))?["base64"],STANDARD.encode(b"test\0"));rt.close("desktop",&id)?;worker.join().unwrap();Ok(())
 }
}
