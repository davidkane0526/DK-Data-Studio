//! Opt-in paired status-only MCP candidate. Two purpose-specific native
//! listeners are created only under a locally granted lease. The receiver
//! exposes standard HTTP on loopback; the provider speaks a private,
//! mutually pinned TLS protocol. No Kernel, files, data, or instrument API.
use super::{Scope,StatusCache,reject,Result};
use super::super::{client_config,server_config,peer_cert,lookup,read_frame,write_frame,Book,Card,DeviceKey,Identity,NAME,DEADLINE,LIMIT,scoped_status_codec as codec};
use std::{net::{Ipv4Addr,SocketAddr,SocketAddrV4},sync::{Arc,atomic::{AtomicBool,Ordering}},time::Duration};
use tokio::{net::{TcpSocket,TcpStream},sync::{Semaphore,watch},task::{JoinHandle,JoinSet},time::{timeout_at,Instant}};
use tokio_rustls::{TlsAcceptor,TlsConnector};
use serde_json::{json,Value};
use ring::rand::{SecureRandom,SystemRandom};
const ALPN:&[u8]=b"dkds-paired-status-mcp/1";
const MAX_STREAMS:usize=4;
const CHECK:Duration=Duration::from_millis(400);

pub(crate) struct PeerPlan {
    scope:Scope,key:Arc<DeviceKey>,identity:Identity,card:Card,revision:u64,fingerprint:[u8;32],
}
impl PeerPlan {
    pub(crate) fn checked(scope:Scope,book:&Book,key:Arc<DeviceKey>,identity:Identity,revision:u64,fingerprint:[u8;32])->Result<Self>{
        if !scope.current()||revision!=book.revision{return Err(reject().into())}
        let card=lookup(book,&key,&identity)?;
        if card.fingerprint().map_err(|_|reject())?!=fingerprint{return Err(reject().into())}
        Ok(Self{scope,key,identity,card,revision,fingerprint})
    }
    pub(crate) fn matches_book(&self,b:&Book)->bool {
        b.revision==self.revision&&lookup(b,&self.key,&self.identity).ok().is_some_and(|c|c==self.card&&c.fingerprint().ok()==Some(self.fingerprint))
    }
    pub(crate) fn route_valid(&self,port:u16,target:Option<SocketAddrV4>)->bool {
        self.scope.current()&&port>=1024&&!matches!(port,8766|8767|8768)&&self.scope.allows_port(port)&&
        target.is_none_or(|t|t.port()==port&&self.scope.admits(SocketAddrV4::new(self.scope.ip(),1),t.into()))
    }
    fn tls_server(&self)->Result<Arc<rustls::ServerConfig>>{
        let mut c=server_config(self.key.clone(),self.card.public_key)?;
        Arc::get_mut(&mut c).ok_or_else(reject)?.alpn_protocols=vec![ALPN.to_vec()];Ok(c)
    }
    fn tls_client(&self)->Result<Arc<rustls::ClientConfig>>{
        let mut c=client_config(self.key.clone(),self.card.public_key)?;
        Arc::get_mut(&mut c).ok_or_else(reject)?.alpn_protocols=vec![ALPN.to_vec()];Ok(c)
    }
}
type Current=Arc<dyn Fn(&PeerPlan)->bool+Send+Sync>;
#[derive(Clone)]
pub(crate) struct PurposeLease{plan:Arc<PeerPlan>,active:Arc<AtomicBool>,cancel:watch::Sender<bool>,current:Current,activity:Option<Arc<()>>}
impl PurposeLease {
    // Native product caller constructs this only after the exact purpose
    // dialog returned OK and owner/trust generation has been revalidated.
    pub(crate) fn grant(plan:PeerPlan,current:Current)->Result<Self>{
        Self::grant_inner(plan,current,None)
    }
    pub(crate) fn grant_tracked(plan:PeerPlan,current:Current,activity:Arc<()>)->Result<Self>{
        Self::grant_inner(plan,current,Some(activity))
    }
    fn grant_inner(plan:PeerPlan,current:Current,activity:Option<Arc<()>>)->Result<Self>{
        let(cancel,_)=watch::channel(false);
        let out=Self{plan:Arc::new(plan),active:Arc::new(AtomicBool::new(true)),cancel,current,activity};
        if !out.live(){return Err(reject().into())}Ok(out)
    }
    // Control handle does not prolong activity after the actor and every
    // child finish. All live task/health/dispatch clones retain the receipt.
    fn control_handle(&self)->Self{let mut out=self.clone();out.activity=None;out}
    pub(crate) fn live(&self)->bool{
        self.active.load(Ordering::Acquire)&&self.plan.scope.current()&&(self.current)(&self.plan)&&self.active.load(Ordering::Acquire)
    }
    pub(crate) fn invalidate(&self){self.active.store(false,Ordering::Release);self.cancel.send_replace(true);}
    async fn cancelled(&self){let mut change=self.cancel.subscribe();if !*change.borrow(){let _=change.changed().await;}}
    fn provider_socket(&self,t:&TcpStream,addr:SocketAddrV4)->bool{
        t.local_addr().ok()==Some(addr.into())&&t.peer_addr().ok().is_some_and(|r|self.plan.scope.admits(addr,r))
    }
    fn client_socket(&self,t:&TcpStream,addr:SocketAddrV4)->bool{
        t.peer_addr().ok()==Some(addr.into())&&t.local_addr().ok().is_some_and(|s|match s{
            SocketAddr::V4(s)=>self.plan.scope.admits(s,addr.into()),_=>false})
    }
}
async fn serve_one(tcp:TcpStream,addr:SocketAddrV4,lease:PurposeLease,owner:u64,cache:Arc<StatusCache>)->Result<()>{
    if !lease.live()||!lease.provider_socket(&tcp,addr)||!cache.current(owner){return Err(reject().into())}
    let end=Instant::now()+DEADLINE;
    let mut stream=timeout_at(end,TlsAcceptor::from(lease.plan.tls_server()?).accept(tcp)).await??;
    let current=|s:&tokio_rustls::server::TlsStream<TcpStream>|{
        let(t,c)=s.get_ref();lease.live()&&cache.current(owner)&&lease.provider_socket(t,addr)&&c.alpn_protocol()==Some(ALPN)&&peer_cert(c.peer_certificates(),lease.plan.card.public_key)
    };
    if !current(&stream){return Err(reject().into())}
    let raw=read_frame(&mut stream,end).await?;
    if !current(&stream){return Err(reject().into())}
    let v:Value=serde_json::from_slice(&raw)?;
    let op=codec::parse_op(&v).ok_or_else(reject)?;
    let r=codec::response(&v,op,&cache,owner)?;
    if !current(&stream){return Err(reject().into())}
    write_frame(&mut stream,end,&serde_json::to_vec(&r)?).await
}

