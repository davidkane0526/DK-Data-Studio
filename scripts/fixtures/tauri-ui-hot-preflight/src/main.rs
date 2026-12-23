use validator::{check_unsigned_for_publisher, read_bounded, verify, Installed};
mod validator { include!(concat!(env!("OUT_DIR"),"/validator.rs")); }
use std::{fs, path::Path};

fn input(path: &Path, cap: usize) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    Ok(read_bounded(fs::File::open(path)?, cap)?)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    // All authority values are supplied exclusively by the outcome of CI
    // authenticating the exact current signed installed release.
    let a: Vec<String> = std::env::args().collect();
    if a.len() == 5 && a[1] == "--baseline-signature" {
        use base64::{engine::general_purpose::STANDARD, Engine};
        use minisign_verify::{PublicKey, Signature};
        let parse = |p: &str| -> Result<String, Box<dyn std::error::Error>> {
            let envelope = String::from_utf8(input(Path::new(p), 4096)?)?;
            Ok(String::from_utf8(STANDARD.decode(envelope.trim_ascii())?)?)
        };
        let key = PublicKey::decode(&parse(&a[2])?)?;
        let sig = Signature::decode(&parse(&a[4])?)?;
        let baseline = input(Path::new(&a[3]), 2 * 1024 * 1024)?;
        key.verify(&baseline, &sig, false)?;
        return Ok(());
    }
    if a.len() != 9 && a.len() != 10 {
        return Err("usage: <identity> <app> <core> <installed-floor> <prior-floor> <actual-installed-assets> <manifest> <pinned-pubkey> [detached-signature]".into());
    }
    let mut sources = vec![
        "src/styles/structure/connectivity-panels.css",
        "src/styles/platform/native-client-shell.css",
        "src/styles/theme/component-appearance.css",
    ];
    if a[1] == "studio.dk.test.tauripreview" {
        sources.push("src/plugins/dkts-4200a/ui-shell.css");
    }
    let mut icons = Vec::new();
    for path in sources {
        let css = String::from_utf8(input(&Path::new(&a[6]).join(path), 150_000)?)?;
        for (_, part) in css
            .match_indices("url(\"data:image/svg+xml,")
            .map(|(i, _)| (i, &css[i + 4..]))
        {
            if let Some(end) = part[1..].find('"').map(|p| p + 2) {
                if part.as_bytes().get(end) == Some(&b')') {
                    icons.push(part[..end].to_owned());
                }
            }
        }
    }
    let refs: Vec<_> = icons.iter().map(String::as_str).collect();
    let key = String::from_utf8(input(Path::new(&a[8]), 4096)?)?;
    let installed = Installed {
        identity: &a[1],
        app: &a[2],
        core: &a[3],
        build: a[4].parse()?,
        active_build: a[5].parse()?,
        key_b64: key.trim_ascii(),
        bundled_icons: &refs,
    };
    let body = input(Path::new(&a[7]), 2 * 1024 * 1024)?;
    let result = if let Some(s) = a.get(9) {
        let sig = String::from_utf8(input(Path::new(s), 4096)?)?;
        verify(&installed, &body, sig.trim_ascii())?
    } else {
        check_unsigned_for_publisher(&installed, &body)?
    };
    println!("{}", result.build);
    Ok(())
}
