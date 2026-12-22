// Independent DKDS Tauri channel. A regular preview and the DKTS shadow
// never fetch updates. Installation is intentionally not exposed in this slice.
use serde::Serialize;

const ID: &str = "com.dk.datastudio.tauripreview";
const INDEX: &str = "https://raw.githubusercontent.com/davidkane0526/DK-Data-Studio/refs/heads/feat/tauri-rust-desktop/updates/tauri-preview/latest.json";

#[cfg_attr(
    not(any(
        test,
        all(windows, target_arch = "x86_64", feature = "preview-updater")
    )),
    allow(dead_code)
)]
fn asset_url(version: &semver::Version) -> Option<String> {
    if !version.pre.is_empty()
        || !version.build.is_empty()
        || version.major > 999_999_999
        || version.minor > 999_999_999
        || version.patch > 999_999_999
    {
        return None;
    }
    Some(format!("https://github.com/davidkane0526/DK-Data-Studio/releases/download/dkds-tauri-preview-v{version}/DK-Data-Studio-Tauri-Preview-Setup-{version}-x64.exe"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    enabled: bool,
    status: &'static str,
    version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'static str>,
}

impl Status {
    fn new(enabled: bool, status: &'static str, version: String) -> Self {
        Self {
            enabled,
            status,
            version,
            error: None,
        }
    }
}

#[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
mod signed {
    use super::*;
    use tauri::AppHandle;
    use tauri_plugin_updater::{Config, UpdaterExt};
    // At most one network check across this process, even if a renderer retries.
    static CHECK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    pub fn config(app: &AppHandle) -> Option<Config> {
        validate_config(
            &app.config().identifier,
            app.config().plugins.0.get("updater"),
        )
    }

    fn validate_config(identity: &str, raw: Option<&serde_json::Value>) -> Option<Config> {
        if identity != ID {
            return None;
        }
        let c: Config = serde_json::from_value(raw?.clone()).ok()?;
        if c.endpoints.len() != 1
            || c.endpoints[0].as_str() != INDEX
            || !c.require_signed_version
            || c.allow_downgrades
            || c.pubkey.is_empty()
            || c.dangerous_insecure_transport_protocol
            || c.dangerous_accept_invalid_certs
            || c.dangerous_accept_invalid_hostnames
        {
            return None;
        }
        Some(c)
    }

    #[cfg(test)]
    #[test]
    fn unsigned_or_foreign_product_never_registers() {
        use serde_json::json;
        assert!(validate_config(ID, None).is_none());
        assert!(validate_config(ID, Some(&json!(null))).is_none());
        assert!(validate_config(ID, Some(&json!({}))).is_none());
        let mut config = json!({"pubkey": "not-a-real-release-key", "endpoints": [INDEX], "requireSignedVersion": true});
        assert!(validate_config("studio.dk.test.tauripreview", Some(&config)).is_none());
        config["requireSignedVersion"] = json!(false);
        assert!(validate_config(ID, Some(&config)).is_none());
        config["requireSignedVersion"] = json!(true);
        config["dangerousAcceptInvalidCerts"] = json!(true);
        assert!(validate_config(ID, Some(&config)).is_none());
        config["dangerousAcceptInvalidCerts"] = json!(false);
        config["endpoints"] = json!(["https://example.invalid/latest.json"]);
        assert!(validate_config(ID, Some(&config)).is_none());
    }

    pub async fn check(app: &AppHandle) -> Result<Option<String>, ()> {
        let _check = CHECK.try_lock().map_err(|_| ())?;
        let rejected = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let invalid = rejected.clone();
        let updater = app
            .updater_builder()
            .target("windows-x86_64")
            .timeout(std::time::Duration::from_secs(12))
            // This endpoint is already a canonical raw GitHub URL: no redirects
            // or arbitrary URLs can be supplied from the renderer.
            .configure_client(|c| c.redirect(updater_http::redirect::Policy::none()))
            .version_comparator(move |current, release| {
                let valid = asset_url(&release.version).is_some_and(|expected| {
                    release
                        .download_url("windows-x86_64")
                        .is_ok_and(|u| u.as_str() == expected)
                        && release
                            .signature("windows-x86_64")
                            .is_ok_and(|s| !s.is_empty() && s.len() <= 16384)
                });
                if !valid {
                    invalid.store(true, std::sync::atomic::Ordering::Release);
                }
                valid && release.version > current
            })
            .build()
            .map_err(|_| ())?;
        let update = updater.check().await.map_err(|_| ())?;
        if rejected.load(std::sync::atomic::Ordering::Acquire) {
            return Err(());
        }
        Ok(update.map(|u| u.version))
    }
}

// Missing or invalid configuration must not initialize the Tauri plugin:
// its config deserializer otherwise fails before the unsigned app can start.
#[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
pub fn register_if_configured(app: &tauri::AppHandle) -> tauri::Result<()> {
    if signed::config(app).is_some() {
        app.plugin(tauri_plugin_updater::Builder::new().build())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn preview_update_status(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    check: bool,
) -> Result<Status, String> {
    crate::local_main(&window)?;
    let version = app.package_info().version.to_string();
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    if signed::config(&app).is_some() {
        if !check {
            return Ok(Status::new(true, "idle", version));
        }
        return Ok(match signed::check(&app).await {
            Ok(Some(next)) => Status::new(true, "announced", next),
            Ok(None) => Status::new(true, "current", version),
            Err(()) => Status {
                enabled: true,
                status: "error",
                version,
                error: Some("Tauri preview release index unavailable or invalid"),
            },
        });
    }
    // Keep both the normal unsigned preview and DKTS independent. No network request.
    let _ = (check, ID, INDEX);
    Ok(Status::new(false, "unsupported", version))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_release_path_no_stable_or_other_product() {
        assert_eq!(asset_url(&semver::Version::parse("0.1.23").unwrap()).unwrap(),
            "https://github.com/davidkane0526/DK-Data-Studio/releases/download/dkds-tauri-preview-v0.1.23/DK-Data-Studio-Tauri-Preview-Setup-0.1.23-x64.exe");
        for v in ["0.1.2-beta", "0.1.2+test", "1000000000.1.2"] {
            assert!(asset_url(&semver::Version::parse(v).unwrap()).is_none());
        }
    }
}
