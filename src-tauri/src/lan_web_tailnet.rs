// The optional private HTTPS server has its own loopback TCP listener, pairing
// state and cookies. Plain HTTP cannot reach routes even from local browsers.
use super::*;
use crate::lan_project_tailnet::{delivery::TransportFailure,RouteKind};
#[cfg(windows)]
use crate::lan_project_tailnet::native_route::NativeAuthority;
use std::future::Future;

const COOKIE:&str="__Host-dkds_project_pair";
const PAGE:&str=r#"<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>DKDS 私有项目配对</title><h1>私有项目配对</h1><p>在桌面端确认同一个 Tailnet 账号，然后输入桌面端配对码。</p><form method="post" action="/api/pair"><label>配对码 <input name="key" inputmode="numeric" required pattern="[0-9]{4}" maxlength="4"></label><button>配对</button></form>"#;
const PRIVATE_CLIENTS:usize=8;
const PRIVATE_PAIR_TTL:Duration=Duration::from_secs(8*60*60);
fn failure(f:TransportFailure)->Reply{
    let (p,_)=f.response().into_parts();
    Response::from_parts(p,Full::new(Bytes::new()))
}
fn secure_cookie(token:&str)->Option<header::HeaderValue>{
    if token.len()!=48||!token.bytes().all(|v|v.is_ascii_hexdigit()&&!v.is_ascii_uppercase()){return None;}
    header::HeaderValue::from_str(&format!("{COOKIE}={token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800")).ok()
}
fn private_pair_cookie(req:&Request<Incoming>)->Option<&str>{
    let mut values=req.headers().get_all(header::COOKIE).iter();
    let raw=values.next()?.to_str().ok()?;
    if values.next().is_some(){return None;}
    let mut hits=raw.split(';').filter_map(|part|{
        let (name,value)=part.trim().split_once('=')?;
        (name==COOKIE).then_some(value)
    });
    let value=hits.next()?;
    if hits.next().is_some(){return None;}
    secure_cookie(value).map(|_|value)
}
fn private_pair(pair:&Mutex<Pair>,project:&current_project::CurrentProject,key:&str)->Result<String,StatusCode>{
    let mut pair=pair.lock().map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?;
    if !pair.live(){
        pair.sessions.clear();
        pair.private_expiry=None;
        project.revoke();
    }
    if !pair.sessions.is_empty(){return Err(StatusCode::CONFLICT);}
    let token=pair.start_session(key)?;
    pair.private_expiry=Some(Instant::now()+PRIVATE_PAIR_TTL);
    Ok(token)
}
fn private_logout(pair:&Mutex<Pair>,project:&current_project::CurrentProject,session:&str)->bool{
    let Ok(mut p)=pair.lock() else{return false};
    if !p.sessions.remove(session){return false;}
    p.private_expiry=None;
    project.revoke_session(session);
    true
}
#[cfg(windows)]
impl Service {
    pub(crate) async fn start_private(port:u16,login:String,reviewed_version:&str)->Result<Self,String>{
        if port<1024{return Err("请选择有效的本机转发端口。".into());}
        let address=Ipv4Addr::LOCALHOST;
        let listener=TcpListener::bind((address,port)).await.map_err(|_|"无法绑定私有分享回环端口。")?;
        let SocketAddr::V4(local)=listener.local_addr().map_err(|_|"私有分享地址不可用。")? else {
            return Err("私有分享需要 IPv4 回环。".into());
        };
        let authority=Arc::new(NativeAuthority::authorize(login,local,&[reviewed_version]).await
            .ok_or("当前 Tailscale 版本、私有 HTTPS 路由或本机只读权限未通过核验。")?);
        let pair=Arc::new(Mutex::new(Pair::new()?));
        let project=Arc::new(current_project::CurrentProject::default());
        let (a,p,s)=(Arc::clone(&authority),Arc::clone(&pair),Arc::clone(&project));
        let task=tokio::spawn(async move {
            let mut clients=JoinSet::new();
            loop {
                if a.is_revoked(){s.revoke();break;}
                tokio::select! {
                    _=clients.join_next(),if !clients.is_empty()=>{},
                    incoming=listener.accept()=>{
                        let Ok((socket,peer))=incoming else{break;};
                        if clients.len()>=PRIVATE_CLIENTS||!peer.ip().is_loopback(){continue;}
                        let (a,p,s)=(Arc::clone(&a),Arc::clone(&p),Arc::clone(&s));
                        clients.spawn(async move {
                            let handler=service_fn(move|req|private_route(req,Arc::clone(&a),Arc::clone(&p),Arc::clone(&s),SocketAddr::V4(local),peer));
                            let conn=http1::Builder::new().timer(TokioTimer::new())
                                .header_read_timeout(Duration::from_secs(4)).max_headers(24).max_buf_size(16*1024)
                                .serve_connection(TokioIo::new(socket),handler);
                            let _=tokio::time::timeout(Duration::from_secs(16),conn).await;
                        });
                    }
                }
            }
            a.revoke();s.revoke();
        });
        Ok(Self{address,port,open_access:false,pair,current_project:Some(project),task:Some(task),remote:Some(authority)})
    }
}

