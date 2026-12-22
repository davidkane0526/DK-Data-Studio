//! Dormant native companion transport; exact localhost only. No UI/IPC entry
//! point, public listener, browser endpoint, MCP, persistence, or project writes.
use crate::lan_project_companion::{ProjectReadLease, PAGE_CAP};
use rcgen::{
    BasicConstraints, CertificateParams, ExtendedKeyUsagePurpose, IsCa, KeyPair, KeyUsagePurpose,
};
use rustls::pki_types::{CertificateDer, PrivatePkcs8KeyDer, ServerName};
use rustls::{ClientConfig, RootCertStore, ServerConfig};
use std::{
    io,
    net::{Ipv4Addr, SocketAddr, SocketAddrV4},
    sync::{Arc, Mutex},
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpSocket, TcpStream},
    sync::{watch, Semaphore},
    time::{timeout_at, Instant},
};
use tokio_rustls::{TlsAcceptor, TlsConnector};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
type Peer = tokio_rustls::client::TlsStream<TcpStream>;
const TLS_NAME: &str = "dkds-companion.invalid";
const PROTOCOL: &[u8] = b"dkds-project-loopback/1";
const PAIR: u8 = 1;
const RESUME: u8 = 2;
const READ: u8 = 3;
const MAX_QUERY: usize = 768;
const HANDSHAKE: Duration = Duration::from_secs(4);
const FRAME: Duration = Duration::from_secs(8);
const INVITE_WINDOW: Duration = Duration::from_secs(120);
const CLIENTS: usize = 4;
fn err(label: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, label)
}

/// In-memory exact endpoint, one ephemeral root and a single-use grant.
/// No Debug, Serialize, URI or clipboard handoff in this module.
pub(crate) struct Invitation {
    peer: SocketAddrV4,
    anchor: CertificateDer<'static>,
    grant: [u8; 32],
}
fn tls_config() -> Result<(CertificateDer<'static>, Arc<ServerConfig>)> {
    let mut root_params = CertificateParams::new(Vec::<String>::new())?;
    root_params.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    root_params.key_usages = vec![KeyUsagePurpose::KeyCertSign];
    let root_key = KeyPair::generate()?;
    let root = root_params.self_signed(&root_key)?;
    let mut leaf_params = CertificateParams::new(vec![TLS_NAME.to_owned()])?;
    leaf_params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    leaf_params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    let leaf_key = KeyPair::generate()?;
    let leaf = leaf_params.signed_by(&leaf_key, &root, &root_key)?;
    let mut config =
        ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .with_no_client_auth()
            .with_single_cert(
                vec![leaf.der().clone()],
                PrivatePkcs8KeyDer::from(leaf_key.serialize_der()).into(),
            )?;
    config.alpn_protocols = vec![PROTOCOL.to_vec()];
    Ok((root.der().clone(), Arc::new(config)))
}

