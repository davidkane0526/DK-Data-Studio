//! TEST ONLY: two synthetic peers, ephemeral localhost, metadata handshake.
//! No production IPC, project bytes, capability registry, hardware or tool call.
use super::*;
use ring::{rand::SystemRandom, signature::Ed25519KeyPair};
use serde_json::{json, Value};
use std::{future::Future,sync::{Mutex,atomic::{AtomicUsize,Ordering}}};
use tokio::net::TcpListener;
const FIXTURE_ALPN:&[u8]=b"dkds-paired-mcp-handshake-proof/1";

fn key()->Arc<DeviceKey>{
    let seed=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
    Arc::new(DeviceKey::from_pkcs8(seed.as_ref()).unwrap())
}
fn identity(name:&str)->Identity{Identity{stable_peer:name.into(),user:7}}
fn book(local:&DeviceKey,id:&Identity,other:&DeviceKey)->Book{
    let b=Book::empty(local.public_key()).unwrap();
    b.approve(b.plan(Card::own(id.clone(),other).unwrap()).unwrap().unwrap(),true).unwrap().unwrap()
}
struct Pair {
    a:Identity,b:Identity,
    server:Arc<DeviceKey>,client:Arc<DeviceKey>,
    sb:Arc<Mutex<Book>>,cb:Arc<Mutex<Book>>,
    port:SocketAddrV4,
}
impl Pair {
    async fn new()->(Self,TcpListener){
        let a=identity("fixture-server");let b=identity("fixture-client");
        let server=key();let client=key();
        let sb=Arc::new(Mutex::new(book(&server,&b,&client)));
        let cb=Arc::new(Mutex::new(book(&client,&a,&server)));
        let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).await.unwrap();
        let std::net::SocketAddr::V4(port)=listener.local_addr().unwrap()else{panic!()};
        (Self{a,b,server,client,sb,cb,port},listener)
    }
}
struct Grant {
    key:Arc<DeviceKey>,remote:Identity,card:Card,
    exact_server:SocketAddrV4,revision:u64,fp:[u8;32],
    book:Arc<Mutex<Book>>,
}
impl Grant {
    // Simulated local consent, never a public input or serialized request.
    // The real status trust book deliberately cannot create this scope alone.
    fn fixture_only(book:Arc<Mutex<Book>>,key:Arc<DeviceKey>,remote:Identity,
        revision:u64,fp:[u8;32],exact_server:SocketAddrV4,mock_owned_approval:bool)->Result<Self>{
        if !mock_owned_approval || exact_server.ip()!=&Ipv4Addr::LOCALHOST || exact_server.port()==0{return Err(reject().into())}
        let card={let b=book.lock().map_err(|_|reject())?;if b.revision!=revision{return Err(reject().into())}
            let c=lookup(&b,&key,&remote)?;if c.fingerprint().map_err(|_|reject())?!=fp{return Err(reject().into())} c};
        Ok(Self{key,remote,card,exact_server,revision,fp,book})
    }
    fn live(&self)->bool {
        self.book.lock().ok().is_some_and(|b| b.revision==self.revision&&lookup(&b,&self.key,&self.remote).ok().is_some_and(
            |c|c==self.card&&c.fingerprint().ok()==Some(self.fp)))
    }
    fn server_tls(&self)->Result<Arc<ServerConfig>>{
        let mut c=server_config(self.key.clone(),self.card.public_key)?;
        Arc::get_mut(&mut c).ok_or_else(reject)?.alpn_protocols=vec![FIXTURE_ALPN.to_vec()];Ok(c)
    }
    fn client_tls(&self)->Result<Arc<ClientConfig>>{
        let mut c=client_config(self.key.clone(),self.card.public_key)?;
        Arc::get_mut(&mut c).ok_or_else(reject)?.alpn_protocols=vec![FIXTURE_ALPN.to_vec()];Ok(c)
    }
}
fn grant(book:Arc<Mutex<Book>>,key:Arc<DeviceKey>,id:Identity,port:SocketAddrV4)->Grant{
    let (rev,fp)={let b=book.lock().unwrap();(b.revision,lookup(&b,&key,&id).unwrap().fingerprint().unwrap())};
    Grant::fixture_only(book,key,id,rev,fp,port,true).unwrap()
}
fn server_grant(p:&Pair)->Grant{grant(p.sb.clone(),p.server.clone(),p.b.clone(),p.port)}
fn client_grant(p:&Pair)->Grant{grant(p.cb.clone(),p.client.clone(),p.a.clone(),p.port)}
fn exact_server(tcp:&TcpStream,g:&Grant)->bool{
    tcp.local_addr().ok()==Some(g.exact_server.into())&&tcp.peer_addr().ok().is_some_and(|p|p.ip()==Ipv4Addr::LOCALHOST)&&g.live()
}
const INIT:&str=r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"paired-proof","version":"1"}}}"#;
const PING:&str=r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#;
const INIT_REPLY:&str=r#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"DKDS synthetic handshake only","version":"1"}}}"#;
const PING_REPLY:&str=r#"{"jsonrpc":"2.0","id":2,"result":{}}"#;
fn same_json(bytes:&[u8],exact:&str)->bool {
    serde_json::from_slice::<Value>(bytes).ok().is_some_and(|v|v==serde_json::from_str::<Value>(exact).unwrap())
}
async fn server(tcp:TcpStream,g:Grant,calls:Arc<AtomicUsize>,before_first_response:impl Future<Output=()>)->Result<()>{
    if !exact_server(&tcp,&g){return Err(reject().into())}
    let end=Instant::now()+DEADLINE;
    let mut stream=timeout_at(end,TlsAcceptor::from(g.server_tls()?).accept(tcp)).await??;
    let live=|stream:&tokio_rustls::server::TlsStream<TcpStream>|{
        let (tcp,c)=stream.get_ref();exact_server(tcp,&g)&&c.alpn_protocol()==Some(FIXTURE_ALPN)&&peer_cert(c.peer_certificates(),g.card.public_key)
    };
    if !live(&stream){return Err(reject().into())}
    // No generic method or forwarding. Only these two fixed synthetic requests.
    let init=read_frame(&mut stream,end).await?;
    if !live(&stream)||!same_json(&init,INIT){return Err(reject().into())}
    before_first_response.await;
    if !live(&stream){return Err(reject().into())}
    calls.fetch_add(1,Ordering::SeqCst);write_frame(&mut stream,end,INIT_REPLY.as_bytes()).await?;
    let ping=read_frame(&mut stream,end).await?;
    if !live(&stream)||!same_json(&ping,PING){return Err(reject().into())}
    calls.fetch_add(1,Ordering::SeqCst);write_frame(&mut stream,end,PING_REPLY.as_bytes()).await?;
    Ok(())
}
async fn client(g:Grant,first:&str)->Result<(Value,Value)>{
    if !g.live()||g.exact_server.ip()!=&Ipv4Addr::LOCALHOST{return Err(reject().into())}
    let end=Instant::now()+DEADLINE;
    let tcp=timeout_at(end,TcpStream::connect(g.exact_server)).await??;
    if tcp.peer_addr().ok()!=Some(g.exact_server.into())||!tcp.local_addr().ok().is_some_and(|p|p.ip()==Ipv4Addr::LOCALHOST){return Err(reject().into())}
    let mut stream=timeout_at(end,TlsConnector::from(g.client_tls()?).connect(ServerName::try_from(NAME)?,tcp)).await??;
    let live=|stream:&tokio_rustls::client::TlsStream<TcpStream>| {
        let(tcp,c)=stream.get_ref();g.live()&&tcp.peer_addr().ok()==Some(g.exact_server.into())&&c.alpn_protocol()==Some(FIXTURE_ALPN)&&peer_cert(c.peer_certificates(),g.card.public_key)
    };
    if !live(&stream){return Err(reject().into())}
    write_frame(&mut stream,end,first.as_bytes()).await?;
    let reply=read_frame(&mut stream,end).await?;
    if !live(&stream)||!same_json(&reply,INIT_REPLY){return Err(reject().into())}
    write_frame(&mut stream,end,PING.as_bytes()).await?;
    let pong=read_frame(&mut stream,end).await?;
    if !live(&stream)||!same_json(&pong,PING_REPLY){return Err(reject().into())}
    Ok((serde_json::from_slice(&reply)?,serde_json::from_slice(&pong)?))
}
#[tokio::test]
async fn exact_mutually_paired_loopback_only_metadata_handshake(){
    let(p,l)=Pair::new().await;let sg=server_grant(&p);let cg=client_grant(&p);
    let calls=Arc::new(AtomicUsize::new(0));let c=calls.clone();
    let task=tokio::spawn(async move{let(tcp,_)=l.accept().await.unwrap();server(tcp,sg,c,async{}).await});
    let(r,pong)=client(cg,INIT).await.unwrap();task.await.unwrap().unwrap();
    assert_eq!(r["result"]["protocolVersion"],crate::mcp_http::VERSION);
    assert_eq!(r["result"]["capabilities"],json!({}));assert_eq!(pong["result"],json!({}));
    assert_eq!(calls.load(Ordering::SeqCst),2);
    println!("MCP PAIRED SYNTHETIC HANDSHAKE: localOnly=true exactMutualPin=true distinctGrant=true initialize=true ping=true noKernelDispatch=true");
}
#[tokio::test]
async fn status_book_alone_and_stale_grant_not_sufficient(){
    let(p,_)=Pair::new().await;let g=server_grant(&p);
    assert!(Grant::fixture_only(p.sb.clone(),p.server.clone(),p.b.clone(),g.revision,g.fp,p.port,false).is_err());
    assert!(Grant::fixture_only(p.sb.clone(),p.server.clone(),p.b.clone(),g.revision-1,g.fp,p.port,true).is_err());
    assert!(Grant::fixture_only(p.sb.clone(),p.server.clone(),p.b.clone(),g.revision,[9;32],p.port,true).is_err());
    assert!(Grant::fixture_only(p.sb.clone(),p.server.clone(),p.b.clone(),g.revision,g.fp,SocketAddrV4::new(Ipv4Addr::UNSPECIFIED,p.port.port()),true).is_err());
}
#[tokio::test]
async fn unsupported_method_never_reaches_any_dispatch(){
    let(p,l)=Pair::new().await;let sg=server_grant(&p);let cg=client_grant(&p);
    let calls=Arc::new(AtomicUsize::new(0));let c=calls.clone();
    let task=tokio::spawn(async move{let(tcp,_)=l.accept().await.unwrap();server(tcp,sg,c,async{}).await});
    assert!(client(cg,r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#).await.is_err());
    assert!(task.await.unwrap().is_err());assert_eq!(calls.load(Ordering::SeqCst),0);
}
#[tokio::test]
async fn revoked_after_init_never_returns_metadata(){
    let(p,l)=Pair::new().await;let sg=server_grant(&p);let cg=client_grant(&p);
    let calls=Arc::new(AtomicUsize::new(0));let c=calls.clone();
    let (entered,observed)=tokio::sync::oneshot::channel();let(go,wait)=tokio::sync::oneshot::channel();
    let task=tokio::spawn(async move{let(tcp,_)=l.accept().await.unwrap();server(tcp,sg,c,async move{entered.send(()).unwrap();wait.await.unwrap();}).await});
    let cli=tokio::spawn(client(cg,INIT));timeout_at(Instant::now()+DEADLINE,observed).await.unwrap().unwrap();
    let(mut guard,fp)=(p.sb.lock().unwrap(),Card::own(p.b.clone(),&p.client).unwrap().fingerprint().unwrap());
    *guard=guard.revoke(guard.revision,&p.b.stable_peer,fp).unwrap();drop(guard);go.send(()).unwrap();
    assert!(cli.await.unwrap().is_err());assert!(task.await.unwrap().is_err());
    assert_eq!(calls.load(Ordering::SeqCst),0);
}
#[tokio::test]
async fn wrong_key_and_existing_status_protocol_cannot_connect(){
    for wrong in [true,false]{
        let(p,l)=Pair::new().await;let sg=server_grant(&p);
        let calls=Arc::new(AtomicUsize::new(0));let c=calls.clone();
        let task=tokio::spawn(async move{let(tcp,_)=l.accept().await.unwrap();server(tcp,sg,c,async{}).await});
        let local=if wrong{key()}else{p.client.clone()};
        let mut tls=client_config(local,p.server.public_key()).unwrap();
        if wrong{Arc::get_mut(&mut tls).unwrap().alpn_protocols=vec![FIXTURE_ALPN.to_vec()];}
        let tcp=TcpStream::connect(p.port).await.unwrap();
        let end=Instant::now()+DEADLINE;
        if let Ok(mut conn)=timeout_at(end,TlsConnector::from(tls).connect(ServerName::try_from(NAME).unwrap(),tcp)).await.unwrap(){
            // TLS1.3 client may observe its local Finished before the server
            // receives/rejects its wrong client identity. Never require a
            // particular round-trip to signal denial; require no response.
            if write_frame(&mut conn,end,INIT.as_bytes()).await.is_ok(){assert!(read_frame(&mut conn,end).await.is_err());}
        }
        assert!(task.await.unwrap().is_err());assert_eq!(calls.load(Ordering::SeqCst),0);
    }
}

#[path = "mcp_peer_status_mcp_e2e_fixture.rs"]
mod paired_status_mcp_e2e_fixture;
