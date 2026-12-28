//! Separate, non-routed project protocol on the existing paired raw-public-key
//! TLS transport. No automatic or public listener, Tauri IPC, browser/MCP route, or project write.
//! A stored status card supplies peer identity only. The caller must hold a
//! separately consented, attested native ProjectReadLease for this exact peer.
use super::{reject, Result, Scope};
use super::super::{client_config, lookup, peer_cert, server_config, Book, Card, DeviceKey, Identity, NAME};
use crate::lan_project_companion::{ProjectReadLease, PAGE_CAP};
use crate::lan_web::{projection, Projection};
use std::{net::{SocketAddr, SocketAddrV4}, sync::Arc, time::Duration};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpSocket, TcpStream}, time::{timeout_at, Instant}};
use tokio_rustls::{TlsAcceptor, TlsConnector};

const ALPN: &[u8] = b"dkds-project-paired/2";
const BEGIN: u8 = 1;
const READ: u8 = 2;
type Instance = [u8;32];
const QUERY: usize = 768;
const ROWS: usize = 96 * 1024;
const CHUNK: usize = 16 * 1024;
const DEADLINE: Duration = Duration::from_secs(12);

// Exact key identity from the existing approved book. This is not a new
// persisted share scope, and never authorizes a project read by itself.
pub(crate) struct ProjectPeer {
    local: Arc<DeviceKey>,
    remote: Identity,
    card: Card,
    revision: u64,
    fingerprint: [u8; 32],
}
impl ProjectPeer {
    pub(crate) fn checked(
        book: &Book, local: Arc<DeviceKey>, remote: Identity,
        revision: u64, fingerprint: [u8; 32],
    ) -> Result<Self> {
        if book.revision != revision {
            return Err(reject().into());
        }
        let card = lookup(book, &local, &remote)?;
        if card.fingerprint().map_err(|_| reject())? != fingerprint {
            return Err(reject().into());
        }
        Ok(Self {local, remote, card, revision, fingerprint})
    }
    // Adapter must revalidate against the current locally protected book and
    // owner/route generation, not a retained copy supplied by the peer.
    pub(crate) fn matches_book(&self, book: &Book) -> bool {
        book.revision == self.revision &&
            lookup(book, &self.local, &self.remote).ok().is_some_and(|card|
                card == self.card && card.fingerprint().ok() == Some(self.fingerprint))
    }
    fn server_tls(&self) -> Result<Arc<rustls::ServerConfig>> {
        let mut config = server_config(self.local.clone(), self.card.public_key)?;
        Arc::get_mut(&mut config).ok_or_else(reject)?.alpn_protocols = vec![ALPN.to_vec()];
        Ok(config)
    }
    fn client_tls(&self) -> Result<Arc<rustls::ClientConfig>> {
        let mut config = client_config(self.local.clone(), self.card.public_key)?;
        Arc::get_mut(&mut config).ok_or_else(reject)?.alpn_protocols = vec![ALPN.to_vec()];
        Ok(config)
    }
}

fn query_shape(query: &[u8]) -> Option<(usize,bool)> {
    if query.is_empty() || query.len() > QUERY { return None; }
    let path = std::str::from_utf8(query).ok()?;
    let (path, params) = path.split_once('?').map_or((path,None), |(p,q)|(p,Some(q)));
    // Paired whole-project view has no legacy single-table Catalog or
    // unbound row query. First frame must establish the current index.
    match projection(path, params)? {
        Projection::Index{offset,revision} | Projection::Workflows{offset,revision} =>
            Some((PAGE_CAP,offset==0 && revision.is_none())),
        Projection::Rows{lifetime:Some(_),..} => Some((ROWS,false)),
        _=>None,
    }
}
#[cfg(test)]
fn query_cap(query:&[u8])->Option<usize> { query_shape(query).map(|(cap,_)|cap) }
struct ProjectFrame {
    instance:Instance,
    bytes:Vec<u8>,
}
fn exact_socket(tcp: &TcpStream, scope: &Scope, local: SocketAddrV4, remote: SocketAddrV4) -> bool {
    scope.current() && scope.admits(local, remote.into()) &&
        tcp.local_addr().ok() == Some(local.into()) &&
        tcp.peer_addr().ok() == Some(remote.into())
}

