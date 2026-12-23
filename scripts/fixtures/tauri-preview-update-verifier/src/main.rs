// Release-side verification only; not an installer or trusted runtime.
// Mirrors Tauri updater's signature envelope and signed version check.
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use std::{env, fs};

fn decode(file: &str) -> Result<String, Box<dyn std::error::Error>> {
    let encoded = fs::read_to_string(file)?;
    Ok(String::from_utf8(STANDARD.decode(encoded.trim())?)?)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().skip(1).collect();
    if args.len() == 4 && args[0] == "--baseline-signature" {
        let key = PublicKey::decode(&decode(&args[1])?)?;
        let signature = Signature::decode(&decode(&args[3])?)?;
        let metadata = fs::metadata(&args[2])?;
        if !metadata.is_file() || metadata.len() == 0 || metadata.len() > 2 * 1024 * 1024 {
            return Err("invalid UI baseline envelope size".into());
        }
        key.verify(&fs::read(&args[2])?, &signature, false)?;
        return Ok(());
    }
    if args.len() != 4 {
        return Err("expected public key, signature, installer, version".into());
    }
    let key = PublicKey::decode(&decode(&args[0])?)?;
    let signature = Signature::decode(&decode(&args[1])?)?;
    let bytes = fs::read(&args[2])?;
    key.verify(&bytes, &signature, true)?;
    let versions = signature
        .trusted_comment()
        .split('\t')
        .filter_map(|field| field.strip_prefix("version:"))
        .collect::<Vec<_>>();
    if versions.as_slice() != [args[3].as_str()] {
        return Err("authenticated signature version differs from requested version".into());
    }
    println!("Tauri preview updater signature and version verified");
    Ok(())
}
