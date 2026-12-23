//! Pure native CSS payload validator: no network, persistence or renderer IPC.
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::io::Read;
#[path = "ui_hot_service.rs"]
pub mod ui_hot_service;

const DKDS: &str = "com.dk.datastudio.tauripreview";
const DKTS: &str = "studio.dk.test.tauripreview";
const LIMIT: usize = 2 * 1024 * 1024;
const FILE_LIMIT: usize = 150_000;
const CORE: &[&str] = &[
    "src/styles/structure/connectivity-panels.css",
    "src/styles/platform/native-client-shell.css",
    "src/styles/theme/component-appearance.css",
];
const DKTS_CSS: &str = "src/plugins/dkts-4200a/ui-shell.css";

/// Construct exclusively from installed build config and verified active state.
/// bundled_icons contains quoted url() arguments from immutable bundled CSS.
pub struct Installed<'a> {
    pub identity: &'a str,
    pub key_b64: &'a str,
    pub app: &'a str,
    pub core: &'a str,
    pub build: u64,
    pub active_build: u64,
    pub bundled_icons: &'a [&'a str],
}
pub struct Verified {
    pub build: u64,
    pub css: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Manifest {
    schema: String,
    identity: String,
    repository: String,
    app_version: String,
    core_version: String,
    build_id: String,
    files: Vec<Sheet>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Sheet {
    path: String,
    bytes: usize,
    sha256: String,
    base64: String,
}

/// Also use for detached signature response (call with 4096); transport still
/// needs an overall deadline, approved origin/redirect policy and single flight.
pub fn read_bounded(reader: impl Read, max: usize) -> Result<Vec<u8>, &'static str> {
    if max > LIMIT {
        return Err("invalid cap");
    }
    let mut bytes = Vec::new();
    reader
        .take((max + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "read failed")?;
    if bytes.is_empty() || bytes.len() > max {
        return Err("invalid response size");
    }
    Ok(bytes)
}
pub fn verify(
    installed: &Installed<'_>,
    bytes: &[u8],
    sig_b64: &str,
) -> Result<Verified, &'static str> {
    if bytes.is_empty()
        || bytes.len() > LIMIT
        || sig_b64.len() > 4096
        || installed.key_b64.len() > 4096
    {
        return Err("invalid signed envelope size");
    }
    let decode = |b64: &str| {
        String::from_utf8(
            STANDARD
                .decode(b64)
                .map_err(|_| "invalid signature encoding")?,
        )
        .map_err(|_| "invalid signature encoding")
    };
    let key = PublicKey::decode(&decode(installed.key_b64)?).map_err(|_| "invalid pinned key")?;
    let sig = Signature::decode(&decode(sig_b64)?).map_err(|_| "invalid detached signature")?;
    key.verify(bytes, &sig, false)
        .map_err(|_| "signature verification failed")?;
    validate_signed(installed, bytes)
}

fn validate_signed(installed: &Installed<'_>, bytes: &[u8]) -> Result<Verified, &'static str> {
    let (repo, plugin) = match installed.identity {
        DKDS => ("davidkane0526/DK-Data-Studio", None),
        DKTS => ("davidkane0526/DK-Test-Studio", Some(DKTS_CSS)),
        _ => return Err("unrecognized native channel"),
    };
    let envelope: Manifest = serde_json::from_slice(bytes).map_err(|_| "invalid UI manifest")?;
    let canonical_version =
        |s: &str| semver::Version::parse(s).is_ok_and(|v| v.pre.is_empty() && v.build.is_empty());
    if envelope.schema != "dkds-tauri-ui-v1"
        || envelope.identity != installed.identity
        || envelope.repository != repo
        || !canonical_version(installed.app)
        || !canonical_version(installed.core)
        || envelope.app_version != installed.app
        || envelope.core_version != installed.core
    {
        return Err("incompatible UI channel or version");
    }
    let number = envelope
        .build_id
        .strip_prefix('a')
        .ok_or("invalid build ID")?;
    if number.is_empty() || !number.bytes().all(|b| b.is_ascii_digit()) {
        return Err("invalid build ID");
    }
    let build: u64 = number.parse().map_err(|_| "invalid build ID")?;
    if build <= installed.build.max(installed.active_build) {
        return Err("UI build not newer");
    }

    let names = CORE.iter().copied().chain(plugin);
    if envelope.files.len() != names.clone().count() {
        return Err("wrong CSS allowlist size");
    }
    let mut css = String::new();
    for name in names {
        let mut entries = envelope.files.iter().filter(|f| f.path == name);
        let sheet = entries.next().ok_or("missing allowlisted sheet")?;
        if entries.next().is_some()
            || sheet.bytes == 0
            || sheet.bytes > FILE_LIMIT
            || sheet.base64.len() > FILE_LIMIT.div_ceil(3) * 4
        {
            return Err("duplicate or oversized CSS entry");
        }
        let raw = STANDARD
            .decode(&sheet.base64)
            .map_err(|_| "invalid CSS encoding")?;
        if raw.len() != sheet.bytes || format!("{:x}", Sha256::digest(&raw)) != sheet.sha256 {
            return Err("CSS file digest mismatch");
        }
        let text = std::str::from_utf8(&raw).map_err(|_| "CSS is not UTF-8")?;
        validate_css(text, installed.bundled_icons)?;
        css.push_str(&format!("/* DKDS hot UI: {name} */\n{text}\n"));
    }
    Ok(Verified { build, css })
}

fn validate_css(text: &str, icons: &[&str]) -> Result<(), &'static str> {
    let b = text.as_bytes();
    let mut i = 0;
    let mut stack = Vec::new();
    while i < b.len() {
        if b[i..].starts_with(b"/*") {
            let end = text[i + 2..].find("*/").ok_or("unterminated comment")? + i + 2;
            let body = &text[i + 2..end];
            if body.contains("DKDS hot UI:") || body.contains("verified UI resource:") {
                return Err("reserved CSS marker");
            }
            i = end + 2;
            continue;
        }
        let c = b[i];
        if (c.is_ascii_control() && !matches!(c, b'\t' | b'\r' | b'\n')) || c == b'\\' {
            return Err("CSS controls or escapes are prohibited");
        }
        if matches!(c, b'"' | b'\'') {
            i += 1;
            while i < b.len() && b[i] != c {
                if b[i].is_ascii_control() || b[i] == b'\\' {
                    return Err("invalid CSS string");
                }
                i += 1;
            }
            if i == b.len() {
                return Err("unterminated string");
            }
        } else if c == b'@' || c.is_ascii_alphabetic() || matches!(c, b'-' | b'_') || c >= 128 {
            let start = i;
            if c == b'@' {
                i += 1;
            }
            while i < b.len()
                && (b[i].is_ascii_alphanumeric() || matches!(b[i], b'-' | b'_') || b[i] >= 128)
            {
                i += 1;
            }
            let token = text[start..i].to_ascii_lowercase();
            if c == b'@'
                && !matches!(
                    token.as_str(),
                    "@media" | "@supports" | "@container" | "@layer" | "@keyframes"
                )
            {
                return Err("CSS at-rule not allowed");
            }
            if b.get(i) == Some(&b'(') {
                if token == "url" {
                    let len = icons
                        .iter()
                        .filter(|icon| {
                            icon.starts_with("\"data:image/svg+xml,")
                                && icon.ends_with('"')
                                && !icon
                                    .as_bytes()
                                    .iter()
                                    .any(|v| *v == b'\\' || v.is_ascii_control())
                        })
                        .find(|icon| {
                            text[i + 1..].starts_with(**icon)
                                && b.get(i + 1 + icon.len()) == Some(&b')')
                        })
                        .map(|icon| icon.len())
                        .ok_or("CSS URL is not a bundled icon")?;
                    i += len + 2;
                } else if !matches!(
                    token.as_str(),
                    "attr"
                        | "calc"
                        | "clamp"
                        | "color-mix"
                        | "dkds"
                        | "has"
                        | "is"
                        | "lang"
                        | "linear-gradient"
                        | "max"
                        | "min"
                        | "minmax"
                        | "not"
                        | "nth-child"
                        | "nth-of-type"
                        | "repeat"
                        | "rgb"
                        | "rgba"
                        | "hsl"
                        | "hsla"
                        | "translatex"
                        | "translatey"
                        | "translate"
                        | "scale"
                        | "rotate"
                        | "var"
                        | "where"
                        | "@media"
                        | "@supports"
                        | "@container"
                ) {
                    return Err("CSS function not allowed");
                }
            }
            continue;
        } else if matches!(c, b'{' | b'(' | b'[') {
            stack.push(c);
        } else if let Some(open) = match c {
            b'}' => Some(b'{'),
            b')' => Some(b'('),
            b']' => Some(b'['),
            _ => None,
        } {
            if stack.pop() != Some(open) {
                return Err("unbalanced CSS blocks");
            }
        }
        i += 1;
    }
    if !stack.is_empty() {
        return Err("unbalanced CSS blocks");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn installed() -> Installed<'static> {
        Installed {
            identity: DKTS,
            key_b64: "",
            app: "0.3.126",
            core: "3.72.83",
            build: 600,
            active_build: 601,
            bundled_icons: &[],
        }
    }
    fn fixture() -> serde_json::Value {
        let text = b".sample { color: red; }";
        let files: Vec<_> = CORE
            .iter()
            .copied()
            .chain(Some(DKTS_CSS))
            .map(|path| {
                json!({
                    "path":path,"bytes":text.len(),"sha256":format!("{:x}",Sha256::digest(text)),
                    "base64":STANDARD.encode(text)
                })
            })
            .collect();
        json!({"schema":"dkds-tauri-ui-v1","identity":DKTS,"repository":"davidkane0526/DK-Test-Studio",
            "appVersion":"0.3.126","coreVersion":"3.72.83","buildId":"a602","files":files})
    }
    fn check(value: serde_json::Value) -> Result<Verified, &'static str> {
        validate_signed(&installed(), &serde_json::to_vec(&value).unwrap())
    }
    #[test]
    fn exact_manifest_validates_and_only_emits_css() {
        let payload = check(fixture()).unwrap();
        assert_eq!(payload.build, 602);
        assert!(payload
            .css
            .starts_with("/* DKDS hot UI: src/styles/structure/"));
        assert!(payload.css.contains(DKTS_CSS));
        let mut dkds = fixture();
        dkds["identity"] = json!(DKDS);
        dkds["repository"] = json!("davidkane0526/DK-Data-Studio");
        dkds["files"].as_array_mut().unwrap().pop();
        let mut local = installed();
        local.identity = DKDS;
        assert!(validate_signed(&local, &serde_json::to_vec(&dkds).unwrap()).is_ok());
    }
    #[test]
    fn rejects_replay_legacy_foreign_core_duplicate_and_bad_payload() {
        for (field, value) in [
            ("schema", "dkds-ui-v2"),
            ("identity", DKDS),
            ("coreVersion", "3.72.82"),
            ("appVersion", "0.3.127"),
            ("buildId", "a601"),
            ("buildId", "a600"),
            ("buildId", "a+602"),
        ] {
            let mut row = fixture();
            row[field] = json!(value);
            assert!(check(row).is_err(), "{field} {value}");
        }
        let mut row = fixture();
        row["files"][1] = row["files"][0].clone();
        assert!(check(row).is_err());
        let mut row = fixture();
        row["files"][0]["base64"] = json!(STANDARD.encode(b"bad"));
        assert!(check(row).is_err());
        let mut row = fixture();
        row["files"][0]["path"] = json!("src/main.js");
        assert!(check(row).is_err());
        let mut row = fixture();
        row["extra"] = json!(1);
        assert!(check(row).is_err());
    }
    #[test]
    fn transport_cap_and_signature_gate() {
        assert_eq!(read_bounded(&b"1234"[..], 4).unwrap(), b"1234");
        assert!(read_bounded(&b"12345"[..], 4).is_err());
        assert!(verify(
            &installed(),
            &serde_json::to_vec(&fixture()).unwrap(),
            "bad"
        )
        .is_err());
        let mut local = installed();
        // Published minisign-verify test vector: verifies "test", not an update.
        let pk=STANDARD.encode("untrusted comment: public fixture key\nRWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3");
        local.key_b64 = &pk;
        let sig=STANDARD.encode(concat!("untrusted comment: signature from minisign secret key\n",
           "RUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=\n",
           "trusted comment: timestamp:1556193335\tfile:test\n",
           "y/rUw2y8/hOUYjZU71eHp/Wo1KZ40fGy2VJEDl34XMJM+TX48Ss/17u3IvIfbVR1FkZZSNCisQbuQY+bHwhEBg=="));
        assert_eq!(
            verify(&local, b"test", &sig).err(),
            Some("invalid UI manifest")
        );
        assert_eq!(
            verify(&local, b"Test", &sig).err(),
            Some("signature verification failed")
        );
    }
    #[test]
    fn css_rejects_resource_and_layer_escape() {
        const ICON: &str = "\"data:image/svg+xml,%3Csvg/%3E\"";
        assert!(validate_css(&format!(".a {{ background: url({ICON}); }}"), &[ICON]).is_ok());
        for css in [
            "@import 'https://x';",
            ".a { background: URL(https://x); }",
            ".a { background: image-set('https://x' 2x); }",
            ".a { background: -webkit-image-set('https://x' 2x); }",
            ".a { background: u\\72l(https://x); }",
            ".a { background: src('https://x'); }",
            ".a { background: url(\"data:image/svg+xml,other\"); }",
            "}.a {color:red;}",
            "/* DKDS hot UI: src/styles/fake.css */",
            ".a {",
        ] {
            assert!(validate_css(css, &[ICON]).is_err(), "{css}");
        }
    }
    #[test]
    fn optional_installed_snapshot() {
        let Ok(root) = std::env::var("DKDS_UI_CSS_FIXTURE_ROOT") else {
            return;
        };
        for path in CORE.iter().copied().chain(Some(DKTS_CSS)) {
            let text = std::fs::read_to_string(std::path::Path::new(&root).join(path)).unwrap();
            // Fixture simulates extracting immutable inline icons at build time,
            // never from the received update, as used in verify().
            let icons: Vec<_> = text
                .match_indices("url(\"data:image/svg+xml,")
                .map(|(i, _)| {
                    let tail = &text[i + 4..];
                    &tail[..=tail[1..].find('"').unwrap() + 1]
                })
                .collect();
            assert!(
                validate_css(&text, &icons).is_ok(),
                "{path}: {:?}",
                validate_css(&text, &icons)
            );
        }
    }
}
