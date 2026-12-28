//! Independently consented, one-tool candidate. Existing paired status
//! permission and project shares do not authorize this route. No auto-start.
use super::*;
use super::super::direct_tls::endpoint::scoped_status::{PeerPlan,PurposeLease,Provider,Receiver};
use std::sync::atomic::{AtomicU64,Ordering};

#[derive(Clone,PartialEq,Eq)]
struct Choice{
    scope:NetScope,peer:Identity,fingerprint:[u8;32],revision:u64,owner:u64,port:u16,target:Option<SocketAddrV4>,
}
struct ServeSlot{choice:Choice,endpoint:Option<Provider>,cache:Arc<StatusCache>,poll:JoinHandle<()>}
impl ServeSlot{
    fn active(&self)->bool{self.endpoint.as_ref().is_some_and(Provider::active)}
    async fn stop(mut self){self.cache.invalidate();self.poll.abort();if let Some(e)=self.endpoint.take(){e.stop().await;}let _=(&mut self.poll).await;}
}
impl Drop for ServeSlot{fn drop(&mut self){self.cache.invalidate();self.poll.abort();self.endpoint.take();}}
struct ClientSlot{choice:Choice,endpoint:Option<Receiver>}
impl ClientSlot{
    fn active(&self)->bool{self.endpoint.as_ref().is_some_and(Receiver::active)}
    async fn stop(mut self){if let Some(e)=self.endpoint.take(){e.stop().await;}}
}
#[derive(Default)]
struct State{server:Option<ServeSlot>,client:Option<ClientSlot>}
impl State{
    // Drop inert credentials/control closures only once all known actor and
    // polling tasks have fully returned. Detached COM/child receipts remain
    // independently counted by the Host weak ledger until actual completion.
    fn purge_retired(&mut self){
        if self.server.as_ref().is_some_and(|s|s.poll.is_finished()&&s.endpoint.as_ref().is_none_or(|e|!e.cleanup_pending())){self.server.take();}
        if self.client.as_ref().is_some_and(|s|s.endpoint.as_ref().is_none_or(|e|!e.cleanup_pending())){self.client.take();}
    }
}

