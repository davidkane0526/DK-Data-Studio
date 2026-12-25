//! Native Tauri adapter for the shared paired project wire and owned endpoint.
//! Host-specific consent, exact current document and paired book stay here.
use super::{reject,Result,Scope};
use crate::lan_project_companion::ProjectReadLease;
use crate::lan_project_projection::Projection;
use std::{net::{SocketAddrV4,SocketAddr,Ipv4Addr},sync::Arc,time::Duration};
use tokio::{net::TcpSocket,time::{timeout_at,Instant}};
#[cfg(test)]
use super::super::{client_config,lookup,Book,Card,DeviceKey,Identity,NAME};
#[cfg(test)]
use tokio::{net::TcpStream,io::{AsyncReadExt,AsyncWriteExt}};
#[cfg(test)]
use tokio_rustls::TlsConnector;
#[path="mcp_peer_project_wire.rs"]
mod wire;
#[allow(dead_code)]
#[path="mcp_peer_project_parent.rs"]
mod parent;
#[cfg(all(windows,feature="paired-parent-helper-proof"))]
pub(crate) use parent::parent_helper_proof_entry;
pub(crate) use wire::ProjectPeer;
use wire::{Instance,serve_one,read_one};
#[cfg(test)]
use wire::{BEGIN,query_cap};
impl wire::NetworkScope for Scope {
    fn ip(&self)->Ipv4Addr{Scope::ip(self)}
    fn current(&self)->bool{Scope::current(self)}
    fn admits(&self,local:SocketAddrV4,peer:SocketAddr)->bool{Scope::admits(self,local,peer)}
    fn allows_port(&self,port:u16)->bool{Scope::allows_port(self,port)}
}
impl wire::ReadLease for ProjectReadLease{
    fn current(&self)->bool{ProjectReadLease::current(self)}
    fn retired(&self)->tokio::sync::watch::Receiver<bool>{ProjectReadLease::retired(self)}
    fn confirmed(&self,deadline:Instant)->impl std::future::Future<Output=bool>+Send{ProjectReadLease::confirmed(self,deadline)}
    fn read(&self,request:Projection,deadline:Instant)->impl std::future::Future<Output=Option<Vec<u8>>>+Send{ProjectReadLease::read_projection(self,request,deadline)}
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
    fn activate<L:wire::ReadLease+Clone+'static>(self, lease:L, expiry:Instant)->Result<ProjectEndpoint>{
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
        if let Some(task)=self.task.take() { task.abort(); }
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
        let bound=BoundProject::reserve(Scope::Loopback,0,server,Arc::new(move||current.load(Ordering::Acquire))).unwrap();
        let addr=bound.addr;
        refused(addr).await;
        let (_retire,lease,hits,_)=lease(None);
        let endpoint=bound.activate(lease,Instant::now()+Duration::from_secs(20)).unwrap();
        assert_eq!(endpoint.addr(),addr);assert!(endpoint.running());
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
    // This lease deliberately has no Tauri ProjectReadLease or native
    // document. It models a future Electron helper's owner-bound channel;
    // dropping its retirement sender (owner EOF) must cancel even an
    // adapter read that itself never resolves.
    struct ForeignLease {
        retired:watch::Receiver<bool>,
        entered:Arc<Notify>,
    }
    impl wire::ReadLease for ForeignLease {
        fn current(&self)->bool{self.retired.has_changed().is_ok()&&!*self.retired.borrow()}
        fn retired(&self)->watch::Receiver<bool>{self.retired.clone()}
        fn confirmed(&self,_:Instant)->impl std::future::Future<Output=bool>+Send{
            async move{wire::ReadLease::current(self)}
        }
        fn read(&self,request:Projection,_:Instant)->impl std::future::Future<Output=Option<Vec<u8>>>+Send{
            async move{match request{
                Projection::Index{offset:0,revision:None}=>Some(INDEX.to_vec()),
                Projection::Rows{artifact_id,lifetime:Some(1),revision:2,start:0,limit:1} if artifact_id=="iv"=>{
                    self.entered.notify_one();
                    std::future::pending::<Option<Vec<u8>>>().await
                },
                _=>None,
            }}
        }
    }
    #[tokio::test]
    async fn host_independent_typed_wire_releases_index_but_owner_eof_cancels_pending_rows() {
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let server=peer(&pair(&ka,&b,&kb),ka.clone(),b);
        let client=peer(&pair(&kb,&a,&ka),kb,a);
        let (retire,retired)=watch::channel(false);
        let entered=Arc::new(Notify::new());
        let lease=ForeignLease{retired,entered:entered.clone()};
        let (listener,addr)=listener().await;
        let task=tokio::spawn(async move{
            let (tcp,_)=listener.accept().await.unwrap();
            serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[5;32],||true).await.unwrap();
            let (tcp,_)=listener.accept().await.unwrap();
            assert!(serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[5;32],||true).await.is_err());
        });
        let first=read_one(&Scope::Loopback,addr,&client,Q_INDEX,None,||true).await.unwrap();
        assert_eq!(first.instance,[5;32]);
        assert!(ProjectIndexPage::checked(&first.bytes,"project",0,None).is_some());
        let pending=tokio::spawn(async move{read_one(&Scope::Loopback,addr,&client,Q_ROWS,Some(first.instance),||true).await});
        tokio::time::timeout(Duration::from_secs(3),entered.notified()).await.unwrap();
        drop(retire);
        assert!(tokio::time::timeout(Duration::from_secs(3),pending).await.unwrap().unwrap().is_err());
        tokio::time::timeout(Duration::from_secs(3),task).await.unwrap().unwrap();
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
