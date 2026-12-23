// Native existing-runtime adoption: this reserves the actual socket already
// held by TcpRuntime, not a recreated or parallel test gateway. Test/top-ci
// only until native owner/interactive claim IPC and page-load callbacks are
// bound. No renderer command is declared here.
use crate::main_hot_transaction::MainOwner;
#[derive(Clone,Debug,PartialEq)]
pub(crate) struct ExistingClaim{
    pub owner:MainOwner,pub session_id:String,pub token:String,pub requested:Open,pub opened:Value,epoch:u64,
}
#[derive(Clone,Debug,PartialEq)]
pub(crate) struct ExistingLease{pub claim:ExistingClaim,pub lease_id:String}
#[derive(Clone,Debug,PartialEq)]
pub(crate) struct ExistingAdoption{
    pub previous_owner:MainOwner,pub owner:MainOwner,pub session_id:String,pub token:String,pub lease_id:String,
    pub ticket:String,pub checkpoint_receipt:String,pub rollback_of_ticket:Option<String>,epoch:u64,
}
#[derive(Clone)]
struct ArmedExisting{ticket:String,checkpoint_receipt:String,nonce:String,owner:MainOwner}
#[derive(Default)]
struct ExistingHotState{
    claim:Option<ExistingClaim>,lease:Option<ExistingLease>,armed:Option<ArmedExisting>,candidate:Option<ExistingAdoption>,last_publication:Option<(ExistingAdoption,ExistingClaim)>,
}
#[derive(Debug,PartialEq)]
pub(crate) enum ExistingReservation{Deferred,Ready(ExistingLease)}
fn existing_owner_valid(o:&MainOwner)->bool{
    o.plugin_id=="com.dkts.keithley-4200"&&o.activity_id=="dkts-keithley-4200"&&semver::Version::parse(&o.version).is_ok()&&
    o.document_generation.len()==48&&o.document_generation.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))&&
    [&o.owner_id,&o.project_id,&o.tab_id,&o.session_id].iter().all(|v|!v.is_empty()&&v.len()<=128&&!v.chars().any(char::is_control))
}
fn existing_related(old:&MainOwner,new:&MainOwner)->bool{
    existing_owner_valid(new)&&new.plugin_id==old.plugin_id&&new.activity_id==old.activity_id&&new.owner_id==old.owner_id&&
    new.project_id==old.project_id&&new.tab_id==old.tab_id&&new.session_id!=old.session_id&&new.document_generation!=old.document_generation
}
fn existing_ticket(value:&str)->bool{value.len()==48&&value.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
fn existing_receipt(value:&str)->bool{!value.is_empty()&&value.len()<=128&&!value.chars().any(char::is_control)}
impl TcpRuntime{
    fn admit_existing_operation(&self)->Result<std::sync::RwLockReadGuard<'_,ExistingHotState>,String>{
        let state=self.3.try_read().map_err(|_|"Native TCP authority changing")?;
        if state.lease.as_ref().is_some_and(|lease|lease.claim.epoch!=self.2.load(Ordering::Acquire)){
            // Ordinary close_all revocation wins even if its try_write raced
            // a reservation. Never let stale reservation block new ordinary
            // document sessions, and never treat it as successful adoption.
            drop(state);
            let mut write=self.3.try_write().map_err(|_|"Native TCP authority changing")?;
            if write.lease.as_ref().is_some_and(|lease|lease.claim.epoch!=self.2.load(Ordering::Acquire)){*write=ExistingHotState::default();}
            drop(write);
            let state=self.3.try_read().map_err(|_|"Native TCP authority changing")?;
            if state.lease.is_some(){return Err("Native TCP session reserved for idle plugin handoff".into());}
            return Ok(state);
        }
        if state.lease.is_some(){return Err("Native TCP session reserved for idle plugin handoff".into());}
        Ok(state)
    }
    fn exact_existing(&self,claim:&ExistingClaim,exclusive:bool)->Result<bool,String>{
        if claim.epoch!=self.2.load(Ordering::Acquire){return Ok(false);}
        let rows=self.0.try_lock().map_err(|_|"Native TCP registry busy")?;
        if exclusive&&rows.len()!=1{return Ok(false);}
        let Some(row)=rows.get(&claim.session_id)else{return Ok(false)};
        if row.scope!="desktop"||row.closed.load(Ordering::Acquire)||row.requested!=claim.requested||row.opened!=claim.opened{
            return Ok(false);
        }
        let io=row.io.try_lock().map_err(|_|"Native TCP exchange active")?;
        Ok(io.local_addr().is_ok_and(|a|claim.opened["localAddress"].as_str()==Some(a.ip().to_string().as_str())&&a.port()==claim.opened["localPort"].as_u64().unwrap_or(0) as u16)&&
          io.peer_addr().is_ok_and(|a|claim.opened["remoteAddress"].as_str()==Some(a.ip().to_string().as_str())&&a.port()==claim.opened["remotePort"].as_u64().unwrap_or(0) as u16))
    }
    /// Caller must be the independently authenticated actual native DKTS
    /// interactive provider claim. It is not sufficient to possess a session
    /// ID or a public settings object. No claim IPC is enabled by this module.
    pub(crate) fn claim_existing(&self,owner:MainOwner,id:&str,requested:Open,opened:Value)->Result<ExistingClaim,String>{
        if !existing_owner_valid(&owner)||opened["sessionId"].as_str()!=Some(id){return Err("Native interactive TCP claim scope invalid".into());}
        let mut state=self.3.try_write().map_err(|_|"Native TCP operation active")?;
        if state.lease.is_some(){return Err("Native TCP already reserved".into());}
        if let Some(old)=state.claim.as_ref(){
            if self.exact_existing(old,false)?{
                if old.owner==owner&&old.session_id==id&&old.requested==requested&&old.opened==opened{return Ok(old.clone());}
                return Err("A different native interactive TCP claim remains current".into());
            }
        }
        let claim=ExistingClaim{owner,session_id:id.into(),token:random_session_id()?,requested,opened,epoch:self.2.load(Ordering::Acquire)};
        if !self.exact_existing(&claim,false)?{return Err("Native interactive TCP claim does not match actual live socket".into());}
        state.claim=Some(claim.clone());state.armed=None;state.candidate=None;state.last_publication=None;Ok(claim)
    }
    /// Native-private adapter for the ordinary interactive provider's actual
    /// claimed session. The caller must already hold an authenticated local
    /// DKTS preflight gate (not merely a renderer-supplied session ID).
    /// All route/setting fields are verified against this actual runtime row.
    pub(crate) fn claim_existing_provider(&self,owner:MainOwner,session:&Value)->Result<ExistingClaim,String>{
        let id=session["sessionId"].as_str().ok_or("Native interactive session identity absent")?.to_owned();
        if session["owner"].as_str()!=Some(owner.plugin_id.as_str())||!existing_owner_valid(&owner){return Err("Native interactive provider owner refused".into());}
        let allowed=["owner","settings","sessionId","localAddress","localPort","remoteAddress","remotePort","interfaceName","networkMode","routeStrategy"];
        let mut fields=session.as_object().filter(|m|m.len()==allowed.len()&&m.keys().all(|k|allowed.contains(&k.as_str()))).cloned().ok_or("Native interactive provider session shape differs")?;
        let requested:Open=serde_json::from_value(fields.remove("settings").ok_or("Native interactive settings absent")?).map_err(|_|"Native interactive settings shape differs")?;
        fields.remove("owner");let opened=Value::Object(fields);
        self.claim_existing(owner,&id,requested,opened)
    }
    /// Returns Deferred without interrupt/close if any native socket open,
    /// exchange, close or other session is active. The write admission
    /// mutex establishes atomicity with all ordinary runtime operations.
    pub(crate) fn reserve_existing(&self,claim:&ExistingClaim)->Result<ExistingReservation,String>{
        let mut state=match self.3.try_write(){Ok(s)=>s,Err(std::sync::TryLockError::WouldBlock)=>return Ok(ExistingReservation::Deferred),Err(_)=>return Err("Native TCP adoption state unavailable".into())};
        if state.lease.is_some()||state.claim.as_ref()!=Some(claim){return Err("Native interactive claim stale".into());}
        match self.exact_existing(claim,true){Ok(true)=>(),Ok(false)|Err(_)=>return Ok(ExistingReservation::Deferred)}
        let lease=ExistingLease{claim:claim.clone(),lease_id:random_session_id()?};
        state.lease=Some(lease.clone());state.armed=None;state.candidate=None;state.last_publication=None;Ok(ExistingReservation::Ready(lease))
    }
    pub(crate) fn verify_existing_lease(&self,lease:&ExistingLease)->bool{
        self.3.try_read().is_ok_and(|s|s.lease.as_ref()==Some(lease)&&self.exact_existing(&lease.claim,true).unwrap_or(false))
    }
    pub(crate) fn arm_existing_navigation(&self,lease:&ExistingLease,owner:MainOwner,ticket:&str,checkpoint_receipt:&str,nonce:&str)->Result<(),String>{
        let mut s=self.3.try_write().map_err(|_|"Native TCP adoption state unavailable")?;
        if s.lease.as_ref()!=Some(lease)||s.armed.is_some()||s.candidate.is_some()||
            !existing_related(&lease.claim.owner,&owner)||owner.version==lease.claim.owner.version||
            !existing_ticket(ticket)||!existing_ticket(nonce)||!existing_receipt(checkpoint_receipt)||!self.exact_existing(&lease.claim,true)?{
            return Err("Native TCP navigation lease stale".into());
        }
        s.armed=Some(ArmedExisting{ticket:ticket.into(),checkpoint_receipt:checkpoint_receipt.into(),nonce:nonce.into(),owner});Ok(())
    }
    /// Native PageLoad observer only. Existing close_all remains the DEFAULT
    /// for every other navigation. This narrowly authorizes retaining exactly
    /// one actual runtime session; ordinary operations remain inhibited.
    pub(crate) fn preserve_existing_on_navigation(&self,lease:&ExistingLease,owner:&MainOwner,ticket:&str,nonce:&str)->Result<ExistingAdoption,String>{
        let mut s=self.3.try_write().map_err(|_|"Native TCP adoption state unavailable")?;
        let armed=s.armed.as_ref().ok_or("Native TCP navigation not armed")?;
        if s.lease.as_ref()!=Some(lease)||&armed.owner!=owner||armed.ticket!=ticket||armed.nonce!=nonce||
            !self.exact_existing(&lease.claim,true)?{return Err("Native TCP navigation scope stale".into());}
        let candidate=ExistingAdoption{previous_owner:lease.claim.owner.clone(),owner:owner.clone(),session_id:lease.claim.session_id.clone(),token:random_session_id()?,
            lease_id:lease.lease_id.clone(),ticket:ticket.into(),checkpoint_receipt:armed.checkpoint_receipt.clone(),rollback_of_ticket:None,epoch:lease.claim.epoch};
        s.armed=None;s.candidate=Some(candidate.clone());Ok(candidate)
    }
    pub(crate) fn rollback_existing(&self,failed:&ExistingAdoption,restored:MainOwner,ticket:&str)->Result<ExistingAdoption,String>{
        let mut s=self.3.try_write().map_err(|_|"Native TCP adoption state unavailable")?;
        let lease=s.lease.as_ref().ok_or("Native TCP source lease absent")?;
        if s.candidate.as_ref()!=Some(failed)||!existing_related(&lease.claim.owner,&restored)||restored.version!=lease.claim.owner.version||
            restored.session_id==failed.owner.session_id||restored.document_generation==failed.owner.document_generation||!existing_ticket(ticket)||ticket==failed.ticket||
            !self.exact_existing(&lease.claim,true)?{return Err("Native TCP rollback scope stale".into());}
        let candidate=ExistingAdoption{previous_owner:lease.claim.owner.clone(),owner:restored,session_id:lease.claim.session_id.clone(),token:random_session_id()?,
            lease_id:lease.lease_id.clone(),ticket:ticket.into(),checkpoint_receipt:failed.checkpoint_receipt.clone(),rollback_of_ticket:Some(failed.ticket.clone()),epoch:lease.claim.epoch};
        s.candidate=Some(candidate.clone());Ok(candidate)
    }
    pub(crate) fn verify_existing_candidate(&self,receipt:&ExistingAdoption)->bool{
        self.3.try_read().is_ok_and(|s|s.candidate.as_ref()==Some(receipt)&&s.lease.as_ref().is_some_and(|l|self.exact_existing(&l.claim,true).unwrap_or(false)))
    }
    /// Only after exact final native owner and provider publication ACK. The
    /// socket remains the same original Arc<TcpStream> and session id. A new
    /// native claim token is mandatory for subsequent updates.
    pub(crate) fn publish_existing(&self,receipt:&ExistingAdoption)->Result<ExistingClaim,String>{
        let mut s=self.3.try_write().map_err(|_|"Native TCP adoption state unavailable")?;
        if s.lease.is_none(){
            if let Some((previous,claim))=s.last_publication.as_ref(){
                if previous==receipt&&s.claim.as_ref()==Some(claim)&&self.exact_existing(claim,true)?{return Ok(claim.clone());}
            }
            return Err("Native TCP final publication scope stale".into());
        }
        let lease=s.lease.as_ref().ok_or("Native TCP source lease absent")?;
        if s.candidate.as_ref()!=Some(receipt)||!self.exact_existing(&lease.claim,true)?{return Err("Native TCP final publication scope stale".into());}
        let mut claim=lease.claim.clone();claim.owner=receipt.owner.clone();claim.token=receipt.token.clone();
        s.claim=Some(claim.clone());s.lease=None;s.armed=None;s.candidate=None;s.last_publication=Some((receipt.clone(),claim.clone()));Ok(claim)
    }
    pub(crate) fn abort_existing(&self,lease:&ExistingLease)->Result<(),String>{
        let mut s=self.3.try_write().map_err(|_|"Native TCP adoption state unavailable")?;
        if s.lease.is_none()&&s.claim.as_ref()==Some(&lease.claim)&&self.exact_existing(&lease.claim,true)?{return Ok(());}
        if s.lease.as_ref()!=Some(lease)||s.candidate.is_some()||!self.exact_existing(&lease.claim,true)?{
            return Err("Native TCP source no longer owns untransferred session".into());
        }
        s.lease=None;s.armed=None;Ok(())
    }
}

