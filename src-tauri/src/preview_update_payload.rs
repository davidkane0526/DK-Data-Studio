// Keep this limit identical to the preview index builder's NSIS envelope.
pub const MAX_INSTALLER_BYTES: usize = 200 * 1024 * 1024;
pub const MIN_INSTALLER_BYTES: usize = 1_000_000;

/// Bounded streaming buffer. Never trusts an absent or incorrect content length.
pub struct Payload {
    bytes: Vec<u8>,
    declared: Option<usize>,
    limit: usize,
}

impl Payload {
    pub fn new(declared: Option<u64>, limit: usize) -> Result<Self, ()> {
        let declared = declared
            .map(|n| usize::try_from(n).map_err(|_| ()))
            .transpose()?;
        if limit == 0 || declared.is_some_and(|n| n == 0 || n > limit) {
            return Err(());
        }
        Ok(Self {
            bytes: Vec::new(),
            declared,
            limit,
        })
    }

    pub fn append(&mut self, chunk: &[u8]) -> Result<(), ()> {
        let end = self.bytes.len().checked_add(chunk.len()).ok_or(())?;
        if end > self.limit || self.declared.is_some_and(|n| end > n) {
            return Err(());
        }
        // Geometric growth without requesting memory beyond the hard limit.
        if end > self.bytes.capacity() {
            let capacity = self
                .bytes
                .capacity()
                .saturating_mul(2)
                .max(end)
                .min(self.limit);
            self.bytes
                .try_reserve_exact(capacity - self.bytes.len())
                .map_err(|_| ())?;
        }
        self.bytes.extend_from_slice(chunk);
        Ok(())
    }

    pub fn finish(self) -> Result<Vec<u8>, ()> {
        if self.bytes.is_empty() || self.declared.is_some_and(|n| self.bytes.len() != n) {
            return Err(());
        }
        Ok(self.bytes)
    }
}

/// The canonical release asset may have exactly one GitHub CDN redirect.
/// URL query is deliberately preserved, since the CDN URL is time-limited.
pub fn permitted_asset_redirect(url: &reqwest::Url, previous: usize) -> bool {
    previous == 1
        && url.scheme() == "https"
        && url.host_str() == Some("release-assets.githubusercontent.com")
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && url.path() != "/"
}

pub fn installer_envelope(bytes: &[u8]) -> bool {
    if bytes.len() < MIN_INSTALLER_BYTES
        || bytes.len() > MAX_INSTALLER_BYTES
        || !bytes.starts_with(b"MZ")
    {
        return false;
    }
    let offset = u32::from_le_bytes(bytes[60..64].try_into().expect("DOS header size")) as usize;
    offset >= 64
        && offset
            .checked_add(4)
            .is_some_and(|end| bytes.get(offset..end) == Some(b"PE\0\0"))
}

/// A single memory-only stage bound to a native main-document generation.
pub struct EpochSlot<T> {
    generation: u64,
    live: bool,
    value: Option<T>,
}

impl<T> Default for EpochSlot<T> {
    fn default() -> Self {
        Self {
            generation: 0,
            live: false,
            value: None,
        }
    }
}