// One request per authenticated fresh stream. Only an already-owned native
// endpoint may supply tcp, exact local bind, separately approved project
// lease, and live local authority callback. There is no listener here.
async fn serve_one(
    tcp: TcpStream, scope: &Scope, bound: SocketAddrV4,
    peer: &ProjectPeer, lease: &ProjectReadLease, instance:Instance, current: impl Fn() -> bool,
) -> Result<()> {
    let SocketAddr::V4(remote) = tcp.peer_addr()? else { return Err(reject().into()) };
    if instance==[0;32] || !scope.allows_port(bound.port()) || !exact_socket(&tcp, scope, bound, remote) || !current() {
        return Err(reject().into());
    }
    let end = Instant::now() + DEADLINE;
    if !lease.confirmed(end).await { return Err(reject().into()) }
    let mut tls = timeout_at(end, TlsAcceptor::from(peer.server_tls()?).accept(tcp)).await??;
    let live = |tls: &tokio_rustls::server::TlsStream<TcpStream>| {
        let (tcp, conn) = tls.get_ref();
        current() && lease.current() && exact_socket(tcp, scope, bound, remote) &&
            conn.alpn_protocol() == Some(ALPN) && peer_cert(conn.peer_certificates(), peer.card.public_key)
    };
    if !live(&tls) { return Err(reject().into()) }
    let mut header=[0;33];
    timeout_at(end,tls.read_exact(&mut header)).await??;
    let begin=match header[0] {
        BEGIN if header[1..]==[0;32]=>true,
        READ if header[1..]==instance=>false,
        _=>return Err(reject().into()),
    };
    let size = timeout_at(end, tls.read_u16()).await?? as usize;
    if size == 0 || size > QUERY { return Err(reject().into()) }
    let mut query = vec![0; size];
    timeout_at(end, tls.read_exact(&mut query)).await??;
    let (cap,initial) = query_shape(&query).ok_or_else(reject)?;
    if (begin && !initial) || !live(&tls) || !lease.confirmed(end).await { return Err(reject().into()) }
    let reply = lease.read(&query, end).await.ok_or_else(reject)?;
    // Re-attest the exact native source once more before releasing ANY bytes.
    if reply.is_empty() || reply.len() > cap || !live(&tls) || !lease.confirmed(end).await || !live(&tls) {
        return Err(reject().into());
    }
    let mut retired = lease.retired();
    let size = (reply.len() as u32).to_be_bytes();
    for bytes in std::iter::once(instance.as_slice()).chain(std::iter::once(size.as_slice())).chain(reply.chunks(CHUNK)) {
        if !live(&tls) { return Err(reject().into()) }
        tokio::select! {biased;
            _ = retired.wait_for(|flag| *flag) => return Err(reject().into()),
            r = timeout_at(end, tls.write_all(bytes)) => r??,
        }
    }
    if !live(&tls) { return Err(reject().into()) }
    timeout_at(end, tls.shutdown()).await??;
    Ok(())
}

// Native-only receiver transport. No renderer release: the future consumer
// must validate the typed projection, current remote project identity and
// cursor before displaying data. Existing status connection is not reused.
async fn read_one(
    scope: &Scope, target: SocketAddrV4, peer: &ProjectPeer,
    query: &[u8], expected:Option<Instance>, current: impl Fn() -> bool,
) -> Result<ProjectFrame> {
    let (cap,initial) = query_shape(query).ok_or_else(reject)?;
    if (expected.is_none() && !initial) || expected==Some([0;32]) || !current() || !scope.current() || target.port() == 0 || !scope.allows_port(target.port()) {
        return Err(reject().into());
    }
    let end = Instant::now() + DEADLINE;
    let sock = TcpSocket::new_v4()?;
    sock.bind(SocketAddrV4::new(scope.ip(), 0).into())?;
    let SocketAddr::V4(source) = sock.local_addr()? else { return Err(reject().into()) };
    if !scope.admits(source, target.into()) { return Err(reject().into()) }
    let tcp = timeout_at(end, sock.connect(target.into())).await??;
    if !current() || !exact_socket(&tcp, scope, source, target) { return Err(reject().into()) }
    let mut tls = timeout_at(end, TlsConnector::from(peer.client_tls()?).connect(
        rustls::pki_types::ServerName::try_from(NAME)?, tcp)).await??;
    let live = |tls: &tokio_rustls::client::TlsStream<TcpStream>| {
        let (tcp, conn) = tls.get_ref();
        current() && exact_socket(tcp, scope, source, target) &&
            conn.alpn_protocol() == Some(ALPN) && peer_cert(conn.peer_certificates(), peer.card.public_key)
    };
    if !live(&tls) { return Err(reject().into()) }
    let mut header=[0;33];
    if let Some(instance)=expected {
        header[0]=READ;
        header[1..].copy_from_slice(&instance);
    } else { header[0]=BEGIN; }
    timeout_at(end,tls.write_all(&header)).await??;
    timeout_at(end, tls.write_u16(query.len() as u16)).await??;
    timeout_at(end, tls.write_all(query)).await??;
    timeout_at(end, tls.flush()).await??;
    let mut instance=[0;32];
    timeout_at(end,tls.read_exact(&mut instance)).await??;
    if instance==[0;32] || expected.is_some_and(|pin|pin!=instance) || !live(&tls) {
        return Err(reject().into());
    }
    let size = timeout_at(end, tls.read_u32()).await?? as usize;
    if size == 0 || size > cap || !live(&tls) { return Err(reject().into()) }
    let mut data = vec![0; size];
    timeout_at(end, tls.read_exact(&mut data)).await??;
    // Peer must close the single-response stream, no additional frame or
    // concatenated response can be delivered as a valid read.
    let mut extra = [0;1];
    if timeout_at(end, tls.read(&mut extra)).await?? != 0 || !live(&tls) {
        return Err(reject().into());
    }
    Ok(ProjectFrame{instance,bytes:data})
}