#[cfg(test)]
mod existing_tests{
 use super::*;use std::{net::{Ipv4Addr,TcpListener},thread,sync::mpsc};
 fn owner(g:char,v:&str)->MainOwner{MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main".into(),project_id:"p".into(),tab_id:"t".into(),activity_id:"dkts-keithley-4200".into(),session_id:g.to_string(),document_generation:g.to_string().repeat(48),version:v.into()}}
 fn open(peer:SocketAddr)->Open{serde_json::from_value(json!({"host":"127.0.0.1","port":peer.port(),"localAddress":"127.0.0.1","connectTimeoutMs":500})).unwrap()}
 fn req(id:&str,word:&str)->Exchange{serde_json::from_value(json!({"sessionId":id,"base64":STANDARD.encode(format!("{word}\0").as_bytes()),"responseTerminator":"nul","readTimeoutMs":1000,"maxBytes":64})).unwrap()}
 fn receive(s:&mut TcpStream)->String{let mut v=Vec::new();loop{let mut b=[0];s.read_exact(&mut b).unwrap();if b[0]==0{break;}v.push(b[0]);}String::from_utf8(v).unwrap()}
 fn echo(s:&mut TcpStream,expected:&str){assert_eq!(receive(s),expected);s.write_all(format!("{expected}\0").as_bytes()).unwrap();}
 fn same_reply(value:Value,word:&str){assert_eq!(STANDARD.decode(value["base64"].as_str().unwrap()).unwrap(),format!("{word}\0").as_bytes());}
 fn socket_runtime()->(TcpRuntime,ExistingClaim,thread::JoinHandle<()>){
   let l=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();let peer=l.local_addr().unwrap();
   let w=thread::spawn(move||{let (mut io,_)=l.accept().unwrap();io.set_read_timeout(Some(Duration::from_secs(3))).unwrap();echo(&mut io,"before");echo(&mut io,"after");});
   let runtime=TcpRuntime::default();let input=open(peer);let opened=runtime.open("desktop".into(),input.clone(),Some(peer)).unwrap();let id=opened["sessionId"].as_str().unwrap().to_owned();
   same_reply(runtime.exchange("desktop",req(&id,"before")).unwrap(),"before");
   let claim=runtime.claim_existing(owner('a',"1.0.0"),&id,input,opened).unwrap();(runtime,claim,w)
 }
 #[test]
 fn existing_desktop_tcp_socket_remains_same_handle_across_exact_native_handoff(){
   let (runtime,claim,w)=socket_runtime();
   let ExistingReservation::Ready(lease)=runtime.reserve_existing(&claim).unwrap()else{panic!()};
   assert!(runtime.verify_existing_lease(&lease));
   assert!(runtime.exchange("desktop",req(&claim.session_id,"bad")).is_err());
   assert!(runtime.close("desktop",&claim.session_id).is_err());
   let next=owner('b',"1.1.0");let ticket="c".repeat(48);let nonce="d".repeat(48);
   runtime.arm_existing_navigation(&lease,next.clone(),&ticket,"checkpoint",&nonce).unwrap();
   assert!(runtime.preserve_existing_on_navigation(&lease,&next,&ticket,&"e".repeat(48)).is_err());
   let candidate=runtime.preserve_existing_on_navigation(&lease,&next,&ticket,&nonce).unwrap();
   assert!(runtime.verify_existing_candidate(&candidate));assert_ne!(candidate.token,claim.token);
   assert!(runtime.exchange("desktop",req(&claim.session_id,"bad")).is_err());
   let mut wrong=candidate.clone();wrong.checkpoint_receipt="wrong".into();assert!(runtime.publish_existing(&wrong).is_err());
   let new=runtime.publish_existing(&candidate).unwrap();assert_eq!(runtime.publish_existing(&candidate).unwrap(),new);assert_eq!(new.session_id,claim.session_id);assert_eq!(new.opened,claim.opened);
   assert!(runtime.reserve_existing(&claim).is_err());
   same_reply(runtime.exchange("desktop",req(&new.session_id,"after")).unwrap(),"after");
   assert!(runtime.close("desktop",&new.session_id).unwrap());w.join().unwrap();
 }
 #[test]
 fn existing_socket_rollback_uses_fresh_old_version_without_reopen(){
   let (runtime,claim,w)=socket_runtime();let ExistingReservation::Ready(lease)=runtime.reserve_existing(&claim).unwrap()else{panic!()};
   let next=owner('b',"1.1.0");let ticket="c".repeat(48);let nonce="d".repeat(48);
   runtime.arm_existing_navigation(&lease,next.clone(),&ticket,"checkpoint",&nonce).unwrap();
   let failed=runtime.preserve_existing_on_navigation(&lease,&next,&ticket,&nonce).unwrap();
   let restored=owner('e',"1.0.0");let rollback=runtime.rollback_existing(&failed,restored.clone(),&"f".repeat(48)).unwrap();
   assert_ne!(rollback.token,failed.token);assert!(runtime.publish_existing(&failed).is_err());
   let new=runtime.publish_existing(&rollback).unwrap();assert_eq!(new.owner,restored);
   same_reply(runtime.exchange("desktop",req(&new.session_id,"after")).unwrap(),"after");runtime.close("desktop",&new.session_id).unwrap();w.join().unwrap();
 }
 #[test]
 fn active_existing_socket_exchange_defers_without_stop_and_ordinary_navigation_revokes(){
   let l=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();let peer=l.local_addr().unwrap();
   let (sent,got)=mpsc::channel();let (release,wait)=mpsc::channel();
   let w=thread::spawn(move||{let (mut io,_)=l.accept().unwrap();assert_eq!(receive(&mut io),"busy");sent.send(()).unwrap();wait.recv().unwrap();io.write_all(b"busy\0").unwrap();let mut b=[0];io.set_read_timeout(Some(Duration::from_secs(3))).unwrap();assert_eq!(io.read(&mut b).unwrap(),0);});
   let runtime=Arc::new(TcpRuntime::default());let input=open(peer);let opened=runtime.open("desktop".into(),input.clone(),Some(peer)).unwrap();let id=opened["sessionId"].as_str().unwrap().to_owned();
   let claim=runtime.claim_existing(owner('a',"1.0.0"),&id,input,opened).unwrap();let active=runtime.clone();let s=id.clone();
   let current=thread::spawn(move||active.exchange("desktop",req(&s,"busy")));got.recv().unwrap();
   assert_eq!(runtime.reserve_existing(&claim).unwrap(),ExistingReservation::Deferred);release.send(()).unwrap();same_reply(current.join().unwrap().unwrap(),"busy");
   let ExistingReservation::Ready(lease)=runtime.reserve_existing(&claim).unwrap()else{panic!()};
   runtime.abort_existing(&lease).unwrap();
   let ExistingReservation::Ready(lease)=runtime.reserve_existing(&claim).unwrap()else{panic!()};
   runtime.close_all();assert!(!runtime.verify_existing_lease(&lease));assert!(runtime.abort_existing(&lease).is_err());
   assert!(runtime.exchange("desktop",req(&id,"bad")).is_err());w.join().unwrap();
 }
 #[test]
 fn actual_provider_claim_requires_exact_native_route_requested_settings_and_target_owner(){
   let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();let peer=listener.local_addr().unwrap();
   let worker=thread::spawn(move||{let(mut socket,_)=listener.accept().unwrap();echo(&mut socket,"before");echo(&mut socket,"after");});
   let runtime=TcpRuntime::default();let requested=open(peer);let opened=runtime.open("desktop".into(),requested,Some(peer)).unwrap();
   let id=opened["sessionId"].as_str().unwrap().to_owned();same_reply(runtime.exchange("desktop",req(&id,"before")).unwrap(),"before");
   let mut provider=opened.clone();provider["owner"]=json!("com.dkts.keithley-4200");provider["settings"]=json!({"host":"127.0.0.1","port":peer.port(),"localAddress":"127.0.0.1","connectTimeoutMs":500});
   let old=owner('a',"1.0.0");let mut bad=provider.clone();bad["owner"]=json!("other");assert!(runtime.claim_existing_provider(old.clone(),&bad).is_err());
   bad=provider.clone();bad["remotePort"]=json!(peer.port().saturating_sub(1));assert!(runtime.claim_existing_provider(old.clone(),&bad).is_err());
   bad=provider.clone();bad["settings"]["connectTimeoutMs"]=json!(501);assert!(runtime.claim_existing_provider(old.clone(),&bad).is_err());
   bad=provider.clone();bad["extra"]=json!("no");assert!(runtime.claim_existing_provider(old.clone(),&bad).is_err());
   let claim=runtime.claim_existing_provider(old,&provider).unwrap();
   assert_eq!(claim.session_id,id);assert_eq!(claim.opened,opened);
   same_reply(runtime.exchange("desktop",req(&id,"after")).unwrap(),"after");runtime.close("desktop",&id).unwrap();worker.join().unwrap();
 }

}
