use super::{
    delivery::{complete_if_live, TransportFailure},
    windows_peer::{self, Process},
    PrivateRoute, Proof, RouteKind,
};
use hyper::http::{request::Parts, Request, StatusCode};
use http_body_util::{BodyExt, Empty};
use hyper::body::Bytes;
use hyper_util::rt::TokioIo;
use std::{
    future::Future,
    net::{Ipv4Addr, SocketAddr, SocketAddrV4},
    os::windows::io::AsRawHandle,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::{
    net::windows::named_pipe::ClientOptions,
    sync::{Mutex, Semaphore},
    time::timeout,
};
use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;

const PIPE: &str = r"\\.\pipe\ProtectedPrefix\Administrators\Tailscale\tailscaled";
const LIMIT: Duration = Duration::from_secs(3);
const BLOCK_WAIT: Duration = Duration::from_millis(800);
static CHECKS: Semaphore = Semaphore::const_new(4);

async fn os_check<T: Send + 'static>(
    f: impl FnOnce() -> T + Send + 'static,
) -> Result<T, TransportFailure> {
    let permit = CHECKS.try_acquire().map_err(|_| TransportFailure::Busy)?;
    // The permit stays with the worker even if the HTTP caller cancels.
    timeout(
        BLOCK_WAIT,
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            f()
        }),
    )
    .await
    .map_err(|_| TransportFailure::Busy)?
    .map_err(|_| TransportFailure::Revoked)
}
struct Snapshot {
    route: PrivateRoute,
    version: String,
    node: String,
    config: serde_json::Value,
}
pub struct NativeAuthority {
    process: Arc<Process>,
    approved: Snapshot,
    revoked: AtomicBool,
    refresh: Mutex<()>,
}
impl NativeAuthority {
    /// Only call after native approval; reviewed versions are sealed app policy.
    pub async fn authorize(
        login: String,
        listen: SocketAddrV4,
        reviewed_versions: &[&str],
    ) -> Option<Self> {
        let process = Arc::new(os_check(Process::acquire).await.ok()??);
        let approved = read_snapshot(&process, login, listen).await.ok()?;
        if !reviewed_versions.contains(&approved.version.as_str()) {
            return None;
        }
        Some(Self {
            process,
            approved,
            revoked: AtomicBool::new(false),
            refresh: Mutex::new(()),
        })
    }
    pub fn https_url(&self) -> String { self.approved.route.https_url() }
    pub fn pairing_url(&self)->String { format!("https://{}/",self.approved.route.hostname) }
    pub fn revoke(&self) {
        self.revoked.store(true, Ordering::Release);
    }
    pub fn is_revoked(&self) -> bool {
        self.revoked.load(Ordering::Acquire)
    }
    /// Pass the real socket tuple. A paired browser + view key + matching
    /// project owner generation are still independently required by HTTP.
    pub async fn admit<'a>(
        &'a self,
        request: &Parts,
        local: SocketAddr,
        peer: SocketAddr,
    ) -> Result<Admitted<'a>, TransportFailure> {
        if self.is_revoked() {
            return Err(TransportFailure::Revoked);
        }
        let (SocketAddr::V4(local), SocketAddr::V4(peer)) = (local, peer) else {
            return Err(TransportFailure::Denied);
        };
        if local != self.approved.route.listen
            || peer.ip() != &Ipv4Addr::LOCALHOST
            || peer.port() == 0
            || peer.port() == local.port()
        {
            return Err(TransportFailure::Denied);
        }
        let kind = self
            .approved
            .route
            .check(request, Proof::TailscaleService(self.process.pid()))
            .ok_or(TransportFailure::Denied)?;
        self.validate_current(local, peer).await?;
        Ok(Admitted {
            authority: self,
            local,
            peer,
            kind,
        })
    }
    async fn validate_current(
        &self,
        local: SocketAddrV4,
        peer: SocketAddrV4,
    ) -> Result<(), TransportFailure> {
        if self.is_revoked() {
            return Err(TransportFailure::Revoked);
        }
        let _guard = self
            .refresh
            .try_lock()
            .map_err(|_| TransportFailure::Busy)?;
        self.verify_socket(local, peer).await?;
        let current = self.accept_snapshot(
            read_snapshot(&self.process, self.approved.route.login.clone(), local).await,
        )?;
        if current.config != self.approved.config
            || current.node != self.approved.node
            || current.version != self.approved.version
            || current.route.hostname != self.approved.route.hostname
        {
            self.revoke();
            return Err(TransportFailure::Revoked);
        }
        self.verify_socket(local, peer).await
    }
    fn accept_snapshot(
        &self,
        r: Result<Snapshot, TransportFailure>,
    ) -> Result<Snapshot, TransportFailure> {
        if matches!(r, Err(TransportFailure::Revoked)) {
            self.revoke();
        }
        r
    }
    async fn verify_socket(
        &self,
        local: SocketAddrV4,
        peer: SocketAddrV4,
    ) -> Result<(), TransportFailure> {
        let p = Arc::clone(&self.process);
        let result = os_check(move || {
            if !p.is_current() {
                return Err(TransportFailure::Revoked);
            }
            let pid = windows_peer::socket_pid(peer, local);
            if !p.is_current() {
                return Err(TransportFailure::Revoked);
            }
            (pid == Some(p.pid()))
                .then_some(())
                .ok_or(TransportFailure::Denied)
        })
        .await
        .and_then(|check| check);
        if matches!(result, Err(TransportFailure::Revoked)) {
            self.revoke();
        }
        if self.is_revoked() {
            return Err(TransportFailure::Revoked);
        }
        result
    }
}