// Owned endpoint lifecycle. Reserve an exact local address first, but do not
// listen until a distinct native project consent has returned a current
// attested lease. This actor is not wired to any IPC or startup path.
type Current = Arc<dyn Fn() -> bool + Send + Sync>;
const SESSIONS: usize = 4;
struct BoundProject {
    socket: TcpSocket,
    scope: Scope,
    addr: SocketAddrV4,
    peer: Arc<ProjectPeer>,
    live: Current,
    running: Arc<std::sync::atomic::AtomicBool>,
    #[cfg(windows)]
    native: Option<crate::lan_project_native::CompanionProjectView>,
}
impl BoundProject {
    fn reserve(scope: Scope, port: u16, peer: Arc<ProjectPeer>, current: Current) -> Result<Self> {
        use std::sync::atomic::{AtomicBool,Ordering};
        if !current() || !scope.current() || !scope.allows_port(port) { return Err(reject().into()) }
        let socket=TcpSocket::new_v4()?;
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawSocket;
            use windows_sys::Win32::Networking::WinSock::{setsockopt,SOCKET_ERROR,SOL_SOCKET,SO_EXCLUSIVEADDRUSE};
            let yes:i32=1;
            if unsafe { setsockopt(socket.as_raw_socket() as _,SOL_SOCKET,SO_EXCLUSIVEADDRUSE,
                (&yes as *const i32).cast(),std::mem::size_of::<i32>() as i32) }==SOCKET_ERROR {
                return Err(std::io::Error::last_os_error().into());
            }
        }
        socket.bind(SocketAddrV4::new(scope.ip(),port).into())?;
        let SocketAddr::V4(addr)=socket.local_addr()? else { return Err(reject().into()) };
        if addr.ip()!=&scope.ip() || addr.port()==0 || (port!=0 && port!=addr.port()) || !scope.current() {
            return Err(reject().into());
        }
        let running=Arc::new(AtomicBool::new(true));
        let gate=running.clone();
        let live:Current=Arc::new(move || gate.load(Ordering::Acquire) && current() && scope.current());
        Ok(Self{socket,scope,addr,peer,live,running,#[cfg(windows)] native:None})
    }
    fn activate(self, lease:ProjectReadLease, expiry:Instant)->Result<ProjectEndpoint>{
        use std::sync::atomic::Ordering;
        use tokio::sync::{watch,Semaphore};
        if !(self.live)() || !lease.current() || Instant::now()>=expiry { return Err(reject().into()) }
        let mut instance=[0;32];
        getrandom::fill(&mut instance).map_err(|_|reject())?;
        if instance==[0;32] {return Err(reject().into())}
        let listener=self.socket.listen(SESSIONS as u32)?;
        if listener.local_addr()?!=self.addr.into() || !(self.live)() || !lease.current() {
            return Err(reject().into());
        }
        let addr=self.addr;
        let scope=self.scope;
        let peer=self.peer;
        let live=self.live;
        let running=self.running;
        let actor_running=running.clone();
        let (stop,mut stopped)=watch::channel(false);
        #[cfg(windows)]
        let native=self.native;
        let task=tokio::spawn(async move {
            // The actor owns the native project grant; returning or aborting
            // drops it and cannot leave an active selector/lease behind.
            #[cfg(windows)]
            let _native=native;
            let mut retired=lease.retired();
            let slots=Arc::new(Semaphore::new(SESSIONS));
            let mut jobs=tokio::task::JoinSet::new();
            let mut tick=tokio::time::interval(Duration::from_millis(250));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            while live() && lease.current() && Instant::now()<expiry {
                tokio::select! {biased;
                    _=stopped.wait_for(|flag|*flag)=>break,
                    _=retired.wait_for(|flag|*flag)=>break,
                    _=tokio::time::sleep_until(expiry)=>break,
                    _=tick.tick()=>{},
                    _=jobs.join_next(),if !jobs.is_empty()=>{},
                    accepted=listener.accept()=>{
                        let Ok((tcp,remote))=accepted else {break};
                        if !live() || !scope.admits(addr,remote) || tcp.local_addr().ok()!=Some(addr.into()) {continue}
                        let Ok(slot)=slots.clone().try_acquire_owned() else {continue};
                        let (peer,lease,live)=(peer.clone(),lease.clone(),live.clone());
                        jobs.spawn(async move{
                            let _slot=slot;
                            let _=serve_one(tcp,&scope,addr,&peer,&lease,instance,||live() && Instant::now()<expiry).await;
                        });
                    }
                }
            }
            actor_running.store(false,Ordering::Release);
            drop(listener);
            jobs.shutdown().await;
            // Keep current/owner receipt alive through native lease cleanup.
            #[cfg(windows)]
            drop(_native);
            drop(live);
        });
        Ok(ProjectEndpoint{addr,running,stop,task:Some(task)})
    }
}

pub(crate) struct ProjectEndpoint {
    addr:SocketAddrV4,
    running:Arc<std::sync::atomic::AtomicBool>,
    stop:tokio::sync::watch::Sender<bool>,
    task:Option<tokio::task::JoinHandle<()>>,
}
impl ProjectEndpoint {
    pub(crate) fn addr(&self)->SocketAddrV4 { self.addr }
    pub(crate) fn running(&self)->bool {
        self.running.load(std::sync::atomic::Ordering::Acquire) && self.task.as_ref().is_some_and(|task|!task.is_finished())
    }
    fn stop_now(&self) {
        self.running.store(false,std::sync::atomic::Ordering::Release);
        self.stop.send_replace(true);
    }
    pub(crate) async fn stop(mut self) {
        self.stop_now();
        if let Some(task)=self.task.take() { let _=task.await; }
    }
}
impl Drop for ProjectEndpoint {
    fn drop(&mut self) {
        self.stop_now();
        // Route is revoked synchronously; detached actor performs receipt-
        // tracked native grant/listener/child cleanup before becoming idle.
        self.task.take();
    }
}

#[cfg(windows)]
impl ProjectPeer {
    fn share_prompt(&self, bound:SocketAddrV4)->crate::confirm::Prompt {
        crate::confirm::Prompt::new("配对设备只读查看当前工程",
            "向指定已配对设备共享当前工程的流程、测试类型及现有和以后提交的公开科学数值表？对方只读；公开流程、测试和表列名称也会显示。不会转发其他工程、私有列、仪器命令、设置或凭据。最长 2 小时，同一配对设备可重新连接；切换工程、配对或连接地址变化、停止共享时立即撤销。这不是 MCP 授权。","共享")
            .row("共享端",bound.to_string())
            .row("配对设备",self.card.stable_peer.clone())
            .row("指纹",super::hex(self.fingerprint))
    }
    fn receive_prompt(&self,target:SocketAddrV4)->crate::confirm::Prompt {
        crate::confirm::Prompt::new("连接配对设备当前工程",
            "只读查看指定配对设备共享的当前工程；不会写入本机工程或操作仪器。请核对设备指纹及连接地址。最长 2 小时，切换当前工程、配对或地址变化时停止。","连接")
            .row("共享端",target.to_string())
            .row("配对设备",self.card.stable_peer.clone())
            .row("指纹",super::hex(self.fingerprint))
    }
}

// This adapter requires a current local paired-card/owner generation callback
// from the existing native Host; no renderer can construct an approved flag.
#[cfg(windows)]
pub(crate) async fn start_native(
    app:&tauri::AppHandle,main:&tauri::WebviewWindow,scope:Scope,port:u16,
    peer:Arc<ProjectPeer>,current:Current,
)->Result<Option<ProjectEndpoint>> {
    if main.label()!="main" || !main.is_focused().map_err(|_|reject())? {return Err(reject().into())}
    let mut bound=BoundProject::reserve(scope,port,peer,current)?;
    let Some(native)=crate::lan_project_native::open_paired_companion_view(
        app,main,bound.live.clone(),bound.peer.share_prompt(bound.addr),
    ).await.map_err(|_|reject())? else {return Ok(None)};
    let lease=native.lease().clone();
    let expiry=native.expiry();
    if !(bound.live)() || !lease.confirmed(expiry.min(Instant::now()+Duration::from_secs(2))).await {
        return Err(reject().into());
    }
    bound.native=Some(native);
    bound.activate(lease,expiry).map(Some)
}

#[cfg(windows)]
pub(crate) struct ProjectReceiver {
    scope:Scope,
    target:SocketAddrV4,
    peer:Arc<ProjectPeer>,
    current:Current,
    owner:crate::lan_project_native::ReceiverScope,
    expiry:Instant,
    instance:tokio::sync::Mutex<Option<Instance>>,
    typed:tokio::sync::Mutex<crate::lan_project_snapshot::remote_receiver::RemoteProjectSnapshot>,
    healthy:std::sync::atomic::AtomicBool,
    retired:std::sync::atomic::AtomicBool,
}
#[cfg(windows)]
impl ProjectReceiver {
    pub(crate) async fn open(app:&tauri::AppHandle,scope:Scope,target:SocketAddrV4,
        peer:Arc<ProjectPeer>,current:Current)->Result<Option<Self>> {
        if !current() || !scope.current() || !scope.allows_port(target.port()) || target.port()==0 ||
            !scope.admits(SocketAddrV4::new(scope.ip(),1),target.into()) {return Err(reject().into())}
        let owner=crate::lan_project_native::ReceiverScope::capture(app).await.ok_or_else(reject)?;
        if !owner.window().is_focused().map_err(|_|reject())? || !owner.current().await {return Err(reject().into())}
        let end=Instant::now()+Duration::from_secs(60);
        let Ok(answer)=timeout_at(end,crate::confirm::ask(owner.window(),peer.receive_prompt(target))).await else {return Ok(None)};
        if !answer.map_err(|_|reject())? {return Ok(None)}
        if !current() || !scope.current() ||
            !scope.admits(SocketAddrV4::new(scope.ip(),1),target.into()) || !owner.current().await {return Err(reject().into())}
        Ok(Some(Self{scope,target,peer,current,owner,expiry:Instant::now()+Duration::from_secs(2*60*60),instance:tokio::sync::Mutex::new(None),typed:tokio::sync::Mutex::new(Default::default()),healthy:std::sync::atomic::AtomicBool::new(false),retired:std::sync::atomic::AtomicBool::new(false)}))
    }
    // Raw wire bytes stay in this module. Only the bounded typed consumer
    // below may return verified public projection objects to a future IPC.
    async fn read_wire(&self,query:&[u8])->Result<Vec<u8>> {
        let live=||(self.current)() && self.scope.current() && Instant::now()<self.expiry;
        // Serialize the receiver's initial pin. No retry or error clears a
        // pinned instance; a replacement endpoint needs a new explicit view.
        let mut pinned=self.instance.try_lock().map_err(|_|reject())?;
        if !live() || !self.owner.current().await {return Err(reject().into())}
        let frame=read_one(&self.scope,self.target,&self.peer,query,*pinned,||live()).await?;
        if !live() || !self.owner.current().await || !live() {return Err(reject().into())}
        if let Some(instance)=*pinned {
            if frame.instance!=instance {return Err(reject().into())}
        } else { *pinned=Some(frame.instance); }
        Ok(frame.bytes)
    }
    pub(crate) fn connected(&self)->bool{self.healthy.load(std::sync::atomic::Ordering::Acquire)}
    pub(crate) async fn active(&self)->bool{
        !self.retired.load(std::sync::atomic::Ordering::Acquire) && (self.current)() && self.scope.current() &&
        Instant::now()<self.expiry && self.owner.current().await && (self.current)()
    }
    pub(crate) async fn select_table(&self,artifact:&str,lifetime:u64,revision:u64)->Result<()> {
        let mut state=self.typed.try_lock().map_err(|_|reject())?;
        if !(self.current)() || !self.scope.current() || Instant::now()>=self.expiry ||
            !self.owner.current().await || !(self.current)() {
            self.healthy.store(false,std::sync::atomic::Ordering::Release);state.clear_view();return Err(reject().into());
        }
        if !state.select(artifact,lifetime,revision) {return Err(reject().into())}
        Ok(())
    }
    pub(crate) async fn read(&self,request:crate::lan_project_snapshot::remote_receiver::RemoteRead)->Result<crate::lan_web::ProjectOutput> {
        let mut state=self.typed.try_lock().map_err(|_|reject())?;
        let prepared=state.prepare(request).ok_or_else(reject)?;
        let query=prepared.query();
        let raw=match self.read_wire(query.as_bytes()).await {
            Ok(raw)=>raw,
            Err(err)=>{self.healthy.store(false,std::sync::atomic::Ordering::Release);state.clear_view();return Err(err)},
        };
        let Some(output)=state.accept(prepared,&raw) else {
            self.healthy.store(false,std::sync::atomic::Ordering::Release);
            self.retired.store(true,std::sync::atomic::Ordering::Release);
            return Err(reject().into());
        };
        // Re-observe only after parsing/validation; scope may change during
        // even a bounded decode. Never expose an obsolete typed page.
        if !(self.current)() || !self.scope.current() || Instant::now()>=self.expiry ||
            !self.owner.current().await || !(self.current)() {
            self.healthy.store(false,std::sync::atomic::Ordering::Release);state.clear_view();return Err(reject().into());
        }
        self.healthy.store(true,std::sync::atomic::Ordering::Release);
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lan_web::{ProjectOutput, ProjectProvider};
    use crate::lan_project_snapshot::{Page,ProjectIndexPage,WorkflowIndex};
    use ring::{rand::SystemRandom,signature::Ed25519KeyPair};
    use std::{net::Ipv4Addr, sync::atomic::{AtomicUsize,Ordering}};
    use tokio::{net::TcpListener,sync::{watch,Notify}};
    const GET: &[u8] = Q_INDEX;
    const INDEX: &[u8] = br#"{"projectId":"project","revision":2,"total":1,"offset":0,"nextOffset":null,"omittedTableCount":0,"legacyTableCount":0,"tables":[{"id":"iv","name":"Sampling","classification":"dkts-committed","lifetime":1,"revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}]}"#;
    const WORKFLOWS: &[u8] = br#"{"projectId":"project","revision":2,"total":1,"offset":0,"omitted":0,"nextOffset":null,"rows":[{"workflowId":"flow","workflowName":"Test flow","test":{"id":"test","name":"Sweep","testType":"dc"}}]}"#;
    const ROW_PAGE: &[u8] = br#"{"artifactId":"iv","revision":2,"start":0,"values":[[-3.5]]}"#;
    const Q_INDEX: &[u8] = b"/api/desktop-project/index?offset=0";
    const Q_WORKFLOWS: &[u8] = b"/api/desktop-project/workflows?offset=0";
    const Q_ROWS: &[u8] = b"/api/desktop-project/rows?id=iv&lifetime=1&revision=2&start=0&limit=1";
    fn key() -> Arc<DeviceKey> {
        let value=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        Arc::new(DeviceKey::from_pkcs8(value.as_ref()).unwrap())
    }
    fn identity(name:&str)->Identity { Identity {stable_peer:name.into(),user:7} }
    fn pair(owner:&DeviceKey,remote:&Identity,key:&DeviceKey)->Book {
        let book=Book::empty(owner.public_key()).unwrap();
        let card=Card::own(remote.clone(),key).unwrap();
        book.approve(book.plan(card).unwrap().unwrap(),true).unwrap().unwrap()
    }
    fn peer(book:&Book,key:Arc<DeviceKey>,remote:Identity)->ProjectPeer {
        let fp=lookup(book,&key,&remote).unwrap().fingerprint().unwrap();
        ProjectPeer::checked(book,key,remote,book.revision,fp).unwrap()
    }
    fn lease(wait:Option<Arc<Notify>>)->(watch::Sender<bool>,ProjectReadLease,Arc<AtomicUsize>,Arc<Notify>) {
        let count=Arc::new(AtomicUsize::new(0));let hits=count.clone();
        let entered=Arc::new(Notify::new());let ready=entered.clone();
        let provider=ProjectProvider{live:Arc::new(||true),read:Arc::new(move |request|{
            let hits=hits.clone();let ready=ready.clone();let wait=wait.clone();
            Box::pin(async move {
                hits.fetch_add(1,Ordering::SeqCst);ready.notify_one();
                if let Some(wait)=wait { wait.notified().await; }
                match request {
                    Projection::Index{offset,revision}=>ProjectIndexPage::checked(INDEX,"project",offset,revision).map(ProjectOutput::Index),
                    Projection::Workflows{offset,revision}=>WorkflowIndex::checked(WORKFLOWS,"project",offset,revision).map(ProjectOutput::Workflows),
                    Projection::Rows{artifact_id,lifetime:Some(1),revision:2,start:0,limit:1} if artifact_id=="iv"=>
                        serde_json::from_slice::<Page>(ROW_PAGE).ok().map(ProjectOutput::Rows),
                    _=>None,
                }
            })
        })};
        let (retire,rx)=watch::channel(false);
        (retire,ProjectReadLease::from_native(provider,rx),count,entered)
    }
    async fn listener()->(TcpListener,SocketAddrV4){
        let l=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).await.unwrap();
        let SocketAddr::V4(addr)=l.local_addr().unwrap() else { panic!() };
        (l,addr)
    }
    // A bound-but-unlistening Windows socket can take longer than 2s
    // to report the explicit refusal. A timeout is still a failed witness.
    async fn refused(addr:SocketAddrV4) {
        match tokio::time::timeout(Duration::from_secs(6),TcpStream::connect(addr)).await {
            Ok(Err(e)) if e.kind()==std::io::ErrorKind::ConnectionRefused=>{},
            Ok(Err(e))=>panic!("Unexpected refusal probe error {:?}, OS {:?}.",e.kind(),e.raw_os_error()),
            Ok(Ok(_))=>panic!("Refusal probe connected to a listener."),
            Err(_)=>panic!("Refusal probe timed out before explicit connection refusal."),
        }
    }
    #[tokio::test]
    async fn real_paired_project_tls_fixed_read_and_fresh_card_revision() {
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let sb=pair(&ka,&b,&kb);let cb=pair(&kb,&a,&ka);
        let server=peer(&sb,ka.clone(),b.clone());let client=peer(&cb,kb,a.clone());
        assert!(server.matches_book(&sb));
        assert!(ProjectPeer::checked(&sb,ka.clone(),b.clone(),sb.revision+1,server.fingerprint).is_err());
        assert!(ProjectPeer::checked(&sb,ka.clone(),b.clone(),sb.revision,[0;32]).is_err());
        assert!(!server.matches_book(&Book::empty(ka.public_key()).unwrap()));
        let (_retire,lease,hits,_)=lease(None);
        let (listener,addr)=listener().await;
        let task=tokio::spawn(async move {
            let (tcp,_)=listener.accept().await.unwrap();
            serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[1;32],||true).await
        });
        let frame=read_one(&Scope::Loopback,addr,&client,GET,None,||true).await.unwrap();
        assert_eq!(frame.instance,[1;32]);
        assert!(ProjectIndexPage::checked(&frame.bytes,"project",0,None).is_some());
        assert_eq!(hits.load(Ordering::SeqCst),1);
        task.await.unwrap().unwrap();
        for bad in [b"/mcp".as_slice(),b"PUT /api/desktop-project",b"https://other/api/desktop-project",b"/api/desktop-project?secret=1",b"/api/desktop-project",b"/api/desktop-project/rows?id=iv&revision=2&start=0&limit=1"] {
            assert!(query_cap(bad).is_none());
        }
    }
    #[tokio::test]
    async fn status_protocol_and_wrong_key_never_reach_project_provider() {
        for wrong_client in [false,true] {
            let a=identity("server");let b=identity("client");let ka=key();let kb=key();
            let sb=pair(&ka,&b,&kb);
            let server=peer(&sb,ka.clone(),b);
            let (_retire,lease,hits,_)=lease(None);
            let (listener,addr)=listener().await;
            let task=tokio::spawn(async move {
                let (tcp,_)=listener.accept().await.unwrap();
                serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[1;32],||true).await
            });
            let tcp=TcpStream::connect(addr).await.unwrap();
            let config=if wrong_client {
                let rogue=key();let book=pair(&rogue,&a,&ka);
                peer(&book,rogue,a.clone()).client_tls().unwrap()
            } else { client_config(kb,ka.public_key()).unwrap() };
            let connected=TlsConnector::from(config).connect(rustls::pki_types::ServerName::try_from(NAME).unwrap(),tcp).await;
            if let Ok(mut tls)=connected {
                // TLS1.3 may complete on the client before the server reports
                // a rejected client certificate; still no project bytes.
                let mut header=[0;33];header[0]=BEGIN;
                let _=tls.write_all(&header).await;
                let _=tls.write_u16(GET.len() as u16).await;
                let _=tls.write_all(GET).await;
                assert!(tokio::time::timeout(Duration::from_secs(3),tls.read_u8()).await.unwrap().is_err());
            }
            assert!(task.await.unwrap().is_err());
            assert_eq!(hits.load(Ordering::SeqCst),0);
        }
    }
    #[tokio::test]
    async fn paired_client_malformed_projection_and_unapproved_owner_release_nothing() {
        for approved in [true,false] {
            let a=identity("server");let b=identity("client");let ka=key();let kb=key();
            let server=peer(&pair(&ka,&b,&kb),ka.clone(),b);
            let client=peer(&pair(&kb,&a,&ka),kb,a);
            let (_retire,lease,hits,_)=lease(None);
            let (listener,addr)=listener().await;
            let task=tokio::spawn(async move {
                let (tcp,_)=listener.accept().await.unwrap();
                serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[1;32],||approved).await
            });
            if approved {
                let tcp=TcpStream::connect(addr).await.unwrap();
                let mut tls=TlsConnector::from(client.client_tls().unwrap())
                    .connect(rustls::pki_types::ServerName::try_from(NAME).unwrap(),tcp).await.unwrap();
                let bad=b"/mcp";
                let mut header=[0;33];header[0]=BEGIN;
                tls.write_all(&header).await.unwrap();
                tls.write_u16(bad.len() as u16).await.unwrap();
                tls.write_all(bad).await.unwrap();
                assert!(tokio::time::timeout(Duration::from_secs(3),tls.read_u8()).await.unwrap().is_err());
            } else {
                assert!(read_one(&Scope::Loopback,addr,&client,GET,None,||true).await.is_err());
            }
            assert!(task.await.unwrap().is_err());
            assert_eq!(hits.load(Ordering::SeqCst),0);
        }
    }
    #[tokio::test]
    async fn exact_reserved_endpoint_opens_only_after_lease_and_closes_on_local_revocation() {
        use std::sync::atomic::AtomicBool;
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let server=Arc::new(peer(&pair(&ka,&b,&kb),ka.clone(),b));
        let client=peer(&pair(&kb,&a,&ka),kb,a);
        let route=Arc::new(AtomicBool::new(true));let current=route.clone();
        let receipt=Arc::new(());let witness=Arc::downgrade(&receipt);
        let bound=BoundProject::reserve(Scope::Loopback,0,server,Arc::new(move||{let _activity=&receipt;current.load(Ordering::Acquire)})).unwrap();
        let addr=bound.addr;
        refused(addr).await;
        let (_retire,lease,hits,_)=lease(None);
        let endpoint=bound.activate(lease,Instant::now()+Duration::from_secs(20)).unwrap();
        assert_eq!(endpoint.addr(),addr);assert!(endpoint.running());
        assert_eq!(witness.strong_count(),1);
        // The shipping whole-project owner actually serves paginated Index,
        // Workflows and lifetime-bound Rows, not the legacy Catalog route.
        assert!(read_one(&Scope::Loopback,addr,&client,Q_ROWS,None,||true).await.is_err());
        assert_eq!(hits.load(Ordering::SeqCst),0);
        let index=read_one(&Scope::Loopback,addr,&client,Q_INDEX,None,||true).await.unwrap();
        assert!(ProjectIndexPage::checked(&index.bytes,"project",0,None).is_some());
        let pinned=Some(index.instance);
        let flows=read_one(&Scope::Loopback,addr,&client,Q_WORKFLOWS,pinned,||true).await.unwrap();
        assert_eq!(flows.instance,index.instance);
        assert!(WorkflowIndex::checked(&flows.bytes,"project",0,None).is_some());
        let rows=read_one(&Scope::Loopback,addr,&client,Q_ROWS,pinned,||true).await.unwrap();
        assert_eq!(rows.instance,index.instance);
        assert_eq!(serde_json::from_slice::<serde_json::Value>(&rows.bytes).unwrap(),serde_json::from_slice::<serde_json::Value>(ROW_PAGE).unwrap());
        // Stale revision never becomes a valid numerical page.
        assert!(read_one(&Scope::Loopback,addr,&client,b"/api/desktop-project/rows?id=iv&lifetime=1&revision=3&start=0&limit=1",pinned,||true).await.is_err());
        route.store(false,Ordering::Release);
        tokio::time::timeout(Duration::from_secs(3),async {
            while endpoint.running(){tokio::time::sleep(Duration::from_millis(20)).await}
        }).await.unwrap();
        endpoint.stop().await;
        assert_eq!(witness.strong_count(),0,"paired owner receipt retained after fully stopped actor");
        refused(addr).await;
        assert_eq!(hits.load(Ordering::SeqCst),4);
    }
    #[tokio::test]
    async fn same_address_peer_replacement_lease_requires_fresh_initial_view() {
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let server=peer(&pair(&ka,&b,&kb),ka.clone(),b);
        let client=peer(&pair(&kb,&a,&ka),kb,a);
        let (_old_retire,old_lease,old_hits,_)=lease(None);
        let (_new_retire,new_lease,new_hits,_)=lease(None);
        let (listener,addr)=listener().await;
        // Exact same TCP address and mutually pinned key pair. The second
        // native share instance represents a replaced lease on that address;
        // OS TIME_WAIT does not obscure this protocol-level distinction.
        let task=tokio::spawn(async move {
            let (tcp,_)=listener.accept().await.unwrap();
            serve_one(tcp,&Scope::Loopback,addr,&server,&old_lease,[1;32],||true).await.unwrap();
            let (tcp,_)=listener.accept().await.unwrap();
            assert!(serve_one(tcp,&Scope::Loopback,addr,&server,&new_lease,[2;32],||true).await.is_err());
            let (tcp,_)=listener.accept().await.unwrap();
            serve_one(tcp,&Scope::Loopback,addr,&server,&new_lease,[2;32],||true).await.unwrap();
        });
        let first=read_one(&Scope::Loopback,addr,&client,Q_INDEX,None,||true).await.unwrap();
        assert_eq!(first.instance,[1;32]);
        assert_eq!(old_hits.load(Ordering::SeqCst),1);
        _old_retire.send_replace(true);
        assert!(read_one(&Scope::Loopback,addr,&client,Q_WORKFLOWS,Some(first.instance),||true).await.is_err());
        assert_eq!(new_hits.load(Ordering::SeqCst),0,"Stale lease must be rejected before provider dispatch");
        // Only a fresh view opening may omit the pin. ProjectReceiver never
        // clears its stored pin on failure; the native UI must open anew.
        let fresh=read_one(&Scope::Loopback,addr,&client,Q_INDEX,None,||true).await.unwrap();
        assert_eq!(fresh.instance,[2;32]);
        assert!(ProjectIndexPage::checked(&fresh.bytes,"project",0,None).is_some());
        assert_eq!(new_hits.load(Ordering::SeqCst),1);
        task.await.unwrap();
    }
    #[tokio::test]
    async fn revoke_during_read_returns_no_project_bytes() {
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let server=peer(&pair(&ka,&b,&kb),ka.clone(),b);
        let client=peer(&pair(&kb,&a,&ka),kb,a);
        let wait=Arc::new(Notify::new());
        let (retire,lease,hits,entered)=lease(Some(wait));
        let (listener,addr)=listener().await;
        let task=tokio::spawn(async move {
            let (tcp,_)=listener.accept().await.unwrap();
            serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[1;32],||true).await
        });
        let request=tokio::spawn(async move { read_one(&Scope::Loopback,addr,&client,GET,None,||true).await });
        tokio::time::timeout(Duration::from_secs(3),entered.notified()).await.unwrap();
        retire.send_replace(true);
        assert!(request.await.unwrap().is_err());
        assert!(task.await.unwrap().is_err());
        assert_eq!(hits.load(Ordering::SeqCst),1);
    }
}