struct State {
    invitation: Option<([u8; 32], Instant)>,
    session: Option<([u8; 32], bool)>,
}
struct Control {
    lease: ProjectReadLease,
    state: Mutex<State>,
    expiry: Instant,
    stopped: watch::Sender<bool>,
    pair_ack: tokio::sync::Mutex<()>,
}
impl Control {
    fn active(&self) -> bool {
        !*self.stopped.borrow() && Instant::now() < self.expiry && self.lease.current()
    }
    fn stop(&self) {
        self.stopped.send_replace(true);
        if let Ok(mut s) = self.state.lock() {
            s.invitation = None;
            s.session = None;
        }
    }
    fn authenticate(&self, mode: u8, key: &[u8; 32]) -> Result<Option<Option<[u8; 32]>>> {
        if !self.active() {
            return Ok(None);
        }
        let mut s = self.state.lock().map_err(|_| err("session unavailable"))?;
        // No awaiting while this lock is held, or during its redemption.
        if !self.active() {
            return Ok(None);
        }
        if mode == PAIR
            && s.invitation.as_ref().is_some_and(|(grant, until)| {
                Instant::now() < *until && bool::from(grant.ct_eq(key))
            })
        {
            let mut credential = [0; 32];
            getrandom::fill(&mut credential).map_err(|_| err("randomness unavailable"))?;
            s.invitation = None;
            s.session = Some((credential, false));
            return Ok(Some(Some(credential)));
        }
        if mode == RESUME
            && s.session
                .as_ref()
                .is_some_and(|(resume, confirmed)| *confirmed && bool::from(resume.ct_eq(key)))
        {
            return Ok(Some(None));
        }
        Ok(None)
    }
}
struct Issuance<'a> {
    control: &'a Control,
    credential: [u8; 32],
    complete: bool,
}
impl Issuance<'_> {
    fn activate(&mut self) -> Result<()> {
        let mut s = self
            .control
            .state
            .lock()
            .map_err(|_| err("session unavailable"))?;
        if !self.control.active() {
            return Err(err("consent revoked").into());
        }
        let (_, confirmed) = s
            .session
            .as_mut()
            .filter(|(key, _)| bool::from(key.ct_eq(&self.credential)))
            .ok_or_else(|| err("session revoked"))?;
        *confirmed = true;
        Ok(())
    }
}
// Serialize only final issuance ACK vs RESUME. This asynchronous gate is not
// needed for native stop/revoke. The synchronous credential lock never spans
// network I/O. If writing stalls/cancels/fails, the rollback guard drops before
// the gate and no reconnect can authenticate using the staged credential.
async fn acknowledge_pair(
    pending: Issuance<'_>,
    writer: &mut (impl tokio::io::AsyncWrite + Unpin),
    end: Instant,
) -> Result<()> {
    let control = pending.control;
    let _ack_gate = timeout_at(end, control.pair_ack.lock()).await?;
    let mut rollback = pending;
    if !control.lease.confirmed(end).await || !control.active() {
        return Err(err("native owner not current").into());
    }
    rollback.activate()?;
    timeout_at(end, writer.write_all(&[1])).await??;
    if !control.active() {
        return Err(err("consent revoked").into());
    }
    rollback.complete = true;
    Ok(())
}

impl Drop for Issuance<'_> {
    fn drop(&mut self) {
        if !self.complete {
            if let Ok(mut s) = self.control.state.lock() {
                if s.session
                    .as_ref()
                    .is_some_and(|(key, _)| bool::from(key.ct_eq(&self.credential)))
                {
                    s.session = None;
                }
            }
        }
    }
}
pub(crate) struct Host {
    control: Arc<Control>,
    // The sole sender is retained for the bound listener's entire native life.
    // Drop (including app/window/cancellation) invalidates witness and lease.
    address: watch::Sender<Option<SocketAddrV4>>,
    #[cfg(windows)]
    _native: Option<crate::lan_project_native::CompanionProjectView>,
    runner: tokio::task::JoinHandle<()>,
}
impl Drop for Host {
    fn drop(&mut self) {
        self.control.stop();
        self.address.send_replace(None);
        self.runner.abort();
    }
}

struct Bound {
    sock: TcpSocket,
    address: SocketAddrV4,
    witness: watch::Sender<Option<SocketAddrV4>>,
}
impl Bound {
    fn localhost() -> Result<Self> {
        let sock = TcpSocket::new_v4()?;
        sock.bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0).into())?;
        let SocketAddr::V4(address) = sock.local_addr()? else {
            return Err(err("localhost required").into());
        };
        if address.ip() != &Ipv4Addr::LOCALHOST || address.port() == 0 {
            return Err(err("localhost required").into());
        }
        let (witness, _) = watch::channel(Some(address));
        Ok(Self {
            sock,
            address,
            witness,
        })
    }
    fn finish(self, lease: ProjectReadLease, expiry: Instant) -> Result<(Host, Invitation)> {
        if !lease.current() || Instant::now() >= expiry {
            return Err(err("consent revoked").into());
        }
        let (anchor, cfg) = tls_config()?;
        let mut grant = [0; 32];
        getrandom::fill(&mut grant).map_err(|_| err("randomness unavailable"))?;
        let (stopped, _) = watch::channel(false);
        let control = Arc::new(Control {
            lease,
            state: Mutex::new(State {
                invitation: Some((grant, (Instant::now() + INVITE_WINDOW).min(expiry))),
                session: None,
            }),
            expiry,
            stopped,
            pair_ack: Default::default(),
        });
        // bind() reserves an address only. listen() is reached after successful
        // native consent and exact liveness check, no unconditional startup.
        if !control.active() {
            return Err(err("consent revoked").into());
        }
        let listener = self.sock.listen(CLIENTS as u32)?;
        let own = control.clone();
        let runner = tokio::spawn(async move {
            let mut stopped = own.stopped.subscribe();
            let mut retired = own.lease.retired();
            let permits = Arc::new(Semaphore::new(CLIENTS));
            let mut jobs = tokio::task::JoinSet::new();
            loop {
                tokio::select! {biased;
                    _=stopped.wait_for(|flag|*flag)=>break,
                    _=retired.wait_for(|flag|*flag)=>break,
                    _=tokio::time::sleep_until(expiry)=>break,
                    Some(_)=jobs.join_next(),if !jobs.is_empty()=>{},
                    accepted=listener.accept()=>{
                        let Ok((tcp,source))=accepted else{break};
                        if source.ip()!=Ipv4Addr::LOCALHOST || !own.active(){drop(tcp);continue}
                        let Ok(permit)=permits.clone().try_acquire_owned() else{drop(tcp);continue};
                        let own=own.clone();let cfg=cfg.clone();
                        jobs.spawn(async move{
                            let _permit=permit;
                            let mut stopped=own.stopped.subscribe();
                            let mut retired=own.lease.retired();
                            tokio::select!{biased;
                                _=stopped.wait_for(|flag|*flag)=>{},
                                _=retired.wait_for(|flag|*flag)=>{},
                                _=serve(tcp,cfg,own.clone())=>{}
                            }
                        });
                    }
                }
            }
            own.stop();
            jobs.shutdown().await;
        });
        Ok((
            Host {
                control,
                address: self.witness,
                #[cfg(windows)]
                _native: None,
                runner,
            },
            Invitation {
                peer: self.address,
                anchor,
                grant,
            },
        ))
    }
}