impl<T> EpochSlot<T> {
    fn bump(&mut self) -> u64 {
        self.generation = self
            .generation
            .checked_add(1)
            .expect("update generation exhausted");
        self.value = None;
        self.generation
    }
    pub fn invalidate(&mut self) -> u64 {
        self.live = false;
        self.bump()
    }
    pub fn document_finished(&mut self) {
        self.live = true;
    }
    pub fn generation(&self) -> Option<u64> {
        self.live.then_some(self.generation)
    }
    pub fn begin(&mut self, expected: u64) -> Result<u64, ()> {
        if !self.live || self.generation != expected {
            return Err(());
        }
        // Invalidate even stale tickets from a previous download.
        Ok(self.bump())
    }
    pub fn finish(&mut self, generation: u64, value: T) -> Result<(), ()> {
        if !self.live || generation != self.generation || self.value.is_some() {
            return Err(());
        }
        self.value = Some(value);
        Ok(())
    }
    pub fn value(&self) -> Option<&T> {
        self.value.as_ref()
    }
    pub fn take(&mut self, expected: u64) -> Option<T> {
        if !self.live || self.generation != expected {
            return None;
        }
        let item = self.value.take()?;
        self.bump();
        Some(item)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_bound_without_length_and_overrun() {
        let mut body = Payload::new(None, 8).unwrap();
        body.append(b"abc").unwrap();
        body.append(b"defgh").unwrap();
        assert!(body.append(b"i").is_err());
        assert_eq!(body.finish().unwrap(), b"abcdefgh");
    }
    #[test]
    fn size_header_invalid_mismatch_and_truncation() {
        assert!(Payload::new(Some(9), 8).is_err());
        assert!(Payload::new(Some(0), 8).is_err());
        let mut body = Payload::new(Some(4), 8).unwrap();
        body.append(b"abc").unwrap();
        assert!(body.append(b"de").is_err());
        assert!(body.finish().is_err());
        let mut body = Payload::new(Some(4), 8).unwrap();
        body.append(b"abcd").unwrap();
        assert_eq!(body.finish().unwrap(), b"abcd");
    }
    #[test]
    fn only_one_exact_https_cdn_hop() {
        let u = reqwest::Url::parse("https://release-assets.githubusercontent.com/github-production-release-asset-2e65be/opaque?token=opaque").unwrap();
        assert!(permitted_asset_redirect(&u, 1));
        assert!(!permitted_asset_redirect(&u, 0));
        assert!(!permitted_asset_redirect(&u, 2));
        for url in [
            "http://release-assets.githubusercontent.com/asset",
            "https://release-assets.githubusercontent.com:1234/asset",
            "https://name@release-assets.githubusercontent.com/asset",
            "https://release-assets.githubusercontent.com.evil.example/asset",
            "https://github.com/other/asset",
            "https://release-assets.githubusercontent.com/asset#fragment",
        ] {
            assert!(
                !permitted_asset_redirect(&reqwest::Url::parse(url).unwrap(), 1),
                "{url}"
            );
        }
    }
    #[test]
    fn stage_is_single_owner_and_reload_revokes() {
        let mut slot = EpochSlot::default();
        assert!(slot.generation().is_none());
        assert!(slot.begin(0).is_err());
        slot.document_finished();
        let first = slot.begin(slot.generation().unwrap()).unwrap();
        slot.finish(first, "first").unwrap();
        assert_eq!(slot.value(), Some(&"first"));
        assert!(slot.finish(first, "duplicate").is_err());
        let second = slot.begin(slot.generation().unwrap()).unwrap();
        assert!(slot.value().is_none());
        assert!(slot.finish(first, "stale").is_err());
        slot.invalidate();
        assert!(slot.finish(second, "after-navigation").is_err());
        assert!(slot.generation().is_none());
        assert!(slot.begin(second).is_err());
        slot.document_finished();
        assert!(slot.begin(second).is_err());
        let third = slot.begin(slot.generation().unwrap()).unwrap();
        slot.finish(third, "current").unwrap();
        assert_eq!(slot.value(), Some(&"current"));
        assert!(slot.take(second).is_none());
        assert_eq!(slot.take(third), Some("current"));
        assert!(slot.take(third).is_none());
    }
    #[test]
    fn executable_envelope_is_not_signature_proof() {
        let mut bytes = vec![0u8; MIN_INSTALLER_BYTES];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[60..64].copy_from_slice(&64u32.to_le_bytes());
        bytes[64..68].copy_from_slice(b"PE\0\0");
        assert!(installer_envelope(&bytes));
        bytes[60..64].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(!installer_envelope(&bytes));
        assert!(!installer_envelope(&bytes[..63]));
    }
}
