//! Native connected admission for the signed main owner transaction, backed
//! by the actual TcpRuntime existing socket. No renderer endpoint here.
//! The outer native coordinator must acquire the authenticated local Core
//! preflight before making any native reservation or constructing this row.
use crate::{connectivity_hot_idle::{Gate,Witness,Counts,ConnectedProviderAck},
    main_hot_transaction::{MainOwner,ReadyReceipt,ProviderReady},main_hot_callbacks::NativeAdmission,
    main_hot_native_documents::NativeDocuments,tcp_runtime::{TcpRuntime,ExistingLease},
    tcp_existing_hot_receipts::{ExistingReceiptPair,CandidatePair}};
pub(crate) trait RuntimeAccess{
    fn with<T>(&self,callback:impl FnOnce(&TcpRuntime)->T)->T;
}
impl RuntimeAccess for std::sync::Arc<TcpRuntime>{fn with<T>(&self,callback:impl FnOnce(&TcpRuntime)->T)->T{callback(self.as_ref())}}
pub(crate) struct ConnectedAdmission<R:RuntimeAccess,F:Fn()->Result<Counts,String>>{
    documents:NativeDocuments,gate:Gate,witness:Witness,lease:ExistingLease,runtime:R,snapshot:F,pair:ExistingReceiptPair,
    candidate:Option<CandidatePair>,final_ack:Option<ConnectedProviderAck>,
}
impl<R:RuntimeAccess,F:Fn()->Result<Counts,String>> ConnectedAdmission<R,F>{
    pub(crate) fn new(documents:NativeDocuments,gate:Gate,witness:Witness,lease:ExistingLease,runtime:R,snapshot:F,pair:ExistingReceiptPair)->Result<Self,String>{
        if !documents.old_held(&witness.owner)||pair.source_owner()!=&witness.owner||
           !runtime.with(|r|gate.verify_connected(&witness,r,&lease,&snapshot)){
            return Err("Native connected source receipt no longer held".into());
        }
        Ok(Self{documents,gate,witness,lease,runtime,snapshot,pair,candidate:None,final_ack:None})
    }
    /// Only after exact checkpoint verification + native one-use nonce arm,
    /// before navigating the actual main WebView.
    pub(crate) fn arm(&self,owner:MainOwner,ticket:&str,checkpoint:&str,nonce:&str)->Result<(),String>{
        if !self.still_held(&self.witness.owner){return Err("Native connected source not held".into());}
        self.runtime.with(|r|r.arm_existing_navigation(&self.lease,owner,ticket,checkpoint,nonce))
    }
    /// Use from the actual native PageLoad observer BEFORE ordinary
    /// TcpRuntime.close_all. Its success is the exact keep-socket admission.
    pub(crate) fn observe(&mut self,owner:&MainOwner,ticket:&str,nonce:&str)->Result<(),String>{
        if !self.documents.exact(owner)||!self.still_held(&self.witness.owner)||self.candidate.is_some(){return Err("Native connected page owner stale".into());}
        let adoption=self.runtime.with(|r|r.preserve_existing_on_navigation(&self.lease,owner,ticket,nonce))?;
        self.candidate=Some(self.runtime.with(|r|self.pair.candidate(r,adoption))?);self.final_ack=None;Ok(())
    }
    /// Actual rollback page starts under a fresh old-version identity.
    pub(crate) fn observe_rollback(&mut self,owner:MainOwner,ticket:&str)->Result<(),String>{
        if !self.documents.exact(&owner)||!self.still_held(&self.witness.owner){return Err("Native connected rollback page stale".into());}
        let failed=self.candidate.as_ref().ok_or("Native connected candidate absent")?;
        let adoption=self.runtime.with(|r|r.rollback_existing(failed.adoption(),owner,ticket))?;
        self.candidate=Some(self.runtime.with(|r|self.pair.candidate(r,adoption))?);self.final_ack=None;Ok(())
    }
    pub(crate) fn candidate(&self,owner:&MainOwner)->Option<&CandidatePair>{
        let pair=self.candidate.as_ref()?;(&pair.target.owner==owner&&self.documents.exact(owner)&&self.runtime.with(|r|r.verify_existing_candidate(pair.adoption()))).then_some(pair)
    }
    /// Separately supplied from the Core private local publish hook. Exact
    /// provider nonsecret ACK is checked against actual native token+lease.
    pub(crate) fn acknowledge_provider(&mut self,ack:&ProviderReady)->Result<(),String>{
        let pair=self.candidate(&ack.owner).ok_or("Native connected provider candidate missing")?;
        let verified=self.runtime.with(|r|pair.final_ack(ack,r))?;self.final_ack=Some(verified);Ok(())
    }
}
impl<R:RuntimeAccess,F:Fn()->Result<Counts,String>> NativeAdmission for ConnectedAdmission<R,F>{
    fn still_held(&self,old:&MainOwner)->bool{
        self.documents.old_held(old)&&&self.witness.owner==old&&self.runtime.with(|r|self.gate.verify_connected(&self.witness,r,&self.lease,&self.snapshot))
    }
    fn exact_document(&self,owner:&MainOwner)->bool{self.documents.exact(owner)}
    fn accepts_provider_ready(&self,receipt:&ReadyReceipt)->bool{
        self.candidate(&receipt.owner).is_some_and(|pair|receipt.provider_ready.as_ref().is_some_and(|ack|self.runtime.with(|r|pair.accepts_ready(ack,r))))
    }
    fn can_publish(&self,owner:&MainOwner,ticket:&str,checkpoint:&str)->bool{
        self.documents.can_publish(owner,ticket,checkpoint)&&self.still_held(&self.witness.owner)&&
        self.candidate(owner).is_some_and(|p|p.target.ticket==ticket&&p.target.checkpoint_receipt==checkpoint)&&
        self.final_ack.as_ref().is_some_and(|ack|&ack.owner==owner&&ack.ticket==ticket&&ack.checkpoint_receipt==checkpoint)
    }
    fn publish(&mut self,owner:&MainOwner,ticket:&str,checkpoint:&str)->Result<(),String>{
        if !self.can_publish(owner,ticket,checkpoint){return Err("Native final connected source/candidate admission stale".into());}
        let pair=self.candidate.as_ref().ok_or("Native connected candidate missing")?;
        let ack=self.final_ack.as_ref().ok_or("Native connected provider final ACK missing")?;
        self.runtime.with(|r|self.gate.publish_connected(&self.witness,r,&self.lease,pair.adoption(),ack,&self.snapshot)).map(|_|())
    }
    fn defer(&mut self,old:&MainOwner)->Result<(),String>{
        if !self.still_held(old){return Err("Native connected source not held".into());}
        self.runtime.with(|r|self.gate.abort_connected(&self.witness,r,&self.lease))?;
        self.documents.release(old)
    }
}