#[cfg(windows)]
pub(crate) async fn start_after_consent(
    app: &tauri::AppHandle,
    main: &tauri::WebviewWindow,
) -> Result<Option<(Host, Invitation)>> {
    let bound = Bound::localhost()?;
    let Some(native) =
        crate::lan_project_native::open_companion_view(app, main, bound.witness.subscribe())
            .await
            .map_err(|_| err("native companion consent unavailable"))?
    else {
        return Ok(None);
    };
    let (mut host, invite) = bound.finish(native.lease().clone(), native.expiry())?;
    host._native = Some(native);
    Ok(Some((host, invite)))
}

async fn serve(tcp: TcpStream, cfg: Arc<ServerConfig>, control: Arc<Control>) -> Result<()> {
    if !control.active() {
        return Err(err("consent revoked").into());
    }
    let end = (Instant::now() + HANDSHAKE).min(control.expiry);
    let mut tls = timeout_at(end, TlsAcceptor::from(cfg).accept(tcp)).await??;
    if tls.get_ref().1.alpn_protocol() != Some(PROTOCOL) || !control.active() {
        return Err(err("protocol or consent").into());
    }
    let mut auth = [0; 33];
    timeout_at(end, tls.read_exact(&mut auth)).await??;
    if !control.lease.confirmed(end).await {
        return Err(err("native owner not current").into());
    }
    let session = if auth[0] == RESUME {
        let _ack_gate = timeout_at(end, control.pair_ack.lock()).await?;
        control.authenticate(auth[0], auth[1..].try_into()?)?
    } else {
        control.authenticate(auth[0], auth[1..].try_into()?)?
    };
    let Some(issued) = session else {
        return Err(err("authentication denied").into());
    };
    let pending = issued.map(|credential| Issuance {
        control: &control,
        credential,
        complete: false,
    });
    if !control.active() {
        return Err(err("consent revoked").into());
    }
    if !control.lease.confirmed(end).await || !control.active() {
        return Err(err("native owner not current").into());
    }
    let mut reply = [0; 33];
    reply[0] = 1;
    let count = if let Some(issued) = &pending {
        reply[1..].copy_from_slice(&issued.credential);
        33
    } else {
        1
    };
    timeout_at(end, tls.write_all(&reply[..count])).await??;
    if let Some(pending) = pending {
        let mut receipt = [0; 32];
        timeout_at(end, tls.read_exact(&mut receipt)).await??;
        if !bool::from(receipt.ct_eq(&pending.credential)) || !control.active() {
            return Err(err("pair receipt denied").into());
        }
        acknowledge_pair(pending, &mut tls, end).await?;
    }
    loop {
        let end = (Instant::now() + FRAME).min(control.expiry);
        if !control.active() {
            return Err(err("consent revoked").into());
        }
        let mut header = [0; 3];
        timeout_at(end, tls.read_exact(&mut header)).await??;
        let n = u16::from_be_bytes(header[1..].try_into()?) as usize;
        if header[0] != READ || n == 0 || n > MAX_QUERY || !control.active() {
            return Err(err("frame denied").into());
        }
        let mut req = [0; MAX_QUERY];
        timeout_at(end, tls.read_exact(&mut req[..n])).await??;
        if !control.active() {
            return Err(err("consent revoked").into());
        }
        if !control.lease.confirmed(end).await || !control.active() {
            return Err(err("native owner not current").into());
        }
        let reply = control.lease.read(&req[..n], end).await;
        if !control.lease.confirmed(end).await || !control.active() {
            return Err(err("native owner not current").into());
        }
        if !control.active() {
            return Err(err("consent revoked").into());
        }
        let Some(reply) = reply else {
            timeout_at(end, tls.write_all(&[0])).await??;
            continue;
        };
        let mut header = [0; 5];
        header[0] = 1;
        header[1..].copy_from_slice(&(reply.len() as u32).to_be_bytes());
        timeout_at(end, tls.write_all(&header)).await??;
        // Header write awaited; native document/mount may have changed even
        // while the cached approval is live. Freshly attest again before the body.
        // Watch cancellation stops future polls; already written bytes cannot
        // be recalled, and a partial frame is never accepted by the receiver.
        if !control.lease.confirmed(end).await || !control.active() {
            return Err(err("consent revoked").into());
        }
        timeout_at(end, tls.write_all(&reply)).await??;
    }
}