pub(crate) struct Provider{
    addr:SocketAddrV4,lease:PurposeLease,task:Option<JoinHandle<()>>,
}
impl Provider{
    pub(crate) async fn open(lease:PurposeLease,port:u16,owner:u64,cache:Arc<StatusCache>)->Result<Self>{
        if !lease.live()||!cache.current(owner)||!lease.plan.route_valid(port,None){return Err(reject().into())}
        let addr=SocketAddrV4::new(lease.plan.scope.ip(),port);let socket=TcpSocket::new_v4()?;
        socket.bind(addr.into())?;let listener=socket.listen(MAX_STREAMS as u32)?;
        if listener.local_addr().ok()!=Some(addr.into())||!lease.live()||!cache.current(owner){return Err(reject().into())}
        let l=lease.clone();let running=tokio::spawn(async move{
            let mut streams=JoinSet::new();let slots=Arc::new(Semaphore::new(MAX_STREAMS));
            loop {
                if !l.live()||!cache.current(owner){break}
                tokio::select! {
                    biased;
                    _=l.cancelled()=>break,
                    _=tokio::time::sleep(CHECK)=>{},
                    next=listener.accept()=>{let Ok((tcp,remote))=next else{break};if !l.plan.scope.admits(addr,remote){continue}
                        let Ok(slot)=slots.clone().try_acquire_owned()else{continue};
                        let lease=l.clone();let cache=cache.clone();
                        streams.spawn(async move{let _slot=slot;let _=serve_one(tcp,addr,lease,owner,cache).await;});
                    },
                    _=streams.join_next(),if !streams.is_empty()=>{},
                }
            }l.invalidate();drop(listener);streams.abort_all();while streams.join_next().await.is_some(){}
        });
        Ok(Self{addr,lease:lease.control_handle(),task:Some(running)})
    }
    pub(crate) fn address(&self)->SocketAddrV4{self.addr}
    pub(crate) fn cleanup_pending(&self)->bool{self.task.as_ref().is_some_and(|t|!t.is_finished())}
    pub(crate) fn active(&self)->bool{self.lease.live()&&self.cleanup_pending()}
    pub(crate) async fn stop(mut self){self.lease.invalidate();if let Some(t)=self.task.take(){let _=t.await;}}
}
impl Drop for Provider{fn drop(&mut self){self.lease.invalidate();self.task.take();}}

