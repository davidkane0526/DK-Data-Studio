//! Pairing settings draft: no ingress, no generic dispatcher, no Tauri IPC.
//! Stored records are local human trust only, not verified network identities.
use super::super::{Denied, Identity};
use super::{DeviceKey, PairOffer};
use serde::{Deserialize, Serialize};
const SCHEMA: u16 = 1;
const LIMIT: usize = 8;
const MAX_CARD: usize = 2048;
const MAX_BOOK: usize = 16 * 1024;
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Card {
    version: u16,
    stable_peer: String,
    user: u64,
    public_key: [u8; 32],
}
impl Card {
    fn offer(&self) -> Result<PairOffer, Denied> {
        if self.version != SCHEMA {
            return Err(Denied::Invalid);
        }
        PairOffer::new(
            Identity {
                stable_peer: self.stable_peer.clone(),
                user: self.user,
            },
            self.public_key,
        )
    }
    fn parse(text: &[u8]) -> Result<Self, Denied> {
        if text.len() > MAX_CARD {
            return Err(Denied::Invalid);
        }
        let card: Self = serde_json::from_slice(text).map_err(|_| Denied::Invalid)?;
        card.offer()?;
        Ok(card)
    }
    // Verified local Tailscale status or explicit manually supplied local card
    // label, marked unverified until actual ingress.
    fn own(identity: Identity, key: &DeviceKey) -> Result<Self, Denied> {
        let card = Self {
            version: SCHEMA,
            stable_peer: identity.stable_peer,
            user: identity.user,
            public_key: key.public_key(),
        };
        card.offer()?;
        Ok(card)
    }
    fn fingerprint(&self) -> Result<[u8; 32], Denied> {
        Ok(self.offer()?.fingerprint())
    }
}
fn hex(bytes: [u8; 32]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Scope {
    DktsConnectionStatus,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Record {
    card: Card,
    scope: Scope,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Book {
    schema: u16,
    owner_key: [u8; 32],
    revision: u64,
    peers: Vec<Record>,
}
struct Prompt {
    revision: u64,
    offer: Card,
    fingerprint: [u8; 32],
    replaces: Option<[u8; 32]>,
}
// Never expose Prompt or a bool approval as renderer input. Construct native
// owned dialog from exact Prompt; call approve only on its native result.
impl Prompt {
    fn message(&self) -> String {
        let replace = self
            .replaces
            .map(|x| format!("\nReplace existing key: {}", hex(x)))
            .unwrap_or_default();
        format!("Pair this computer only after comparing the whole fingerprint on its own screen.\nDevice: {}\nAccount ID: {}\nFingerprint:\n{}\nAccess: DKTS connection status only.\nTransport not yet verified.{replace}",self.offer.stable_peer,self.offer.user,hex(self.fingerprint))
    }
}
impl Book {
    fn empty(owner_key: [u8; 32]) -> Result<Self, Denied> {
        if owner_key == [0; 32] {
            return Err(Denied::Invalid);
        }
        Ok(Self {
            schema: SCHEMA,
            owner_key,
            revision: 0,
            peers: vec![],
        })
    }
    fn validate(&self, owner: [u8; 32]) -> Result<(), Denied> {
        if self.schema != SCHEMA
            || self.owner_key != owner
            || owner == [0; 32]
            || self.peers.len() > LIMIT
        {
            return Err(Denied::Invalid);
        }
        for (i, r) in self.peers.iter().enumerate() {
            r.card.offer()?;
            if r.card.public_key == owner
                || self.peers[..i].iter().any(|other| {
                    other.card.stable_peer == r.card.stable_peer
                        || other.card.public_key == r.card.public_key
                })
            {
                return Err(Denied::Invalid);
            }
        }
        Ok(())
    }
    fn from_bytes(bytes: &[u8], owner: [u8; 32]) -> Result<Self, Denied> {
        if bytes.len() > MAX_BOOK {
            return Err(Denied::Invalid);
        }
        let book: Self = serde_json::from_slice(bytes).map_err(|_| Denied::Invalid)?;
        book.validate(owner)?;
        Ok(book)
    }
    fn bytes(&self) -> Result<Vec<u8>, Denied> {
        self.validate(self.owner_key)?;
        let b = serde_json::to_vec(self).map_err(|_| Denied::Invalid)?;
        if b.len() > MAX_BOOK {
            return Err(Denied::Limit);
        }
        Ok(b)
    }
    fn plan(&self, offer: Card) -> Result<Option<Prompt>, Denied> {
        self.validate(self.owner_key)?;
        let fingerprint = offer.fingerprint()?;
        if offer.public_key == self.owner_key
            || self.peers.iter().any(|r| {
                r.card.stable_peer != offer.stable_peer && r.card.public_key == offer.public_key
            })
        {
            return Err(Denied::Invalid);
        }
        let existing = self
            .peers
            .iter()
            .find(|r| r.card.stable_peer == offer.stable_peer);
        if existing.is_some_and(|r| r.card == offer) {
            return Ok(None);
        }
        if existing.is_none() && self.peers.len() >= LIMIT {
            return Err(Denied::Limit);
        }
        // Different user ID requires explicit revoke before new pair.
        if existing.is_some_and(|r| r.card.user != offer.user) {
            return Err(Denied::Invalid);
        }
        Ok(Some(Prompt {
            revision: self.revision,
            offer,
            fingerprint,
            replaces: existing.map(|r| r.card.fingerprint()).transpose()?,
        }))
    }
    fn approve(&self, prompt: Prompt, native_yes: bool) -> Result<Option<Self>, Denied> {
        if !native_yes {
            return Ok(None);
        }
        if prompt.revision != self.revision {
            return Err(Denied::Stale);
        }
        let expected = self.plan(prompt.offer.clone())?.ok_or(Denied::Stale)?;
        if expected.fingerprint != prompt.fingerprint || expected.replaces != prompt.replaces {
            return Err(Denied::Stale);
        }
        let mut next = self.clone();
        next.revision = next.revision.checked_add(1).ok_or(Denied::Limit)?;
        next.peers
            .retain(|r| r.card.stable_peer != prompt.offer.stable_peer);
        next.peers.push(Record {
            card: prompt.offer,
            scope: Scope::DktsConnectionStatus,
        });
        next.validate(next.owner_key)?;
        Ok(Some(next))
    }
    fn revoke(&self, revision: u64, peer: &str, fingerprint: [u8; 32]) -> Result<Self, Denied> {
        if revision != self.revision {
            return Err(Denied::Stale);
        }
        let record = self
            .peers
            .iter()
            .find(|r| r.card.stable_peer == peer)
            .ok_or(Denied::Unknown)?;
        if record.card.fingerprint()? != fingerprint {
            return Err(Denied::Stale);
        }
        let mut next = self.clone();
        next.revision = next.revision.checked_add(1).ok_or(Denied::Limit)?;
        next.peers.retain(|r| r.card.stable_peer != peer);
        Ok(next)
    }
}
#[cfg(windows)]
mod dpapi {
    use super::*;
    use std::{
        fs,
        io::Write,
        path::{Path, PathBuf},
    };
    const MAX_DISK: usize = 32 * 1024;
    fn path(root: &Path) -> PathBuf {
        root.join("mcp-peer-trust.dpapi")
    }
    fn err() -> String {
        "Peer trust store unavailable.".into()
    }
    pub(super) fn load(root: &Path, owner: [u8; 32]) -> Result<Book, String> {
        let file = path(root);
        let m = match fs::symlink_metadata(&file) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Book::empty(owner).map_err(|_| err())
            }
            Err(_) => return Err(err()),
        };
        if !m.file_type().is_file() || m.len() > MAX_DISK as u64 {
            return Err(err());
        }
        let sealed = fs::read(&file).map_err(|_| err())?;
        if sealed.len() > MAX_DISK {
            return Err(err());
        }
        let plain = crate::account_dpapi::protect(&sealed, false)?;
        Book::from_bytes(&plain, owner).map_err(|_| err())
    }
    // Caller serial native settings lock across reload/dialog/commit, never
    // restore authority from a record until ingress proof. Failed persistent
    // revocation must disable future paired authority, not resurrect record.
    // Production additionally requires cross-process single owner / file lock.
    pub(super) fn commit(root: &Path, old: &Book, next: &Book) -> Result<(), String> {
        if load(root, old.owner_key)? != *old
            || next.owner_key != old.owner_key
            || old.revision.checked_add(1) != Some(next.revision)
        {
            return Err(err());
        }
        let plain = next.bytes().map_err(|_| err())?;
        let sealed = crate::account_dpapi::protect(&plain, true)?;
        if sealed.len() > MAX_DISK {
            return Err(err());
        }
        fs::create_dir_all(root).map_err(|_| err())?;
        let mut temp = tempfile::NamedTempFile::new_in(root).map_err(|_| err())?;
        temp.write_all(&sealed)
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|_| err())?;
        temp.persist(path(root)).map_err(|_| err())?;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn card(peer: &str, user: u64, key: u8) -> Card {
        Card {
            version: 1,
            stable_peer: peer.into(),
            user,
            public_key: [key; 32],
        }
    }
    #[test]
    fn exact_fingerprint_prompt_cancellation_and_no_second_prompt() {
        let book = Book::empty([1; 32]).unwrap();
        let c = card("peer_a", 7, 2);
        let p = book.plan(c.clone()).unwrap().unwrap();
        assert!(p.message().contains(&hex(c.fingerprint().unwrap())));
        assert!(p.message().contains("Transport not yet verified"));
        assert_eq!(book.approve(p, false).unwrap(), None);
        let p = book.plan(c.clone()).unwrap().unwrap();
        let next = book.approve(p, true).unwrap().unwrap();
        assert_eq!(next.peers[0].scope, Scope::DktsConnectionStatus);
        assert!(next.plan(c.clone()).unwrap().is_none());
        assert_eq!(
            Book::from_bytes(&next.bytes().unwrap(), [1; 32]).unwrap(),
            next
        );
        assert!(matches!(
            Book::from_bytes(&next.bytes().unwrap(), [9; 32]),
            Err(Denied::Invalid)
        ));
    }
    #[test]
    fn stale_revoke_replacement_and_duplicate_devices() {
        let b = Book::empty([1; 32]).unwrap();
        let a = card("peer_a", 7, 2);
        let p = b.plan(a.clone()).unwrap().unwrap();
        let next = b.approve(p, true).unwrap().unwrap();
        assert!(matches!(
            next.plan(card("peer_b", 7, 2)),
            Err(Denied::Invalid)
        ));
        assert!(matches!(
            next.plan(card("peer_a", 8, 3)),
            Err(Denied::Invalid)
        ));
        assert!(matches!(
            next.plan(card("self", 7, 1)),
            Err(Denied::Invalid)
        ));
        let newer = card("peer_a", 7, 3);
        let p = next.plan(newer.clone()).unwrap().unwrap();
        assert_eq!(p.replaces, Some(a.fingerprint().unwrap()));
        let second = next
            .approve(next.plan(newer.clone()).unwrap().unwrap(), true)
            .unwrap()
            .unwrap();
        assert!(matches!(second.approve(p, true), Err(Denied::Stale)));
        assert!(matches!(
            second.revoke(next.revision, "peer_a", a.fingerprint().unwrap()),
            Err(Denied::Stale)
        ));
        assert!(matches!(
            second.revoke(second.revision, "peer_a", a.fingerprint().unwrap()),
            Err(Denied::Stale)
        ));
        let revoked = second
            .revoke(second.revision, "peer_a", newer.fingerprint().unwrap())
            .unwrap();
        assert!(revoked.peers.is_empty());
    }
    #[test]
    fn rejects_untrusted_card_fields_and_scope() {
        let c = card("peer_a", 7, 2);
        let v = serde_json::to_vec(&c).unwrap();
        assert_eq!(Card::parse(&v).unwrap(), c);
        let mut x = serde_json::to_value(c).unwrap();
        x["scope"] = serde_json::json!("kernel_call");
        assert!(matches!(
            Card::parse(&serde_json::to_vec(&x).unwrap()),
            Err(Denied::Invalid)
        ));
        let b = Book::empty([1; 32]).unwrap();
        let n = b
            .approve(b.plan(card("peer_a", 7, 2)).unwrap().unwrap(), true)
            .unwrap()
            .unwrap();
        let mut x = serde_json::to_value(n).unwrap();
        x["peers"][0]["scope"] = serde_json::json!("instrument");
        assert!(matches!(
            Book::from_bytes(&serde_json::to_vec(&x).unwrap(), [1; 32]),
            Err(Denied::Invalid)
        ));
    }
    #[cfg(windows)]
    #[test]
    fn durable_pair_revoke_stale_and_corruption() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let key = DeviceKey::load_or_create(root).unwrap();
        let owner = key.public_key();
        let empty = dpapi::load(root, owner).unwrap();
        let c = card("peer_a", 7, 2);
        let paired = empty
            .approve(empty.plan(c.clone()).unwrap().unwrap(), true)
            .unwrap()
            .unwrap();
        dpapi::commit(root, &empty, &paired).unwrap();
        assert_eq!(dpapi::load(root, owner).unwrap(), paired);
        assert!(dpapi::commit(root, &empty, &paired).is_err());
        let revoked = paired
            .revoke(paired.revision, "peer_a", c.fingerprint().unwrap())
            .unwrap();
        dpapi::commit(root, &paired, &revoked).unwrap();
        assert!(dpapi::load(root, owner).unwrap().peers.is_empty());
        let path = root.join("mcp-peer-trust.dpapi");
        std::fs::write(&path, b"broken fixture").unwrap();
        assert!(dpapi::load(root, owner).is_err());
        assert!(dpapi::commit(root, &paired, &revoked).is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"broken fixture");
    }
}

#[cfg(any(all(test, feature = "companion-loopback"),all(windows,feature="paired-peer")))]
#[path = "mcp_peer_direct_tls.rs"]
mod direct_tls;
#[cfg(all(windows,feature="paired-peer",dkds_tauri_host))]
#[path="mcp_peer_product.rs"]
pub(crate) mod product;

#[cfg(all(windows,feature="hosted-electron-owner-proof",not(dkds_tauri_host)))]
pub(crate) use direct_tls::endpoint::project::hosted_electron_owner_proof_entry;
