//! Disposable, cfg(test)-only end-to-end candidate. Standard local MCP HTTP,
//! exact pinned synthetic remote and existing read-only StatusCache.
//! Doesn't invoke renderer/Kernel, instrument, project, file, or process tools.
use super::*;
use super::super::endpoint::StatusCache;
use crate::mcp_http;
use std::sync::atomic::AtomicBool;
use std::net::SocketAddr;
use tokio::task::JoinHandle;
const PURPOSE:&[u8]=b"dkds-paired-readonly-status-mcp-proof/1";
const TOOL:&str="dkts_connection_status";
const TOKEN:&str="fixture-only-local-token-c4e25e71b23f123f";

#[derive(Clone)]
struct Lease {
    grant:Arc<Grant>,on:Arc<AtomicBool>,
    deadline:Instant,
}
impl Lease {
    // A second, test-local explicit purpose lease; old status book alone
    // cannot create it, and dropping/revoking it never alters that book.
    fn fixture(grant:Grant,mock_owned_purpose_consent:bool)->Result<Self>{
        if !mock_owned_purpose_consent||!grant.live(){return Err(reject().into())}
        Ok(Self{grant:Arc::new(grant),on:Arc::new(AtomicBool::new(true)),deadline:Instant::now()+Duration::from_secs(30)})
    }
    fn current(&self)->bool{self.on.load(Ordering::Acquire)&&Instant::now()<self.deadline&&self.grant.live()}
    fn revoke(&self){self.on.store(false,Ordering::Release)}
    fn server_tls(&self)->Result<Arc<ServerConfig>>{let mut c=self.grant.server_tls()?;
       Arc::get_mut(&mut c).ok_or_else(reject)?.alpn_protocols=vec![PURPOSE.to_vec()];Ok(c)}
    fn client_tls(&self)->Result<Arc<ClientConfig>>{let mut c=self.grant.client_tls()?;
       Arc::get_mut(&mut c).ok_or_else(reject)?.alpn_protocols=vec![PURPOSE.to_vec()];Ok(c)}
}
#[derive(Clone,Copy,PartialEq,Eq)]
enum Op{Init,Ping,List,Status}
fn error(id:Value,code:i32,message:&str)->Value{json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})}
fn rpc_error_request(v:&Value)->Value{error(v.get("id").cloned().unwrap_or(Value::Null),-32601,"This paired connection permits only DKTS connection status")}
fn id_ok(v:&Value)->bool{v.is_u64()||v.as_str().is_some_and(|s|!s.is_empty()&&s.len()<=64)}
fn parse_op(v:&Value)->Option<Op>{
    let obj=v.as_object()?;if v.get("jsonrpc")?.as_str()!=Some("2.0") || !id_ok(v.get("id")?) || obj.keys().any(|k|!matches!(k.as_str(),"jsonrpc"|"method"|"id"|"params")){return None}
    let empty=|p:Option<&Value>|p.is_none_or(|p|p.as_object().is_some_and(|o|o.is_empty()));
    match v.get("method")?.as_str()?{
        "initialize"=>{
            let p=v.get("params")?.as_object()?;
            if p.len()!=3||p.get("protocolVersion")?.as_str()!=Some(mcp_http::VERSION)||!p.get("capabilities")?.is_object(){return None}
            let info=p.get("clientInfo")?.as_object()?;if info.len()!=2||info.get("name")?.as_str()?.len()>100||info.get("version")?.as_str()?.len()>40{return None}
            Some(Op::Init)
        }
        "ping" if empty(v.get("params"))=>Some(Op::Ping),
        "tools/list" if empty(v.get("params"))=>Some(Op::List),
        "tools/call"=>{
            let p=v.get("params")?.as_object()?;
            if p.len()!=2||p.get("name")?.as_str()!=Some(TOOL)||!p.get("arguments")?.as_object()?.is_empty(){return None}
            Some(Op::Status)
        }
        _=>None
    }
}
fn response(v:&Value,op:Op,cache:&StatusCache,owner:u64)->Result<Value>{
    let r=match op{
        Op::Init=>json!({"protocolVersion":mcp_http::VERSION,"capabilities":{"tools":{"listChanged":false}},
                      "serverInfo":{"name":"DKDS paired status fixture","version":"1"}}),
        Op::Ping=>json!({}),
        Op::List=>json!({"tools":[{"name":TOOL,"description":"Read the paired DKTS version and whether it is connected. No instrument operation.",
            "inputSchema":{"type":"object","properties":{},"additionalProperties":false}}]}),
        Op::Status=>{
            let status=cache.snapshot(owner)?;
            let raw=json!({"version":status.version,"connected":status.connected});
            json!({"content":[{"type":"text","text":raw.to_string()}],"structuredContent":raw,"isError":false})
        }
    };
    Ok(json!({"jsonrpc":"2.0","id":v["id"].clone(),"result":r}))
}
async fn remote_one(tcp:TcpStream,lease:Lease,cache:Arc<StatusCache>,owner:u64,provider_calls:Arc<AtomicUsize>,after_read:impl Future<Output=()>)->Result<()>{
    if !lease.current()||!exact_server(&tcp,&lease.grant){return Err(reject().into())}
    let end=Instant::now()+DEADLINE;
    let mut stream=timeout_at(end,TlsAcceptor::from(lease.server_tls()?).accept(tcp)).await??;
    let live=|s:&tokio_rustls::server::TlsStream<TcpStream>|{let(t,c)=s.get_ref();lease.current()&&exact_server(t,&lease.grant)&&c.alpn_protocol()==Some(PURPOSE)&&peer_cert(c.peer_certificates(),lease.grant.card.public_key)};
    if !live(&stream){return Err(reject().into())}
    let bytes=read_frame(&mut stream,end).await?;
    if !live(&stream){return Err(reject().into())}
    let v:Value=serde_json::from_slice(&bytes)?;let op=parse_op(&v).ok_or_else(reject)?;
    after_read.await;
    if !live(&stream)||!cache.current(owner){return Err(reject().into())}
    let r=response(&v,op,&cache,owner)?;
    if !live(&stream)||!cache.current(owner){return Err(reject().into())}
    if op==Op::Status{provider_calls.fetch_add(1,Ordering::SeqCst);}
    let out=serde_json::to_vec(&r)?;write_frame(&mut stream,end,&out).await
}
async fn remote_request(lease:&Lease,v:&Value)->Result<Value>{
    if !lease.current()||lease.grant.exact_server.ip()!=&Ipv4Addr::LOCALHOST{return Err(reject().into())}
    let end=Instant::now()+DEADLINE;
    let tcp=timeout_at(end,TcpStream::connect(lease.grant.exact_server)).await??;
    let mut stream=timeout_at(end,TlsConnector::from(lease.client_tls()?).connect(ServerName::try_from(NAME)?,tcp)).await??;
    let live=|s:&tokio_rustls::client::TlsStream<TcpStream>|{let(t,c)=s.get_ref();lease.current()&&t.peer_addr().ok()==Some(lease.grant.exact_server.into())&&t.local_addr().ok().is_some_and(|a|a.ip()==Ipv4Addr::LOCALHOST)&&c.alpn_protocol()==Some(PURPOSE)&&peer_cert(c.peer_certificates(),lease.grant.card.public_key)};
    if !live(&stream){return Err(reject().into())}
    write_frame(&mut stream,end,&serde_json::to_vec(v)?).await?;
    let out=read_frame(&mut stream,end).await?;
    let r:Value=serde_json::from_slice(&out)?;
    if !live(&stream)||r.get("id")!=v.get("id")||r["jsonrpc"]!="2.0"||r.get("result").is_none(){return Err(reject().into())}
    Ok(r)
}
struct Local {addr:SocketAddr,task:JoinHandle<()>}
impl Drop for Local{fn drop(&mut self){self.task.abort()}}
async fn local(lease:Lease,remote_requests:Arc<AtomicUsize>)->Local{
    let listener=mcp_http::bind(0,false).await.unwrap();let addr=listener.local_addr().unwrap();assert!(addr.ip().is_loopback());
    let task=tokio::spawn(mcp_http::serve(listener,addr,Arc::<str>::from(TOKEN),None,move|parcel|{
        let lease=lease.clone();let count=remote_requests.clone();
        async move{
            let (body,version)=parcel.paired_fixture_request();
            if body.len()>LIMIT||(!version.is_empty()&&version!=mcp_http::VERSION){return Err("Invalid paired metadata request".into())}
            let v:Value=serde_json::from_str(body).map_err(|_|"Invalid paired metadata request")?;
            if parse_op(&v).is_none(){return Ok(rpc_error_request(&v))}
            if !lease.current(){return Err("Paired status permission revoked".into())}
            count.fetch_add(1,Ordering::SeqCst);
            // Native status only, no generic local dispatcher, renderer or
            // broad 'kernel_call' capability. Return original scoped result.
            remote_request(&lease,&v).await.map_err(|_|"Paired status unavailable".into())
        }
    }));Local{addr,task}
}
async fn http(addr:SocketAddr,token:&str,v:Value)->(u16,Value){
    let body=serde_json::to_vec(&v).unwrap();assert!(addr.ip().is_loopback());
    let mut tcp=tokio::time::timeout(DEADLINE,TcpStream::connect(addr)).await.unwrap().unwrap();
    let request=format!("POST /mcp HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nmcp-protocol-version: {}\r\nx-dkds-token: {token}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",mcp_http::VERSION,body.len());
    tcp.write_all(request.as_bytes()).await.unwrap();tcp.write_all(&body).await.unwrap();
    let mut out=Vec::new();tokio::time::timeout(DEADLINE,tcp.read_to_end(&mut out)).await.unwrap().unwrap();
    let header=out.windows(4).position(|b|b==b"\r\n\r\n").unwrap();
    let status=std::str::from_utf8(&out[..header]).unwrap().split_whitespace().nth(1).unwrap().parse().unwrap();
    let r=if out.len()==header+4{Value::Null}else{serde_json::from_slice(&out[header+4..]).unwrap()};
    (status,r)
}
fn request(id:u32,method:&str,params:Value)->Value{json!({"jsonrpc":"2.0","id":id,"method":method,"params":params})}
fn status_req(id:u32)->Value{request(id,"tools/call",json!({"name":TOOL,"arguments":{}}))}
fn tool_count(v:&Value)->usize{v["result"]["tools"].as_array().map_or(0,|v|v.len())}
fn cache(owner:u64)->Arc<StatusCache>{let c=Arc::new(StatusCache::new(owner,[0,8,284]));c.publish(owner,false).unwrap();c}
async fn accept_n(l:TcpListener,n:usize,lease:Lease,cache:Arc<StatusCache>,owner:u64,calls:Arc<AtomicUsize>){
    for _ in 0..n{
        let(t,_)=tokio::time::timeout(DEADLINE,l.accept()).await.unwrap().unwrap();
        remote_one(t,lease.clone(),cache.clone(),owner,calls.clone(),async{}).await.unwrap();
    }
}
#[tokio::test]
async fn actual_local_streamable_http_to_pinned_remote_readonly_status(){
    let(p,l)=Pair::new().await;let a=Lease::fixture(client_grant(&p),true).unwrap();let b=Lease::fixture(server_grant(&p),true).unwrap();
    let owner=31;let cache=cache(owner);let calls=Arc::new(AtomicUsize::new(0));let remote=Arc::new(AtomicUsize::new(0));
    let t=tokio::spawn(accept_n(l,4,b,cache.clone(),owner,calls.clone()));let local=local(a,remote.clone()).await;
    let init=http(local.addr,TOKEN,json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":mcp_http::VERSION,"capabilities":{},"clientInfo":{"name":"test-client","version":"1"}}})).await;
    assert_eq!(init.0,200);assert_eq!(init.1["result"]["protocolVersion"],mcp_http::VERSION);
    assert_eq!(http(local.addr,TOKEN,json!({"jsonrpc":"2.0","method":"notifications/initialized"})).await.0,202);
    let list=http(local.addr,TOKEN,request(2,"tools/list",json!({}))).await;
    assert_eq!(list.0,200);assert_eq!(tool_count(&list.1),1);assert_eq!(list.1["result"]["tools"][0]["name"],TOOL);
    let first=http(local.addr,TOKEN,status_req(3)).await;assert_eq!(first.0,200);
    assert_eq!(first.1["result"]["structuredContent"],json!({"version":[0,8,284],"connected":false}));
    assert_eq!(serde_json::from_str::<Value>(first.1["result"]["content"][0]["text"].as_str().unwrap()).unwrap(),first.1["result"]["structuredContent"]);
    cache.publish(owner,true).unwrap();
    let second=http(local.addr,TOKEN,status_req(4)).await;assert_eq!(second.0,200);assert_eq!(second.1["result"]["structuredContent"],json!({"version":[0,8,284],"connected":true}));
    assert_eq!(remote.load(Ordering::SeqCst),4);assert_eq!(calls.load(Ordering::SeqCst),2);t.await.unwrap();
    println!("PAIRED STATUS MCP E2E: actualLocalHttp=true pairedMutualTLS=true distinctPurpose=true toolListCount=1 unchangedTypedStatus=true changingConnectionBool=true kernelDispatch=false");
}
#[tokio::test]
async fn local_and_remote_reject_out_of_scope_without_provider(){
    let(p,l)=Pair::new().await;assert!(Lease::fixture(client_grant(&p),false).is_err());
    let a=Lease::fixture(client_grant(&p),true).unwrap();let b=Lease::fixture(server_grant(&p),true).unwrap();
    let cache=cache(32);let calls=Arc::new(AtomicUsize::new(0));let remote=Arc::new(AtomicUsize::new(0));let calls2=calls.clone();
    let task=tokio::spawn(async move{let(t,_)=tokio::time::timeout(DEADLINE,l.accept()).await.unwrap().unwrap();remote_one(t,b,cache,32,calls2,async{}).await});
    let local=local(a.clone(),remote.clone()).await;
    assert_eq!(http(local.addr,"wrong-token",status_req(5)).await.0,401);
    let invalid=[
        request(6,"tools/call",json!({"name":"kernel_call","arguments":{"tool":"data.delete"}})),
        request(7,"tools/call",json!({"name":"data.delete","arguments":{}})),
        request(8,"tools/call",json!({"name":TOOL,"arguments":{"extra":true}})),
        request(9,"resources/read",json!({"uri":"dkds://project"})),
        request(10,"tools/list",json!({"cursor":"extra"})),
        request(13,"tools/call",json!({"name":TOOL,"other":{}}))
    ];
    for v in &invalid{let(code,r)=http(local.addr,TOKEN,v.clone()).await;assert_eq!(code,200);assert_eq!(r["error"]["code"],-32601);}
    assert_eq!(remote.load(Ordering::SeqCst),0);assert_eq!(calls.load(Ordering::SeqCst),0);
    // A legitimate test peer submitting a prohibited raw request to the
    // test-only remote protocol still never reaches the status provider.
    assert!(remote_request(&a,&invalid[0]).await.is_err());assert!(task.await.unwrap().is_err());assert_eq!(calls.load(Ordering::SeqCst),0);
}
#[tokio::test]
async fn distinct_remote_permission_revocation_blocks_inflight_http_and_later_status(){
    let(p,l)=Pair::new().await;let a=Lease::fixture(client_grant(&p),true).unwrap();let b=Lease::fixture(server_grant(&p),true).unwrap();
    let cache=cache(33);let calls=Arc::new(AtomicUsize::new(0));let remote=Arc::new(AtomicUsize::new(0));
    let calls2=calls.clone();let b2=b.clone();let(entered,seen)=tokio::sync::oneshot::channel();let(go,wait)=tokio::sync::oneshot::channel();
    let task=tokio::spawn(async move{let(t,_)=tokio::time::timeout(DEADLINE,l.accept()).await.unwrap().unwrap();remote_one(t,b2,cache,33,calls2,async move{entered.send(()).unwrap();wait.await.unwrap();}).await});
    let local=local(a.clone(),remote.clone()).await;let requested=tokio::spawn(http(local.addr,TOKEN,status_req(11)));
    tokio::time::timeout(DEADLINE,seen).await.unwrap().unwrap();
    b.revoke();assert!(b.grant.live());go.send(()).unwrap();
    let(code,value)=requested.await.unwrap();assert_eq!(code,500);assert!(value.get("result").is_none());assert!(task.await.unwrap().is_err());
    assert_eq!(calls.load(Ordering::SeqCst),0);
    a.revoke();assert!(a.grant.live());
    let(code,value)=http(local.addr,TOKEN,status_req(12)).await;assert_eq!(code,500);assert!(value.get("result").is_none());assert_eq!(remote.load(Ordering::SeqCst),1);
}
