//! Pure, test-only peer proof candidate. Never grants native ingress access.
use ring::{
    rand::{SecureRandom, SystemRandom},
    signature::{UnparsedPublicKey, ED25519},
};
use sha2::{Digest, Sha256};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
const VERSION: u16 = 1;
const ROUTE: &[u8] = b"/mcp";
const OP: &[u8] = b"dkts.connection_status";
const TTL: Duration = Duration::from_secs(15);
const MAX_BODY: usize = 4096;
const MAX_PEERS: usize = 8;
#[derive(Clone, Debug, PartialEq, Eq)]
struct Identity {
    stable_peer: String,
    user: u64,
}
impl Identity {
    fn valid(&self) -> bool {
        !self.stable_peer.is_empty()
            && self.stable_peer.len() <= 128
            && self
                .stable_peer
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            && self.user != 0
    }
}
// Pairing key and identity only from trusted local pairing, not request headers.
struct Pair {
    identity: Identity,
    key: [u8; 32],
    generation: u64,
    pending: Option<Pending>,
}
struct Pending {
    challenge: Challenge,
    expires: Instant,
}
#[derive(Clone)]
struct Challenge {
    nonce: [u8; 32],
    instance: [u8; 32],
    identity: Identity,
    pairing_generation: u64,
    route_generation: u64,
    deadline_ms: u64,
    body_hash: [u8; 32],
}
fn field(out: &mut Vec<u8>, bytes: &[u8]) {
    out.extend_from_slice(&(bytes.len() as u16).to_be_bytes());
    out.extend_from_slice(bytes);
}
impl Challenge {
    fn signed_bytes(&self) -> Vec<u8> {
        let mut out = b"DKDS-MCP-DEVICE-PROOF\0".to_vec();
        out.extend_from_slice(&VERSION.to_be_bytes());
        out.extend_from_slice(&self.instance);
        field(&mut out, ROUTE);
        field(&mut out, OP);
        field(&mut out, self.identity.stable_peer.as_bytes());
        out.extend_from_slice(&self.identity.user.to_be_bytes());
        out.extend_from_slice(&self.pairing_generation.to_be_bytes());
        out.extend_from_slice(&self.route_generation.to_be_bytes());
        out.extend_from_slice(&self.deadline_ms.to_be_bytes());
        out.extend_from_slice(&self.body_hash);
        out.extend_from_slice(&self.nonce);
        out
    }
}
struct State {
    generation: u64,
    route_generation: u64,
    peers: Vec<Pair>,
}
struct Authority {
    instance: [u8; 32],
    start: Instant,
    state: Mutex<State>,
}
struct Permit {
    challenge: Challenge,
    expires: Instant,
}
#[derive(Debug, PartialEq, Eq)]
enum Denied {
    Invalid,
    Unknown,
    Limit,
    Stale,
    Proof,
    Entropy,
    Poisoned,
}
fn random32() -> Result<[u8; 32], Denied> {
    let mut bytes = [0; 32];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| Denied::Entropy)?;
    Ok(bytes)
}
fn body_hash(
    route: &[u8],
    operation: &[u8],
    version: u16,
    body: &[u8],
) -> Result<[u8; 32], Denied> {
    if route != ROUTE || operation != OP || version != VERSION || body.len() > MAX_BODY {
        return Err(Denied::Invalid);
    }
    Ok(Sha256::digest(body).into())
}
impl Authority {
    fn new() -> Result<Self, Denied> {
        Ok(Self {
            instance: random32()?,
            start: Instant::now(),
            state: Mutex::new(State {
                generation: 0,
                route_generation: 1,
                peers: Vec::new(),
            }),
        })
    }
    fn pair_locally(&self, identity: Identity, key: [u8; 32]) -> Result<(), Denied> {
        if !identity.valid() || key == [0; 32] {
            return Err(Denied::Invalid);
        }
        let mut s = self.state.lock().map_err(|_| Denied::Poisoned)?;
        if s.peers
            .iter()
            .any(|p| p.identity.stable_peer != identity.stable_peer && p.key == key)
        {
            return Err(Denied::Invalid);
        }
        if !s
            .peers
            .iter()
            .any(|p| p.identity.stable_peer == identity.stable_peer)
            && s.peers.len() >= MAX_PEERS
        {
            return Err(Denied::Limit);
        }
        let generation = s.generation.checked_add(1).ok_or(Denied::Limit)?;
        s.generation = generation;
        s.peers
            .retain(|p| p.identity.stable_peer != identity.stable_peer);
        s.peers.push(Pair {
            identity,
            key,
            generation,
            pending: None,
        });
        Ok(())
    }
    fn revoke_locally(&self, peer: &str) -> Result<(), Denied> {
        let mut s = self.state.lock().map_err(|_| Denied::Poisoned)?;
        s.peers.retain(|p| p.identity.stable_peer != peer);
        Ok(())
    }
    fn invalidate_route(&self) -> Result<(), Denied> {
        let mut s = self.state.lock().map_err(|_| Denied::Poisoned)?;
        s.route_generation = s.route_generation.checked_add(1).ok_or(Denied::Limit)?;
        for p in &mut s.peers {
            p.pending = None;
        }
        Ok(())
    }
    fn issue(
        &self,
        observed: &Identity,
        route: &[u8],
        op: &[u8],
        version: u16,
        body: &[u8],
    ) -> Result<Challenge, Denied> {
        let hash = body_hash(route, op, version, body)?;
        let nonce = random32()?;
        let mut s = self.state.lock().map_err(|_| Denied::Poisoned)?;
        let route_generation = s.route_generation;
        let p = s
            .peers
            .iter_mut()
            .find(|p| &p.identity == observed)
            .ok_or(Denied::Unknown)?;
        let now = Instant::now();
        if p.pending.as_ref().is_some_and(|x| x.expires > now) {
            return Err(Denied::Limit);
        }
        let expires = now.checked_add(TTL).ok_or(Denied::Limit)?;
        let deadline_ms = u64::try_from(expires.duration_since(self.start).as_millis())
            .map_err(|_| Denied::Limit)?;
        let challenge = Challenge {
            nonce,
            instance: self.instance,
            identity: observed.clone(),
            pairing_generation: p.generation,
            route_generation,
            deadline_ms,
            body_hash: hash,
        };
        p.pending = Some(Pending {
            challenge: challenge.clone(),
            expires,
        });
        Ok(challenge)
    }
    fn prove(
        &self,
        observed: &Identity,
        route: &[u8],
        op: &[u8],
        version: u16,
        body: &[u8],
        nonce: [u8; 32],
        signature: &[u8],
    ) -> Result<Permit, Denied> {
        let hash = body_hash(route, op, version, body)?;
        let mut s = self.state.lock().map_err(|_| Denied::Poisoned)?;
        let route_generation = s.route_generation;
        let p = s
            .peers
            .iter_mut()
            .find(|p| &p.identity == observed)
            .ok_or(Denied::Unknown)?;
        if !p
            .pending
            .as_ref()
            .is_some_and(|x| x.challenge.nonce == nonce)
        {
            return Err(Denied::Stale);
        }
        let pending = p.pending.take().ok_or(Denied::Stale)?;
        let c = pending.challenge;
        if Instant::now() >= pending.expires
            || c.body_hash != hash
            || c.route_generation != route_generation
            || c.pairing_generation != p.generation
        {
            return Err(Denied::Stale);
        }
        if signature.len() != 64 {
            return Err(Denied::Proof);
        }
        UnparsedPublicKey::new(&ED25519, p.key)
            .verify(&c.signed_bytes(), signature)
            .map_err(|_| Denied::Proof)?;
        Ok(Permit {
            challenge: c,
            expires: pending.expires,
        })
    }
    // Consume permit; final local check under same lock as revoke. Native egress separately requires trusted transport ownership.
    fn release<R>(
        &self,
        permit: Permit,
        observed: &Identity,
        route: &[u8],
        op: &[u8],
        version: u16,
        body: &[u8],
        bounded_local: impl FnOnce() -> R,
    ) -> Result<R, Denied> {
        let hash = body_hash(route, op, version, body)?;
        let s = self.state.lock().map_err(|_| Denied::Poisoned)?;
        let c = permit.challenge;
        let p = s
            .peers
            .iter()
            .find(|p| &p.identity == observed)
            .ok_or(Denied::Unknown)?;
        if Instant::now() >= permit.expires
            || c.instance != self.instance
            || c.identity != *observed
            || c.body_hash != hash
            || c.route_generation != s.route_generation
            || c.pairing_generation != p.generation
        {
            return Err(Denied::Stale);
        }
        Ok(bounded_local())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    fn id(peer: &str, user: u64) -> Identity {
        Identity {
            stable_peer: peer.into(),
            user,
        }
    }
    fn key(seed: u8) -> Ed25519KeyPair {
        Ed25519KeyPair::from_seed_unchecked(&[seed; 32]).unwrap()
    }
    fn pair(a: &Authority, i: &Identity, k: &Ed25519KeyPair) {
        a.pair_locally(i.clone(), k.public_key().as_ref().try_into().unwrap())
            .unwrap();
    }
    const BODY: &[u8] = b"{}";
    fn issue(a: &Authority, i: &Identity) -> Challenge {
        a.issue(i, ROUTE, OP, VERSION, BODY).unwrap()
    }
    fn prove(
        a: &Authority,
        i: &Identity,
        c: &Challenge,
        k: &Ed25519KeyPair,
    ) -> Result<Permit, Denied> {
        a.prove(
            i,
            ROUTE,
            OP,
            VERSION,
            BODY,
            c.nonce,
            k.sign(&c.signed_bytes()).as_ref(),
        )
    }
    #[test]
    fn proof_and_atomic_replay() {
        let a = Authority::new().unwrap();
        let i = id("device_a", 10);
        let k = key(1);
        pair(&a, &i, &k);
        let c = issue(&a, &i);
        assert!(matches!(
            a.issue(&i, ROUTE, OP, VERSION, BODY),
            Err(Denied::Limit)
        ));
        let p = prove(&a, &i, &c, &k).unwrap();
        assert!(matches!(prove(&a, &i, &c, &k), Err(Denied::Stale)));
        assert_eq!(a.release(p, &i, ROUTE, OP, VERSION, BODY, || 7), Ok(7));
    }
    #[test]
    fn same_account_different_device_and_wrong_key() {
        let a = Authority::new().unwrap();
        let i = id("device_a", 10);
        let j = id("device_b", 10);
        let k = key(1);
        let l = key(2);
        pair(&a, &i, &k);
        pair(&a, &j, &l);
        let c = issue(&a, &i);
        assert!(matches!(prove(&a, &j, &c, &k), Err(Denied::Stale)));
        assert!(matches!(
            prove(&a, &id("device_a", 11), &c, &k),
            Err(Denied::Unknown)
        ));
        assert!(matches!(prove(&a, &i, &c, &l), Err(Denied::Proof)));
        assert!(matches!(prove(&a, &i, &c, &k), Err(Denied::Stale)));
    }
    #[test]
    fn body_route_version_and_cross_instance() {
        let a = Authority::new().unwrap();
        let b = Authority::new().unwrap();
        let i = id("device_a", 10);
        let k = key(1);
        pair(&a, &i, &k);
        pair(&b, &i, &k);
        let c = issue(&a, &i);
        let d = issue(&b, &i);
        let sig = k.sign(&c.signed_bytes());
        assert!(matches!(
            a.prove(&i, b"/other", OP, VERSION, BODY, c.nonce, sig.as_ref()),
            Err(Denied::Invalid)
        ));
        assert!(matches!(
            a.prove(&i, ROUTE, OP, 2, BODY, c.nonce, sig.as_ref()),
            Err(Denied::Invalid)
        ));
        assert!(matches!(
            a.prove(&i, ROUTE, OP, VERSION, b"{ }", c.nonce, sig.as_ref()),
            Err(Denied::Stale)
        ));
        assert!(matches!(
            b.prove(&i, ROUTE, OP, VERSION, BODY, d.nonce, sig.as_ref()),
            Err(Denied::Proof)
        ));
    }
    #[test]
    fn revoked_rotated_route_and_expired() {
        let a = Authority::new().unwrap();
        let i = id("device_a", 10);
        let k = key(1);
        pair(&a, &i, &k);
        let c = issue(&a, &i);
        let p = prove(&a, &i, &c, &k).unwrap();
        pair(&a, &i, &k);
        assert_eq!(
            a.release(p, &i, ROUTE, OP, VERSION, BODY, || panic!()),
            Err::<(), _>(Denied::Stale)
        );
        let c = issue(&a, &i);
        let p = prove(&a, &i, &c, &k).unwrap();
        a.invalidate_route().unwrap();
        assert_eq!(
            a.release(p, &i, ROUTE, OP, VERSION, BODY, || panic!()),
            Err::<(), _>(Denied::Stale)
        );
        let c = issue(&a, &i);
        a.state.lock().unwrap().peers[0]
            .pending
            .as_mut()
            .unwrap()
            .expires = Instant::now();
        assert!(matches!(prove(&a, &i, &c, &k), Err(Denied::Stale)));
        let c = issue(&a, &i);
        let p = prove(&a, &i, &c, &k).unwrap();
        a.revoke_locally(&i.stable_peer).unwrap();
        assert_eq!(
            a.release(p, &i, ROUTE, OP, VERSION, BODY, || panic!()),
            Err::<(), _>(Denied::Unknown)
        );
    }
}

#[path = "mcp_peer_pairing.rs"]
mod pairing;

#[cfg(all(windows,feature="paired-peer",dkds_tauri_host))]
pub(crate) use pairing::Host as PairedPeerHost;

#[cfg(not(dkds_tauri_host))]
#[cfg(all(windows,feature="electron-native-host"))]
pub(crate) use pairing::local_account;

#[cfg(not(dkds_tauri_host))]
#[cfg(all(windows,feature="electron-native-host"))]
pub(crate) use pairing::standalone_project;