/// One non-cloneable transport admission, pinned to this actual connection.
pub struct Admitted<'a> {
    authority: &'a NativeAuthority,
    local: SocketAddrV4,
    peer: SocketAddrV4,
    kind: RouteKind,
}
impl Admitted<'_> {
    pub async fn revalidate(self)->Result<(),TransportFailure>{
        self.authority.validate_current(self.local,self.peer).await
    }
    pub fn kind(&self) -> &RouteKind {
        &self.kind
    }
    /// Buffer the narrowly bounded provider result before sending headers/body;
    /// stale/changed transport is refused with no project bytes returned.
    /// Caller must also revalidate its independent owner/pair grant.
    pub async fn complete<T>(
        self,
        provider: impl Future<Output = T>,
    ) -> Result<T, TransportFailure> {
        complete_if_live(
            provider,
            self.authority.validate_current(self.local, self.peer),
        )
        .await
    }
}
async fn read_snapshot(
    process: &Arc<Process>,
    login: String,
    listen: SocketAddrV4,
) -> Result<Snapshot, TransportFailure> {
    timeout(LIMIT, async {
        let status = get(process, "/localapi/v0/status?peers=false", 1024 * 1024).await?;
        let serve = get(process, "/localapi/v0/serve-config", 256 * 1024).await?;
        let route = PrivateRoute::from_native_status(&status, &serve, login, listen)
            .ok_or(TransportFailure::Revoked)?;
        let s: serde_json::Value =
            serde_json::from_slice(&status).map_err(|_| TransportFailure::Revoked)?;
        let config = serde_json::from_slice(&serve).map_err(|_| TransportFailure::Revoked)?;
        let node = s
            .get("Self")
            .and_then(|v| v.get("ID"))
            .and_then(|v| v.as_str())
            .ok_or(TransportFailure::Revoked)?;
        let version = s
            .get("Version")
            .and_then(|v| v.as_str())
            .ok_or(TransportFailure::Revoked)?;
        if node.is_empty() || node.len() > 128 || version.is_empty() || version.len() > 128 {
            return Err(TransportFailure::Revoked);
        }
        Ok(Snapshot {
            route,
            version: version.to_owned(),
            node: node.to_owned(),
            config,
        })
    })
    .await
    .map_err(|_| TransportFailure::Revoked)?
}
struct AbortOnDrop(tokio::task::JoinHandle<()>);
impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}
async fn get(
    process: &Arc<Process>,
    route: &'static str,
    cap: usize,
) -> Result<Vec<u8>, TransportFailure> {
    let p = Arc::clone(process);
    if !os_check(move || p.is_current()).await? {
        return Err(TransportFailure::Revoked);
    }
    // Tokio default SECURITY_IDENTIFICATION denies impersonation privileges.
    let pipe = ClientOptions::new()
        .open(PIPE)
        .map_err(|_| TransportFailure::Revoked)?;
    let mut server = 0;
    if unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle().cast(), &mut server) } == 0
        || server != process.pid()
    {
        return Err(TransportFailure::Revoked);
    }
    let p = Arc::clone(process);
    if !os_check(move || p.is_current()).await? {
        return Err(TransportFailure::Revoked);
    }
    let (mut send, conn) = hyper::client::conn::http1::handshake(TokioIo::new(pipe))
        .await
        .map_err(|_| TransportFailure::Revoked)?;
    let _drive = AbortOnDrop(tokio::spawn(async move {
        let _ = conn.await;
    }));
    let req = Request::get(route)
        .header("Host", "local-tailscaled.sock")
        .header("Connection", "close")
        .body(Empty::<Bytes>::new())
        .map_err(|_| TransportFailure::Revoked)?;
    let res = send
        .send_request(req)
        .await
        .map_err(|_| TransportFailure::Revoked)?;
    if res.status() != StatusCode::OK {
        return Err(TransportFailure::Revoked);
    }
    let mut body = res.into_body();
    let mut data = Vec::new();
    while let Some(item) = body.frame().await {
        let bytes = item
            .map_err(|_| TransportFailure::Revoked)?
            .into_data()
            .map_err(|_| TransportFailure::Revoked)?;
        if bytes.len() > cap - data.len() {
            return Err(TransportFailure::Revoked);
        }
        data.extend_from_slice(&bytes);
    }
    let p = Arc::clone(process);
    if data.is_empty() || !os_check(move || p.is_current()).await? {
        return Err(TransportFailure::Revoked);
    }
    Ok(data)
}