pub(super) struct Slots{state:Mutex<State>,revision:Arc<AtomicU64>,serial:tokio::sync::Mutex<()>}
impl Default for Slots{fn default()->Self{Self{state:Default::default(),revision:Arc::new(AtomicU64::new(1)),serial:Default::default()}}}
impl Slots{
    pub(super) fn hot_zero_other(&self)->Result<u32,String>{
        let _serial=self.serial.try_lock().map_err(|_|"Native scoped MCP transition not idle")?;
        let mut state=self.state.try_lock().map_err(|_|"Native scoped MCP owner not idle")?;state.purge_retired();
        // Completed, stopped handles can remain as inert UI choices. Only
        // actual actor/poll continuation blocks; detached native receipts
        // are independently counted by Host even after slot removal.
        Ok(u32::from(state.server.as_ref().is_some_and(|s|!s.poll.is_finished()||s.endpoint.as_ref().is_some_and(Provider::cleanup_pending)))+
           u32::from(state.client.as_ref().is_some_and(|c|c.endpoint.as_ref().is_some_and(Receiver::cleanup_pending))))
    }
    pub(super) fn invalidate(&self){
        self.revision.fetch_add(1,Ordering::SeqCst);let mut old=None;
        if let Ok(mut s)=self.state.lock(){old=Some(std::mem::take(&mut *s));}
        drop(old);
    }
    fn epoch(&self)->u64{self.revision.load(Ordering::Acquire)}
    fn state_json(&self,app:&AppHandle)->Result<Value,String>{
        // Read-only status does not initialize an identity, authorize,
        // generate a token, open a port or query the other machine.
        let mut state=self.state.lock().map_err(|_|deny())?;state.purge_retired();
        let serving=state.server.as_ref().filter(|s|s.active()).and_then(|s|s.endpoint.as_ref().map(|e|
            json!({"peer":s.choice.peer.stable_peer,"address":e.address().to_string()})));
        let client=state.client.as_ref().filter(|s|s.active()).and_then(|s|s.endpoint.as_ref().map(|e|
            json!({"peer":s.choice.peer.stable_peer,"target":e.target().to_string(),"address":e.url()})));
        Ok(json!({"supported":true,"providerAvailable":active_version(app)?.is_some(),"serving":serving,"client":client}))
    }
    fn still_current(&self,app:&AppHandle,window:&WebviewWindow,owner:u64,epoch:u64)->Result<(),String>{
        if self.epoch()!=epoch||generation(app,window)?!=owner{return Err(deny())}Ok(())
    }
    fn lease(&self,app:&AppHandle,window:&WebviewWindow,root:PathBuf,owner:u64,epoch:u64,
             local_pin:[u8;32],plan:PeerPlan,activity:Arc<()>)->Result<PurposeLease,String>{
        let rev=self.revision.clone();let a=app.clone();let w=window.clone();
        // Ownership, exact identity/revision and live local interface are
        // native witnesses rechecked by each transport before releasing.
        let current=Arc::new(move|plan:&PeerPlan|->bool{
            rev.load(Ordering::Acquire)==epoch&&generation(&a,&w).ok()==Some(owner)&&
            dpapi::load(&root,local_pin).ok().is_some_and(|book|plan.matches_book(&book))&&rev.load(Ordering::Acquire)==epoch
        });
        PurposeLease::grant_tracked(plan,current,activity).map_err(|_|deny())
    }
    pub(super) async fn command(&self,host:&Host,app:&AppHandle,window:&WebviewWindow,request:Request)->Result<Value,String>{
        crate::local_main(window)?;
        if matches!(&request,Request::McpStatus){return self.state_json(app)}
        let _pair_serial=host.serial.try_lock().map_err(|_|"正在处理配对设置。")?;
        let _serial=self.serial.try_lock().map_err(|_|"正在处理配对 MCP。")?;
        match &request{
            Request::McpStop=>{
                let server=self.state.lock().map_err(|_|deny())?.server.take();
                if let Some(s)=server{s.stop().await;}return self.state_json(app)
            },
            Request::McpDisconnect=>{
                let client=self.state.lock().map_err(|_|deny())?.client.take();
                if let Some(c)=client{c.stop().await;}return self.state_json(app)
            },
            Request::McpCopy=>{
                let state=self.state.lock().map_err(|_|deny())?;
                let e=state.client.as_ref().filter(|c|c.active()).and_then(|x|x.endpoint.as_ref()).ok_or("没有可复制的配对 MCP 连接。")?;
                let(url,token)=e.copy().map_err(|_|deny())?;
                return Ok(json!({"url":url,"token":token}))
            },
            _=>{}
        }
        let owner=generation(app,window)?;let epoch=self.epoch();
        let (peer,fingerprint,revision,index,ip,port,target)=match request{
            Request::McpStart{peer,fingerprint,revision,index,address:ip,port}=>(peer,fingerprint,revision,index,ip,port,None),
            Request::McpConnect{peer,fingerprint,revision,index,address:ip,target,port}=>(peer,fingerprint,revision,index,ip,port,Some(SocketAddrV4::new(address(&target)?,port))),
            _=>return Err(deny()),
        };
        let scope=scope_for(app,index,address(&ip)?)?;
        let root=Host::root(app)?;let key=host.store(&root,false)?.ok_or("请先完成设备配对。")?;
        let book=dpapi::load(&root,key.public_key())?;
        let id=selected(&book,revision,&peer,&fingerprint)?;let fp=parse_fp(&fingerprint)?;
        let plan=PeerPlan::checked(scope,&book,key.clone(),id.clone(),revision,fp).map_err(|_|deny())?;
        if !plan.route_valid(port,target){return Err("配对 MCP 仅支持选定同一私网接口和有效专用端口（不占用 8766–8768）。".into())}
        let choice=Choice{scope,peer:id.clone(),fingerprint:fp,revision,owner,port,target};
        let running={let state=self.state.lock().map_err(|_|deny())?;
            if target.is_some(){state.client.as_ref().filter(|x|x.active()).map(|s|s.choice==choice)}
            else{state.server.as_ref().filter(|x|x.active()).map(|s|s.choice==choice)}};
        if let Some(same)=running{return if same{self.state_json(app)}else{Err("请停止当前对应的配对 MCP 连接后再修改。".into())}}
        let local_pin=key.public_key();
        let message=if let Some(t)=target{
            format!("Device: {}\nFingerprint:\n{}\nPeer: {}\nAccess: DKTS connection status only.\nCreate a local-only standard MCP adapter. Does not grant any other tools or project access.",id.stable_peer,hex(fp),t)
        }else{
            format!("Device: {}\nFingerprint:\n{}\nBind: {}:{}\nAccess: DKTS connection status only.\nShare only the two status fields with this exact paired device.",id.stable_peer,hex(fp),ip,port)
        };
        if target.is_none()&&active_version(app)?.is_none(){return Err("请打开 4200A 测试页面，等待官方状态源就绪。".into())}
        let title=if target.is_some(){"连接配对只读 MCP"}else{"开放配对只读 MCP"};
        let approved=confirm(window,title,message).await?;self.still_current(app,window,owner,epoch)?;
        if !approved{return self.state_json(app)}
        // Native consent was for this exact purpose, device, interface and
        // route. Re-read durable trust after the modal; not a renderer bit.
        let current=dpapi::load(&root,local_pin)?;
        if !plan.matches_book(&current)||!plan.route_valid(port,target){return Err(deny())}
        let activity=host.activity()?;
        let lease=self.lease(app,window,root,owner,epoch,local_pin,plan,activity.clone())?;
        if let Some(target)=target{
            let endpoint=Receiver::connect(lease,target).await.map_err(|_|"无法与已配对的只读 MCP 端点建立连接。")?;
            if self.still_current(app,window,owner,epoch).is_err(){endpoint.stop().await;return Err(deny())}
            let mut new=Some(ClientSlot{choice,endpoint:Some(endpoint)});
            {let mut s=self.state.lock().map_err(|_|deny())?;if self.epoch()==epoch&&generation(app,window)?==owner{s.client=new.take();}}
            if let Some(c)=new{c.stop().await;return Err(deny())}
        }else{
            let version=active_version(app)?.ok_or_else(deny)?;
            let cache=Arc::new(StatusCache::new(owner,version));
            cache.publish(owner,witness(app,window,owner,version,activity.clone()).await?).map_err(|_|deny())?;
            if active_version(app)?!=Some(version)||self.still_current(app,window,owner,epoch).is_err(){return Err(deny())}
            let endpoint=Provider::open(lease.clone(),port,owner,cache.clone()).await.map_err(|_|"无法开启所选配对 MCP 专用端口。")?;
            if self.still_current(app,window,owner,epoch).is_err(){endpoint.stop().await;return Err(deny())}
            let c=cache.clone();let a=app.clone();let w=window.clone();let poll=tokio::spawn(async move{
                while lease.live()&&c.current(owner)&&active_version(&a).ok().flatten()==Some(version){
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    if !lease.live()||active_version(&a).ok().flatten()!=Some(version){break}
                    match witness(&a,&w,owner,version,activity.clone()).await{
                        Ok(value)=>if c.publish(owner,value).is_err(){break},
                        Err(_)=>break,
                    }
                }
                c.invalidate();
            });
            let mut new=Some(ServeSlot{choice,endpoint:Some(endpoint),cache,poll});
            {let mut s=self.state.lock().map_err(|_|deny())?;if self.epoch()==epoch&&generation(app,window)?==owner{s.server=new.take();}}
            if let Some(s)=new{s.stop().await;return Err(deny())}
        }
        self.state_json(app)
    }
}

