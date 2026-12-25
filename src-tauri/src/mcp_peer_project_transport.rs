//! Separate, non-routed project protocol on the existing paired raw-public-key
//! TLS transport. No listener, Tauri IPC, browser/MCP route, or project write.
//! A stored status card supplies peer identity only. The caller must hold a
//! separately consented, attested native ProjectReadLease for this exact peer.
use super::{reject, Result, Scope};
use super::super::{client_config, lookup, peer_cert, server_config, Book, Card, DeviceKey, Identity, NAME};
use crate::lan_project_companion::{ProjectReadLease, PAGE_CAP};
use crate::lan_web::{projection, Projection};
use std::{net::{SocketAddr, SocketAddrV4}, sync::Arc, time::Duration};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpSocket, TcpStream}, time::{timeout_at, Instant}};
use tokio_rustls::{TlsAcceptor, TlsConnector};

const ALPN: &[u8] = b"dkds-project-paired/1";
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

fn query_cap(query: &[u8]) -> Option<usize> {
    if query.is_empty() || query.len() > QUERY {
        return None;
    }
    let path = std::str::from_utf8(query).ok()?;
    let (path, params) = path.split_once('?').map_or((path,None), |(p,q)|(p,Some(q)));
    match projection(path, params)? {
        Projection::Catalog | Projection::Index{..} | Projection::Workflows{..} => Some(PAGE_CAP),
        Projection::Rows{..} => Some(ROWS),
    }
}
fn exact_socket(tcp: &TcpStream, scope: &Scope, local: SocketAddrV4, remote: SocketAddrV4) -> bool {
    scope.current() && scope.admits(local, remote.into()) &&
        tcp.local_addr().ok() == Some(local.into()) &&
        tcp.peer_addr().ok() == Some(remote.into())
}

// One request per authenticated fresh stream. Only an already-owned native
// endpoint may supply tcp, exact local bind, separately approved project
// lease, and live local authority callback. There is no listener here.
pub(crate) async fn serve_one(
    tcp: TcpStream, scope: &Scope, bound: SocketAddrV4,
    peer: &ProjectPeer, lease: &ProjectReadLease, current: impl Fn() -> bool,
) -> Result<()> {
    let SocketAddr::V4(remote) = tcp.peer_addr()? else { return Err(reject().into()) };
    if !scope.allows_port(bound.port()) || !exact_socket(&tcp, scope, bound, remote) || !current() {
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
    let size = timeout_at(end, tls.read_u16()).await?? as usize;
    if size == 0 || size > QUERY { return Err(reject().into()) }
    let mut query = vec![0; size];
    timeout_at(end, tls.read_exact(&mut query)).await??;
    let cap = query_cap(&query).ok_or_else(reject)?;
    if !live(&tls) || !lease.confirmed(end).await { return Err(reject().into()) }
    let reply = lease.read(&query, end).await.ok_or_else(reject)?;
    // Re-attest the exact native source once more before releasing ANY bytes.
    if reply.is_empty() || reply.len() > cap || !live(&tls) || !lease.confirmed(end).await || !live(&tls) {
        return Err(reject().into());
    }
    let mut retired = lease.retired();
    let size = (reply.len() as u32).to_be_bytes();
    for bytes in std::iter::once(size.as_slice()).chain(reply.chunks(CHUNK)) {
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
pub(crate) async fn read_one(
    scope: &Scope, target: SocketAddrV4, peer: &ProjectPeer,
    query: &[u8], current: impl Fn() -> bool,
) -> Result<Vec<u8>> {
    let cap = query_cap(query).ok_or_else(reject)?;
    if !current() || !scope.current() || target.port() == 0 || !scope.allows_port(target.port()) {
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
    timeout_at(end, tls.write_u16(query.len() as u16)).await??;
    timeout_at(end, tls.write_all(query)).await??;
    timeout_at(end, tls.flush()).await??;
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
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lan_web::{ProjectOutput, ProjectProvider};
    use crate::lan_project_snapshot::Catalog;
    use ring::{rand::SystemRandom,signature::Ed25519KeyPair};
    use std::{net::Ipv4Addr, sync::atomic::{AtomicUsize,Ordering}};
    use tokio::{net::TcpListener,sync::{watch,Notify}};
    const GET: &[u8] = b"/api/desktop-project";
    const DATA: &[u8] = br#"{"projectId":"project","tables":[{"id":"iv","name":"Sampling","revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}],"workflows":[{"id":"flow","name":"Test flow","pages":[{"id":"test","name":"Sweep","testType":"dc"}]}]}"#;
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
                match request { Projection::Catalog=>Catalog::for_analysis(DATA,"project").map(ProjectOutput::Catalog), _=>None }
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
            serve_one(tcp,&Scope::Loopback,addr,&server,&lease,||true).await
        });
        let data=read_one(&Scope::Loopback,addr,&client,GET,||true).await.unwrap();
        assert!(Catalog::for_analysis(&data,"project").is_some());
        assert_eq!(hits.load(Ordering::SeqCst),1);
        task.await.unwrap().unwrap();
        for bad in [b"/mcp".as_slice(),b"PUT /api/desktop-project",b"https://other/api/desktop-project",b"/api/desktop-project?secret=1"] {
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
                serve_one(tcp,&Scope::Loopback,addr,&server,&lease,||true).await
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
                let _=tls.write_u16(GET.len() as u16).await;
                let _=tls.write_all(GET).await;
                assert!(tokio::time::timeout(Duration::from_secs(3),tls.read_u32()).await.unwrap().is_err());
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
                serve_one(tcp,&Scope::Loopback,addr,&server,&lease,||approved).await
            });
            if approved {
                let tcp=TcpStream::connect(addr).await.unwrap();
                let mut tls=TlsConnector::from(client.client_tls().unwrap())
                    .connect(rustls::pki_types::ServerName::try_from(NAME).unwrap(),tcp).await.unwrap();
                let bad=b"/mcp";
                tls.write_u16(bad.len() as u16).await.unwrap();
                tls.write_all(bad).await.unwrap();
                assert!(tokio::time::timeout(Duration::from_secs(3),tls.read_u32()).await.unwrap().is_err());
            } else {
                assert!(read_one(&Scope::Loopback,addr,&client,GET,||true).await.is_err());
            }
            assert!(task.await.unwrap().is_err());
            assert_eq!(hits.load(Ordering::SeqCst),0);
        }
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
            serve_one(tcp,&Scope::Loopback,addr,&server,&lease,||true).await
        });
        let request=tokio::spawn(async move { read_one(&Scope::Loopback,addr,&client,GET,||true).await });
        tokio::time::timeout(Duration::from_secs(3),entered.notified()).await.unwrap();
        retire.send_replace(true);
        assert!(request.await.unwrap().is_err());
        assert!(task.await.unwrap().is_err());
        assert_eq!(hits.load(Ordering::SeqCst),1);
    }
}
