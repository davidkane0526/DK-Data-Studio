//! Test-only direct RFC7250/TLS1.3 paired transport. No public listener,
//! IPC, project access, generic dispatcher, or instrument command.
use super::super::super::{Authority, Identity};
use super::super::{
    handle_wire, release_status, ChallengeWire, ConnectionStatus, DeviceKey, ExpectedServer,
    WireRequest, WireResult,
};
use super::{Book, Card, Scope};
use ring::signature::{UnparsedPublicKey, ED25519};
use rustls::{
    client::{
        danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
        AlwaysResolvesClientRawPublicKeys, Resumption,
    },
    pki_types::{CertificateDer, ServerName, SubjectPublicKeyInfoDer, UnixTime},
    server::{
        danger::{ClientCertVerified, ClientCertVerifier},
        AlwaysResolvesServerRawPublicKeys,
    },
    sign::{CertifiedKey, Signer, SigningKey},
    ClientConfig, DigitallySignedStruct, DistinguishedName, Error, ServerConfig,
    SignatureAlgorithm, SignatureScheme,
};
use std::{
    fmt,
    future::Future,
    io,
    net::{Ipv4Addr, SocketAddrV4},
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::TcpStream,
    time::{timeout_at, Instant},
};
use tokio_rustls::{TlsAcceptor, TlsConnector};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const NAME: &str = "dkds-peer.invalid";
const ALPN: &[u8] = b"dkds-mcp-paired/1";
const LIMIT: usize = 2048;
const DEADLINE: Duration = Duration::from_secs(12);
const SPKI_PREFIX: [u8; 12] = [
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
];
fn reject() -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, "paired transport denied")
}
fn tls_error() -> Error {
    Error::General("paired TLS key or signature denied".into())
}
fn spki(key: [u8; 32]) -> Vec<u8> {
    [SPKI_PREFIX.as_slice(), key.as_slice()].concat()
}
fn context(msg: &[u8], server: bool) -> bool {
    let ctx = if server {
        b"TLS 1.3, server CertificateVerify\0".as_slice()
    } else {
        b"TLS 1.3, client CertificateVerify\0".as_slice()
    };
    msg.starts_with(&[b' '; 64])
        && msg
            .get(64..)
            .and_then(|m| m.strip_prefix(ctx))
            .is_some_and(|h| matches!(h.len(), 32 | 48))
}
// App-held key only; Rustls signer refuses anything except matching TLS1.3 transcript.
struct TlsKey {
    device: Arc<DeviceKey>,
    server: bool,
}
impl fmt::Debug for TlsKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("NativePairedTlsKey")
    }
}
impl SigningKey for TlsKey {
    fn choose_scheme(&self, offered: &[SignatureScheme]) -> Option<Box<dyn Signer>> {
        offered.contains(&SignatureScheme::ED25519).then(|| {
            Box::new(TlsKey {
                device: self.device.clone(),
                server: self.server,
            }) as Box<dyn Signer>
        })
    }
    fn algorithm(&self) -> SignatureAlgorithm {
        SignatureAlgorithm::ED25519
    }
    fn public_key(&self) -> Option<SubjectPublicKeyInfoDer<'_>> {
        Some(SubjectPublicKeyInfoDer::from(spki(
            self.device.public_key(),
        )))
    }
}
impl Signer for TlsKey {
    fn scheme(&self) -> SignatureScheme {
        SignatureScheme::ED25519
    }
    fn sign(&self, message: &[u8]) -> std::result::Result<Vec<u8>, Error> {
        if !context(message, self.server) {
            return Err(tls_error());
        }
        Ok(self.device.0.sign(message).as_ref().to_vec())
    }
}
fn raw_cert(device: Arc<DeviceKey>, server: bool) -> Arc<CertifiedKey> {
    Arc::new(CertifiedKey::new(
        vec![CertificateDer::from(spki(device.public_key()))],
        Arc::new(TlsKey { device, server }),
    ))
}
fn pin_matches(cert: &CertificateDer<'_>, chain: &[CertificateDer<'_>], key: [u8; 32]) -> bool {
    key != [0; 32] && chain.is_empty() && cert.as_ref() == spki(key).as_slice()
}
fn verify_signature(
    msg: &[u8],
    cert: &CertificateDer<'_>,
    dss: &DigitallySignedStruct,
    key: [u8; 32],
    server: bool,
) -> std::result::Result<HandshakeSignatureValid, Error> {
    if !pin_matches(cert, &[], key)
        || dss.scheme != SignatureScheme::ED25519
        || !context(msg, server)
    {
        return Err(tls_error());
    }
    UnparsedPublicKey::new(&ED25519, key)
        .verify(msg, dss.signature())
        .map_err(|_| tls_error())?;
    Ok(HandshakeSignatureValid::assertion())
}
struct ServerPin([u8; 32]);
impl fmt::Debug for ServerPin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("PinnedServerKey")
    }
}
impl ServerCertVerifier for ServerPin {
    fn verify_server_cert(
        &self,
        cert: &CertificateDer<'_>,
        chain: &[CertificateDer<'_>],
        name: &ServerName<'_>,
        ocsp: &[u8],
        _: UnixTime,
    ) -> std::result::Result<ServerCertVerified, Error> {
        if name != &ServerName::try_from(NAME).map_err(|_| tls_error())?
            || !ocsp.is_empty()
            || !pin_matches(cert, chain, self.0)
        {
            return Err(tls_error());
        }
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, Error> {
        Err(tls_error())
    }
    fn verify_tls13_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, Error> {
        verify_signature(msg, cert, dss, self.0, true)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        vec![SignatureScheme::ED25519]
    }
    fn requires_raw_public_keys(&self) -> bool {
        true
    }
}
struct ClientPin([u8; 32]);
impl fmt::Debug for ClientPin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("PinnedClientKey")
    }
}
impl ClientCertVerifier for ClientPin {
    fn root_hint_subjects(&self) -> &[DistinguishedName] {
        &[]
    }
    fn offer_client_auth(&self) -> bool {
        true
    }
    fn client_auth_mandatory(&self) -> bool {
        true
    }
    fn verify_client_cert(
        &self,
        cert: &CertificateDer<'_>,
        chain: &[CertificateDer<'_>],
        _: UnixTime,
    ) -> std::result::Result<ClientCertVerified, Error> {
        if !pin_matches(cert, chain, self.0) {
            return Err(tls_error());
        }
        Ok(ClientCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, Error> {
        Err(tls_error())
    }
    fn verify_tls13_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, Error> {
        verify_signature(msg, cert, dss, self.0, false)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        vec![SignatureScheme::ED25519]
    }
    fn requires_raw_public_keys(&self) -> bool {
        true
    }
}
fn server_config(local: Arc<DeviceKey>, pin: [u8; 32]) -> Result<Arc<ServerConfig>> {
    let mut c =
        ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .with_client_cert_verifier(Arc::new(ClientPin(pin)))
            .with_cert_resolver(Arc::new(AlwaysResolvesServerRawPublicKeys::new(raw_cert(
                local, true,
            ))));
    c.alpn_protocols = vec![ALPN.to_vec()];
    c.send_tls13_tickets = 0;
    c.max_early_data_size = 0;
    Ok(Arc::new(c))
}
fn client_config(local: Arc<DeviceKey>, pin: [u8; 32]) -> Result<Arc<ClientConfig>> {
    let mut c =
        ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(ServerPin(pin)))
            .with_client_cert_resolver(Arc::new(AlwaysResolvesClientRawPublicKeys::new(raw_cert(
                local, false,
            ))));
    c.alpn_protocols = vec![ALPN.to_vec()];
    c.resumption = Resumption::disabled();
    c.enable_early_data = false;
    Ok(Arc::new(c))
}
fn peer_cert(c: Option<&[CertificateDer<'_>]>, pin: [u8; 32]) -> bool {
    c.is_some_and(|c| c.len() == 1 && pin_matches(&c[0], &[], pin))
}
fn lookup(book: &Book, local: &DeviceKey, id: &Identity) -> Result<Card> {
    book.validate(local.public_key()).map_err(|_| reject())?;
    let r = book
        .peers
        .iter()
        .find(|r| {
            r.scope == Scope::DktsConnectionStatus
                && r.card.stable_peer == id.stable_peer
                && r.card.user == id.user
        })
        .ok_or_else(reject)?;
    Ok(r.card.clone())
}
async fn read_frame(s: &mut (impl AsyncRead + Unpin), end: Instant) -> Result<Vec<u8>> {
    let n = timeout_at(end, s.read_u16()).await?? as usize;
    if n == 0 || n > LIMIT {
        return Err(reject().into());
    }
    let mut b = vec![0; n];
    timeout_at(end, s.read_exact(&mut b)).await??;
    Ok(b)
}
async fn write_frame(s: &mut (impl AsyncWrite + Unpin), end: Instant, b: &[u8]) -> Result<()> {
    if b.is_empty() || b.len() > LIMIT {
        return Err(reject().into());
    }
    timeout_at(end, s.write_u16(b.len() as u16)).await??;
    timeout_at(end, s.write_all(b)).await??;
    timeout_at(end, s.flush()).await??;
    Ok(())
}
// Fixture seeds authority only from locally approved record; real startup must
// independently require current local network consent. No new listener API.
struct FixtureServer {
    local: Arc<DeviceKey>,
    peer: Card,
    id: Identity,
    authority: Arc<Authority>,
}
impl FixtureServer {
    fn from_book(book: &Book, local: Arc<DeviceKey>, id: Identity) -> Result<Self> {
        let peer = lookup(book, &local, &id)?;
        let authority = Arc::new(Authority::new().map_err(|_| reject())?);
        authority
            .pair_locally(id.clone(), peer.public_key)
            .map_err(|_| reject())?;
        Ok(Self {
            local,
            peer,
            id,
            authority,
        })
    }
    async fn once(
        &self,
        tcp: TcpStream,
        provider: impl Future<Output = ConnectionStatus>,
    ) -> Result<()> {
        if tcp.local_addr()?.ip() != Ipv4Addr::LOCALHOST
            || tcp.peer_addr()?.ip() != Ipv4Addr::LOCALHOST
        {
            return Err(reject().into());
        }
        let config = server_config(self.local.clone(), self.peer.public_key)?;
        self.exchange(tcp, config, || true, async { Ok(provider.await) })
            .await
    }
    async fn exchange(
        &self,
        tcp: TcpStream,
        config: Arc<ServerConfig>,
        current: impl Fn() -> bool,
        provider: impl Future<Output = Result<ConnectionStatus>>,
    ) -> Result<()> {
        if !current() {
            return Err(reject().into());
        }
        let end = Instant::now() + DEADLINE;
        let mut tls = timeout_at(end, TlsAcceptor::from(config).accept(tcp)).await??;
        let c = tls.get_ref().1;
        if !current()
            || c.alpn_protocol() != Some(ALPN)
            || !peer_cert(c.peer_certificates(), self.peer.public_key)
        {
            return Err(reject().into());
        }
        let issue = read_frame(&mut tls, end).await?;
        if !current()
            || !matches!(
                serde_json::from_slice::<WireRequest>(&issue),
                Ok(WireRequest::Issue { version: 1 })
            )
        {
            return Err(reject().into());
        }
        let challenge =
            match handle_wire(&self.authority, &self.id, &issue).map_err(|_| reject())? {
                WireResult::Challenge(c) => c,
                _ => return Err(reject().into()),
            };
        let nonce = challenge.nonce;
        write_frame(&mut tls, end, &serde_json::to_vec(&challenge)?).await?;
        let proof = read_frame(&mut tls, end).await?;
        if !current()
            || !matches!(serde_json::from_slice::<WireRequest>(&proof),Ok(WireRequest::Prove{version:1,nonce:n,..}) if n==nonce)
        {
            return Err(reject().into());
        }
        let permit = match handle_wire(&self.authority, &self.id, &proof).map_err(|_| reject())? {
            WireResult::Authorized(p) => p,
            _ => return Err(reject().into()),
        };
        if !current() {
            return Err(reject().into());
        }
        let raw = timeout_at(end, provider).await??;
        if !current() {
            return Err(reject().into());
        }
        let result =
            release_status(&self.authority, permit, &self.id, raw).map_err(|_| reject())?;
        let mut status = Vec::with_capacity(7);
        for v in result.version {
            status.extend_from_slice(&v.to_be_bytes());
        }
        status.push(u8::from(result.connected));
        if !current() {
            return Err(reject().into());
        }
        write_frame(&mut tls, end, &status).await?;
        timeout_at(end, tls.shutdown()).await??;
        Ok(())
    }
}
async fn query(
    addr: SocketAddrV4,
    book: &Book,
    local: Arc<DeviceKey>,
    own: &Identity,
    remote: &Identity,
) -> Result<ConnectionStatus> {
    if addr.ip() != &Ipv4Addr::LOCALHOST || addr.port() == 0 || !own.valid() {
        return Err(reject().into());
    }
    let card = lookup(book, &local, remote)?;
    let end = Instant::now() + DEADLINE;
    let tcp = timeout_at(end, TcpStream::connect(addr)).await??;
    query_stream(tcp, local, own, &card, end, || true).await
}
async fn query_stream(
    tcp: TcpStream,
    local: Arc<DeviceKey>,
    own: &Identity,
    card: &Card,
    end: Instant,
    current: impl Fn() -> bool,
) -> Result<ConnectionStatus> {
    if !current() {
        return Err(reject().into());
    }
    let mut tls = timeout_at(
        end,
        TlsConnector::from(client_config(local.clone(), card.public_key)?)
            .connect(ServerName::try_from(NAME)?, tcp),
    )
    .await??;
    let c = tls.get_ref().1;
    if !current()
        || c.alpn_protocol() != Some(ALPN)
        || !peer_cert(c.peer_certificates(), card.public_key)
    {
        return Err(reject().into());
    }
    write_frame(&mut tls, end, br#"{"phase":"issue","version":1}"#).await?;
    let challenge: ChallengeWire = serde_json::from_slice(&read_frame(&mut tls, end).await?)?;
    // Dynamic generations/instance arrive only over pinned TLS; own identity
    // comes from local approval, not the network.
    let expected = ExpectedServer {
        instance: challenge.instance,
        identity: own.clone(),
        pairing_generation: challenge.pairing_generation,
        route_generation: challenge.route_generation,
    };
    let proof = local
        .prove_status(&expected, challenge)
        .map_err(|_| reject())?;
    if !current() {
        return Err(reject().into());
    }
    write_frame(&mut tls, end, &serde_json::to_vec(&proof)?).await?;
    let data = read_frame(&mut tls, end).await?;
    if !current() || data.len() != 7 || data[6] > 1 {
        return Err(reject().into());
    }
    Ok(ConnectionStatus {
        version: [
            u16::from_be_bytes([data[0], data[1]]),
            u16::from_be_bytes([data[2], data[3]]),
            u16::from_be_bytes([data[4], data[5]]),
        ],
        connected: data[6] == 1,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    use ring::{rand::SystemRandom, signature::Ed25519KeyPair};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::net::TcpListener;
    fn id(name: &str) -> Identity {
        Identity {
            stable_peer: name.into(),
            user: 7,
        }
    }
    fn key() -> Arc<DeviceKey> {
        let d = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        Arc::new(DeviceKey::from_pkcs8(d.as_ref()).unwrap())
    }
    fn book(owner: &DeviceKey, peer: &Identity, key: &DeviceKey) -> Book {
        let b = Book::empty(owner.public_key()).unwrap();
        let c = Card::own(peer.clone(), key).unwrap();
        b.approve(b.plan(c).unwrap().unwrap(), true)
            .unwrap()
            .unwrap()
    }
    fn status() -> ConnectionStatus {
        ConnectionStatus {
            version: [0, 8, 257],
            connected: true,
        }
    }
    async fn listen() -> (TcpListener, SocketAddrV4) {
        let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let std::net::SocketAddr::V4(a) = l.local_addr().unwrap() else {
            panic!()
        };
        (l, a)
    }
    #[tokio::test]
    async fn paired_tls_real_loopback_and_typed_status() {
        let a = id("server");
        let b = id("client");
        let ka = key();
        let kb = key();
        let sb = book(&ka, &b, &kb);
        let cb = book(&kb, &a, &ka);
        let server = FixtureServer::from_book(&sb, ka, b.clone()).unwrap();
        let (listener, addr) = listen().await;
        let task = tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.unwrap();
            server.once(tcp, async { status() }).await
        });
        assert_eq!(query(addr, &cb, kb, &b, &a).await.unwrap(), status());
        task.await.unwrap().unwrap();
    }
    #[tokio::test]
    async fn wrong_client_or_server_key_never_reaches_provider() {
        for wrong_server in [false, true] {
            let a = id("server");
            let b = id("client");
            let ka = key();
            let kb = key();
            let wrong = key();
            let sb = book(&ka, &b, &kb);
            let client = if wrong_server {
                kb.clone()
            } else {
                wrong.clone()
            };
            let expected = if wrong_server {
                wrong.clone()
            } else {
                ka.clone()
            };
            let cb = book(&client, &a, &expected);
            let server = FixtureServer::from_book(&sb, ka, b.clone()).unwrap();
            let (listener, addr) = listen().await;
            let calls = Arc::new(AtomicUsize::new(0));
            let count = calls.clone();
            let task = tokio::spawn(async move {
                let (tcp, _) = listener.accept().await.unwrap();
                server
                    .once(tcp, async move {
                        count.fetch_add(1, Ordering::SeqCst);
                        status()
                    })
                    .await
            });
            assert!(query(addr, &cb, client, &b, &a).await.is_err());
            assert!(task.await.unwrap().is_err());
            assert_eq!(calls.load(Ordering::SeqCst), 0);
        }
    }
    #[tokio::test]
    async fn revoke_during_provider_returns_no_status_bytes() {
        let a = id("server");
        let b = id("client");
        let ka = key();
        let kb = key();
        let sb = book(&ka, &b, &kb);
        let cb = book(&kb, &a, &ka);
        let server = FixtureServer::from_book(&sb, ka, b.clone()).unwrap();
        let authority = server.authority.clone();
        let (listener, addr) = listen().await;
        let (tx, rx) = tokio::sync::oneshot::channel();
        let (go, wait) = tokio::sync::oneshot::channel();
        let task = tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.unwrap();
            server
                .once(tcp, async move {
                    let _ = tx.send(());
                    let _ = wait.await;
                    status()
                })
                .await
        });
        let b2 = b.clone();
        let client = tokio::spawn(async move { query(addr, &cb, kb, &b2, &a).await });
        tokio::time::timeout(DEADLINE, rx).await.unwrap().unwrap();
        authority.revoke_locally(&b.stable_peer).unwrap();
        go.send(()).unwrap();
        assert!(client.await.unwrap().is_err());
        assert!(task.await.unwrap().is_err());
    }
    #[test]
    fn signer_only_tls13_certificate_verify_context() {
        let k = TlsKey {
            device: key(),
            server: true,
        };
        assert!(k.sign(b"arbitrary command").is_err());
        let mut client = vec![b' '; 64];
        client.extend_from_slice(b"TLS 1.3, client CertificateVerify\0");
        client.extend_from_slice(&[1; 32]);
        assert!(k.sign(&client).is_err());
        assert!(k
            .choose_scheme(&[SignatureScheme::RSA_PSS_SHA256])
            .is_none());
    }
    #[tokio::test]
    async fn authorized_tls_cannot_dispatch_generic_rpc() {
        let b = id("client");
        let ka = key();
        let kb = key();
        let sb = book(&ka, &b, &kb);
        let server = FixtureServer::from_book(&sb, ka.clone(), b).unwrap();
        let (listener, addr) = listen().await;
        let calls = Arc::new(AtomicUsize::new(0));
        let count = calls.clone();
        let task = tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.unwrap();
            server
                .once(tcp, async move {
                    count.fetch_add(1, Ordering::SeqCst);
                    status()
                })
                .await
        });
        let end = Instant::now() + DEADLINE;
        let tcp = TcpStream::connect(addr).await.unwrap();
        let mut tls = TlsConnector::from(client_config(kb, ka.public_key()).unwrap())
            .connect(ServerName::try_from(NAME).unwrap(), tcp)
            .await
            .unwrap();
        write_frame(&mut tls, end, br#"{"jsonrpc":"2.0","method":"tools/call"}"#)
            .await
            .unwrap();
        assert!(read_frame(&mut tls, end).await.is_err());
        assert!(task.await.unwrap().is_err());
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }
}

#[path = "mcp_peer_endpoint.rs"]
pub(super) mod endpoint;

#[cfg(test)]
#[path = "mcp_peer_handshake_fixture.rs"]
mod paired_handshake_fixture;

// Codec is compiled for isolated tests or explicit opt-in scope only. It
// does not register any transport or permission by itself.
#[cfg(any(test, feature = "paired-status-mcp-candidate"))]
#[path = "mcp_peer_scoped_status_codec.rs"]
mod scoped_status_codec;

#[cfg(feature="paired-test-context-candidate")]
#[path="mcp_peer_scoped_test_context_codec.rs"]
mod scoped_test_context_codec;

// The held product uses the same narrow codec as the isolated proof.
#[cfg(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
#[path="mcp_peer_run_control_codec.rs"]
mod run_control_codec;
#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
#[path="mcp_peer_run_control_ledger.rs"]
mod run_control_ledger;
#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
#[path="mcp_peer_run_control_synthetic.rs"]
mod run_control_synthetic;
