//! Strict JavaScript authoring *export* candidate; never loads plugin code.
use crate::plugin_stage::{self, Candidate};
use std::{
    collections::BTreeSet,
    time::{Duration, Instant},
};

pub(crate) const MAX_ZIP: usize = 512 * 1024;
const MAX_SCRIPT: usize = 256 * 1024;
pub(crate) const INVALID: &str = "JS 插件草稿无效或已失效，请重新选择源码。";

pub(crate) fn checked_zip(
    bytes: Vec<u8>,
    builtins: &BTreeSet<String>,
) -> Result<Candidate, String> {
    if bytes.is_empty() || bytes.len() > MAX_ZIP {
        return Err(INVALID.into());
    }
    let candidate = plugin_stage::verify(bytes, builtins)?;
    let model = candidate.files();
    let m = &model.manifest;
    let entry = m["entry"].as_str().ok_or(INVALID)?;
    let valid_entry = entry.strip_suffix(".js").is_some_and(|stem| {
        !stem.is_empty()
            && stem
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_-".contains(&b))
    });
    if !valid_entry
        || !candidate.summary().id.starts_with("generated.")
        || m["pluginType"].as_str() != Some("extension")
        || model.files.len() != 1
        || model
            .files
            .get(entry)
            .is_none_or(|text| text.is_empty() || text.len() > MAX_SCRIPT)
        || [
            "tasks",
            "workspace",
            "window",
            "platformPresentation",
            "algorithmProvider",
            "algorithmProvides",
            "pluginDependencies",
        ]
        .iter()
        .any(|field| m.get(field).is_some())
    {
        return Err(INVALID.into());
    }
    Ok(candidate)
}

pub(crate) struct Ticket {
    token: String,
    expires: Instant,
    candidate: Candidate,
}

impl Ticket {
    pub(crate) fn new(token: String, candidate: Candidate) -> Self {
        Self {
            token,
            expires: Instant::now() + Duration::from_secs(5 * 60),
            candidate,
        }
    }

    // Check and consume once at chooser entry, not after an external await.
    pub(crate) fn take(
        slot: &mut Option<Self>,
        token: &str,
    ) -> Result<(Instant, Candidate), String> {
        if slot.as_ref().is_some_and(|d| d.expires <= Instant::now()) {
            *slot = None;
        }
        if token.len() != 48 || !slot.as_ref().is_some_and(|d| d.token == token) {
            return Err(INVALID.into());
        }
        let draft = slot.take().ok_or(INVALID)?;
        Ok((draft.expires, draft.candidate))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{Engine, engine::general_purpose::STANDARD};

    fn fixture() -> Vec<u8> {
        STANDARD
            .decode(include_str!("../../tests/fixtures/tauri-js-draft-format2.b64").trim())
            .unwrap()
    }

    #[test]
    fn independently_checks_actual_sdk_zip_and_blocks_reserved_or_changed_packages() {
        let raw = fixture();
        let candidate = checked_zip(raw.clone(), &BTreeSet::new()).unwrap();
        assert_eq!(candidate.summary().id, "generated.js.fixture");
        assert_eq!(candidate.bytes(), raw);
        assert!(
            checked_zip(
                raw.clone(),
                &BTreeSet::from([candidate.summary().id.clone()])
            )
            .is_err()
        );
        let mut corrupt = raw;
        corrupt[100] ^= 1;
        assert!(checked_zip(corrupt, &BTreeSet::new()).is_err());
        assert!(checked_zip(vec![0; MAX_ZIP + 1], &BTreeSet::new()).is_err());
    }

    #[test]
    fn exact_ticket_is_single_use_and_expires_without_opening_a_chooser() {
        let token = "a".repeat(48);
        let new = || {
            Ticket::new(
                token.clone(),
                checked_zip(fixture(), &BTreeSet::new()).unwrap(),
            )
        };
        let mut draft = Some(new());
        assert!(Ticket::take(&mut draft, &"b".repeat(48)).is_err());
        assert_eq!(
            Ticket::take(&mut draft, &token).unwrap().1.bytes(),
            fixture()
        );
        assert!(Ticket::take(&mut draft, &token).is_err());
        let mut stale = new();
        stale.expires = Instant::now();
        let mut draft = Some(stale);
        assert!(Ticket::take(&mut draft, &token).is_err());
        assert!(draft.is_none());
    }
}
