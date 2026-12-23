// Exact connected-provider gate for an actual existing native TCP socket.
// Test/top-ci only until real native interactive claim and owner IPC are bound.
use crate::tcp_runtime::{TcpRuntime,ExistingClaim,ExistingLease,ExistingReservation,ExistingAdoption};
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct AllowedSession{pub session_id:String,pub claimed_plugin_id:String,pub token:String}
#[derive(Debug,PartialEq)]
pub(crate) enum ConnectedReservation{Deferred,Ready{witness:Witness,lease:ExistingLease}}
/// Native-private provider ACK. Outer host must independently match Core's
/// nonsecret providerReady/local ACK with the full private native receipt.
/// This type is not a renderer IPC payload.
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct ConnectedProviderAck{
    pub owner:MainOwner,pub provider:Provider,pub ticket:String,pub checkpoint_receipt:String,
    pub lease_id:String,pub connection_lease_id:String,pub session_id:String,pub token:String,
}
fn connected_counts(counts:&Counts)->bool{let mut other=counts.clone();other.tcp_sessions=0;counts.tcp_sessions==1&&other.empty()}
fn allowed(claim:&ExistingClaim)->AllowedSession{
    AllowedSession{session_id:claim.session_id.clone(),claimed_plugin_id:claim.owner.plugin_id.clone(),token:claim.token.clone()}
}
impl Gate{
    /// Atomically inhibits all provider operations before reserving the
    /// ACTUAL existing TcpRuntime socket. Unknown resources, active tasks,
    /// extras, stale claim or any other live resource defer without stop.
    pub(crate) fn reserve_connected(&self,owner:&MainOwner,provider:&Provider,runtime:&TcpRuntime,claim:&ExistingClaim,
        snapshot:impl FnOnce()->Result<Counts,String>)->Result<ConnectedReservation,String>{
        if !valid_owner(owner)||!valid_provider(provider)||owner.plugin_id!="com.dkts.keithley-4200"||&claim.owner!=owner{
            return Err("Native connected provider owner/claim scope invalid".into());
        }
        let mut row=match self.0.try_lock(){Ok(r)=>r,Err(TryLockError::WouldBlock)=>return Ok(ConnectedReservation::Deferred),Err(_)=>return Err("Native connected provider admission unavailable".into())};
        if !matches!(row.phase,Phase::Live)||row.epoch>=MAX_EPOCH||row.owner.as_ref().is_some_and(|o|o!=owner){return Err("Native connected provider generation stale".into());}
        if row.operations.iter().any(|v|*v!=0){return Ok(ConnectedReservation::Deferred);}
        let lease=match runtime.reserve_existing(claim)?{ExistingReservation::Ready(l)=>l,ExistingReservation::Deferred=>return Ok(ConnectedReservation::Deferred)};
        let counts=match snapshot(){
            Ok(c) if connected_counts(&c)=>c,
            _=>{runtime.abort_existing(&lease)?;return Ok(ConnectedReservation::Deferred);}
        };
        let lease_id=match nonce(){Ok(n)=>n,Err(e)=>{runtime.abort_existing(&lease)?;return Err(e);}};
        let witness=Witness{schema:1,owner:owner.clone(),provider:provider.clone(),lease_id,resource_epoch:row.epoch,counts,allowed_session:Some(allowed(claim))};
        row.last=None;row.owner=Some(owner.clone());row.phase=Phase::Held(witness.clone());Ok(ConnectedReservation::Ready{witness,lease})
    }
    pub(crate) fn verify_connected(&self,witness:&Witness,runtime:&TcpRuntime,lease:&ExistingLease,
        snapshot:impl FnOnce()->Result<Counts,String>)->bool{
        let Ok(row)=self.0.lock()else{return false};
        matches!(&row.phase,Phase::Held(w) if w==witness)&&row.epoch==witness.resource_epoch&&connected_counts(&witness.counts)&&
        witness.owner==lease.claim.owner&&witness.allowed_session.as_ref()==Some(&allowed(&lease.claim))&&row.operations.iter().all(|n|*n==0)&&
        runtime.verify_existing_lease(lease)&&snapshot().is_ok_and(|c|connected_counts(&c))
    }
    pub(crate) fn abort_connected(&self,witness:&Witness,runtime:&TcpRuntime,lease:&ExistingLease)->Result<(),String>{
        let mut row=self.0.lock().map_err(|_|"Native connected provider admission unavailable")?;
        if matches!(row.phase,Phase::Live)&&row.last.as_ref().is_some_and(|(w,outcome)|w==witness&&*outcome==Release::AbortResume){return runtime.abort_existing(lease);}
        if !matches!(&row.phase,Phase::Held(w) if w==witness)||row.epoch!=witness.resource_epoch||witness.owner!=lease.claim.owner||
            witness.allowed_session.as_ref()!=Some(&allowed(&lease.claim)){
            return Err("Native connected abort scope stale".into());
        }
        runtime.abort_existing(lease)?;
        row.last=Some((witness.clone(),Release::AbortResume));row.phase=Phase::Live;Ok(())
    }
    /// Outer native document/selector transaction has already independently
    /// verified exact target candidate Ready/local publish and private provider
    /// ACK. Only the matching pair can reopen ordinary TCP/provider admission.
    pub(crate) fn publish_connected(&self,witness:&Witness,runtime:&TcpRuntime,lease:&ExistingLease,
        candidate:&ExistingAdoption,provider_ack:&ConnectedProviderAck,
        snapshot:impl FnOnce()->Result<Counts,String>)->Result<ExistingClaim,String>{
        let mut row=self.0.lock().map_err(|_|"Native connected provider admission unavailable")?;
        let exact_replay=matches!(row.phase,Phase::Live)&&row.owner.as_ref()==Some(&candidate.owner)&&
            row.last.as_ref().is_some_and(|(w,outcome)|w==witness&&*outcome==Release::Retired);
        if (!exact_replay&&(!matches!(&row.phase,Phase::Held(w) if w==witness)||row.epoch!=witness.resource_epoch))||
          row.operations.iter().any(|v|*v!=0)||witness.owner!=lease.claim.owner||witness.allowed_session.as_ref()!=Some(&allowed(&lease.claim))||
          !related(&witness.owner,&candidate.owner)||candidate.previous_owner!=witness.owner||candidate.session_id!=lease.claim.session_id||
          candidate.lease_id!=lease.lease_id||candidate.token==lease.claim.token||
          provider_ack.owner!=candidate.owner||provider_ack.provider!=witness.provider||provider_ack.ticket!=candidate.ticket||
          provider_ack.checkpoint_receipt!=candidate.checkpoint_receipt||provider_ack.lease_id!=witness.lease_id||
          provider_ack.connection_lease_id!=lease.lease_id||provider_ack.session_id!=candidate.session_id||provider_ack.token!=candidate.token||
          (!exact_replay&&!runtime.verify_existing_candidate(candidate))||!snapshot().is_ok_and(|c|connected_counts(&c)){
            return Err("Native connected target/provider publication ACK mismatch".into());
        }
        let next=runtime.publish_existing(candidate)?;
        if exact_replay{return Ok(next);}
        row.last=Some((witness.clone(),Release::Retired));row.owner=Some(candidate.owner.clone());row.phase=Phase::Live;Ok(next)
    }
}