pub(crate) struct ClientSession {
    peer: SocketAddrV4,
    anchor: CertificateDer<'static>,
    credential: [u8; 32],
}
pub(crate) struct Client(Option<Peer>);

async fn connect(
    peer: SocketAddrV4,
    anchor: &CertificateDer<'static>,
    end: Instant,
) -> Result<Peer> {
    if peer.ip() != &Ipv4Addr::LOCALHOST || peer.port() == 0 || anchor.len() > 4096 {
        return Err(err("invalid local invitation").into());
    }
    let mut roots = RootCertStore::empty();
    roots.add(anchor.clone())?;
    let mut cfg =
        ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .with_root_certificates(roots)
            .with_no_client_auth();
    cfg.alpn_protocols = vec![PROTOCOL.to_vec()];
    let tcp = timeout_at(end, TcpStream::connect(peer)).await??;
    let tls = timeout_at(
        end,
        TlsConnector::from(Arc::new(cfg)).connect(ServerName::try_from(TLS_NAME)?, tcp),
    )
    .await??;
    if tls.get_ref().1.alpn_protocol() != Some(PROTOCOL) {
        return Err(err("protocol denied").into());
    }
    Ok(tls)
}
async fn authorize(tls: &mut Peer, mode: u8, secret: &[u8; 32], end: Instant) -> Result<()> {
    let mut frame = [0; 33];
    frame[0] = mode;
    frame[1..].copy_from_slice(secret);
    timeout_at(end, tls.write_all(&frame)).await??;
    if timeout_at(end, tls.read_u8()).await?? != 1 {
        return Err(err("authorization denied").into());
    }
    Ok(())
}
impl ClientSession {
    pub(crate) async fn pair(invite: Invitation) -> Result<(Self, Client)> {
        let end = Instant::now() + HANDSHAKE;
        let mut tls = connect(invite.peer, &invite.anchor, end).await?;
        authorize(&mut tls, PAIR, &invite.grant, end).await?;
        let mut key = [0; 32];
        timeout_at(end, tls.read_exact(&mut key)).await??;
        timeout_at(end, tls.write_all(&key)).await??;
        if timeout_at(end, tls.read_u8()).await?? != 1 {
            return Err(err("pair receipt denied").into());
        }
        Ok((
            Self {
                peer: invite.peer,
                anchor: invite.anchor,
                credential: key,
            },
            Client(Some(tls)),
        ))
    }
    pub(crate) async fn reconnect(&self) -> Result<Client> {
        let end = Instant::now() + HANDSHAKE;
        let mut tls = connect(self.peer, &self.anchor, end).await?;
        authorize(&mut tls, RESUME, &self.credential, end).await?;
        Ok(Client(Some(tls)))
    }
}
impl Client {
    pub(crate) async fn read(&mut self, projection: &[u8]) -> Result<Option<Vec<u8>>> {
        if projection.is_empty() || projection.len() > MAX_QUERY {
            return Err(err("frame denied").into());
        }
        let mut tls = self.0.take().ok_or_else(|| err("reconnect required"))?;
        let end = Instant::now() + FRAME;
        let len = (projection.len() as u16).to_be_bytes();
        timeout_at(end, tls.write_all(&[READ, len[0], len[1]])).await??;
        timeout_at(end, tls.write_all(projection)).await??;
        let status = timeout_at(end, tls.read_u8()).await??;
        if status == 0 {
            self.0 = Some(tls);
            return Ok(None);
        }
        if status != 1 {
            return Err(err("frame denied").into());
        }
        let n = timeout_at(end, tls.read_u32()).await?? as usize;
        if n == 0 || n > PAGE_CAP {
            return Err(err("payload denied").into());
        }
        let mut output = vec![0; n];
        timeout_at(end, tls.read_exact(&mut output)).await??;
        self.0 = Some(tls);
        Ok(Some(output))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        lan_project_transport::ProjectTransport,
        lan_web::{ProjectOutput, ProjectProvider, Projection},
    };
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::time::Instant as NativeInstant;
    const CATALOG:&[u8]=br#"{"projectId":"p","tables":[{"id":"iv","name":"Measured I-V","revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}],"workflows":[{"id":"w","name":"Tests","pages":[{"id":"dc","name":"Sweep","testType":"dc"}]}]}"#;
    const ROW: &[u8] = br#"{"artifactId":"iv","revision":2,"start":0,"values":[[2.75]]}"#;
    const ROUTE: &[u8] = b"/api/desktop-project/rows?id=iv&revision=2&start=0&limit=1";