#[cfg(windows)]
async fn private_route(request:Request<Incoming>, authority:Arc<NativeAuthority>, pair:Arc<Mutex<Pair>>,
 project:Arc<current_project::CurrentProject>,local:SocketAddr,peer:SocketAddr)->Result<Reply,Infallible>{
    let (parts,body)=request.into_parts();
    let admission=match authority.admit(&parts,local,peer).await {
        Ok(p)=>p,Err(f)=>{if authority.is_revoked(){project.revoke();}return Ok(failure(f));}
    };
    let request=Request::from_parts(parts,body);
    let route=admission.kind().clone();
    let reply=private_dispatch(request,&pair,&project,route,admission.revalidate()).await;
    if authority.is_revoked(){project.revoke();return Ok(failure(TransportFailure::Revoked));}
    Ok(reply)
}

async fn private_dispatch(request:Request<Incoming>,pair:&Mutex<Pair>,project:&current_project::CurrentProject,
    route:RouteKind,revalidate:impl Future<Output=Result<(),TransportFailure>>)->Reply{
    match route{
        RouteKind::PairPage=>{
            let mut out=super::reply(StatusCode::OK,"text/html; charset=utf-8",PAGE);
            out.headers_mut().insert("Referrer-Policy",header::HeaderValue::from_static("same-origin"));
            out
        }
        RouteKind::ViewerScript=>super::reply(StatusCode::OK,"application/javascript; charset=utf-8",include_str!("lan-current-project.js")),
        RouteKind::ViewerPage=>super::reply(StatusCode::OK,"text/html; charset=utf-8",include_str!("lan-current-project.html")),
        RouteKind::ProtectedProject=>{
            let session=private_pair_cookie(&request);
            project.handle_checked(&request,&pair,false,Ipv4Addr::LOCALHOST,session,
                async {revalidate.await.map_err(failure)}).await
        }
        RouteKind::Logout=>{
            if let Err(f)=revalidate.await{return failure(f);}
            // A cleared client cookie alone does not acknowledge server-side
            // revocation. Only the exact existing pair gets a success status.
            let status=match private_pair_cookie(&request){
                Some(session) if private_logout(&pair,&project,session)=>StatusCode::OK,
                Some(_)=>StatusCode::FORBIDDEN,
                None=>StatusCode::UNAUTHORIZED,
            };
            let mut response=plain(status,"");
            response.headers_mut().insert(header::SET_COOKIE,header::HeaderValue::from_static(
                "__Host-dkds_project_pair=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"));
            response
        }
        RouteKind::PairRequest=>{
            if request.headers().get(header::CONTENT_TYPE).and_then(|v|v.to_str().ok())!=Some("application/x-www-form-urlencoded"){
                return plain(StatusCode::UNSUPPORTED_MEDIA_TYPE,"");
            }
            let Ok(body)=Limited::new(request.into_body(),128).collect().await else{return plain(StatusCode::PAYLOAD_TOO_LARGE,"")};
            let bytes=body.to_bytes();
            let key=std::str::from_utf8(&bytes).ok().and_then(|v|v.strip_prefix("key=")).unwrap_or("");
            if let Err(f)=revalidate.await{return failure(f);}
            match private_pair(&pair,&project,key){
                Ok(token)=>match secure_cookie(&token){
                    Some(cookie)=>{
                        let mut response=redirect("/desktop-project");
                        response.headers_mut().insert(header::SET_COOKIE,cookie);response
                    }
                    None=>plain(StatusCode::SERVICE_UNAVAILABLE,"")
                },
                Err(StatusCode::CONFLICT)=>plain(StatusCode::CONFLICT,"已有一个浏览器配对。"),
                Err(code)=>plain(code,""),
            }
        }
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn logout_and_fixed_expiry_revoke_view_and_free_only_session_slot(){
        let pair=Mutex::new(Pair::new().unwrap());
        let key=pair.lock().unwrap().key.clone();
        let project=current_project::CurrentProject::default();
        let provider=||ProjectProvider{read:Arc::new(|_|Box::pin(async{None})),live:Arc::new(||true)};
        let old=private_pair(&pair,&project,&key).unwrap();
        assert!(project.approve(&pair,&old,provider()).is_some());
        assert_eq!(private_pair(&pair,&project,&key),Err(StatusCode::CONFLICT));
        assert!(private_logout(&pair,&project,&old));
        assert!(!pair.lock().unwrap().has_session(&old));
        assert!(!project.active());
        let second=private_pair(&pair,&project,&key).unwrap();
        assert_ne!(second,old);
        assert!(project.approve(&pair,&second,provider()).is_some());
        pair.lock().unwrap().private_expiry=Some(Instant::now());
        assert!(!pair.lock().unwrap().has_session(&second));
        assert!(project.approve(&pair,&second,provider()).is_none());
        let third=private_pair(&pair,&project,&key).unwrap();
        assert_ne!(second,third);
        assert!(!project.active());
        assert!(!pair.lock().unwrap().has_session(&old));
        assert!(pair.lock().unwrap().has_session(&third));
    }
    #[tokio::test(flavor="current_thread")]
    async fn actual_http_private_logout_revokes_cookies_and_allows_repair() {
        use tokio::io::{AsyncWriteExt,AsyncReadExt};
        let pair=Arc::new(Mutex::new(Pair::new().unwrap()));
        let project=Arc::new(current_project::CurrentProject::default());
        let key=pair.lock().unwrap().key.clone();
        let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).await.unwrap();
        let addr=listener.local_addr().unwrap();
        let (p,s)=(pair.clone(),project.clone());
        let run=tokio::spawn(async move {
            while let Ok((socket,_))=listener.accept().await {
                let (p,s)=(p.clone(),s.clone());
                let service=service_fn(move|r:Request<Incoming>|{
                    let(p,s)=(p.clone(),s.clone());
                    async move{
                        let(parts,body)=r.into_parts();
                        let reply=if let Some(kind)=crate::lan_project_tailnet::classify_fixture(&parts){
                            private_dispatch(Request::from_parts(parts,body),&p,&s,kind,async{Ok(())}).await
                        }else{failure(TransportFailure::Denied)};
                        Ok::<_,Infallible>(reply)
                    }
                });
                tokio::spawn(async move{
                    let _=http1::Builder::new().serve_connection(TokioIo::new(socket),service).await;
                });
            }
        });
        let send=|method:&'static str,url:&'static str,extras:String,body:String|async move{
            let mut socket=tokio::net::TcpStream::connect(addr).await.unwrap();
            socket.write_all(format!("{method} {url} HTTP/1.1\r\nHost: fixture.private-tail.ts.net\r\nX-Forwarded-Host: fixture.private-tail.ts.net\r\nX-Forwarded-Proto: https\r\nX-Forwarded-For: 100.64.1.2\r\nTailscale-User-Login: fixture@example.test\r\nConnection: close\r\nContent-Length: {}\r\n{extras}\r\n{body}",body.len()).as_bytes()).await.unwrap();
            let mut output=String::new();
            socket.read_to_string(&mut output).await.unwrap();
            output
        };
        const ORIGIN:&str="Origin: https://fixture.private-tail.ts.net\r\n";
        let pairing=||send("POST","/api/pair",format!("{ORIGIN}Content-Type: application/x-www-form-urlencoded\r\n"),format!("key={key}"));
        let cookie=|reply:String|reply.lines().find_map(|line|line.strip_prefix("set-cookie: ")).unwrap().split(';').next().unwrap().to_owned();
        let secure=cookie(pairing().await);
        let first=secure.split_once('=').unwrap().1;
        let read=Arc::new(|_|Box::pin(async{Some(ProjectOutput::Catalog(crate::lan_project_snapshot::Catalog::for_analysis(
            br#"{"projectId":"synthetic","tables":[],"workflows":[]}"#,"synthetic").unwrap()))}) as current_project::PendingReply);
        let view=project.approve(&pair,first,ProjectProvider{read,live:Arc::new(||true)}).unwrap();
        let old_headers=format!("Cookie: {secure}\r\nX-DKDS-Project-View: {view}\r\n");
        assert!(send("GET","/api/desktop-project",old_headers.clone(),String::new()).await.starts_with("HTTP/1.1 200"));
        assert!(send("POST","/api/logout",format!("Origin: https://wrong.example\r\nCookie: {secure}\r\n"),String::new()).await.starts_with("HTTP/1.1 403"));
        let absent=send("POST","/api/logout",ORIGIN.into(),String::new()).await;
        assert!(absent.starts_with("HTTP/1.1 401")&&absent.contains("Max-Age=0"));
        let nonmatching=send("POST","/api/logout",format!("{ORIGIN}Cookie: {COOKIE}={}\r\n","aa".repeat(24)),String::new()).await;
        assert!(nonmatching.starts_with("HTTP/1.1 403")&&nonmatching.contains("Max-Age=0"));
        assert!(send("GET","/api/desktop-project",old_headers.clone(),String::new()).await.starts_with("HTTP/1.1 200"));
        let logout=send("POST","/api/logout",format!("{ORIGIN}Cookie: {secure}\r\n"),String::new()).await;
        assert!(logout.starts_with("HTTP/1.1 200")&&logout.contains("Max-Age=0"));
        assert!(send("GET","/api/desktop-project",old_headers.clone(),String::new()).await.starts_with("HTTP/1.1 403"));
        let second=cookie(pairing().await);assert_ne!(secure,second);
        assert!(send("GET","/api/desktop-project",format!("Cookie: {second}\r\nX-DKDS-Project-View: {view}\r\n"),String::new()).await.starts_with("HTTP/1.1 403"));
        pair.lock().unwrap().private_expiry=Some(Instant::now());
        let third=cookie(pairing().await);assert_ne!(second,third);
        assert!(send("GET","/api/desktop-project",old_headers,String::new()).await.starts_with("HTTP/1.1 403"));
        run.abort();
    }
    #[test]
    fn private_cookie_cannot_be_sent_in_plaintext_or_read_by_js(){
        let c=secure_cookie(&"ab".repeat(24)).unwrap();
        let c=c.to_str().unwrap();
        assert!(c.starts_with("__Host-dkds_project_pair="));
        assert!(c.ends_with("; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800"));
        assert!(secure_cookie("dkds_pair").is_none());
    }
}
