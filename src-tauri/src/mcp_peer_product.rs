//! Explicit paired LAN settings. No auto-start, generic MCP, or hardware.
use super::*;
use super::direct_tls::endpoint::{EnablePlan,Endpoint,Scope as NetScope,StatusCache,query_on_scope};
use crate::mcp_peer_ipc::Request;
use serde_json::{json,Value};use sha2::{Digest,Sha256};
use std::{fs::{self,File,OpenOptions},net::{Ipv4Addr,SocketAddrV4},os::windows::fs::OpenOptionsExt,path::{Path,PathBuf},sync::{Arc,Mutex},time::Duration};
use tauri::{AppHandle,Manager,WebviewWindow};use tauri_plugin_dialog::{DialogExt,MessageDialogButtons};use tokio::{sync::watch,task::JoinHandle};use webview2_com::{CoTaskMemPWSTR,ExecuteScriptCompletedHandler};
use windows::core::PWSTR;
const SCRIPT:&str=r#"(()=>{if(window.top!==window||location.pathname!=='/src/index.html')return null;return window.__DKDSPairedStatusWitness?.()??null})()"#;
#[derive(serde::Deserialize)]#[serde(deny_unknown_fields)]struct RuntimeStatus{version:String,connected:bool}
fn deny()->String{"配对状态已变更或不可用。".into()}
fn lan_id(key:[u8;32])->Identity{Identity{stable_peer:format!("dkds-{}",hex(Sha256::digest(key).into())),user:1}}
fn parse_fp(s:&str)->Result<[u8;32],String>{if s.len()!=64||!s.bytes().all(|b|b.is_ascii_hexdigit()&&!b.is_ascii_uppercase()){return Err(deny());}let mut out=[0;32];for(i,x)in out.iter_mut().enumerate(){*x=u8::from_str_radix(&s[i*2..i*2+2],16).map_err(|_|deny())?;}Ok(out)}
fn selected(book:&Book,revision:u64,peer:&str,fp:&str)->Result<Identity,String>{if revision!=book.revision{return Err(deny());}let digest=parse_fp(fp)?;let c=&book.peers.iter().find(|r|r.card.stable_peer==peer).ok_or_else(deny)?.card;if c.fingerprint().map_err(|_|deny())?!=digest||lan_id(c.public_key).stable_peer!=c.stable_peer||c.user!=1{return Err(deny());}Ok(lan_id(c.public_key))}
fn address(s:&str)->Result<Ipv4Addr,String>{let a:Ipv4Addr=s.parse().map_err(|_|deny())?;if a.to_string()!=s{return Err(deny());}Ok(a)}
fn generation(app:&AppHandle,window:&WebviewWindow)->Result<u64,String>{crate::local_main(window)?;app.state::<crate::mcp_host::McpHost>().pairing_generation().ok_or_else(deny)}
async fn witness(app:&AppHandle,window:&WebviewWindow,owner:u64,expected:[u16;3])->Result<bool,String>{
 if generation(app,window)?!=owner{return Err(deny());}
 let expected_url=window.url().map_err(|_|deny())?.to_string();
 let expected_version=format!("{}.{}.{}",expected[0],expected[1],expected[2]);
 let(tx,rx)=tokio::sync::oneshot::channel();window.with_webview(move|platform|{
   let Ok(core)=(unsafe{platform.controller().CoreWebView2()})else{return};
   let mut raw=PWSTR::null();
   if unsafe{core.Source(&mut raw)}.is_err()||CoTaskMemPWSTR::from(raw).to_string()!=expected_url{return;}
   let done=ExecuteScriptCompletedHandler::create(Box::new(move|status,json|{
     let value=if status.is_ok()&&json.len()<=128{serde_json::from_str::<RuntimeStatus>(&json).ok().filter(|row|row.version==expected_version).map(|row|row.connected)}else{None};
     let _=tx.send(value);Ok(())
   }));let script=CoTaskMemPWSTR::from(SCRIPT);unsafe{let _=core.ExecuteScript(*script.as_ref().as_pcwstr(),&done);}
 }).map_err(|_|deny())?;
 let found=tokio::time::timeout(Duration::from_millis(900),rx).await.map_err(|_|deny())?.map_err(|_|deny())?.ok_or("请打开 4200A 测试页面，等待官方状态源就绪。")?;
 if generation(app,window)?!=owner{return Err(deny());}Ok(found)
}
async fn confirm(app:&AppHandle,window:&WebviewWindow,title:&str,message:String)->Result<bool,String>{if !window.is_focused().map_err(|_|deny())?{return Err(deny());}let(tx,rx)=tokio::sync::oneshot::channel();app.dialog().message(message).title(title).parent(window).buttons(MessageDialogButtons::OkCancel).show(move|yes|{let _=tx.send(yes);});rx.await.map_err(|_|deny())}
#[derive(Clone,PartialEq,Eq)]struct EnabledChoice{scope:NetScope,port:u16,peer:Identity,fingerprint:[u8;32],owner:u64}
struct Active{peer:Identity,choice:EnabledChoice,endpoint:Option<Endpoint>,cache:Arc<StatusCache>,poll:JoinHandle<()>}
impl Active{async fn stop(mut self){self.cache.invalidate();self.poll.abort();if let Some(e)=self.endpoint.take(){e.stop().await;}}}
impl Drop for Active{fn drop(&mut self){self.cache.invalidate();self.poll.abort();self.endpoint.take();}}
#[derive(Default)]struct State{store:Option<(PathBuf,File)>,active:Option<Active>,approval:Option<EnabledChoice>}
pub(crate) struct Host{state:Mutex<State>,serial:tokio::sync::Mutex<()>,epoch:watch::Sender<u64>}
impl Default for Host{fn default()->Self{let(epoch,_)=watch::channel(1);Self{state:Mutex::new(State::default()),serial:tokio::sync::Mutex::new(()),epoch}}}
impl Host{
 fn epoch(&self)->u64{*self.epoch.borrow()}
 fn check(&self,app:&AppHandle,window:&WebviewWindow,owner:u64,epoch:u64)->Result<(),String>{if self.epoch()!=epoch||generation(app,window)?!=owner{return Err(deny());}Ok(())}
 fn take_active(&self)->Option<Active>{self.epoch.send_modify(|x|*x=x.wrapping_add(1));self.state.lock().ok()?.active.take()}
 pub(crate) fn invalidate(&self){self.epoch.send_modify(|x|*x=x.wrapping_add(1));let active=self.state.lock().ok().and_then(|mut s|{s.approval.take();s.active.take()});drop(active);}
 fn root(app:&AppHandle)->Result<PathBuf,String>{Ok(app.path().app_local_data_dir().map_err(|_|deny())?.join("paired-peer"))}
 fn store(&self,root:&Path,create:bool)->Result<Option<Arc<DeviceKey>>,String>{
  let exists=match fs::symlink_metadata(root.join("mcp-device-key.dpapi")){Ok(m) if m.file_type().is_file()=>true,Ok(_)=>return Err(deny()),Err(e) if e.kind()==std::io::ErrorKind::NotFound=>false,Err(_)=>return Err(deny())};
  if !exists{match fs::symlink_metadata(root.join("mcp-peer-trust.dpapi")){Ok(_)=>return Err("设备密钥缺失，已有配对记录保持不变。请先恢复原密钥。".into()),Err(e)if e.kind()==std::io::ErrorKind::NotFound=>{},Err(_)=>return Err(deny())}if !create{return Ok(None);}}
  let mut s=self.state.lock().map_err(|_|deny())?;if let Some((p,_))=&s.store{if p!=root{return Err(deny());}}else{fs::create_dir_all(root).map_err(|_|deny())?;let file=OpenOptions::new().read(true).write(true).create(true).share_mode(0).open(root.join("peer-owner.lock")).map_err(|_|"另一软件实例正在使用配对设置。")?;s.store=Some((root.to_owned(),file));}
  Ok(Some(Arc::new(DeviceKey::load_or_create(root)?)))
 }
 fn rows(&self,app:&AppHandle)->Result<Value,String>{use network_interface::{Addr,NetworkInterface,NetworkInterfaceConfig};let root=Self::root(app)?;let key=self.store(&root,false)?;let mut interfaces=Vec::new();for row in NetworkInterface::show().unwrap_or_default().into_iter().take(64){for addr in row.addr.into_iter().take(16){let Addr::V4(a)=addr else{continue};if NetScope::select_lan(row.index,a.ip).is_ok(){let name:String=row.name.chars().filter(|c|!c.is_control()).take(96).collect();interfaces.push(json!({"index":row.index,"address":a.ip.to_string(),"name":name}));}}}let mut result=json!({"supported":true,"providerAvailable":crate::official_dkts_plugin::paired_status_version(app).is_some(),"interfaces":interfaces,"initialized":false,"peers":[],"revision":0,"running":false});if let Some(key)=key{let own=Card::own(lan_id(key.public_key()),&key).map_err(|_|deny())?;let book=dpapi::load(&root,key.public_key())?;let mut peers=Vec::new();for r in &book.peers{peers.push(json!({"id":r.card.stable_peer,"fingerprint":hex(r.card.fingerprint().map_err(|_|deny())?)}));}result["initialized"]=json!(true);result["ownCard"]=json!(serde_json::to_string(&own).map_err(|_|deny())?);result["ownFingerprint"]=json!(hex(own.fingerprint().map_err(|_|deny())?));result["peers"]=json!(peers);result["revision"]=json!(book.revision);}if let Some(active)=self.state.lock().map_err(|_|deny())?.active.as_ref(){if let Some(e)=active.endpoint.as_ref().filter(|e|e.running()){result["running"]=json!(true);result["address"]=json!(e.addr().to_string());result["activePeer"]=json!(active.peer.stable_peer);}}Ok(result)}
 async fn stop_peer(&self,id:&Identity){let active=self.state.lock().ok().and_then(|mut s|{if s.approval.as_ref().is_some_and(|a|&a.peer==id){s.approval.take();}if s.active.as_ref().is_some_and(|a|&a.peer==id){s.active.take()}else{None}});if let Some(a)=active{a.stop().await;}}
 pub(crate) async fn command(&self,app:&AppHandle,window:&WebviewWindow,request:Request)->Result<Value,String>{
  let owner=generation(app,window)?;if matches!(&request,Request::Stop){if let Some(a)=self.take_active(){a.stop().await;}return self.rows(app);}let _serial=self.serial.try_lock().map_err(|_|"正在处理配对设置。")?;let epoch=self.epoch();let root=Self::root(app)?;if matches!(&request,Request::Status){return self.rows(app);}let key=self.store(&root,matches!(&request,Request::Initialize))?.ok_or("请先生成本机配对卡。")?;if matches!(&request,Request::Initialize){return self.rows(app);}let book=dpapi::load(&root,key.public_key())?;
  match request{
   Request::Pair{card}=>{let offer=Card::parse(card.as_bytes()).map_err(|_|deny())?;if offer.user!=1||offer.stable_peer!=lan_id(offer.public_key).stable_peer{return Err(deny());}let Some(prompt)=book.plan(offer).map_err(|_|deny())? else{return self.rows(app)};let message=format!("请对照另一台电脑配对卡显示的完整指纹。\n设备：{}\n指纹：\n{}\n访问范围：仅 DKTS 连接状态。\n{}",prompt.offer.stable_peer,hex(prompt.fingerprint),prompt.replaces.map(|x|format!("替换旧指纹 {}",hex(x))).unwrap_or_default());let id=lan_id(prompt.offer.public_key);let yes=confirm(app,window,"确认设备配对",message).await?;self.check(app,window,owner,epoch)?;if let Some(next)=book.approve(prompt,yes).map_err(|_|deny())?{self.stop_peer(&id).await;self.check(app,window,owner,epoch)?;dpapi::commit(&root,&book,&next)?;}self.rows(app)}
   Request::Revoke{peer,fingerprint,revision}=>{let id=selected(&book,revision,&peer,&fingerprint)?;let next=book.revoke(revision,&peer,parse_fp(&fingerprint)?).map_err(|_|deny())?;self.stop_peer(&id).await;self.check(app,window,owner,epoch)?;dpapi::commit(&root,&book,&next)?;self.rows(app)}
   Request::Start{peer,fingerprint,revision,index,address:ip,port}=>{
    let id=selected(&book,revision,&peer,&fingerprint)?;let scope=NetScope::select_lan(index,address(&ip)?).map_err(|_|deny())?;
    let choice=EnabledChoice{scope,port,peer:id.clone(),fingerprint:parse_fp(&fingerprint)?,owner};
    let(running,same,reuse)={let s=self.state.lock().map_err(|_|deny())?;let a=s.active.as_ref().filter(|a|a.endpoint.as_ref().is_some_and(|e|e.running()));(a.is_some(),a.is_some_and(|a|a.choice==choice),s.approval.as_ref()==Some(&choice))};if running{return if same{self.rows(app)}else{Err("请停止当前配对连接后再修改设置。".into())};}
    let version=crate::official_dkts_plugin::paired_status_version(app).ok_or("官方 DKTS 状态源未就绪。")?;let cache=Arc::new(StatusCache::new(owner,version));cache.publish(owner,witness(app,window,owner,version).await?).map_err(|_|deny())?;let plan=EnablePlan::new(scope,port,&book,&key,id.clone(),&cache).map_err(|_|deny())?;let yes=if reuse{true}else{confirm(app,window,"启用配对连接",plan.message().map_err(|_|deny())?).await?};self.check(app,window,owner,epoch)?;if !yes{return self.rows(app);}
    if crate::official_dkts_plugin::paired_status_version(app)!=Some(version){return Err(deny());}cache.publish(owner,witness(app,window,owner,version).await?).map_err(|_|deny())?;if crate::official_dkts_plugin::paired_status_version(app)!=Some(version){return Err(deny());}
    let current=dpapi::load(&root,key.public_key())?;let endpoint=plan.activate(&current,key,cache.clone()).await.map_err(|_|deny())?;if self.check(app,window,owner,epoch).is_err()||crate::official_dkts_plugin::paired_status_version(app)!=Some(version){endpoint.stop().await;return Err(deny());}
    let task_cache=cache.clone();let a=app.clone();let w=window.clone();let mut change=self.epoch.subscribe();let poll=tokio::spawn(async move{loop{tokio::select!{biased;_=change.changed()=>break,_=tokio::time::sleep(Duration::from_secs(2))=>{}}if *change.borrow()!=epoch||!task_cache.current(owner)||crate::official_dkts_plugin::paired_status_version(&a)!=Some(version){break;}match witness(&a,&w,owner,version).await{Ok(value)=>if task_cache.publish(owner,value).is_err(){break},Err(_)=>break}}task_cache.invalidate();});
    let mut active=Some(Active{peer:id,choice:choice.clone(),endpoint:Some(endpoint),cache,poll});{let mut state=self.state.lock().map_err(|_|deny())?;if self.epoch()==epoch&&generation(app,window)?==owner{state.approval=Some(choice);state.active=active.take();}}
    if let Some(a)=active{a.stop().await;return Err(deny());}self.rows(app)
   }
   Request::Query{peer,fingerprint,revision,index,address:ip,target,port}=>{let id=selected(&book,revision,&peer,&fingerprint)?;if port<1024||port==8766{return Err(deny());}let scope=NetScope::select_lan(index,address(&ip)?).map_err(|_|deny())?;let target=SocketAddrV4::new(address(&target)?,port);let own=lan_id(key.public_key());let mut changed=self.epoch.subscribe();if *changed.borrow()!=epoch{return Err(deny());}let result=tokio::select!{biased;_=changed.changed()=>return Err(deny()),r=query_on_scope(scope,target,&book,key,&own,&id)=>r.map_err(|_|"配对端点未返回状态。")?};self.check(app,window,owner,epoch)?;Ok(json!({"version":result.version,"connected":result.connected}))}
   _=>Err(deny())
  }
 }
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn default_host_no_listener_or_store(){let h=Host::default();let s=h.state.lock().unwrap();assert!(s.active.is_none()&&s.store.is_none()&&s.approval.is_none());}
 #[test]fn exact_choice_reuses_only_same_peer_key_route_port_owner(){let base=EnabledChoice{scope:NetScope::Loopback,port:8767,peer:lan_id([7;32]),fingerprint:[8;32],owner:9};let mut next=base.clone();assert!(base==next);next.port=8768;assert!(base!=next);next=base.clone();next.fingerprint=[9;32];assert!(base!=next);next=base.clone();next.owner=10;assert!(base!=next);let h=Host::default();h.state.lock().unwrap().approval=Some(base);h.take_active();assert!(h.state.lock().unwrap().approval.is_some());h.invalidate();assert!(h.state.lock().unwrap().approval.is_none());}
}
