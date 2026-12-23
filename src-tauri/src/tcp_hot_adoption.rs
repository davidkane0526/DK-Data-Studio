//! Native-owned TCP adoption experiment. This is compiled only into test/top-ci
//! builds and owns a separate TcpRuntime; ordinary desktop clients are unchanged.
//! No renderer supplies a scope string, handle grant or arbitrary endpoint.
use crate::{main_hot_transaction::MainOwner,tcp_routes::Open,tcp_runtime::{Exchange,TcpRuntime}};
use serde::Serialize;
use serde_json::Value;
use std::{net::SocketAddr,sync::Mutex};

#[derive(Clone,Debug,PartialEq,Eq,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Lease{pub ticket:String,pub owner:MainOwner,pub sessions:Vec<String>}
#[derive(Clone,Debug,PartialEq,Eq)]
pub enum Preparation{DeferredActive,Held(Lease)}
#[derive(Clone,Debug)]
enum Phase{Live,Held(Lease),Candidate{lease:Lease,owner:MainOwner},Rollback{lease:Lease,owner:MainOwner},Revoked}
struct Registry{current:MainOwner,phase:Phase,inflight:usize,last:Option<(Lease,MainOwner)>}
pub struct Gateway{io:TcpRuntime,scope:String,fixture:SocketAddr,registry:Mutex<Registry>}
struct Admission<'a>{registry:&'a Mutex<Registry>}
impl Drop for Admission<'_>{
 fn drop(&mut self){if let Ok(mut row)=self.registry.lock(){row.inflight=row.inflight.saturating_sub(1);}}
}
fn nonce()->Result<String,String>{
 let mut bytes=[0_u8;24];getrandom::fill(&mut bytes).map_err(|_|"TCP adoption token unavailable")?;
 Ok(bytes.iter().map(|b|format!("{b:02x}")).collect())
}
fn same_scope(a:&MainOwner,b:&MainOwner)->bool{
 a.plugin_id==b.plugin_id&&a.owner_id==b.owner_id&&a.project_id==b.project_id&&a.tab_id==b.tab_id&&a.activity_id==b.activity_id
}
fn valid(o:&MainOwner)->bool{
 crate::plugin_stage::wire_id(&o.plugin_id)&&semver::Version::parse(&o.version).is_ok()&&
 [&o.owner_id,&o.project_id,&o.tab_id,&o.activity_id,&o.session_id].iter().all(|s|!s.is_empty()&&s.len()<=128&&!s.chars().any(char::is_control))&&
 o.document_generation.len()==48&&o.document_generation.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))
}
fn distinct(a:&MainOwner,b:&MainOwner)->bool{a.document_generation!=b.document_generation&&a.session_id!=b.session_id}
impl Gateway{
 // The native host must derive owner from its own attested activity/project
 // registry. The caller cannot claim an ordinary shared desktop socket.
 pub fn new(owner:MainOwner,fixture:SocketAddr)->Result<Self,String>{
  if !valid(&owner)||!fixture.ip().is_loopback()||fixture.port()==0{return Err("Invalid isolated native TCP owner".into());}
  Ok(Self{io:TcpRuntime::default(),scope:format!("native-owner-{}",nonce()?),fixture,
   registry:Mutex::new(Registry{current:owner,phase:Phase::Live,inflight:0,last:None})})
 }
 fn admission(&self,owner:&MainOwner)->Result<Admission<'_>,String>{
  let mut row=self.registry.lock().map_err(|_|"TCP owner registry unavailable")?;
  if &row.current!=owner||!matches!(row.phase,Phase::Live){return Err("Native TCP owner admission held or stale".into());}
  row.inflight=row.inflight.checked_add(1).ok_or("TCP admission overflow")?;
  Ok(Admission{registry:&self.registry})
 }
 pub fn open(&self,owner:&MainOwner,input:Open)->Result<Value,String>{
  let _admission=self.admission(owner)?;self.io.open(self.scope.clone(),input,Some(self.fixture))
 }
 pub fn exchange(&self,owner:&MainOwner,input:Exchange)->Result<Value,String>{
  let _admission=self.admission(owner)?;self.io.exchange(&self.scope,input)
 }
 pub fn close(&self,owner:&MainOwner,id:&str)->Result<bool,String>{
  let _admission=self.admission(owner)?;self.io.close(&self.scope,id)
 }
 fn ids(&self)->Result<Vec<String>,String>{self.io.owner_session_ids(&self.scope)}
 // This one mutex closes admission before checking in-flight work. A deferred
 // prepare never terminates any socket or measurement. No gap between check
 // and hold exists: every open/exchange/close obtains this same admission guard.
 pub fn prepare(&self,owner:&MainOwner)->Result<Preparation,String>{
  let mut row=self.registry.lock().map_err(|_|"TCP owner registry unavailable")?;
  if &row.current!=owner||!matches!(row.phase,Phase::Live){return Err("Native TCP prepare scope stale".into());}
  if row.inflight!=0{return Ok(Preparation::DeferredActive);}
  let lease=Lease{ticket:nonce()?,owner:owner.clone(),sessions:self.ids()?};
  row.last=None;row.phase=Phase::Held(lease.clone());Ok(Preparation::Held(lease))
 }
 pub fn verify_reserved(&self,lease:&Lease)->bool{
  let Ok(row)=self.registry.lock()else{return false};
  matches!(&row.phase,Phase::Held(held)|Phase::Candidate{lease:held,..}|Phase::Rollback{lease:held,..} if held==lease)&&
    row.current==lease.owner&&row.inflight==0&&self.ids().is_ok_and(|ids|ids==lease.sessions)
 }
 pub fn abort_before_navigation(&self,lease:&Lease)->Result<(),String>{
  let mut row=self.registry.lock().map_err(|_|"TCP owner registry unavailable")?;
  if !matches!(&row.phase,Phase::Held(held) if held==lease)||row.current!=lease.owner||row.inflight!=0||self.ids()?!=lease.sessions{return Err("TCP lease stale before navigation".into());}
  row.phase=Phase::Live;Ok(())
 }
 // An exact authorized native navigation retains the socket object, not its
 // capability in the successor. Ordinary navigation must use revoke().
 pub fn observe_candidate_navigation(&self,lease:&Lease,next:MainOwner)->Result<(),String>{
  let mut row=self.registry.lock().map_err(|_|"TCP owner registry unavailable")?;
  if !matches!(&row.phase,Phase::Held(held) if held==lease)||row.current!=lease.owner||row.inflight!=0||self.ids()?!=lease.sessions||
    !valid(&next)||!same_scope(&lease.owner,&next)||!distinct(&lease.owner,&next)||
    !semver::Version::parse(&next.version).ok().zip(semver::Version::parse(&lease.owner.version).ok()).is_some_and(|(n,o)|n.cmp_precedence(&o).is_gt()){
     return Err("TCP adoption generation stale".into());
  }
  row.phase=Phase::Candidate{lease:lease.clone(),owner:next};Ok(())
 }
 pub fn observe_rollback_navigation(&self,lease:&Lease,failed:&MainOwner,restored:MainOwner)->Result<(),String>{
  let mut row=self.registry.lock().map_err(|_|"TCP owner registry unavailable")?;
  if !matches!(&row.phase,Phase::Candidate{lease:held,owner} if held==lease&&owner==failed)||row.current!=lease.owner||row.inflight!=0||self.ids()?!=lease.sessions||
    !valid(&restored)||!same_scope(&lease.owner,&restored)||restored.version!=lease.owner.version||!distinct(&lease.owner,&restored)||!distinct(failed,&restored){
      return Err("TCP rollback generation stale".into());
  }
  row.phase=Phase::Rollback{lease:lease.clone(),owner:restored};Ok(())
 }
 // Called by the native selector/publication broker ONLY after an exact Core
 // Ready/commit/publication ACK. The receipt is a witness, never a renderer-
 // provided session ID list. Even after ACK the actual socket identity is
 // checked again. Wrong scope, old doc or wrong ticket leaves both denied.
 pub fn publish_ack(&self,lease:&Lease,owner:&MainOwner,acknowledged_sessions:&[String])->Result<(),String>{
  let mut row=self.registry.lock().map_err(|_|"TCP owner registry unavailable")?;
  if matches!(row.phase,Phase::Live)&&&row.current==owner&&acknowledged_sessions==lease.sessions.as_slice()&&row.last.as_ref().is_some_and(|(held,published)|held==lease&&published==owner){return Ok(());}
  if !matches!(&row.phase,Phase::Candidate{lease:held,owner:expected}|Phase::Rollback{lease:held,owner:expected} if held==lease&&expected==owner)||
    row.current!=lease.owner||row.inflight!=0||acknowledged_sessions!=lease.sessions.as_slice()||self.ids()?!=lease.sessions{
      return Err("TCP adoption publication ACK stale".into());
  }
  row.current=owner.clone();row.last=Some((lease.clone(),owner.clone()));row.phase=Phase::Live;Ok(())
 }
 // Existing ordinary document teardown is not changed. This explicit revoke
 // retires all experimental handles (even held ones), never grants successor.
 pub fn revoke(&self){
  match self.registry.lock(){Ok(mut row)=>{row.phase=Phase::Revoked;row.last=None;self.io.close_all();},Err(_)=>self.io.close_all()}
 }
}
#[cfg(test)]
mod tests{
 use super::*;
 use std::{net::{TcpListener,Ipv4Addr},sync::{Arc,mpsc},thread,io::{Read,Write},time::Duration};
 use serde_json::json;
 use base64::{engine::general_purpose::STANDARD,Engine};
 fn owner(g:char,version:&str)->MainOwner{
  MainOwner{plugin_id:"org.dkds.fixture.tcpowner".into(),owner_id:"main-workspace".into(),project_id:"project".into(),tab_id:"tab".into(),
   activity_id:"activity".into(),session_id:format!("session-{g}"),document_generation:g.to_string().repeat(48),version:version.into()}
 }
 fn open(peer:SocketAddr)->Open{serde_json::from_value(json!({"host":peer.ip().to_string(),"port":peer.port(),"localAddress":"127.0.0.1","connectTimeoutMs":1000})).unwrap()}
 fn exchange(id:&str,input:&str)->Exchange{serde_json::from_value(json!({"sessionId":id,"base64":STANDARD.encode(format!("{input}\0")),
  "responseTerminator":"nul","readTimeoutMs":5000,"idleTimeoutMs":20,"maxBytes":128})).unwrap()}
 fn assert_reply(reply:Value,msg:&str){assert_eq!(STANDARD.decode(reply["base64"].as_str().unwrap()).unwrap(),format!("{msg}\0").as_bytes());}
 fn one_socket()->(SocketAddr,thread::JoinHandle<Vec<String>>){
  let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();let peer=listener.local_addr().unwrap();
  let t=thread::spawn(move||{
   let (mut stream,_)=listener.accept().unwrap();stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();let mut messages=Vec::new();
   loop{let mut bytes=Vec::new();loop{let mut b=[0u8;1];match stream.read(&mut b){Ok(1) if b[0]==0=>break,Ok(1)=>bytes.push(b[0]),_=>return messages,}}
    let text=String::from_utf8(bytes).unwrap();messages.push(text.clone());stream.write_all(format!("{text}\0").as_bytes()).unwrap();
   }
  });(peer,t)
 }
 fn held(g:&Gateway,o:&MainOwner)->Lease{match g.prepare(o).unwrap(){Preparation::Held(l)=>l,_=>panic!("unexpected busy")}}
 #[test]
 fn exact_idle_socket_is_preserved_and_both_generations_denied_until_ack(){
  let (peer,t)=one_socket();let old=owner('a',"1.0.0");let new=owner('b',"1.1.0");let g=Gateway::new(old.clone(),peer).unwrap();
  let id=g.open(&old,open(peer)).unwrap()["sessionId"].as_str().unwrap().to_owned();
  assert_reply(g.exchange(&old,exchange(&id,"old")).unwrap(),"old");
  let lease=held(&g,&old);assert_eq!(lease.sessions,vec![id.clone()]);
  assert!(g.open(&old,open(peer)).is_err());assert!(g.exchange(&old,exchange(&id,"forbidden")).is_err());assert!(g.close(&old,&id).is_err());
  let mut wrong=new.clone();wrong.tab_id="other".into();assert!(g.observe_candidate_navigation(&lease,wrong).is_err());
  g.observe_candidate_navigation(&lease,new.clone()).unwrap();assert!(g.exchange(&new,exchange(&id,"early")).is_err());
  assert!(g.publish_ack(&lease,&new,&[]).is_err());assert!(g.publish_ack(&lease,&old,&lease.sessions).is_err());
  g.publish_ack(&lease,&new,&lease.sessions).unwrap();
  g.publish_ack(&lease,&new,&lease.sessions).unwrap(); // exact lost-ACK retry, no new acquisition
  assert!(g.exchange(&old,exchange(&id,"retired")).is_err());
  assert_reply(g.exchange(&new,exchange(&id,"new")).unwrap(),"new");assert!(g.close(&new,&id).unwrap());
  assert_eq!(t.join().unwrap(),vec!["old","new"]);
 }
 #[test]
 fn active_exchange_defers_without_stop_and_later_idle_lease_can_release(){
  let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();let peer=listener.local_addr().unwrap();
  let (started_tx,started_rx)=mpsc::channel();let (reply_tx,reply_rx)=mpsc::channel();
  let server=thread::spawn(move||{let (mut io,_)=listener.accept().unwrap();let mut data=[0u8;5];io.read_exact(&mut data).unwrap();assert_eq!(&data,b"wait\0");started_tx.send(()).unwrap();reply_rx.recv_timeout(Duration::from_secs(5)).unwrap();io.write_all(b"done\0").unwrap();});
  let old=owner('a',"1.0.0");let gateway=Arc::new(Gateway::new(old.clone(),peer).unwrap());let id=gateway.open(&old,open(peer)).unwrap()["sessionId"].as_str().unwrap().to_owned();
  let g=gateway.clone();let o=old.clone();let handle=id.clone();let worker=thread::spawn(move||g.exchange(&o,exchange(&handle,"wait")));
  started_rx.recv_timeout(Duration::from_secs(3)).unwrap();
  assert_eq!(gateway.prepare(&old).unwrap(),Preparation::DeferredActive);
  reply_tx.send(()).unwrap();assert_reply(worker.join().unwrap().unwrap(),"done");
  let lease=held(&gateway,&old);gateway.abort_before_navigation(&lease).unwrap();
  assert!(gateway.close(&old,&id).unwrap());server.join().unwrap();
 }
 #[test]
 fn exact_rollback_reuses_held_socket_only_after_fresh_old_version_ack(){
  let (peer,t)=one_socket();let old=owner('a',"1.0.0");let failed=owner('b',"1.1.0");let restored=owner('c',"1.0.0");let g=Gateway::new(old.clone(),peer).unwrap();
  let id=g.open(&old,open(peer)).unwrap()["sessionId"].as_str().unwrap().to_owned();let lease=held(&g,&old);
  g.observe_candidate_navigation(&lease,failed.clone()).unwrap();
  assert!(g.exchange(&failed,exchange(&id,"never")).is_err());assert!(g.observe_rollback_navigation(&lease,&failed,old.clone()).is_err());
  g.observe_rollback_navigation(&lease,&failed,restored.clone()).unwrap();
  assert!(g.exchange(&restored,exchange(&id,"early")).is_err());assert!(g.publish_ack(&lease,&failed,&lease.sessions).is_err());
  g.publish_ack(&lease,&restored,&lease.sessions).unwrap();assert_reply(g.exchange(&restored,exchange(&id,"rollback")).unwrap(),"rollback");
  assert!(g.close(&restored,&id).unwrap());assert_eq!(t.join().unwrap(),vec!["rollback"]);
 }
 #[test]
 fn ordinary_navigation_revoke_cannot_be_mistaken_for_adoption(){
  let (peer,t)=one_socket();let old=owner('a',"1.0.0");let g=Gateway::new(old.clone(),peer).unwrap();
  let id=g.open(&old,open(peer)).unwrap()["sessionId"].as_str().unwrap().to_owned();let lease=held(&g,&old);
  g.revoke();assert!(g.observe_candidate_navigation(&lease,owner('b',"1.1.0")).is_err());assert!(g.close(&old,&id).is_err());
  assert_eq!(t.join().unwrap().len(),0);
 }
}