#[cfg(test)]
mod tests{
 use super::*;use serde_json::json;use std::{sync::Arc,net::{TcpListener,Ipv4Addr},io::{Read,Write},thread,time::Duration};use base64::{engine::general_purpose::STANDARD,Engine};
 use crate::{connectivity_hot_idle::{Provider,ConnectedReservation},tcp_runtime::Exchange,tcp_hot_receipt::{NativeGrant,Witness as TargetWitness,ProviderWitness}};
 const URL:&str="tauri://localhost/src/index.html";
 fn owner(g:char,v:&str)->MainOwner{MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main-workspace".into(),project_id:"p".into(),tab_id:"t".into(),activity_id:"dkts-keithley-4200".into(),session_id:g.to_string(),document_generation:g.to_string().repeat(48),version:v.into()}}
 fn counts()->Result<Counts,String>{Ok(Counts{tcp_sessions:1,..Counts::default()})}
 fn exchange(id:&str)->Exchange{serde_json::from_value(json!({"sessionId":id,"base64":STANDARD.encode(b"test\0"),"responseTerminator":"nul","readTimeoutMs":500,"maxBytes":64})).unwrap()}
 #[test]
 fn native_connected_admission_requires_actual_document_and_both_receipts_before_same_socket_rights()->Result<(),String>{
   let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();let peer=listener.local_addr().unwrap();
   let worker=thread::spawn(move||{let(mut s,_)=listener.accept().unwrap();s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();for _ in 0..2{let mut b=[0;5];s.read_exact(&mut b).unwrap();assert_eq!(&b,b"test\0");s.write_all(&b).unwrap();}});
   let runtime=Arc::new(TcpRuntime::default());let settings=json!({"host":"127.0.0.1","port":peer.port(),"localAddress":"127.0.0.1","networkMode":"auto","interfaceName":""});
   let mut session=runtime.open("desktop".into(),serde_json::from_value(settings.clone()).unwrap(),Some(peer))?;
   let id=session["sessionId"].as_str().unwrap().to_owned();runtime.exchange("desktop",exchange(&id))?;
   let old=owner('a',"0.8.264");session["owner"]=json!(old.plugin_id);session["settings"]=settings.clone();
   let claim=runtime.claim_existing_provider(old.clone(),&session)?;let gate=Gate::default();let p=Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()};
   let ConnectedReservation::Ready{witness,lease}=gate.reserve_connected(&old,&p,&runtime,&claim,counts)?else{panic!()};
   let target=TargetWitness{schema:1,owner:old.clone(),lease_id:lease.lease_id.clone(),native_grant:NativeGrant{token:claim.token.clone(),session_id:id.clone(),claimed_plugin_id:old.plugin_id.clone()},
      state:json!({"phase":"connected","connection":session,"identity":{"serial":"LOCAL"},"settings":settings,"inventoryTrace":[],"inventoryError":"","diagnostic":"","inventory":null}),
      runtime_state:json!({"sharedSessionIds":[id],"topologyProfile":null,"corunReceipt":null})};
   let mut provider_owner=old.clone();provider_owner.plugin_id=p.plugin_id.clone();provider_owner.version=p.version.clone();
   let provider=ProviderWitness{provider_owner,target_owner:old.clone(),lease_id:witness.lease_id.clone(),session:session.clone()};
   let pair=ExistingReceiptPair::new(&runtime,&witness,&lease,target,provider)?;
   let docs=NativeDocuments::new(old.clone(),1,URL)?;let ticket="c".repeat(48);docs.bind(&ticket,"receipt")?;
   let mut admission=ConnectedAdmission::new(docs.clone(),gate.clone(),witness.clone(),lease.clone(),runtime.clone(),counts,pair)?;
   let preview=owner('b',"0.8.265");let label=format!("dkds-main-hot-preview-{}","d".repeat(48));docs.expect_preview(&label,preview,"0.8.265")?;docs.preview_started(&label,URL,1,true)?;
   let next=owner('e',"0.8.265");let nonce="f".repeat(48);admission.arm(next.clone(),&ticket,"receipt",&nonce)?;docs.arm_main(&old,next.clone(),&nonce,"0.8.265",false)?;
   assert!(admission.observe(&next,&ticket,&nonce).is_err());docs.main_started(&format!("{URL}?dkdsMainHot={nonce}"),2)?;
   assert!(admission.observe(&next,&ticket,&"b".repeat(48)).is_err());admission.observe(&next,&ticket,&nonce)?;
   assert!(admission.candidate(&old).is_none());assert!(admission.candidate(&next).is_some());
   assert!(!admission.can_publish(&next,&ticket,"receipt"));assert!(runtime.exchange("desktop",exchange(&id)).is_err());
   let mut ack:ProviderReady=serde_json::from_value(json!({"provider":{"pluginId":p.plugin_id,"version":p.version},"leaseId":witness.lease_id,
     "connectionLeaseId":lease.lease_id,"sessionId":id,"ticket":ticket,"checkpointReceipt":"receipt","owner":next})).unwrap();
   ack.session_id="wrong".into();assert!(admission.acknowledge_provider(&ack).is_err());ack.session_id=id.clone();admission.acknowledge_provider(&ack)?;
   assert!(admission.can_publish(&next,&ticket,"receipt"));assert!(runtime.exchange("desktop",exchange(&id)).is_err());
   admission.publish(&next,&ticket,"receipt")?;docs.release(&next)?;
   assert_eq!(runtime.exchange("desktop",exchange(&id))?["base64"],STANDARD.encode(b"test\0"));runtime.close("desktop",&id)?;worker.join().unwrap();Ok(())
 }
}