    fn fixture() -> (
        ProjectReadLease,
        watch::Sender<bool>,
        Arc<AtomicUsize>,
        Arc<AtomicBool>,
    ) {
        let mut transport = ProjectTransport::default();
        transport.started(6, true);
        let doc = transport.completed(6, true, true).unwrap();
        let scope = transport.observe_mount(&doc, "p", "test-tab", 1).unwrap();
        let now = NativeInstant::now();
        let approval = transport.begin_consent(&scope, now).unwrap();
        let grant = transport
            .finish_consent(&scope, &approval, true, now)
            .unwrap();
        transport
            .catalog_from_owner(&scope, grant, CATALOG, now)
            .unwrap();
        let source = Arc::new(Mutex::new(transport));
        let active = source.clone();
        let active_scope = scope.clone();
        let hits = Arc::new(AtomicUsize::new(0));
        let count = hits.clone();
        let ready = Arc::new(AtomicBool::new(true));
        let attest = ready.clone();
        let (retire, rx) = watch::channel(false);
        let provider = ProjectProvider {
            live: Arc::new(move || {
                active
                    .lock()
                    .unwrap()
                    .approval_current(&active_scope, &grant, NativeInstant::now())
            }),
            read: Arc::new(move |input| {
                let source = source.clone();
                let scope = scope.clone();
                let hits = count.clone();
                Box::pin(async move {
                    hits.fetch_add(1, Ordering::SeqCst);
                    let mut owner = source.lock().ok()?;
                    let now = NativeInstant::now();
                    match input {
                        Projection::Catalog => Some(ProjectOutput::Catalog(
                            serde_json::from_slice(&owner.read_catalog(&scope, &grant, now).ok()?)
                                .ok()?,
                        )),
                        Projection::Rows {
                            artifact_id,
                            lifetime: None,
                            revision,
                            start,
                            limit,
                        } => {
                            let (request, range) = owner
                                .begin_read(
                                    &scope,
                                    &grant,
                                    &artifact_id,
                                    revision,
                                    start,
                                    limit as usize,
                                    now,
                                )
                                .ok()?;
                            assert_eq!(range["artifactId"], "iv");
                            let verified = owner.finish_read(&scope, request, ROW, now).ok()?;
                            Some(ProjectOutput::Rows(serde_json::from_slice(&verified).ok()?))
                        }
                        _ => None,
                    }
                })
            }),
        };
        let lease =
            ProjectReadLease::from_native(provider, rx).with_attestation(Arc::new(move || {
                let observed = attest.load(Ordering::SeqCst);
                Box::pin(async move { observed })
            }));
        (lease, retire, hits, ready)
    }