#[cfg(test)]
mod connected_tests{
    use super::*;
    use std::{net::{Ipv4Addr,TcpListener,SocketAddr,TcpStream},io::{Read,Write},thread,time::Duration};
    use base64::{engine::general_purpose::STANDARD,Engine};
    use serde_json::json;
    use crate::{tcp_routes::Open,tcp_runtime::Exchange};
    fn owner(g:char,v:&str)->MainOwner{MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main".into(),project_id:"p".into(),tab_id:"t".into(),activity_id:"dkts-keithley-4200".into(),session_id:g.to_string(),document_generation:g.to_string().repeat(48),version:v.into()}}
    fn provider()->Provider{Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()}}
    fn one()->Result<Counts,String>{Ok(Counts{tcp_sessions:1,..Counts::default()})}
    fn open(peer:SocketAddr)->Open{serde_json::from_value(json!({"host":"127.0.0.1","port":peer.port(),"localAddress":"127.0.0.1"})).unwrap()}
    fn req(id:&str,w:&str)->Exchange{serde_json::from_value(json!({"sessionId":id,"base64":STANDARD.encode(format!("{w}\0").as_bytes()),"responseTerminator":"nul","readTimeoutMs":500,"maxBytes":64})).unwrap()}
    fn echo(s:&mut TcpStream,w:&str){let mut bytes=Vec::new();loop{let mut b=[0];s.read_exact(&mut b).unwrap();if b[0]==0{break;}bytes.push(b[0]);}assert_eq!(bytes,w.as_bytes());s.write_all(format!("{w}\0").as_bytes()).unwrap();}
    fn reply(v:serde_json::Value,w:&str){assert_eq!(STANDARD.decode(v["base64"].as_str().unwrap()).unwrap(),format!("{w}\0").as_bytes());}
    #[test]
    fn actual_connected_provider_allows_only_exact_existing_socket_and_both_acknowledgements(){
        let l=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();let peer=l.local_addr().unwrap();
        let worker=thread::spawn(move||{let (mut s,_)=l.accept().unwrap();s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();echo(&mut s,"before");echo(&mut s,"after");});
        let runtime=TcpRuntime::default();let requested=open(peer);let opened=runtime.open("desktop".into(),requested.clone(),Some(peer)).unwrap();let id=opened["sessionId"].as_str().unwrap().to_owned();
        reply(runtime.exchange("desktop",req(&id,"before")).unwrap(),"before");
        let old=owner('a',"1.0.0");let claim=runtime.claim_existing(old.clone(),&id,requested,opened).unwrap();let gate=Gate::default();
        let op=gate.admit(Operation::Smb).unwrap();assert_eq!(gate.reserve_connected(&old,&provider(),&runtime,&claim,one).unwrap(),ConnectedReservation::Deferred);drop(op);
        assert_eq!(gate.reserve_connected(&old,&provider(),&runtime,&claim,||Ok(Counts{tcp_sessions:1,mcp_servers:1,..Counts::default()})).unwrap(),ConnectedReservation::Deferred);
        let ConnectedReservation::Ready{witness,lease}=gate.reserve_connected(&old,&provider(),&runtime,&claim,one).unwrap()else{panic!("expected exact idle socket")};
        assert_eq!(witness.counts.tcp_sessions,1);assert_eq!(witness.allowed_session.as_ref().unwrap().session_id,id);
        assert!(gate.verify_connected(&witness,&runtime,&lease,one));assert!(!gate.verify_idle(&witness,one));
        assert!(gate.abort(&witness).is_err());assert!(gate.admit(Operation::Tcp).is_err());assert!(runtime.exchange("desktop",req(&id,"bad")).is_err());
        let next=owner('b',"1.1.0");let ticket="c".repeat(48);let nonce="d".repeat(48);
        runtime.arm_existing_navigation(&lease,next.clone(),&ticket,"checkpoint",&nonce).unwrap();
        let candidate=runtime.preserve_existing_on_navigation(&lease,&next,&ticket,&nonce).unwrap();
        assert!(gate.publish_successor(&witness,&next,one).is_err());
        let mut ack=ConnectedProviderAck{owner:next.clone(),provider:provider(),ticket:ticket.clone(),checkpoint_receipt:"checkpoint".into(),
            lease_id:witness.lease_id.clone(),connection_lease_id:lease.lease_id.clone(),session_id:id.clone(),token:"wrong".into()};
        assert!(gate.publish_connected(&witness,&runtime,&lease,&candidate,&ack,one).is_err());
        ack.token=candidate.token.clone();
        let published=gate.publish_connected(&witness,&runtime,&lease,&candidate,&ack,one).unwrap();
        assert_eq!(gate.publish_connected(&witness,&runtime,&lease,&candidate,&ack,one).unwrap(),published);
        assert_eq!(published.session_id,id);assert_eq!(gate.release_outcome(&witness),Release::Retired);
        reply(runtime.exchange("desktop",req(&id,"after")).unwrap(),"after");runtime.close("desktop",&id).unwrap();worker.join().unwrap();
    }
}
