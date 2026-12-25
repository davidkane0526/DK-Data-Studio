//! Internal typed peer pairing + wire protocol. No HTTP route or Tauri command.
//! Native local consent and authenticated ingress/egress remain prerequisites.
use super::{Authority, Challenge, Denied, Identity, Permit, OP, ROUTE, VERSION};
use ring::{
    rand::SystemRandom,
    signature::{Ed25519KeyPair, KeyPair},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
const BODY: &[u8] = b"{}";
const MAX_WIRE: usize = 2048;
const FINGERPRINT_DOMAIN: &[u8] = b"DKDS-MCP-PAIR-V1\0";
struct PairOffer {
    identity: Identity,
    public_key: [u8; 32],
}
impl PairOffer {
    fn new(identity: Identity, public_key: [u8; 32]) -> Result<Self, Denied> {
        if !identity.valid() || public_key == [0; 32] {
            return Err(Denied::Invalid);
        }
        Ok(Self {
            identity,
            public_key,
        })
    }
    fn fingerprint(&self) -> [u8; 32] {
        let mut h = Sha256::new();
        h.update(FINGERPRINT_DOMAIN);
        h.update((self.identity.stable_peer.len() as u16).to_be_bytes());
        h.update(self.identity.stable_peer.as_bytes());
        h.update(self.identity.user.to_be_bytes());
        h.update(self.public_key);
        h.finalize().into()
    }
    // Value must originate in trusted local native consent comparing independent
    // peer-displayed fingerprint, NEVER HTTP. No renderer or command invocation.
    fn approve_local(
        self,
        authority: &Authority,
        independently_confirmed: [u8; 32],
    ) -> Result<(), Denied> {
        if self.fingerprint() != independently_confirmed {
            return Err(Denied::Proof);
        }
        authority.pair_locally(self.identity, self.public_key)
    }
}
struct DeviceKey(Ed25519KeyPair);
impl DeviceKey {
    fn from_pkcs8(bytes: &[u8]) -> Result<Self, Denied> {
        Ed25519KeyPair::from_pkcs8(bytes)
            .map(Self)
            .map_err(|_| Denied::Invalid)
    }
    fn public_key(&self) -> [u8; 32] {
        self.0
            .public_key()
            .as_ref()
            .try_into()
            .expect("fixed Ed25519 length")
    }
    #[cfg(windows)]
    fn load_or_create(root: &std::path::Path) -> Result<Self, String> {
        use std::{fs, io::Write};
        // root must be app_local_data_dir, not a caller/renderer path.
        let file = root.join("mcp-device-key.dpapi");
        let load = || -> Result<Self, String> {
            let meta = fs::symlink_metadata(&file).map_err(|_| "Peer key unavailable.")?;
            if !meta.file_type().is_file() || meta.len() > 4096 {
                return Err("Invalid peer key file.".into());
            }
            let sealed = fs::read(&file).map_err(|_| "Peer key read failed.")?;
            if sealed.len() > 4096 {
                return Err("Invalid peer key file.".into());
            }
            let mut bytes = crate::account_dpapi::protect(&sealed, false)?;
            let result = Self::from_pkcs8(&bytes).map_err(|_| "Invalid peer key.".into());
            for b in &mut bytes {
                unsafe { std::ptr::write_volatile(b, 0) }
            }
            result
        };
        match fs::symlink_metadata(&file) {
            Ok(_) => return load(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err("Peer key unavailable.".into()),
        }
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new())
            .map_err(|_| "Peer key creation failed.")?;
        let key = Self::from_pkcs8(pkcs8.as_ref()).map_err(|_| "Invalid generated peer key.")?;
        let sealed = crate::account_dpapi::protect(pkcs8.as_ref(), true)?;
        fs::create_dir_all(root).map_err(|_| "Peer key directory unavailable.")?;
        let mut temp =
            tempfile::NamedTempFile::new_in(root).map_err(|_| "Peer key save failed.")?;
        temp.write_all(&sealed)
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|_| "Peer key save failed.")?;
        match temp.persist_noclobber(&file) {
            Ok(_) => Ok(key),
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => load(),
            Err(_) => Err("Peer key save failed.".into()),
        }
    }
    // ExpectedServer must be produced by future native pinned HTTPS client and
    // local pairing. No WebView, arbitrary bytes, or generic signing API.
    fn prove_status(
        &self,
        expected: &ExpectedServer,
        wire: ChallengeWire,
    ) -> Result<ProofWire, Denied> {
        let expected_hash: [u8; 32] = Sha256::digest(BODY).into();
        if wire.version != VERSION
            || wire.instance != expected.instance
            || wire.stable_peer != expected.identity.stable_peer
            || wire.user != expected.identity.user
            || wire.route_generation != expected.route_generation
            || wire.pairing_generation != expected.pairing_generation
            || wire.body_hash != expected_hash
            || wire.nonce == [0; 32]
            || wire.deadline_ms == 0
        {
            return Err(Denied::Proof);
        }
        let c = Challenge {
            nonce: wire.nonce,
            instance: wire.instance,
            identity: expected.identity.clone(),
            pairing_generation: wire.pairing_generation,
            route_generation: wire.route_generation,
            deadline_ms: wire.deadline_ms,
            body_hash: wire.body_hash,
        };
        Ok(ProofWire {
            phase: "prove",
            version: VERSION,
            nonce: c.nonce,
            signature: self.0.sign(&c.signed_bytes()).as_ref().to_vec(),
        })
    }
}
struct ExpectedServer {
    instance: [u8; 32],
    identity: Identity,
    pairing_generation: u64,
    route_generation: u64,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ChallengeWire {
    version: u16,
    nonce: [u8; 32],
    instance: [u8; 32],
    stable_peer: String,
    user: u64,
    pairing_generation: u64,
    route_generation: u64,
    deadline_ms: u64,
    body_hash: [u8; 32],
}
impl From<Challenge> for ChallengeWire {
    fn from(c: Challenge) -> Self {
        Self {
            version: VERSION,
            nonce: c.nonce,
            instance: c.instance,
            stable_peer: c.identity.stable_peer,
            user: c.identity.user,
            pairing_generation: c.pairing_generation,
            route_generation: c.route_generation,
            deadline_ms: c.deadline_ms,
            body_hash: c.body_hash,
        }
    }
}
#[derive(Serialize)]
struct ProofWire {
    phase: &'static str,
    version: u16,
    nonce: [u8; 32],
    signature: Vec<u8>,
}
#[derive(Deserialize)]
#[serde(tag = "phase", rename_all = "snake_case", deny_unknown_fields)]
enum WireRequest {
    Issue {
        version: u16,
    },
    Prove {
        version: u16,
        nonce: [u8; 32],
        signature: Vec<u8>,
    },
}
enum WireResult {
    Challenge(ChallengeWire),
    Authorized(Permit),
}
// No request-provided peer/operation/body/path/tool. Observed is future native
// ingress evidence; this is NOT legacy MCP JSON-RPC or generic dispatch.
fn handle_wire(
    authority: &Authority,
    observed: &Identity,
    bytes: &[u8],
) -> Result<WireResult, Denied> {
    if bytes.len() > MAX_WIRE || !observed.valid() {
        return Err(Denied::Invalid);
    }
    let request = serde_json::from_slice(bytes).map_err(|_| Denied::Invalid)?;
    match request {
        WireRequest::Issue { version } => authority
            .issue(observed, ROUTE, OP, version, BODY)
            .map(|c| WireResult::Challenge(c.into())),
        WireRequest::Prove {
            version,
            nonce,
            signature,
        } => {
            if signature.len() != 64 {
                return Err(Denied::Invalid);
            }
            authority
                .prove(observed, ROUTE, OP, version, BODY, nonce, &signature)
                .map(WireResult::Authorized)
        }
    }
}
#[derive(Serialize, Debug, PartialEq, Eq)]
struct ConnectionStatus {
    version: [u16; 3],
    connected: bool,
}
// Buffer only typed status from trusted local provider, revalidate native
// ingress/peer evidence, then consume permit. Never generic kernel or hardware.
fn release_status(
    authority: &Authority,
    permit: Permit,
    observed: &Identity,
    status: ConnectionStatus,
) -> Result<ConnectionStatus, Denied> {
    authority.release(permit, observed, ROUTE, OP, VERSION, BODY, || status)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn id(peer: &str) -> Identity {
        Identity {
            stable_peer: peer.into(),
            user: 7,
        }
    }
    fn new_key() -> DeviceKey {
        let doc = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        DeviceKey::from_pkcs8(doc.as_ref()).unwrap()
    }
    fn pair(a: &Authority, i: &Identity, key: &DeviceKey) {
        let offer = PairOffer::new(i.clone(), key.public_key()).unwrap();
        let fp = offer.fingerprint();
        offer.approve_local(a, fp).unwrap();
    }
    fn request(a: &Authority, i: &Identity) -> ChallengeWire {
        match handle_wire(a, i, br#"{"phase":"issue","version":1}"#).unwrap() {
            WireResult::Challenge(c) => c,
            _ => panic!(),
        }
    }
    fn expected(c: &ChallengeWire, i: &Identity) -> ExpectedServer {
        ExpectedServer {
            instance: c.instance,
            identity: i.clone(),
            pairing_generation: c.pairing_generation,
            route_generation: c.route_generation,
        }
    }
    #[test]
    fn only_locally_fingerprint_confirmed_key_and_typed_status() {
        let a = Authority::new().unwrap();
        let i = id("device_a");
        let key = new_key();
        let offer = PairOffer::new(i.clone(), key.public_key()).unwrap();
        assert_eq!(offer.approve_local(&a, [0; 32]), Err(Denied::Proof));
        assert!(matches!(
            handle_wire(&a, &i, br#"{"phase":"issue","version":1}"#),
            Err(Denied::Unknown)
        ));
        pair(&a, &i, &key);
        assert_eq!(
            a.pair_locally(id("device_b"), key.public_key()),
            Err(Denied::Invalid)
        );
        let c = request(&a, &i);
        let exp = expected(&c, &i);
        let proof = key.prove_status(&exp, c).unwrap();
        let bytes = serde_json::to_vec(&proof).unwrap();
        let permit = match handle_wire(&a, &i, &bytes).unwrap() {
            WireResult::Authorized(p) => p,
            _ => panic!(),
        };
        assert!(matches!(handle_wire(&a, &i, &bytes), Err(Denied::Stale)));
        let status = ConnectionStatus {
            version: [0, 8, 257],
            connected: true,
        };
        assert_eq!(
            release_status(&a, permit, &i, status).unwrap(),
            ConnectionStatus {
                version: [0, 8, 257],
                connected: true
            }
        );
    }
    #[test]
    fn rejects_extra_fields_generic_rpc_wrong_key_and_revoked_results() {
        let a = Authority::new().unwrap();
        let i = id("device_a");
        let j = id("device_b");
        let key = new_key();
        let other = new_key();
        pair(&a, &i, &key);
        pair(&a, &j, &other);
        for b in [
            br#"{"phase":"issue","version":1,"peer":"device_b"}"#.as_slice(),
            br#"{"phase":"issue","version":1,"tool":"kernel_call"}"#,
            br#"{"phase":"issue","version":2}"#,
            br#"{"phase":"issue","version":1,"version":1}"#,
            br#"{"jsonrpc":"2.0","method":"tools/call"}"#,
        ] {
            assert!(matches!(handle_wire(&a, &i, b), Err(Denied::Invalid)));
        }
        let c = request(&a, &i);
        let exp = expected(&c, &i);
        let proof = other.prove_status(&exp, c).unwrap();
        let bytes = serde_json::to_vec(&proof).unwrap();
        assert!(matches!(handle_wire(&a, &j, &bytes), Err(Denied::Stale)));
        assert!(matches!(handle_wire(&a, &i, &bytes), Err(Denied::Proof)));
        let c = request(&a, &i);
        let exp = expected(&c, &i);
        let proof = key.prove_status(&exp, c).unwrap();
        let bytes = serde_json::to_vec(&proof).unwrap();
        let permit = match handle_wire(&a, &i, &bytes).unwrap() {
            WireResult::Authorized(p) => p,
            _ => panic!(),
        };
        a.revoke_locally(&i.stable_peer).unwrap();
        assert_eq!(
            release_status(
                &a,
                permit,
                &i,
                ConnectionStatus {
                    version: [0, 8, 257],
                    connected: true
                }
            ),
            Err(Denied::Unknown)
        );
    }
    #[test]
    fn client_rejects_wrong_expected_server_or_body_and_expired_permit() {
        let a = Authority::new().unwrap();
        let i = id("device_a");
        let key = new_key();
        pair(&a, &i, &key);
        let c = request(&a, &i);
        let exp = expected(&c, &i);
        let mut bad: ChallengeWire =
            serde_json::from_slice(&serde_json::to_vec(&c).unwrap()).unwrap();
        bad.body_hash[0] ^= 1;
        assert!(matches!(key.prove_status(&exp, bad), Err(Denied::Proof)));
        let mut wrong = expected(&c, &i);
        wrong.instance[0] ^= 1;
        let copy: ChallengeWire = serde_json::from_slice(&serde_json::to_vec(&c).unwrap()).unwrap();
        assert!(matches!(key.prove_status(&wrong, copy), Err(Denied::Proof)));
        let proof = key.prove_status(&exp, c).unwrap();
        let bytes = serde_json::to_vec(&proof).unwrap();
        let mut permit = match handle_wire(&a, &i, &bytes).unwrap() {
            WireResult::Authorized(p) => p,
            _ => panic!(),
        };
        permit.expires = std::time::Instant::now();
        assert_eq!(
            release_status(
                &a,
                permit,
                &i,
                ConnectionStatus {
                    version: [0, 8, 257],
                    connected: true
                }
            ),
            Err(Denied::Stale)
        );
    }
    #[cfg(windows)]
    #[test]
    fn dpapi_custody_roundtrip_and_refuses_corruption() {
        let dir = tempfile::tempdir().unwrap();
        let first = DeviceKey::load_or_create(dir.path()).unwrap();
        let second = DeviceKey::load_or_create(dir.path()).unwrap();
        assert_eq!(first.public_key(), second.public_key());
        let path = dir.path().join("mcp-device-key.dpapi");
        let before = std::fs::read(&path).unwrap();
        assert!(!before.windows(32).any(|b| b == first.public_key()));
        std::fs::write(&path, b"corrupt fixture").unwrap();
        assert!(DeviceKey::load_or_create(dir.path()).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"corrupt fixture");
    }
}

#[path = "mcp_peer_trust.rs"]
mod trust;

#[cfg(all(windows,feature="paired-peer",dkds_tauri_host))]
pub(crate) use trust::product::Host;

#[cfg(all(windows,feature="hosted-electron-owner-proof",not(dkds_tauri_host)))]
pub(crate) use trust::hosted_electron_owner_proof_entry;