    #[tokio::test]
    async fn actual_loopback_pair_reconnect_core_catalog_rows_and_active_revoke() -> Result<()> {
        let bound = Bound::localhost()?;
        assert_eq!(bound.address.ip(), &Ipv4Addr::LOCALHOST);
        // Merely reserving an address (e.g. while native dialog is open) is not listening.
        assert!(TcpStream::connect(bound.address).await.is_err());
        let (lease, retire, hits, valid) = fixture();
        let (_host, invite) = bound.finish(lease, Instant::now() + Duration::from_secs(3))?;
        let replay = Invitation {
            peer: invite.peer,
            anchor: invite.anchor.clone(),
            grant: invite.grant,
        };
        let (foreign, _) = tls_config()?;
        let wrong = Invitation {
            peer: invite.peer,
            anchor: foreign,
            grant: invite.grant,
        };
        assert!(ClientSession::pair(wrong).await.is_err());
        valid.store(false, Ordering::SeqCst);
        let inactive = Invitation {
            peer: invite.peer,
            anchor: invite.anchor.clone(),
            grant: invite.grant,
        };
        assert!(ClientSession::pair(inactive).await.is_err());
        valid.store(true, Ordering::SeqCst);
        let (session, mut c) = ClientSession::pair(invite).await?;
        assert!(c.read(b"/mcp").await?.is_none());
        assert!(c.read(b"PUT /api/desktop-project").await?.is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        let raw = c.read(b"/api/desktop-project").await?.unwrap();
        let catalog: serde_json::Value = serde_json::from_slice(&raw)?;
        assert_eq!(catalog["workflows"][0]["pages"][0]["testType"], "dc");
        drop(c);
        assert!(ClientSession::pair(replay).await.is_err());
        let wrong = ClientSession {
            peer: session.peer,
            anchor: session.anchor.clone(),
            credential: [0; 32],
        };
        assert!(wrong.reconnect().await.is_err());
        let mut c = session.reconnect().await?;
        let raw = c.read(ROUTE).await?.unwrap();
        let result: serde_json::Value = serde_json::from_slice(&raw)?;
        assert_eq!(result["values"][0][0], 2.75);
        assert!(c
            .read(b"/api/desktop-project/rows?id=iv&revision=3&start=0&limit=1")
            .await?
            .is_none());
        valid.store(false, Ordering::SeqCst);
        assert!(c.read(ROUTE).await.is_err());
        assert!(session.reconnect().await.is_err());
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        valid.store(true, Ordering::SeqCst);
        retire.send_replace(true);
        assert!(session.reconnect().await.is_err());
        Ok(())
    }

    #[tokio::test]
    async fn drop_before_pair_receipt_retires_key_without_reissuing_invitation() -> Result<()> {
        let (lease, _retire, hits, _attestation) = fixture();
        let (_host, invite) =
            Bound::localhost()?.finish(lease, Instant::now() + Duration::from_secs(4))?;
        let end = Instant::now() + HANDSHAKE;
        let mut tls = connect(invite.peer, &invite.anchor, end).await?;
        authorize(&mut tls, PAIR, &invite.grant, end).await?;
        let mut key = [0; 32];
        timeout_at(end, tls.read_exact(&mut key)).await??;
        let provisional = ClientSession {
            peer: invite.peer,
            anchor: invite.anchor.clone(),
            credential: key,
        };
        assert!(provisional.reconnect().await.is_err());
        drop(tls);
        assert!(provisional.reconnect().await.is_err());
        assert!(ClientSession::pair(invite).await.is_err());
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        Ok(())
    }
    #[tokio::test]
    async fn immediate_resume_after_actual_pair_ack_requires_no_retry() -> Result<()> {
        for _ in 0..6 {
            let (lease, _retire, hits, _attestation) = fixture();
            let (_host, invite) =
                Bound::localhost()?.finish(lease, Instant::now() + Duration::from_secs(3))?;
            let (paired, channel) = ClientSession::pair(invite).await?;
            drop(channel);
            // Reconnect as the very next operation after the final pair ACK.
            let mut resumed = paired.reconnect().await?;
            assert!(resumed.read(ROUTE).await?.is_some());
            assert_eq!(hits.load(Ordering::SeqCst), 1);
        }
        Ok(())
    }

    struct FailedAck;
    impl tokio::io::AsyncWrite for FailedAck {
        fn poll_write(
            self: std::pin::Pin<&mut Self>,
            _: &mut std::task::Context<'_>,
            _: &[u8],
        ) -> std::task::Poll<io::Result<usize>> {
            std::task::Poll::Ready(Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "injected ACK write failure",
            )))
        }
        fn poll_flush(
            self: std::pin::Pin<&mut Self>,
            _: &mut std::task::Context<'_>,
        ) -> std::task::Poll<io::Result<()>> {
            std::task::Poll::Ready(Ok(()))
        }
        fn poll_shutdown(
            self: std::pin::Pin<&mut Self>,
            _: &mut std::task::Context<'_>,
        ) -> std::task::Poll<io::Result<()>> {
            std::task::Poll::Ready(Ok(()))
        }
    }
    #[tokio::test]
    async fn ack_failure_and_mid_ack_retirement_never_leave_a_resumable_credential() -> Result<()> {
        for revoke in [false, true] {
            let (lease, retire, hits, _attestation) = fixture();
            let end = Instant::now() + Duration::from_secs(3);
            let (stopped, _) = watch::channel(false);
            let control = Control {
                lease,
                state: Mutex::new(State {
                    invitation: Some(([4; 32], end)),
                    session: None,
                }),
                expiry: end,
                stopped,
                pair_ack: Default::default(),
            };
            let key = control.authenticate(PAIR, &[4; 32])?.unwrap().unwrap();
            let issuance = Issuance {
                control: &control,
                credential: key,
                complete: false,
            };
            if !revoke {
                let err = acknowledge_pair(issuance, &mut FailedAck, end)
                    .await
                    .unwrap_err();
                assert_eq!(
                    err.downcast_ref::<io::Error>().unwrap().kind(),
                    io::ErrorKind::BrokenPipe
                );
            } else {
                // Fill the bounded stream, so the ACK cannot be accepted by the writer.
                let (mut sink, mut drain) = tokio::io::duplex(1);
                sink.write_all(&[0]).await?;
                let revoker = async {
                    tokio::task::yield_now().await;
                    retire.send_replace(true);
                    let _ = drain.read_u8().await;
                };
                let (ack, _) = tokio::join!(acknowledge_pair(issuance, &mut sink, end), revoker);
                assert!(ack.is_err());
            }
            assert!(control.authenticate(RESUME, &key)?.is_none());
            assert!(control.state.lock().unwrap().session.is_none());
            assert!(control.state.lock().unwrap().invitation.is_none());
            assert_eq!(hits.load(Ordering::SeqCst), 0);
        }
        Ok(())
    }
    #[tokio::test]
    async fn fresh_scope_failure_after_header_withholds_typed_body() -> Result<()> {
        let (lease, _retire, hits, _attestation) = fixture();
        let attest_count = Arc::new(AtomicUsize::new(0));
        let fail_at = Arc::new(AtomicUsize::new(usize::MAX));
        let count = attest_count.clone();
        let threshold = fail_at.clone();
        let lease = lease.with_attestation(Arc::new(move || {
            let prior = count.fetch_add(1, Ordering::SeqCst);
            let ok = prior < threshold.load(Ordering::SeqCst);
            Box::pin(async move { ok })
        }));
        let (_host, invite) =
            Bound::localhost()?.finish(lease, Instant::now() + Duration::from_secs(3))?;
        let (_, mut c) = ClientSession::pair(invite).await?;
        // Read dispatch and pre-header reattest pass; the subsequent fresh
        // check, after sending the header but before any body bytes, fails.
        fail_at.store(attest_count.load(Ordering::SeqCst) + 2, Ordering::SeqCst);
        let raw = c.0.as_mut().unwrap();
        let len = (ROUTE.len() as u16).to_be_bytes();
        raw.write_all(&[READ, len[0], len[1]]).await?;
        raw.write_all(ROUTE).await?;
        let end = Instant::now() + Duration::from_secs(1);
        assert_eq!(timeout_at(end, raw.read_u8()).await??, 1);
        assert!(timeout_at(end, raw.read_u32()).await?? > 0);
        assert!(timeout_at(end, raw.read_u8()).await?.is_err());
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        Ok(())
    }
}
