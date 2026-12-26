fn main() {
    println!("cargo:rerun-if-changed=windows-app.manifest");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows")
        || std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc")
        || std::env::var_os("CARGO_FEATURE_TAURI_OBSERVE_ONLY").is_none()
    {
        return;
    }
    // The normal Tauri build embeds this activation-context dependency through
    // tauri-build. This standalone real-Wry binary has no product build script.
    let manifest = std::path::PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap())
        .join("windows-app.manifest");
    for name in ["tauri-native-observe", "tauri-resource-card-native-proof"] {
        println!("cargo:rustc-link-arg-bin={name}=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-bin={name}=/MANIFESTINPUT:{}",
            manifest.display()
        );
    }
}
