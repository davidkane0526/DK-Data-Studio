//! Host-independent paired raw-public-key TLS1.3 project wire. The native
//! owner adapter supplies exact network scope, typed lease and retirement.
//! No Tauri windows, consent UI, arbitrary URL/command, listener or storage.
use super::super::{reject,Result};
use super::super::super::{client_config, lookup, peer_cert, server_config, Book, Card, DeviceKey, Identity, NAME};
use crate::lan_project_companion::PAGE_CAP;
use crate::lan_project_projection::{projection, Projection};
use std::{future::Future,net::{Ipv4Addr,SocketAddr, SocketAddrV4}, sync::Arc, time::Duration};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpSocket, TcpStream}, time::{timeout_at, Instant}};
use tokio_rustls::{TlsAcceptor, TlsConnector};

const ALPN: &[u8] = b"dkds-project-paired/2";
pub(super) const BEGIN: u8 = 1;
const READ: u8 = 2;
pub(super) type Instance = [u8;32];
const QUERY: usize = 768;
const ROWS: usize = 96 * 1024;
const CHUNK: usize = 16 * 1024;
const DEADLINE: Duration = Duration::from_secs(12);

// Exact key identity from the existing approved book. This is not a new
// persisted share scope, and never authorizes a project read by itself.
pub(crate) struct ProjectPeer {
    local: Arc<DeviceKey>,
    remote: Identity,
    pub(super) card: Card,
    revision: u64,
    pub(super) fingerprint: [u8; 32],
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
    pub(super) fn server_tls(&self) -> Result<Arc<rustls::ServerConfig>> {
        let mut config = server_config(self.local.clone(), self.card.public_key)?;
        Arc::get_mut(&mut config).ok_or_else(reject)?.alpn_protocols = vec![ALPN.to_vec()];
        Ok(config)
    }
    pub(super) fn client_tls(&self) -> Result<Arc<rustls::ClientConfig>> {
        let mut config = client_config(self.local.clone(), self.card.public_key)?;
        Arc::get_mut(&mut config).ok_or_else(reject)?.alpn_protocols = vec![ALPN.to_vec()];
        Ok(config)
    }
}

fn query_shape(query: &[u8]) -> Option<(Projection,usize,bool)> {
    if query.is_empty() || query.len() > QUERY { return None; }
    let path = std::str::from_utf8(query).ok()?;
    let (path, params) = path.split_once('?').map_or((path,None), |(p,q)|(p,Some(q)));
    // Paired whole-project view has no legacy single-table Catalog or
    // unbound row query. First frame must establish the current index.
    let parsed=projection(path,params)?;
    let (cap,initial)=match &parsed {
        Projection::Index{offset,revision} | Projection::Workflows{offset,revision} =>
            (PAGE_CAP,*offset==0 && revision.is_none()),
        Projection::Rows{lifetime:Some(_),..} => (ROWS,false),
        _=>return None,
    };
    Some((parsed,cap,initial))
}
#[cfg(test)]
pub(super) fn query_cap(query:&[u8])->Option<usize> { query_shape(query).map(|(_,cap,_)|cap) }
pub(super) struct ProjectFrame {
    pub(super) instance:Instance,
    pub(super) bytes:Vec<u8>,
}
/// Implemented only by the native host's selected interface authority.
pub(super) trait NetworkScope: Send+Sync {
    fn ip(&self)->Ipv4Addr;
    fn current(&self)->bool;
    fn admits(&self,local:SocketAddrV4,peer:SocketAddr)->bool;
    fn allows_port(&self,port:u16)->bool;
}
/// The host adapter owns exact project scope, shape validation and retirement.
/// Only fixed parsed projections reach this seam. No transport-provided
/// consent bit, arbitrary request URL or renderer-supplied executable code.
pub(super) trait ReadLease: Send+Sync {
    fn current(&self)->bool;
    fn retired(&self)->tokio::sync::watch::Receiver<bool>;
    fn confirmed(&self,deadline:Instant)->impl Future<Output=bool>+Send;
    fn read(&self,request:Projection,deadline:Instant)->impl Future<Output=Option<Vec<u8>>>+Send;
}
async fn confirmed(lease:&impl ReadLease,deadline:Instant)->bool {
    if !lease.current() || Instant::now()>=deadline{return false}
    let mut retired=lease.retired();
    let fresh=tokio::select!{biased;
        _=retired.wait_for(|flag|*flag)=>false,
        result=timeout_at(deadline,lease.confirmed(deadline))=>result.unwrap_or(false),
    };
    fresh&&lease.current()&&Instant::now()<deadline
}
async fn read_typed(lease:&impl ReadLease,request:Projection,deadline:Instant)->Option<Vec<u8>>{
    if !lease.current() || Instant::now()>=deadline{return None}
    let mut retired=lease.retired();
    let answer=tokio::select!{biased;
        _=retired.wait_for(|flag|*flag)=>return None,
        result=timeout_at(deadline,lease.read(request,deadline))=>result.ok().flatten()?,
    };
    (lease.current()&&Instant::now()<deadline).then_some(answer)
}
fn exact_socket(tcp: &TcpStream, scope: &impl NetworkScope, local: SocketAddrV4, remote: SocketAddrV4) -> bool {
    scope.current() && scope.admits(local, remote.into()) &&
        tcp.local_addr().ok() == Some(local.into()) &&
        tcp.peer_addr().ok() == Some(remote.into())
}

// One request per authenticated fresh stream. Only an already-owned native
// endpoint may supply tcp, exact local bind, separately approved project
// lease, and live local authority callback. There is no listener here.
pub(super) async fn serve_one(
    tcp: TcpStream, scope: &impl NetworkScope, bound: SocketAddrV4,
    peer: &ProjectPeer, lease: &impl ReadLease, instance:Instance, current: impl Fn() -> bool,
) -> Result<()> {
    let SocketAddr::V4(remote) = tcp.peer_addr()? else { return Err(reject().into()) };
    if instance==[0;32] || !scope.allows_port(bound.port()) || !exact_socket(&tcp, scope, bound, remote) || !current() {
        return Err(reject().into());
    }
    let end = Instant::now() + DEADLINE;
    if !confirmed(lease,end).await { return Err(reject().into()) }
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
    let (parsed,cap,initial) = query_shape(&query).ok_or_else(reject)?;
    if (begin && !initial) || !live(&tls) || !confirmed(lease,end).await { return Err(reject().into()) }
    let reply = read_typed(lease,parsed,end).await.ok_or_else(reject)?;
    // Re-attest the exact native source once more before releasing ANY bytes.
    if reply.is_empty() || reply.len() > cap || !live(&tls) || !confirmed(lease,end).await || !live(&tls) {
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
pub(super) async fn read_one(
    scope: &impl NetworkScope, target: SocketAddrV4, peer: &ProjectPeer,
    query: &[u8], expected:Option<Instance>, current: impl Fn() -> bool,
) -> Result<ProjectFrame> {
    let (_,cap,initial) = query_shape(query).ok_or_else(reject)?;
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