// Only the exact hosted later stage enabled by proof_root may exchange public
// synthetic cards through its own fixed, bounded scratch files. No arbitrary
// paths, write payload, token, real data or grant are accepted by this helper.
#[cfg(feature="top-ci")]
pub(super) fn fixture(host:&Host,app:&AppHandle,window:&WebviewWindow,root:&Path,action:&str)->Result<Value,String>{
    use std::io::Write;
    generation(app,window)?;
    if proof_root(app)?.as_deref()!=Some(root){return Err(deny())}
    if !matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("mcp-peer-scope-provider"|"mcp-peer-scope-receiver")){return Err(deny())}
    fn existing(path:&Path,cap:u64)->Result<Option<Vec<u8>>,String>{
        let m=match fs::symlink_metadata(path){Ok(m)=>m,Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),Err(_)=>return Err(deny())};
        use std::os::windows::fs::MetadataExt;
        if !m.file_type().is_file()||m.file_attributes()&0x400!=0||m.len()>cap{return Err(deny())}
        let bytes=fs::read(path).map_err(|_|deny())?;if bytes.len() as u64>cap{return Err(deny())}Ok(Some(bytes))
    }
    fn new_file(path:&Path,bytes:&[u8])->Result<(),String>{
        let parent=path.parent().ok_or_else(deny)?;
        let mut file=tempfile::NamedTempFile::new_in(parent).map_err(|_|deny())?;
        file.write_all(bytes).and_then(|_|file.as_file().sync_all()).map_err(|_|deny())?;
        file.persist_noclobber(path).map_err(|_|deny())?;Ok(())
    }
    match action{
        "peer-scope-own-card"=>{
            let rows=host.rows(app)?;
            if rows["initialized"]!=true||rows["running"]==true{return Err(deny())}
            let card=rows["ownCard"].as_str().ok_or_else(deny)?;let parsed=Card::parse(card.as_bytes()).map_err(|_|deny())?;
            let body=serde_json::to_vec(&json!({"card":card,"fingerprint":hex(parsed.fingerprint().map_err(|_|deny())?),"peer":parsed.stable_peer})).map_err(|_|deny())?;
            if body.len()>4096{return Err(deny())}new_file(&root.join("scoped-own-card.json"),&body)?;Ok(json!(true))
        }
        "peer-scope-other-card"=>{
            let Some(card)=existing(&root.join("scoped-other-card.json"),2048)?else{return Ok(Value::Null)};
            let parsed=Card::parse(&card).map_err(|_|deny())?;
            Ok(json!({"card":String::from_utf8(card).map_err(|_|deny())?,"fingerprint":hex(parsed.fingerprint().map_err(|_|deny())?),"peer":parsed.stable_peer}))
        }
        "peer-scope-port"=>{
            let p=std::env::var("DKDS_PAIRED_SCOPE_PROOF_PORT").map_err(|_|deny())?.parse::<u16>().map_err(|_|deny())?;
            if p<1024||matches!(p,8766|8767|8768){return Err(deny())}Ok(json!(p))
        }
        "peer-scope-pair-ready"=>{new_file(&root.join("scoped-pair-ready"),b"ready")?;Ok(json!(true))}
        "peer-scope-pair-finished"=>Ok(json!(existing(&root.join("scoped-pair-finished"),4)?.as_deref()==Some(b"done".as_slice()))),
        "peer-scope-ready"=>{new_file(&root.join("scoped-ui-ready"),b"ready")?;Ok(json!(true))}
        "peer-scope-switch"=>Ok(json!(existing(&root.join("scoped-connected"),5)?.as_deref()==Some(b"true".as_slice()))),
        "peer-scope-finish"=>Ok(json!(existing(&root.join("scoped-finish"),4)?.as_deref()==Some(b"done".as_slice()))),
        _=>Err(deny()),
    }
}


#[cfg(test)]
mod idle_tests{
    use super::*;
    #[test]fn scope_unused_idle_and_transition_unknown(){
        let h=Host::default();
        assert_eq!(h.hot_zero_other().unwrap(),0);
        let transition=h.scoped_mcp.serial.try_lock().unwrap();assert!(h.hot_zero_other().is_err());drop(transition);
        let state=h.scoped_mcp.state.lock().unwrap();assert!(h.hot_zero_other().is_err());drop(state);
        let receipt=h.activity().unwrap();h.invalidate();assert_eq!(h.hot_zero_other().unwrap(),1);
        drop(receipt);assert_eq!(h.hot_zero_other().unwrap(),0);
    }
}
