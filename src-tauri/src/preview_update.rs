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
    use crate::preview_update_payload::{
        installer_envelope, permitted_asset_redirect, EpochSlot, Payload, MAX_INSTALLER_BYTES,
    };
    use std::sync::Mutex;
    use tauri::{AppHandle, Manager, WebviewWindow};
    use tauri_plugin_updater::{Config, Update, UpdaterExt};
    use tokio::sync::watch;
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

    // Only this native state may hold verified bytes; no path or bytes leave IPC.
    struct Verified {
        update: Update,
        // Kept for the separate project-close and installation stage.
        _bytes: Vec<u8>,
    }
    pub struct DownloadStage {
        slot: Mutex<EpochSlot<Verified>>,
        changed: watch::Sender<u64>,
    }
    impl Default for DownloadStage {
        fn default() -> Self {
            let (changed, _) = watch::channel(0);
            Self {
                slot: Mutex::new(EpochSlot::default()),
                changed,
            }
        }
    }
    impl DownloadStage {
        pub fn invalidate(&self) {
            if let Ok(mut slot) = self.slot.lock() {
                self.changed.send_replace(slot.invalidate());
            }
        }
        pub fn document_finished(&self) {
            if let Ok(mut slot) = self.slot.lock() {
                slot.document_finished();
            }
        }
        fn generation(&self) -> Option<u64> {
            self.slot.lock().ok()?.generation()
        }
        fn status(&self) -> Option<String> {
            self.slot
                .lock()
                .ok()?
                .value()
                .map(|v| v.update.version.clone())
        }
        fn begin(&self, expected: u64) -> Result<(u64, watch::Receiver<u64>), ()> {
            let mut slot = self.slot.lock().map_err(|_| ())?;
            // Release the prior package before acquiring another.
            let generation = slot.begin(expected)?;
            self.changed.send_replace(generation);
            let rx = self.changed.subscribe();
            Ok((generation, rx))
        }
        fn finish(&self, generation: u64, update: Update, bytes: Vec<u8>) -> Result<String, ()> {
            let mut slot = self.slot.lock().map_err(|_| ())?;
            let version = update.version.clone();
            slot.finish(
                generation,
                Verified {
                    update,
                    _bytes: bytes,
                },
            )?;
            Ok(version)
        }
    }

    async fn lookup(app: &AppHandle) -> Result<Option<Update>, ()> {
        let rejected = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let invalid = rejected.clone();
        let updater = app
            .updater_builder()
            .target("windows-x86_64")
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
        // Fetch the fixed index ourselves with a hard body limit. Tauri's native
        // restore_update parses the same manifest and enforces signed-version
        // verification later, without a second unbounded network request.
        let client = updater_http::Client::builder()
            .timeout(std::time::Duration::from_secs(12))
            .redirect(updater_http::redirect::Policy::none())
            .build()
            .map_err(|_| ())?;
        let response = client.get(INDEX).send().await.map_err(|_| ())?;
        if response.url().as_str() != INDEX {
            return Err(());
        }
        if response.status() == updater_http::StatusCode::NO_CONTENT {
            return Ok(None);
        }
        if response.status() != updater_http::StatusCode::OK {
            return Err(());
        }
        let bytes = read_bounded(response, 64 * 1024).await?;
        let raw = serde_json::from_slice(&bytes).map_err(|_| ())?;
        let update = updater.restore_update(raw).map_err(|_| ())?;
        if rejected.load(std::sync::atomic::Ordering::Acquire) {
            return Err(());
        }
        Ok(update)
    }

    pub async fn check(app: &AppHandle) -> Result<Option<String>, ()> {
        let _check = CHECK.try_lock().map_err(|_| ())?;
        Ok(lookup(app).await?.map(|u| u.version))
    }

    async fn read_bounded(
        mut response: updater_http::Response,
        limit: usize,
    ) -> Result<Vec<u8>, ()> {
        let mut payload = Payload::new(response.content_length(), limit)?;
        while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
            payload.append(&chunk)?;
        }
        payload.finish()
    }

    // Local tests exercise the same real HTTP body streaming, but the production
    // downloader cannot accept a local endpoint or renderer-provided URL.
    #[cfg(test)]
    async fn local_body(raw: &'static [u8], limit: usize) -> Result<Vec<u8>, ()> {
        use std::{
            io::{Read, Write},
            net::TcpListener,
            time::Duration,
        };
        let server = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = server.local_addr().unwrap();
        server.set_nonblocking(true).unwrap();
        let thread = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(4);
            let mut stream = loop {
                match server.accept() {
                    Ok((stream, _)) => break stream,
                    Err(e)
                        if e.kind() == std::io::ErrorKind::WouldBlock
                            && std::time::Instant::now() < deadline =>
                    {
                        std::thread::sleep(Duration::from_millis(10))
                    }
                    Err(_) => return,
                }
            };
            stream.set_nonblocking(false).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            stream
                .set_write_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut request = [0u8; 2048];
            let _ = stream.read(&mut request);
            let _ = stream.write_all(raw);
        });
        let result = async {
            let client = updater_http::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(3))
                .build()
                .map_err(|_| ())?;
            let response = client
                .get(format!("http://{address}/body"))
                .send()
                .await
                .map_err(|_| ())?;
            read_bounded(response, limit).await
        }
        .await;
        thread.join().unwrap();
        result
    }

    #[cfg(test)]
    #[tokio::test]
    async fn actual_chunked_and_truncated_http_bodies_are_bounded() {
        const CHUNKED: &[u8] = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n3\r\nabc\r\n5\r\ndefgh\r\n0\r\n\r\n";
        assert_eq!(local_body(CHUNKED, 8).await.unwrap(), b"abcdefgh");
        assert!(local_body(CHUNKED, 7).await.is_err());
        const TRUNCATED: &[u8] =
            b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\nabc";
        assert!(local_body(TRUNCATED, 12).await.is_err());
        assert!(local_body(TRUNCATED, 8).await.is_err());
    }

    async fn fetch_verified(update: &Update) -> Result<Vec<u8>, ()> {
        let version = semver::Version::parse(&update.version).map_err(|_| ())?;
        let expected = asset_url(&version).ok_or(())?;
        if update.target != "windows-x86_64" || update.download_url.as_str() != expected {
            return Err(());
        }
        let client = updater_http::Client::builder()
            .timeout(std::time::Duration::from_secs(180))
            .connect_timeout(std::time::Duration::from_secs(12))
            .redirect(updater_http::redirect::Policy::custom(|attempt| {
                if permitted_asset_redirect(attempt.url(), attempt.previous().len()) {
                    attempt.follow()
                } else {
                    attempt.stop()
                }
            }))
            .build()
            .map_err(|_| ())?;
        let response = client
            .get(update.download_url.clone())
            .send()
            .await
            .map_err(|_| ())?;
        if response.status() != updater_http::StatusCode::OK
            || !(response.url().as_str() == expected || permitted_asset_redirect(response.url(), 1))
        {
            return Err(());
        }
        let bytes = read_bounded(response, MAX_INSTALLER_BYTES).await?;
        if !installer_envelope(&bytes) {
            return Err(());
        }
        // Tauri verifies the immutable bytes against embedded key and required signed version.
        // Do not expose the downloader/install API or trust the unsigned index alone.
        update.verify(&bytes).map_err(|_| ())?;
        Ok(bytes)
    }

    pub async fn download(
        app: &AppHandle,
        window: &WebviewWindow,
        expected: u64,
    ) -> Result<Option<String>, ()> {
        let _check = CHECK.try_lock().map_err(|_| ())?;
        let stage = app.try_state::<DownloadStage>().ok_or(())?;
        let (generation, mut changed) = stage.begin(expected)?;
        let acquire = async {
            let Some(update) = lookup(app).await? else {
                return Ok(None);
            };
            let bytes = fetch_verified(&update).await?;
            // The context must still be the same native document after network awaits.
            crate::local_main(window).map_err(|_| ())?;
            stage.finish(generation, update, bytes).map(Some)
        };
        tokio::select! {
            biased;
            _ = changed.changed() => Err(()),
            value = acquire => value,
        }
    }

    pub fn document_generation(app: &AppHandle) -> Option<u64> {
        app.try_state::<DownloadStage>()?.generation()
    }
    pub fn staged_version(app: &AppHandle) -> Option<String> {
        app.try_state::<DownloadStage>()?.status()
    }
}

#[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
pub use signed::DownloadStage;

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
            return Ok(match signed::staged_version(&app) {
                Some(next) => Status::new(true, "verified", next),
                None => Status::new(true, "idle", version),
            });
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

/// Download and verify only. Installer launch is deliberately not part of this IPC.
#[tauri::command]
pub async fn preview_update_download(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Status, String> {
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    let expected = signed::document_generation(&app);
    crate::local_main(&window)?;
    let version = app.package_info().version.to_string();
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    if signed::config(&app).is_some() {
        let expected = expected.ok_or("No live main document for preview update")?;
        return Ok(match signed::download(&app, &window, expected).await {
            Ok(Some(next)) => Status::new(true, "verified", next),
            Ok(None) => Status::new(true, "current", version),
            Err(()) => Status {
                enabled: true,
                status: "error",
                version,
                error: Some("Tauri preview download or signature verification failed"),
            },
        });
    }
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
