//! Explicit owner of one paired private IPv4 endpoint. No Tauri IPC/auto-start.
//! Only typed DKTS status provider; no generic MCP or hardware operation.
use super::super::super::super::Identity;
use super::super::super::{ConnectionStatus, DeviceKey};
use super::super::{hex, Book, Card};
use super::{reject, server_config, FixtureServer, Result};
use std::{
    net::{Ipv4Addr, SocketAddr, SocketAddrV4},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::{
    net::TcpSocket,
    sync::{watch, Semaphore},
    task::{JoinHandle, JoinSet},
    time::{self, Instant},
};
const MAX_SESSIONS: usize = 4;
const FRESH: Duration = Duration::from_secs(6);
const TICK: Duration = Duration::from_millis(250);
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Scope {
    #[cfg(any(test,all(windows,feature="top-ci",feature="paired-peer")))]
    Loopback,
    #[cfg(windows)]
    Lan(crate::lan_project_companion_transport::SelectedPrivateInterface),
}
impl Scope {
    fn ip(&self) -> Ipv4Addr {
        match self {
            #[cfg(any(test,all(windows,feature="top-ci",feature="paired-peer")))]
            Self::Loopback => Ipv4Addr::LOCALHOST,
            #[cfg(windows)]
            Self::Lan(s) => s.address(),
        }
    }
    fn current(&self) -> bool {
        match self {
            #[cfg(any(test,all(windows,feature="top-ci",feature="paired-peer")))]
            Self::Loopback => true,
            #[cfg(windows)]
            Self::Lan(s) => s.current(),
        }
    }
    fn admits(&self, local: SocketAddrV4, peer: SocketAddr) -> bool {
        let SocketAddr::V4(peer) = peer else {
            return false;
        };
        if local.ip() != &self.ip() || local.port() == 0 || peer.port() == 0 {
            return false;
        }
        match self {
            #[cfg(any(test,all(windows,feature="top-ci",feature="paired-peer")))]
            Self::Loopback => peer.ip() == &Ipv4Addr::LOCALHOST,
            #[cfg(windows)]
            Self::Lan(s) => s.current_on_link_peer(*peer.ip()),
        }
    }
    fn allows_port(&self, port: u16) -> bool {
        #[cfg(any(test,all(windows,feature="top-ci",feature="paired-peer")))]
        if matches!(self, Self::Loopback) {
            return true;
        }
        port >= 1024 && port != 8766
    }
    #[cfg(windows)]
    pub(crate) fn select_lan(index: u32, address: Ipv4Addr) -> Result<Self> {
        crate::lan_project_companion_transport::SelectedPrivateInterface::checked(index, address)
            .map(Self::Lan)
            .ok_or_else(|| reject().into())
    }
}
// Fixed owner and exact signed installed DKTS plugin version. Native trusted
// adapter only updates cached bool from current measurementRuntime phase.
pub(crate) struct StatusCache {
    owner: u64,
    version: [u16; 3],
    live: AtomicBool,
    stamp: Mutex<Option<(bool, Instant)>>,
}
impl StatusCache {
    pub(crate) fn new(owner: u64, version: [u16; 3]) -> Self {
        Self {
            owner,
            version,
            live: AtomicBool::new(true),
            stamp: Mutex::new(None),
        }
    }
    pub(crate) fn current(&self, owner: u64) -> bool {
        owner == self.owner && self.live.load(Ordering::Acquire)
    }
    pub(crate) fn publish(&self, owner: u64, connected: bool) -> Result<()> {
        if !self.current(owner) {
            return Err(reject().into());
        }
        let mut s = self.stamp.lock().map_err(|_| reject())?;
        if !self.current(owner) {
            return Err(reject().into());
        }
        *s = Some((connected, Instant::now()));
        Ok(())
    }
    pub(crate) fn snapshot(&self, owner: u64) -> Result<ConnectionStatus> {
        if !self.current(owner) {
            return Err(reject().into());
        }
        let s = self.stamp.lock().map_err(|_| reject())?;
        let (connected, when) = (*s).ok_or_else(reject)?;
        if !self.current(owner) || when.elapsed() >= FRESH {
            return Err(reject().into());
        }
        Ok(ConnectionStatus {
            version: self.version,
            connected,
        })
    }
    pub(crate) fn invalidate(&self) {
        self.live.store(false, Ordering::Release);
        if let Ok(mut s) = self.stamp.lock() {
            *s = None;
        }
    }
}
// One native enable plan captures exact route, owner and immutable peer key.
pub(crate) struct EnablePlan {
    scope: Scope,
    port: u16,
    peer: Identity,
    card: Card,
    revision: u64,
    owner_key: [u8; 32],
    owner: u64,
}
impl EnablePlan {
    pub(crate) fn new(
        scope: Scope,
        port: u16,
        book: &Book,
        local: &DeviceKey,
        peer: Identity,
        source: &StatusCache,
    ) -> Result<Self> {
        if !scope.current() || !scope.allows_port(port) {
            return Err(reject().into());
        }
        let card = super::lookup(book, local, &peer)?;
        source.snapshot(source.owner)?;
        Ok(Self {
            scope,
            port,
            peer,
            card,
            revision: book.revision,
            owner_key: book.owner_key,
            owner: source.owner,
        })
    }
    pub(crate) fn message(&self) -> Result<String> {
        Ok(format!("Enable paired local endpoint {}:{}?\nDevice: {}\nFingerprint: {}\nScope: DKTS connection status only; no automatic start or commands.",self.scope.ip(),self.port,self.card.stable_peer,hex(self.card.fingerprint().map_err(|_|reject())?)))
    }
    // Call ONLY on affirmative actual native local dialog, reread durable book and
    // owner afterwards. No renderer-supplied approved flag.
    pub(crate) async fn activate(
        self,
        book: &Book,
        local: Arc<DeviceKey>,
        source: Arc<StatusCache>,
    ) -> Result<Endpoint> {
        self.activate_tracked(book,local,source,Arc::new(())).await
    }
    pub(crate) async fn activate_tracked(
        self, book:&Book, local:Arc<DeviceKey>, source:Arc<StatusCache>, activity:Arc<()>,
    )->Result<Endpoint>{
        if !self.scope.current()
            || !self.scope.allows_port(self.port)
            || self.revision != book.revision
            || self.owner_key != book.owner_key
            || self.card != super::lookup(book, &local, &self.peer)?
            || !source.current(self.owner)
        {
            return Err(reject().into());
        }
        source.snapshot(self.owner)?;
        let server = Arc::new(FixtureServer::from_book(book, local, self.peer)?);
        let config = server_config(server.local.clone(), server.peer.public_key)?;
        let socket = TcpSocket::new_v4()?;
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawSocket;
            use windows_sys::Win32::Networking::WinSock::{
                setsockopt, SOCKET_ERROR, SOL_SOCKET, SO_EXCLUSIVEADDRUSE,
            };
            let yes: i32 = 1;
            if unsafe {
                setsockopt(
                    socket.as_raw_socket() as _,
                    SOL_SOCKET,
                    SO_EXCLUSIVEADDRUSE,
                    (&yes as *const i32).cast(),
                    std::mem::size_of::<i32>() as i32,
                )
            } == SOCKET_ERROR
            {
                return Err(std::io::Error::last_os_error().into());
            }
        }
        socket.bind(SocketAddrV4::new(self.scope.ip(), self.port).into())?;
        let listener = socket.listen(8)?;
        let SocketAddr::V4(addr) = listener.local_addr()? else {
            return Err(reject().into());
        };
        if addr.ip() != &self.scope.ip()
            || addr.port() == 0
            || self.port != 0 && self.port != addr.port()
            || !self.scope.current()
        {
            return Err(reject().into());
        }
        let (stop, _) = watch::channel(false);
        let control = Arc::new(Control {
            _activity:activity,
            route: self.scope,
            addr,
            source,
            owner: self.owner,
            server,
            config,
            running: AtomicBool::new(true),
            stop,
            slots: Arc::new(Semaphore::new(MAX_SESSIONS)),
        });
        let task = tokio::spawn(run(listener, control.clone()));
        Ok(Endpoint {
            control,
            task: Some(task),
        })
    }
}
struct Control {
    _activity:Arc<()>,
    route: Scope,
    addr: SocketAddrV4,
    source: Arc<StatusCache>,
    owner: u64,
    server: Arc<FixtureServer>,
    config: Arc<rustls::ServerConfig>,
    running: AtomicBool,
    stop: watch::Sender<bool>,
    slots: Arc<Semaphore>,
}
impl Control {
    fn current(&self) -> bool {
        self.running.load(Ordering::Acquire)
            && self.source.current(self.owner)
            && self.route.current()
    }
    fn peer_current(&self, peer: SocketAddr) -> bool {
        self.current() && self.route.admits(self.addr, peer)
    }
    fn stop_now(&self) {
        if !self.running.swap(false, Ordering::AcqRel) {
            return;
        }
        let _ = self.server.authority.invalidate_route();
        let _ = self
            .server
            .authority
            .revoke_locally(&self.server.id.stable_peer);
        self.stop.send_replace(true);
    }
}
async fn run(listener: tokio::net::TcpListener, c: Arc<Control>) {
    let mut stop = c.stop.subscribe();
    let mut tasks = JoinSet::new();
    let mut tick = time::interval(TICK);
    while c.current() && !*stop.borrow() {
        tokio::select! {biased;
         _=stop.changed()=>break,
         _=tick.tick()=>{if !c.current(){break;}},
         _=tasks.join_next(),if !tasks.is_empty()=>{},
         accepted=listener.accept()=>{let Ok((tcp,peer))=accepted else{break;};if tcp.local_addr().ok()!=Some(c.addr.into())||!c.peer_current(peer){continue;}let Ok(slot)=c.slots.clone().try_acquire_owned()else{continue;};let session=c.clone();let mut stopped=session.stop.subscribe();tasks.spawn(async move{let _slot=slot;if *stopped.borrow()||!session.peer_current(peer){return;}let provider=async{session.source.snapshot(session.owner)};tokio::select!{biased;_=stopped.changed()=>{},_=session.server.exchange(tcp,session.config.clone(),||session.peer_current(peer),provider)=>{},}});}
        }
    }
    c.stop_now();
    drop(listener);
    tasks.abort_all();
    while tasks.join_next().await.is_some() {}
}
pub(crate) struct Endpoint {
    control: Arc<Control>,
    task: Option<JoinHandle<()>>,
}
impl Endpoint {
    pub(crate) fn addr(&self) -> SocketAddrV4 {
        self.control.addr
    }
    pub(crate) fn running(&self) -> bool {
        self.control.current()
    }
    fn revoke(&self, id: &Identity, fingerprint: [u8; 32]) -> Result<()> {
        if id != &self.control.server.id
            || self
                .control
                .server
                .peer
                .fingerprint()
                .map_err(|_| reject())?
                != fingerprint
        {
            return Err(reject().into());
        }
        self.control.stop_now();
        Ok(())
    }
    pub(crate) async fn stop(mut self) {
        self.control.stop_now();
        if let Some(task) = self.task.take() {
            let _ = task.await;
        }
    }
}
impl Drop for Endpoint {
    fn drop(&mut self) {
        self.control.stop_now();
        // stop_now already revoked the route. Let the actor drop its listener
        // and join canceled children; it retains the owner receipt until then.
        // Aborting here could discard that receipt before child cleanup.
        self.task.take();
    }
}
pub(crate) async fn query_on_scope(
    scope: Scope,
    target: SocketAddrV4,
    book: &Book,
    local: Arc<DeviceKey>,
    own: &Identity,
    remote: &Identity,
) -> Result<ConnectionStatus> {
    if !scope.current() || target.port() == 0 || !own.valid() {
        return Err(reject().into());
    }
    let card = super::lookup(book, &local, remote)?;
    let end = Instant::now() + super::DEADLINE;
    let sock = TcpSocket::new_v4()?;
    sock.bind(SocketAddrV4::new(scope.ip(), 0).into())?;
    let SocketAddr::V4(source) = sock.local_addr()? else {
        return Err(reject().into());
    };
    if !scope.admits(source, target.into()) {
        return Err(reject().into());
    }
    let tcp = tokio::time::timeout_at(end, sock.connect(target.into())).await??;
    if tcp.local_addr()? != source.into() || tcp.peer_addr()? != target.into() {
        return Err(reject().into());
    }
    super::query_stream(tcp, local, own, &card, end, || {
        scope.admits(source, target.into())
    })
    .await
}
#[cfg(test)]
mod tests {
    use super::*;
    use ring::{rand::SystemRandom, signature::Ed25519KeyPair};
    use tokio::io::AsyncReadExt;
    use tokio::net::TcpStream;
    fn id(s: &str) -> Identity {
        Identity {
            stable_peer: s.into(),
            user: 7,
        }
    }
    fn key() -> Arc<DeviceKey> {
        let d = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        Arc::new(DeviceKey::from_pkcs8(d.as_ref()).unwrap())
    }
    fn book(owner: &DeviceKey, peer: &Identity, key: &DeviceKey) -> Book {
        let b = Book::empty(owner.public_key()).unwrap();
        let p = b
            .plan(Card::own(peer.clone(), key).unwrap())
            .unwrap()
            .unwrap();
        b.approve(p, true).unwrap().unwrap()
    }
    fn cache() -> Arc<StatusCache> {
        let c = Arc::new(StatusCache::new(9, [0, 8, 259]));
        c.publish(9, false).unwrap();
        c
    }
    #[tokio::test]
    async fn exact_endpoint_lifecycle_and_current_typed_cache() {
        let a = id("server");
        let b = id("client");
        let ka = key();
        let kb = key();
        let sb = book(&ka, &b, &kb);
        let cb = book(&kb, &a, &ka);
        let source = cache();
        let plan = EnablePlan::new(Scope::Loopback, 0, &sb, &ka, b.clone(), &source).unwrap();
        assert!(plan
            .message()
            .unwrap()
            .contains("DKTS connection status only"));
        let endpoint = plan.activate(&sb, ka, source.clone()).await.unwrap();
        let addr = endpoint.addr();
        assert_eq!(addr.ip(), &Ipv4Addr::LOCALHOST);
        assert!(endpoint.running());
        let one = query_on_scope(Scope::Loopback, addr, &cb, kb.clone(), &b, &a)
            .await
            .unwrap();
        assert!(!one.connected);
        assert_eq!(one.version, [0, 8, 259]);
        source.publish(9, true).unwrap();
        let two = super::super::query(addr, &cb, kb, &b, &a).await.unwrap();
        assert!(two.connected);
        assert!(endpoint.revoke(&b, [0; 32]).is_err());
        assert!(endpoint.running());
        endpoint
            .revoke(&b, sb.peers[0].card.fingerprint().unwrap())
            .unwrap();
        endpoint.stop().await;
        assert!(TcpStream::connect(addr).await.is_err());
    }
    #[tokio::test]
    async fn changed_book_owner_or_stale_cache_cannot_enable() {
        let b = id("client");
        let ka = key();
        let kb = key();
        let sb = book(&ka, &b, &kb);
        let source = cache();
        let plan = EnablePlan::new(Scope::Loopback, 0, &sb, &ka, b.clone(), &source).unwrap();
        let revoked = sb
            .revoke(
                sb.revision,
                &b.stable_peer,
                sb.peers[0].card.fingerprint().unwrap(),
            )
            .unwrap();
        assert!(plan
            .activate(&revoked, ka.clone(), source.clone())
            .await
            .is_err());
        let plan = EnablePlan::new(Scope::Loopback, 0, &sb, &ka, b.clone(), &source).unwrap();
        source.invalidate();
        assert!(plan.activate(&sb, ka.clone(), source).await.is_err());
        let source = cache();
        *source.stamp.lock().unwrap() = Some((true, Instant::now() - FRESH));
        assert!(EnablePlan::new(Scope::Loopback, 0, &sb, &ka, b, &source).is_err());
    }
    #[tokio::test]
    async fn bounded_sessions_and_stop_closes_pending_sockets() {
        let b = id("client");
        let ka = key();
        let kb = key();
        let sb = book(&ka, &b, &kb);
        let source = cache();
        let receipt=Arc::new(());let witness=Arc::downgrade(&receipt);
        let endpoint = EnablePlan::new(Scope::Loopback, 0, &sb, &ka, b, &source)
            .unwrap()
            .activate_tracked(&sb, ka, source.clone(),receipt)
            .await
            .unwrap();
        let addr = endpoint.addr();
        let mut open = vec![];
        for _ in 0..MAX_SESSIONS {
            open.push(TcpStream::connect(addr).await.unwrap());
        }
        time::timeout(Duration::from_secs(2), async {
            while endpoint.control.slots.available_permits() != 0 {
                time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        let mut excess = TcpStream::connect(addr).await.unwrap();
        let mut byte = [0; 1];
        let result = time::timeout(Duration::from_secs(2), excess.read(&mut byte))
            .await
            .unwrap();
        assert!(matches!(result, Ok(0) | Err(_)));
        assert_eq!(witness.strong_count(),1);
        source.invalidate();
        endpoint.stop().await;
        assert_eq!(witness.strong_count(),0,"listener and pending children must all retire");
        for mut socket in open {
            let result = time::timeout(Duration::from_secs(2), socket.read(&mut byte))
                .await
                .unwrap();
            assert!(matches!(result, Ok(0) | Err(_)));
        }
        assert!(TcpStream::connect(addr).await.is_err());
    }
}

// Independent optional project transport; existing status scope/wire unchanged.
#[cfg(feature = "paired-peer")]
#[path = "mcp_peer_project_transport.rs"]
pub(crate) mod project;

#[cfg(feature="paired-status-mcp-candidate")]
#[path = "mcp_peer_scoped_status_transport.rs"]
pub(crate) mod scoped_status;
