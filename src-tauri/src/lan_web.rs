// Static browser edition only. No desktop IPC, credentials, project files, or
// filesystem reads are exposed by this listener.
pub(crate) use current_project::{projection, Projection, ProjectOutput, ProjectProvider};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    header,
    server::conn::http1,
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::{
    collections::HashSet,
    convert::Infallible,
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;
use tokio::{
    net::TcpListener,
    task::{JoinHandle, JoinSet},
};

#[path = "lan_web_current_project.rs"]
pub(crate) mod current_project;

#[cfg(any(windows,test))]
#[path="lan_web_tailnet.rs"]
mod tailnet;

const MAX_CLIENTS: usize = 48;
const PAIR_BUDGET: u16 = 24;
const PAIR_WINDOW: Duration = Duration::from_secs(60);

pub type Assets = Arc<dyn Fn(&str) -> Option<(Vec<u8>, String)> + Send + Sync>;
type Reply = Response<Full<Bytes>>;

pub struct Service {
    pub address: Ipv4Addr,
    pub port: u16,
    pub open_access: bool,
    pair: Arc<Mutex<Pair>>,
    current_project: Option<Arc<current_project::CurrentProject>>,
    task: Option<JoinHandle<()>>,
    #[cfg(windows)]
    remote: Option<Arc<crate::lan_project_tailnet::native_route::NativeAuthority>>,
}
struct Pair {
    key: String,
    sessions: HashSet<String>,
    private_expiry: Option<Instant>,
    attempts: u16,
    window: Instant,
}
impl Pair {
    fn new() -> Result<Self, String> {
        let mut random = [0; 4];
        getrandom::fill(&mut random).map_err(|_| "无法生成网页版配对 Key。")?;
        Ok(Self {
            key: format!("{:04}", u32::from_le_bytes(random) % 10000),
            sessions: HashSet::new(),
            private_expiry: None,
            attempts: 0,
            window: Instant::now(),
        })
    }
    fn live(&self) -> bool {self.private_expiry.is_none_or(|deadline|Instant::now()<deadline)}
    fn has_session(&self, session:&str)->bool {self.live()&&self.sessions.contains(session)}
    fn session_count(&self)->usize {if self.live(){self.sessions.len()}else{0}}
    fn start_session(&mut self, key: &str) -> Result<String, StatusCode> {
        if self.window.elapsed() >= PAIR_WINDOW {
            self.window = Instant::now();
            self.attempts = 0;
        }
        if self.attempts >= PAIR_BUDGET {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        if key.len() != 4 || !bool::from(key.as_bytes().ct_eq(self.key.as_bytes())) {
            self.attempts += 1;
            return Err(StatusCode::FORBIDDEN);
        }
        if self.sessions.len() >= MAX_CLIENTS {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        let mut random = [0u8; 24];
        getrandom::fill(&mut random).map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        let token: String = random.iter().map(|n| format!("{n:02x}")).collect();
        self.sessions.insert(token.clone());
        Ok(token)
    }
}
impl Drop for Service {
    fn drop(&mut self) {
        self.revoke_project();
        #[cfg(windows)]
        if let Some(authority)=&self.remote {authority.revoke();}
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

pub fn allows_address(ip: Ipv4Addr) -> bool {
    ip == Ipv4Addr::LOCALHOST || ip.is_private()
}

impl Service {
    pub(crate) fn browser_url(&self) -> Result<String, String> {
        if !self.task.as_ref().is_some_and(|task| !task.is_finished())
            || !allows_address(self.address)
            || self.port < 1024
        {
            return Err("局域网网页服务未运行。".into());
        }
        #[cfg(windows)]
        if let Some(remote)=&self.remote {
            if remote.is_revoked(){return Err("Tailscale 私有分享已停止。".into());}
            return Ok(remote.pairing_url());
        }
        Ok(format!("http://{}:{}/", self.address, self.port))
    }

    pub async fn start(
        address: Ipv4Addr,
        port: u16,
        open_access: bool,
        assets: Assets,
    ) -> Result<Self, String> {
        Self::start_inner(address, port, open_access, assets, None, #[cfg(test)] None).await
    }

    pub(crate) async fn start_for_scope(address: Ipv4Addr, port: u16, open_access: bool, assets: Assets) -> Result<Self, String> {
        let project = (address == Ipv4Addr::LOCALHOST && !open_access)
            .then(||Arc::new(current_project::CurrentProject::default()));
        Self::start_inner(address,port,open_access,assets,project,#[cfg(test)] None).await
    }

    pub(crate) fn project_transport_available(&self)->bool {
        self.current_project.is_some() && self.browser_url().is_ok()
    }
    pub(crate) fn is_private_https(&self)->bool {
        #[cfg(windows)]
        { self.remote.is_some() }
        #[cfg(not(windows))]
        { false }
    }

    pub(crate) fn project_active(&self) -> bool {
        self.project_session().is_some() && self.current_project.as_ref().is_some_and(|p|p.active())
    }

    pub(crate) fn project_session(&self) -> Option<String> {
        if !self.project_transport_available(){return None;}
        let pair=self.pair.lock().ok()?;
        if pair.session_count()!=1{return None;}
        pair.sessions.iter().next().cloned()
    }

    pub(crate) fn approve_project(&self, session:&str, provider:ProjectProvider) -> Result<String,String> {
        let project=self.current_project.as_ref().ok_or("仅支持已配对的本机回环地址。")?;
        let key=project.approve(&self.pair,session,provider).ok_or("当前浏览器配对已变更。")?;
        let expiry=Arc::downgrade(project);
        tokio::spawn(async move {
            tokio::time::sleep(current_project::VIEW_TTL).await;
            if let Some(project)=expiry.upgrade(){project.prune();}
        });
        Ok(format!("{}desktop-project#view={key}",self.browser_url()?))
    }

    pub(crate) fn revoke_project(&self) {
        if let Some(project)=&self.current_project { project.revoke(); }
    }
    async fn start_inner(
        address: Ipv4Addr,
        port: u16,
        open_access: bool,
        assets: Assets,
        current_project: Option<Arc<current_project::CurrentProject>>,
        #[cfg(test)] project_fixture: Option<Arc<project_fixture::Fixture>>,
    ) -> Result<Self, String> {
        if !allows_address(address) || (port != 0 && port < 1024) {
            return Err("请选择本机回环或局域网 IPv4 地址及有效端口。".into());
        }
        let listener = TcpListener::bind((address, port))
            .await
            .map_err(|e| format!("无法启动网页版：{e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let pair = Arc::new(Mutex::new(Pair::new()?));
        let state = Arc::clone(&pair);
        let host = Arc::new(format!("{address}:{port}"));
        let current_project_route = current_project.clone();
        let task = tokio::spawn(async move {
            let mut clients = JoinSet::new();
            loop {
                tokio::select! {
                    _ = clients.join_next(), if !clients.is_empty() => {}
                    incoming = listener.accept() => {
                        let Ok((socket, peer)) = incoming else { break; };
                        if clients.len() >= MAX_CLIENTS || !matches!(peer, SocketAddr::V4(p) if p.ip().is_private() || p.ip().is_loopback()) {
                            continue;
                        }
                        let pair = Arc::clone(&state);
                        let assets = Arc::clone(&assets);
                        let host = Arc::clone(&host);
                        let current_project = current_project_route.clone();
                        #[cfg(test)]
                        let project_fixture = project_fixture.clone();
                        clients.spawn(async move {
                            let service = service_fn(move |request| route(
                                request, Arc::clone(&pair), Arc::clone(&host), open_access, Arc::clone(&assets),
                                address, current_project.clone(),
                                #[cfg(test)]
                                project_fixture.clone(),
                            ));
                            let result = http1::Builder::new().timer(TokioTimer::new())
                                .header_read_timeout(Duration::from_secs(4)).max_headers(24).max_buf_size(16 * 1024)
                                .serve_connection(TokioIo::new(socket), service);
                            let _ = tokio::time::timeout(Duration::from_secs(15), result).await;
                        });
                    }
                }
            }
        });
        Ok(Self {
            address,
            port,
            open_access,
            pair,
            current_project,
            task: Some(task),
            #[cfg(windows)]
            remote:None,
        })
    }
    pub async fn shutdown(mut self) {
        self.revoke_project();
        #[cfg(windows)]
        if let Some(authority)=&self.remote {authority.revoke();}
        if let Some(task) = self.task.take() {
            task.abort();
            let _ = task.await;
        }
    }
    pub fn status(&self) -> (String, usize) {
        self.pair
            .lock()
            .map(|p| {
                (
                    if self.open_access {
                        String::new()
                    } else {
                        p.key.clone()
                    },
                    p.session_count(),
                )
            })
            .unwrap_or_default()
    }
    pub fn rotate(&self) -> Result<(), String> {
        let mut lock = self.pair.lock().map_err(|_| "配对状态不可用。")?;
        let mut next = Pair::new()?;
        // A fresh Key must invalidate yesterday's QR even in the rare repeat.
        if next.key == lock.key {
            next.key = format!(
                "{:04}",
                (next.key.parse::<u32>().unwrap_or_default() + 1) % 10000
            );
        }
        *lock = next;
        if let Some(project) = &self.current_project { project.revoke(); }
        Ok(())
    }
}

fn asset_key(path: &str) -> Option<String> {
    if path == "/app/" {
        return Some("src/index.html".into());
    }
    let key = if let Some(rel) = path.strip_prefix("/app/") {
        if rel.starts_with("core/host/tauri-")
            || rel.starts_with("plugin-window/")
            || rel.starts_with("generated/dkds-sdk-")
        {
            return None;
        }
        format!("src/{rel}")
    } else if path.starts_with("/assets/")
        || matches!(
            path,
            "/node_modules/d3/dist/d3.min.js"
                | "/sdk/platform-presentation-contract.js"
                | "/sdk/theme-contract.js"
                | "/sdk/theme-coverage-contract.js"
        )
    {
        path[1..].to_owned()
    } else {
        return None;
    };
    if key.len() > 240
        || !key.split('/').all(|part| {
            !part.is_empty()
                && part != "."
                && part != ".."
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
    {
        return None;
    }
    match key.rsplit_once('.').map(|(_, ext)| ext) {
        Some(
            "html" | "js" | "css" | "json" | "svg" | "png" | "jpg" | "jpeg" | "webp" | "ico"
            | "woff" | "woff2" | "ttf" | "wasm" | "dkplugin",
        ) => Some(key),
        _ => None,
    }
}

fn reply(status: StatusCode, mime: &str, bytes: impl Into<Bytes>) -> Reply {
    Response::builder().status(status).header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL,"no-store").header("X-Content-Type-Options","nosniff")
        .header("Referrer-Policy","no-referrer").header("X-Frame-Options","DENY")
        .header("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'")
        .body(Full::new(bytes.into())).expect("constant response headers")
}
fn plain(status: StatusCode, text: &'static str) -> Reply {
    reply(status, "text/plain; charset=utf-8", text)
}
fn redirect(path: &'static str) -> Reply {
    let mut r = plain(StatusCode::SEE_OTHER, "");
    r.headers_mut()
        .insert(header::LOCATION, header::HeaderValue::from_static(path));
    r
}
fn session(request: &Request<Incoming>) -> Option<String> {
    request
        .headers()
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|p| p.trim().strip_prefix("dkds_pair="))
        .filter(|p| p.len() == 48 && p.bytes().all(|c| c.is_ascii_hexdigit()))
        .map(str::to_owned)
}
fn pair_response(pair: &Mutex<Pair>, key: &str, json: bool, landing: &'static str) -> Reply {
    let result = pair
        .lock()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)
        .and_then(|mut p| p.start_session(key));
    match result {
        Ok(token) => {
            let mut r = if json {
                reply(StatusCode::OK, "application/json", r#"{"ok":true}"#)
            } else {
                redirect(landing)
            };
            if let Ok(cookie) = header::HeaderValue::from_str(&format!(
                "dkds_pair={token}; HttpOnly; SameSite=Strict; Path=/"
            )) {
                r.headers_mut().insert(header::SET_COOKIE, cookie);
            }
            r
        }
        Err(code) => plain(
            code,
            if code == StatusCode::TOO_MANY_REQUESTS {
                "配对请求过多，请稍后重试。"
            } else {
                "配对 Key 不正确。"
            },
        ),
    }
}
const PAIR_PAGE: &str = r#"<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>DK Data Studio · 局域网</title>
<style>body{font:16px system-ui;margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f6fc;color:#15233a}
main{width:min(360px,80vw);padding:28px;background:white;border:1px solid #d9e0eb;border-radius:14px}
h1{font-size:22px}p{font-size:14px}input,button{font:inherit;padding:9px;margin:4px}</style>
<main><h1>DK Data Studio</h1><p>输入桌面端显示的 4 位 Key。</p><form method="post" action="/api/pair">
<input name="key" aria-label="配对 Key" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" size="8" required autofocus>
<button>完成配对</button></form>"#;
const INDEPENDENT_PAIR_NOTE: &str = "<p>工程和分析独立运行在当前浏览器，不连接桌面数据。</p></main>";
const PROJECT_PAIR_NOTE: &str = "<p>配对后，请在桌面端点击“共享当前工程”。</p></main>";
const PROJECT_PAIR_READY: &str = r#"<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>DKDS · 等待共享当前工程</title>
<style>body{font:16px system-ui;margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f6fc;color:#15233a}
main{width:min(360px,80vw);padding:28px;background:white;border:1px solid #d9e0eb;border-radius:14px}
h1{font-size:22px}p{font-size:14px}a{color:inherit}</style>
<main><h1>DKDS · 配对完成</h1><p role="status">请在桌面端点击“共享当前工程”，确认后将在浏览器打开当前工程。</p>
<p><a href="/app/">打开独立网页版（不连接桌面工程）</a></p></main>"#;


async fn route(
    request: Request<Incoming>,
    pair: Arc<Mutex<Pair>>,
    authority: Arc<String>,
    open_access: bool,
    assets: Assets,
    address: Ipv4Addr,
    current_project: Option<Arc<current_project::CurrentProject>>,
    #[cfg(test)] project_fixture: Option<Arc<project_fixture::Fixture>>,
) -> Result<Reply, Infallible> {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok());
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok());
    if host != Some(authority.as_str())
        || origin.is_some_and(|o| o.strip_prefix("http://") != Some(authority.as_str()))
    {
        return Ok(plain(StatusCode::FORBIDDEN, "无效的访问地址。"));
    }
    let token = session(&request);
    #[cfg(test)]
    if let Some(fixture) = project_fixture {
        if matches!(request.uri().path(), "/api/desktop-project" | "/api/desktop-project/rows") {
            return Ok(fixture.handle(&request, &pair, token.as_deref(), open_access).await);
        }
    }
    if let Some(project) = &current_project {
        let path=request.uri().path();
        if request.method()==Method::GET && !open_access && address.is_loopback() {
            if path=="/desktop-project" {
                return Ok(reply(StatusCode::OK,"text/html; charset=utf-8",include_str!("lan-current-project.html")));
            }
            if path=="/desktop-project-view.js" {
                return Ok(reply(StatusCode::OK,"application/javascript; charset=utf-8",include_str!("lan-current-project.js")));
            }
        }
        if current_project::project_path(path) {
            return Ok(project.handle(&request, &pair, open_access, address, token.as_deref()).await);
        }
    }
    let authorized = open_access
        || token
            .as_ref()
            .is_some_and(|t| pair.lock().is_ok_and(|p| p.sessions.contains(t)));
    // A scoped Windows project listener pairs into an explicit waiting
    // page. It never creates an independent browser workspace by default.
    // Pairing alone is not a project-view authorization; the native Share
    // action still opens the distinct exact grant URL.
    let scoped = current_project.is_some() && address.is_loopback() && !open_access;
    let landing = if scoped { "/project-pair-ready" } else { "/app/" };
    let method = request.method().clone();
    let path = request.uri().path();
    let r = match (&method, path) {
        (&Method::GET, "/health") => reply(
            StatusCode::OK,
            "application/json",
            if open_access {
                r#"{"ok":true,"noKey":true}"#
            } else {
                r#"{"ok":true,"noKey":false}"#
            },
        ),
        (&Method::GET, "/" | "/pair") if authorized => redirect(landing),
        (&Method::GET, "/project-pair-ready") if scoped && authorized =>
            reply(StatusCode::OK, "text/html; charset=utf-8", PROJECT_PAIR_READY),
        (&Method::GET, "/project-pair-ready") if scoped => redirect("/"),
        (&Method::GET, "/" | "/pair") => {
            let key = request
                .uri()
                .query()
                .and_then(|q| q.strip_prefix("key="))
                .unwrap_or("");
            if key.len() == 4 {
                pair_response(&pair, key, false, landing)
            } else {
                let note = if scoped { PROJECT_PAIR_NOTE } else { INDEPENDENT_PAIR_NOTE };
                let mut page = reply(StatusCode::OK, "text/html; charset=utf-8", format!("{PAIR_PAGE}{note}"));
                // Chromium sends Origin: null on a form navigation from a
                // no-referrer document. Keep the real origin for our
                // same-origin form, while still suppressing external referrers.
                page.headers_mut().insert(
                    "Referrer-Policy",
                    header::HeaderValue::from_static("same-origin"),
                );
                page
            }
        }
        (&Method::POST, "/api/pair") => {
            let json = request
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.starts_with("application/json"));
            if open_access {
                redirect("/app/")
            } else {
                match Limited::new(request.into_body(), 128).collect().await {
                    Ok(collected) => {
                        let bytes = collected.to_bytes();
                        let key = if json {
                            serde_json::from_slice::<serde_json::Value>(&bytes)
                                .ok()
                                .and_then(|j| j["key"].as_str().map(str::to_owned))
                        } else {
                            std::str::from_utf8(&bytes)
                                .ok()
                                .and_then(|s| s.strip_prefix("key="))
                                .map(str::to_owned)
                        };
                        pair_response(&pair, key.as_deref().unwrap_or(""), json, landing)
                    }
                    Err(_) => plain(StatusCode::PAYLOAD_TOO_LARGE, "配对请求过大。"),
                }
            }
        }
        (&Method::POST, "/api/logout") => {
            if let (Some(token), Ok(mut p)) = (token, pair.lock()) {
                p.sessions.remove(&token);
                if let Some(project)=&current_project {project.revoke_session(&token);}
            }
            let mut res = reply(StatusCode::OK, "application/json", r#"{"ok":true}"#);
            res.headers_mut().insert(
                header::SET_COOKIE,
                header::HeaderValue::from_static(
                    "dkds_pair=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/",
                ),
            );
            res
        }
        (&Method::GET, "/app") => redirect(if authorized { "/app/" } else { "/" }),
        (&Method::GET, _) if !authorized => redirect("/"),
        (&Method::GET, _) => asset_key(path)
            .and_then(|key| assets(&key))
            .map(|(bytes, mime)| reply(StatusCode::OK, &mime, bytes))
            .unwrap_or_else(|| plain(StatusCode::NOT_FOUND, "Not found")),
        _ => plain(StatusCode::NOT_FOUND, "Not found"),
    };
    Ok(r)
}

#[cfg(test)]
#[path = "lan_web_project_fixture.rs"]
mod project_fixture;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn allowed_asset_roots_and_exact_segments_only() {
        assert_eq!(asset_key("/app/"), Some("src/index.html".into()));
        assert_eq!(asset_key("/app/core.css"), Some("src/core.css".into()));
        for rejected in [
            "/app/../../private.json",
            "/app/%2e%2e/project.json",
            "/app/a\\b.js",
            "/app/core/host/tauri-data-host.js",
            "/app/generated/dkds-sdk-export.zip",
            "/app/plugin-window/index.html",
            "/node_modules/other/index.js",
        ] {
            assert_eq!(asset_key(rejected), None);
        }
        assert!(!allows_address(Ipv4Addr::UNSPECIFIED));
        assert!(!allows_address(Ipv4Addr::new(1, 1, 1, 1)));
    }
    #[test]
    fn pair_burst_is_bounded_and_tokens_rotate() {
        let mut p = Pair::new().unwrap();
        let key = p.key.clone();
        let t = p.start_session(&key).unwrap();
        assert!(p.sessions.contains(&t));
        for _ in 0..PAIR_BUDGET {
            assert_eq!(p.start_session("bad"), Err(StatusCode::FORBIDDEN));
        }
        assert_eq!(p.start_session(&key), Err(StatusCode::TOO_MANY_REQUESTS));
    }
    pub(super) async fn test_get(port: u16, path: &str, extra: &str, host: &str) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let mut socket = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port))
            .await
            .unwrap();
        socket
            .write_all(
                format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n{extra}\r\n")
                    .as_bytes(),
            )
            .await
            .unwrap();
        let mut result = String::new();
        tokio::time::timeout(Duration::from_secs(2), socket.read_to_string(&mut result))
            .await
            .unwrap()
            .unwrap();
        result
    }
    #[tokio::test]
    async fn scoped_pair_lands_on_current_project_waiting_page_without_data_grant() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let assets: Assets = Arc::new(|key| {
            (key == "src/index.html").then(|| (b"independent app".to_vec(), "text/html".into()))
        });
        let app = Service::start_for_scope(Ipv4Addr::LOCALHOST, 0, false, assets).await.unwrap();
        let port = app.port;
        let host = format!("127.0.0.1:{port}");
        let waiting = "/project-pair-ready";
        let guest = test_get(port, waiting, "", &host).await;
        assert!(guest.starts_with("HTTP/1.1 303") && guest.contains("location: /\r\n"));
        let form = test_get(port, "/", "", &host).await;
        assert!(form.contains("共享当前工程") && !form.contains("独立运行"));
        let key = app.status().0;
        let body = format!("key={key}");
        let mut socket = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await.unwrap();
        let post = format!("POST /api/pair HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
        socket.write_all(post.as_bytes()).await.unwrap();
        let mut paired = String::new();
        tokio::time::timeout(Duration::from_secs(2), socket.read_to_string(&mut paired)).await.unwrap().unwrap();
        assert!(paired.starts_with("HTTP/1.1 303") && paired.contains("location: /project-pair-ready\r\n"));
        let cookie = paired.lines().find_map(|line| line.strip_prefix("set-cookie: ")).unwrap().split(';').next().unwrap();
        let header = format!("Cookie: {cookie}\r\n");
        let landing = test_get(port, "/", &header, &host).await;
        assert!(landing.contains("location: /project-pair-ready\r\n"));
        let ready = test_get(port, waiting, &header, &host).await;
        assert!(ready.starts_with("HTTP/1.1 200") && ready.contains("配对完成"));
        assert!(ready.contains("href=\"/app/\"") && !ready.contains("<script") && !ready.contains("#view="));
        assert!(ready.contains("cache-control: no-store"));
        assert!(test_get(port, "/api/desktop-project/workflows?offset=0", &header, &host).await.starts_with("HTTP/1.1 403"));
        let forged = format!("{header}X-DKDS-Project-View: {}\r\n","f".repeat(48));
        assert!(test_get(port, "/api/desktop-project/index?offset=0", &forged, &host).await.starts_with("HTTP/1.1 403"));
        let independent = test_get(port, "/app/", &header, &host).await;
        assert!(independent.starts_with("HTTP/1.1 200") && independent.contains("independent app"));
        app.rotate().unwrap();
        assert!(test_get(port, waiting, &header, &host).await.starts_with("HTTP/1.1 303"));
        assert!(test_get(port, "/api/desktop-project/workflows?offset=0", &forged, &host).await.starts_with("HTTP/1.1 403"));
        // QR GET follows the same waiting route, with a newly paired cookie.
        let new_key = app.status().0;
        let qr = test_get(port, &format!("/?key={new_key}"), "", &host).await;
        assert!(qr.starts_with("HTTP/1.1 303") && qr.contains("location: /project-pair-ready\r\n"));
        app.shutdown().await;
    }
    #[tokio::test]
    async fn scope_request_with_public_access_keeps_independent_mode() {
        let assets: Assets = Arc::new(|_| None);
        let app = Service::start_for_scope(Ipv4Addr::LOCALHOST, 0, true, assets).await.unwrap();
        let port = app.port;
        let host = format!("127.0.0.1:{port}");
        let ready = test_get(port, "/", "", &host).await;
        assert!(ready.starts_with("HTTP/1.1 303") && ready.contains("location: /app/\r\n"));
        assert!(test_get(port, "/project-pair-ready", "", &host).await.starts_with("HTTP/1.1 404"));
        app.shutdown().await;
    }
    #[tokio::test]
    async fn loopback_pair_serves_only_packaged_assets_and_stops() {
        let assets: Assets = Arc::new(|key| {
            (key == "src/index.html").then(|| {
                (
                    b"DKDS browser fixture".to_vec(),
                    "text/html; charset=utf-8".into(),
                )
            })
        });
        let app = Service::start(Ipv4Addr::LOCALHOST, 0, false, assets)
            .await
            .unwrap();
        let host = format!("127.0.0.1:{}", app.port);
        assert_eq!(app.browser_url().unwrap(), format!("http://{host}/"));
        let port = app.port;
        assert!(test_get(port, "/app/", "", "unrelated.example")
            .await
            .starts_with("HTTP/1.1 403"));
        assert!(
            test_get(port, "/", "Origin: http://unrelated.example\r\n", &host)
                .await
                .starts_with("HTTP/1.1 403")
        );
        assert!(test_get(port, "/app/", "", &host)
            .await
            .starts_with("HTTP/1.1 303"));
        let key = app.status().0;
        let form_page = test_get(port, "/", "", &host).await;
        assert!(form_page.contains("referrer-policy: same-origin"));
        {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            let mut socket = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port))
                .await
                .unwrap();
            let body = format!("key={key}");
            let post = format!("POST /api/pair HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            socket.write_all(post.as_bytes()).await.unwrap();
            let mut form_result = String::new();
            tokio::time::timeout(
                Duration::from_secs(2),
                socket.read_to_string(&mut form_result),
            )
            .await
            .unwrap()
            .unwrap();
            assert!(
                form_result.starts_with("HTTP/1.1 303")
                    && form_result.contains("set-cookie: dkds_pair=")
            );
        }
        let paired = test_get(port, &format!("/?key={key}"), "", &host).await;
        assert!(paired.starts_with("HTTP/1.1 303") && paired.contains("location: /app/\r\n"));
        let token = paired
            .lines()
            .find_map(|s| s.strip_prefix("set-cookie: "))
            .unwrap()
            .split(';')
            .next()
            .unwrap();
        let header = format!("Cookie: {token}\r\n");
        let browser = test_get(port, "/app/", &header, &host).await;
        assert!(browser.starts_with("HTTP/1.1 200") && browser.contains("DKDS browser fixture"));
        assert!(test_get(port, "/app/%2e%2e/config.json", &header, &host)
            .await
            .starts_with("HTTP/1.1 404"));
        app.rotate().unwrap();
        assert_ne!(app.status().0, key);
        assert!(test_get(port, "/app/", &header, &host)
            .await
            .starts_with("HTTP/1.1 303"));
        app.shutdown().await;
        assert!(tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port))
            .await
            .is_err());
    }
}