async fn request(lease:&PurposeLease,addr:SocketAddrV4,v:&Value)->Result<Value>{
    if !lease.live()||!lease.plan.route_valid(addr.port(),Some(addr)){return Err(reject().into())}
    let end=Instant::now()+DEADLINE;
    let socket=TcpSocket::new_v4()?;socket.bind(SocketAddrV4::new(lease.plan.scope.ip(),0).into())?;
    let tcp=timeout_at(end,socket.connect(addr.into())).await??;
    if !lease.client_socket(&tcp,addr)||!lease.live(){return Err(reject().into())}
    let mut stream=timeout_at(end,TlsConnector::from(lease.plan.tls_client()?).connect(rustls::pki_types::ServerName::try_from(NAME)?,tcp)).await??;
    let current=|s:&tokio_rustls::client::TlsStream<TcpStream>|{
        let(t,c)=s.get_ref();lease.live()&&lease.client_socket(t,addr)&&c.alpn_protocol()==Some(ALPN)&&peer_cert(c.peer_certificates(),lease.plan.card.public_key)};
    if !current(&stream){return Err(reject().into())}
    write_frame(&mut stream,end,&serde_json::to_vec(v)?).await?;
    let r:Value=serde_json::from_slice(&read_frame(&mut stream,end).await?)?;
    if !current(&stream){return Err(reject().into())}
    codec::validate(v,&r)?;Ok(r)
}
pub(crate) struct Receiver{
    target:SocketAddrV4,addr:SocketAddr,token:Arc<str>,lease:PurposeLease,task:Option<JoinHandle<()>>,
}
impl Receiver{
    pub(crate) async fn connect(lease:PurposeLease,target:SocketAddrV4)->Result<Self>{
        if !lease.live()||!lease.plan.route_valid(target.port(),Some(target)){return Err(reject().into())}
        let init=json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":crate::mcp_http::VERSION,"capabilities":{},"clientInfo":{"name":"DKDS paired MCP","version":"1"}}});
        request(&lease,target,&init).await?;
        request(&lease,target,&json!({"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}})).await?;
        if !lease.live(){return Err(reject().into())}
        let listener=crate::mcp_http::bind(0,false).await?;let addr=listener.local_addr()?;
        if !addr.ip().is_loopback()||!lease.live(){return Err(reject().into())}
        let mut bytes=[0;32];SystemRandom::new().fill(&mut bytes).map_err(|_|reject())?;
        let token:Arc<str>=super::super::super::hex(bytes).into();
        let l=lease.clone();let proof=lease.clone();let wire=token.clone();
        let task=tokio::spawn(async move{
            let stop=async move {
                let monitor=async {
                    loop{
                        if !proof.live(){break}
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        if !proof.live()||request(&proof,target,&json!({"jsonrpc":"2.0","id":3,"method":"ping"})).await.is_err(){break}
                    }
                };
                tokio::select!{biased;_=proof.cancelled()=>{},_=monitor=>{}}
                proof.invalidate();
            };
            crate::mcp_http::serve_until(listener,addr,wire,None,move|parcel|{
                 let l=l.clone();
                 async move{
                     let(body,protocol)=parcel.scoped_status_request();
                     if body.len()>LIMIT||!matches!(protocol,""|crate::mcp_http::VERSION|"2025-11-25"){return Err("配对 MCP 请求无效。".into())}
                     let v:Value=serde_json::from_str(body).map_err(|_|"配对 MCP 请求无效。")?;
                     if codec::parse_op(&v).is_none(){return Ok(codec::rpc_error_request(&v))}
                     if !l.live(){return Err("配对 MCP 授权已停止。".into())}
                     request(&l,target,&v).await.map_err(|_|"配对 DKTS 状态不可用。".into())
                 }},stop).await;
        });
        Ok(Self{target,addr,token,lease:lease.control_handle(),task:Some(task)})
    }
    pub(crate) fn target(&self)->SocketAddrV4{self.target}
    pub(crate) fn url(&self)->String{format!("http://{}/mcp",self.addr)}
    pub(crate) fn cleanup_pending(&self)->bool{self.task.as_ref().is_some_and(|t|!t.is_finished())}
    pub(crate) fn active(&self)->bool{self.lease.live()&&self.cleanup_pending()}
    pub(crate) fn copy(&self)->Result<(String,String)>{
        if !self.active(){return Err(reject().into())}Ok((self.url(),self.token.to_string()))
    }
    pub(crate) async fn stop(mut self){self.lease.invalidate();if let Some(t)=self.task.take(){let _=t.await;}}
}
impl Drop for Receiver{fn drop(&mut self){self.lease.invalidate();self.task.take();}}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::Ed25519KeyPair;
    use std::sync::Mutex;
    fn key()->Arc<DeviceKey>{let seed=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();Arc::new(DeviceKey::from_pkcs8(seed.as_ref()).unwrap())}
    fn id(name:&str)->Identity{Identity{stable_peer:name.into(),user:1}}
    fn book(owner:&DeviceKey,id:Identity,remote:&DeviceKey)->Book{
        let b=Book::empty(owner.public_key()).unwrap();let card=Card::own(id,remote).unwrap();b.approve(b.plan(card).unwrap().unwrap(),true).unwrap().unwrap()
    }
    fn plan(book:&Book,key:Arc<DeviceKey>,peer:Identity)->PeerPlan{
        let fp=lookup(book,&key,&peer).unwrap().fingerprint().unwrap();
        PeerPlan::checked(Scope::Loopback,book,key,peer,book.revision,fp).unwrap()
    }
    fn lease(b:Arc<Mutex<Book>>,plan:PeerPlan,activity:Arc<()>)->PurposeLease{
        PurposeLease::grant_tracked(plan,Arc::new(move|plan|b.lock().ok().is_some_and(|b|plan.matches_book(&b))),activity).unwrap()
    }
    async fn spare()->SocketAddrV4{
        let listener=tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST,0)).await.unwrap();
        let SocketAddr::V4(addr)=listener.local_addr().unwrap()else{panic!()};assert!(addr.port()>=1024&&!matches!(addr.port(),8766|8767|8768));drop(listener);addr
    }
    async fn post(url:&str,token:&str,body:Value)->(u16,Value){
        let host=url.strip_prefix("http://").unwrap().strip_suffix("/mcp").unwrap();let addr:SocketAddr=host.parse().unwrap();assert!(addr.ip().is_loopback());
        let mut tcp=tokio::time::timeout(DEADLINE,TcpStream::connect(addr)).await.unwrap().unwrap();
        let bytes=serde_json::to_vec(&body).unwrap();let head=format!("POST /mcp HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nAccept: application/json\r\nmcp-protocol-version: {}\r\nx-dkds-token: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",addr,crate::mcp_http::VERSION,token,bytes.len());
        use tokio::io::{AsyncReadExt,AsyncWriteExt};tcp.write_all(head.as_bytes()).await.unwrap();tcp.write_all(&bytes).await.unwrap();
        let mut out=Vec::new();tokio::time::timeout(DEADLINE,tcp.read_to_end(&mut out)).await.unwrap().unwrap();
        let h=out.windows(4).position(|b|b==b"\r\n\r\n").unwrap();
        let status=std::str::from_utf8(&out[..h]).unwrap().split_whitespace().nth(1).unwrap().parse().unwrap();
        (status,serde_json::from_slice(&out[h+4..]).unwrap())
    }
    async fn refused(addr:SocketAddr){
        let end=Instant::now()+Duration::from_secs(10);
        // Windows loopback commonly returns WSAECONNREFUSED after 2s.
        // Do not mistake a short *client timeout* for an observed refusal.
        loop{let result=tokio::time::timeout(Duration::from_secs(3),TcpStream::connect(addr)).await;
            if let Ok(Err(e))=result{if e.kind()==std::io::ErrorKind::ConnectionRefused{return}}
            assert!(Instant::now()<end,"fixture port did not close");tokio::time::sleep(Duration::from_millis(50)).await;}
    }
    #[cfg(windows)]
    #[tokio::test]
    async fn product_transport_loopback_independent_endpoints_and_closed_lifecycle(){
        let a=key();let b=key();let aid=id("first");let bid=id("second");let remote=spare().await;
        let ba=Arc::new(Mutex::new(book(&a,bid.clone(),&b)));let bb=Arc::new(Mutex::new(book(&b,aid.clone(),&a)));
        let pa=plan(&ba.lock().unwrap(),a.clone(),bid.clone());let pb=plan(&bb.lock().unwrap(),b.clone(),aid.clone());
        // Before an explicit purpose lease neither side can connect. A
        // denied native grant must fail before any resource acquisition.
        refused(remote.into()).await;println!("PAIRED MCP PRODUCT stage: pregrant closed");
        assert!(PurposeLease::grant(plan(&ba.lock().unwrap(),a.clone(),bid.clone()),Arc::new(|_|false)).is_err());
        let cache=Arc::new(StatusCache::new(51,[0,8,284]));cache.publish(51,false).unwrap();
        let host=crate::mcp_peer_ipc::PeerHost::default();
        use crate::connectivity_hot_idle::{Gate,Counts,Operation,Reservation,Provider as GateProvider};
        let gate=Gate::default();
        let owner=crate::main_hot_transaction::MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main".into(),project_id:"project".into(),tab_id:"tab".into(),activity_id:"4200".into(),session_id:"scope-test".into(),document_generation:"a".repeat(48),version:"0.8.284".into()};
        let gate_provider=GateProvider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()};
        let probe=||host.hot_zero_other().map(|other|Counts{other,..Counts::default()});
        let Reservation::Ready(w)=gate.reserve(&owner,&gate_provider,probe).unwrap()else{panic!("unused scope must be idle")};
        assert!(gate.admit(Operation::McpClient).is_err());gate.abort(&w).unwrap();
        let admission=gate.admit(Operation::McpClient).unwrap();
        let provider=Provider::open(lease(ba.clone(),pa,host.activity().unwrap()),remote.port(),51,cache.clone()).await.unwrap();
        let receiver=Receiver::connect(lease(bb.clone(),pb,host.activity().unwrap()),remote).await.unwrap();
        drop(admission);assert_eq!(gate.reserve(&owner,&gate_provider,probe).unwrap(),Reservation::Deferred);
        assert!(receiver.active()&&provider.active());
        let(url,token)=receiver.copy().unwrap();assert_eq!(token.len(),64);
        let list=json!({"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}});
        assert_eq!(post(&url,"not-token",list.clone()).await.0,401);
        let (code,result)=post(&url,&token,list).await;assert_eq!(code,200);assert_eq!(result["result"]["tools"].as_array().unwrap().len(),1);
        let status=json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":codec::TOOL,"arguments":{}}});
        let(code,value)=post(&url,&token,status.clone()).await;assert_eq!(code,200);assert_eq!(value["result"]["structuredContent"],json!({"version":[0,8,284],"connected":false}));
        cache.publish(51,true).unwrap();
        assert_eq!(post(&url,&token,status.clone()).await.1["result"]["structuredContent"]["connected"],true);
        let bad=json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"kernel_call","arguments":{"tool":"data.delete"}}});
        assert_eq!(post(&url,&token,bad).await.1["error"]["code"],-32601);
        let local=receiver.addr;
        // Actual provider stop withdraws network service. Receiver must stop
        // reporting connected and close its own local URI automatically.
        let pending_tls=TcpStream::connect(remote).await.unwrap();
        let pending_http=TcpStream::connect(local).await.unwrap();
        provider.stop().await;drop(pending_tls);refused(remote.into()).await;println!("PAIRED MCP PRODUCT stage: provider stopped");
        let end=Instant::now()+Duration::from_secs(8);while receiver.active(){assert!(Instant::now()<end,"receiver did not notice remote stop");tokio::time::sleep(Duration::from_millis(80)).await;}
        refused(local).await;println!("PAIRED MCP PRODUCT stage: local adapter closed");assert!(receiver.copy().is_err());
        let end=Instant::now()+Duration::from_secs(8);
        while receiver.cleanup_pending()||host.hot_zero_other().unwrap()!=0{
            assert!(Instant::now()<end,"remote stop did not retire receiver native activity");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        // The old local handle still exists, exactly as in a retained slot.
        // No local Disconnect click is needed after completed remote stop.
        assert_eq!(host.hot_zero_other().unwrap(),0,"actual native listener, health and HTTP children have retired");
        receiver.stop().await;drop(pending_http);
        let Reservation::Ready(w)=gate.reserve(&owner,&gate_provider,probe).unwrap()else{panic!("stopped scope must become idle")};
        assert!(gate.verify_idle(&w,probe));gate.abort(&w).unwrap();
        println!("PAIRED MCP PRODUCT TRANSPORT: exactBoundSyntheticEndpoints=true standardLocalHTTP=true toolListCount=1 remoteStopClosesAdapter=true");
    }
}
