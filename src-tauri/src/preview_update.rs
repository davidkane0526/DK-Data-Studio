// Independent DKDS Tauri channel. A regular preview and the DKTS shadow
// never fetch updates. Installation is intentionally not exposed in this slice.
use serde::Serialize;

#[derive(Clone, Copy)]
#[cfg_attr(
    not(any(
        test,
        all(windows, target_arch = "x86_64", feature = "preview-updater")
    )),
    allow(dead_code)
)]
struct Channel {
    identity: &'static str,
    index: &'static str,
    repo: &'static str,
    tag: &'static str,
    installer: &'static str,
}
const DKDS: Channel=Channel {
    identity:"com.dk.datastudio.tauripreview",
    index:"https://raw.githubusercontent.com/davidkane0526/DK-Data-Studio/refs/heads/feat/tauri-rust-desktop/updates/tauri-preview/latest.json",
    repo:"davidkane0526/DK-Data-Studio",tag:"dkds-tauri-preview-v",installer:"DK-Data-Studio-Tauri-Preview-Setup-",
};
const DKTS: Channel=Channel {
    identity:"studio.dk.test.tauripreview",
    index:"https://raw.githubusercontent.com/davidkane0526/DK-Test-Studio/refs/heads/feat/tauri-windows-shadow/updates/tauri-preview/latest.json",
    repo:"davidkane0526/DK-Test-Studio",tag:"dkts-tauri-preview-v",installer:"DK-Test-Studio-Tauri-Preview-Setup-",
};
#[cfg_attr(
    not(any(
        test,
        all(windows, target_arch = "x86_64", feature = "preview-updater")
    )),
    allow(dead_code)
)]
fn channel_for(identity: &str) -> Option<Channel> {
    [DKDS, DKTS]
        .into_iter()
        .find(|channel| channel.identity == identity)
}
#[cfg_attr(
    not(any(
        test,
        all(windows, target_arch = "x86_64", feature = "preview-updater")
    )),
    allow(dead_code)
)]
fn asset_url(channel: Channel, version: &semver::Version) -> Option<String> {
    if !version.pre.is_empty()
        || !version.build.is_empty()
        || version.major > 999_999_999
        || version.minor > 999_999_999
        || version.patch > 999_999_999
    {
        return None;
    }
    Some(format!(
        "https://github.com/{}/releases/download/{}{version}/{}{version}-x64.exe",
        channel.repo, channel.tag, channel.installer
    ))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    enabled: bool,
    status: &'static str,
    version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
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
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    };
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
        let channel = channel_for(identity)?;
        let c: Config = serde_json::from_value(raw?.clone()).ok()?;
        if c.endpoints.len() != 1
            || c.endpoints[0].as_str() != channel.index
            || !c.require_signed_version
            || c.allow_downgrades
            || c.pubkey.is_empty()
            || c.dangerous_insecure_transport_protocol
            || c.dangerous_accept_invalid_certs
            || c.dangerous_accept_invalid_hostnames
            || c.windows.as_ref().is_none_or(|w| {
                // Only the automatic current-user NSIS update is quiet.
                // Manual installation remains the normal installer UI.
                !w.installer_args.is_empty() || w.install_mode.to_string() != "quiet"
            })
        {
            return None;
        }
        Some(c)
    }

    #[cfg(test)]
    #[test]
    fn unsigned_or_foreign_product_never_registers() {
        use serde_json::json;
        assert!(validate_config(DKDS.identity, None).is_none());
        assert!(validate_config(DKDS.identity, Some(&json!(null))).is_none());
        assert!(validate_config(DKDS.identity, Some(&json!({}))).is_none());
        let mut config = json!({"pubkey": "not-a-real-release-key", "endpoints": [DKDS.index], "requireSignedVersion": true});
        assert!(validate_config(DKTS.identity, Some(&config)).is_none());
        config["requireSignedVersion"] = json!(false);
        assert!(validate_config(DKDS.identity, Some(&config)).is_none());
        config["requireSignedVersion"] = json!(true);
        config["dangerousAcceptInvalidCerts"] = json!(true);
        assert!(validate_config(DKDS.identity, Some(&config)).is_none());
        config["dangerousAcceptInvalidCerts"] = json!(false);
        config["endpoints"] = json!(["https://example.invalid/latest.json"]);
        assert!(validate_config(DKDS.identity, Some(&config)).is_none());
    }

    #[cfg(test)]
    #[test]
    fn quiet_current_user_updater_is_explicit_and_has_no_custom_arguments() {
        use serde_json::json;
        for channel in [DKDS, DKTS] {
            let mut raw = json!({
                "pubkey":"fixture-key","endpoints":[channel.index],"requireSignedVersion":true,
                "windows":{"installMode":"quiet"}
            });
            let parsed=validate_config(channel.identity,Some(&raw)).expect("reviewed quiet config");
            let windows=parsed.windows.expect("explicit mode");
            // Actual pinned tauri-plugin-updater API, not a duplicate switch table.
            assert_eq!(windows.install_mode.nsis_args(), &["/S"]);
            assert!(windows.installer_args.is_empty());
            for mode in ["passive","basicUi"] {
                raw["windows"]["installMode"]=json!(mode);
                assert!(validate_config(channel.identity,Some(&raw)).is_none());
            }
            raw["windows"]=json!({"installMode":"quiet","installerArgs":["/NCRC"]});
            assert!(validate_config(channel.identity,Some(&raw)).is_none());
            raw.as_object_mut().unwrap().remove("windows");
            assert!(validate_config(channel.identity,Some(&raw)).is_none());
        }
    }

    // Only this native state may hold verified bytes; no path or bytes leave IPC.
    struct Verified {
        update: Update,
        // Kept for the separate project-close and installation stage.
        bytes: Vec<u8>,
    }
    pub struct DownloadStage {
        slot: Mutex<EpochSlot<Verified>>,
        changed: watch::Sender<u64>,
        installing: AtomicBool,
        last_error: Mutex<Option<String>>,
    }
    impl Default for DownloadStage {
        fn default() -> Self {
            let (changed, _) = watch::channel(0);
            Self {
                slot: Mutex::new(EpochSlot::default()),
                changed,
                installing: AtomicBool::new(false),
                last_error: Mutex::new(None),
            }
        }
    }
    impl DownloadStage {
        pub fn invalidate(&self) {
            if let Ok(mut slot) = self.slot.lock() {
                self.changed.send_replace(slot.invalidate());
            }
            self.clear_error();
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
        fn clear_error(&self) {
            if let Ok(mut error) = self.last_error.lock() {
                *error = None;
            }
        }
        fn set_error(&self, error: String) {
            if let Ok(mut value) = self.last_error.lock() {
                *value = Some(error);
            }
        }
        fn error(&self) -> Option<String> {
            self.last_error.lock().ok()?.clone()
        }
        fn ticket(&self, expected: u64) -> Option<(u64, String)> {
            let slot = self.slot.lock().ok()?;
            if slot.generation()? != expected {
                return None;
            }
            Some((expected, slot.value()?.update.version.clone()))
        }
        fn take(&self, generation: u64, version: &str) -> Result<Verified, String> {
            let mut slot = self
                .slot
                .lock()
                .map_err(|_| "更新状态不可用。".to_owned())?;
            if slot.generation() != Some(generation)
                || slot.value().is_none_or(|v| v.update.version != version)
            {
                return Err("已验签的更新包已失效，请重新下载。".into());
            }
            slot.take(generation).ok_or("更新包已失效。".into())
        }
        fn begin(&self, expected: u64) -> Result<(u64, watch::Receiver<u64>), ()> {
            if self.installing.load(Ordering::Acquire) {
                return Err(());
            }
            self.clear_error();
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
            slot.finish(generation, Verified { update, bytes })?;
            Ok(version)
        }
    }

    async fn lookup(app: &AppHandle) -> Result<Option<Update>, ()> {
        let channel = channel_for(&app.config().identifier).ok_or(())?;
        let rejected = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let invalid = rejected.clone();
        let updater = app
            .updater_builder()
            .target("windows-x86_64")
            // Upstream default cleanup hides the app before ShellExecute and
            // assumes immediate exit. Preserve a usable window on launch error;
            // native idle guards below quiesce all active device/work requests.
            .on_before_exit(|| {})
            .version_comparator(move |current, release| {
                let valid = asset_url(channel, &release.version).is_some_and(|expected| {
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
        let response = client.get(channel.index).send().await.map_err(|_| ())?;
        if response.url().as_str() != channel.index {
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

    async fn fetch_verified(channel: Channel, update: &Update) -> Result<Vec<u8>, ()> {
        let version = semver::Version::parse(&update.version).map_err(|_| ())?;
        let expected = asset_url(channel, &version).ok_or(())?;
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
        if app
            .state::<crate::close_ipc::PendingWindowClose>()
            .pending()
        {
            return Err(());
        }
        let stage = app.try_state::<DownloadStage>().ok_or(())?;
        let (generation, mut changed) = stage.begin(expected)?;
        let acquire = async {
            let Some(update) = lookup(app).await? else {
                return Ok(None);
            };
            let channel = channel_for(&app.config().identifier).ok_or(())?;
            let bytes = fetch_verified(channel, &update).await?;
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
    pub fn staged_status(app: &AppHandle) -> Status {
        let current = app.package_info().version.to_string();
        let Some(stage) = app.try_state::<DownloadStage>() else {
            return Status::new(true, "idle", current);
        };
        if stage.installing.load(Ordering::Acquire)
            || app
                .state::<crate::close_ipc::PendingWindowClose>()
                .pending_install()
        {
            return Status::new(true, "installing", stage.status().unwrap_or(current));
        }
        if let Some(next) = stage.status() {
            return Status {
                enabled: true,
                status: "verified",
                version: next,
                error: stage.error(),
            };
        }
        if let Some(error) = stage.error() {
            return Status {
                enabled: true,
                status: "error",
                version: current,
                error: Some(error),
            };
        }
        Status::new(true, "idle", current)
    }

    pub async fn request_install(
        app: &AppHandle,
        window: &WebviewWindow,
        expected: u64,
    ) -> Result<Status, String> {
        // Do not forward dev/test/CLI flags into a restarting installer.
        if std::env::args_os().count() != 1 {
            return Err("请正常启动软件后安装更新。".into());
        }
        let _network = CHECK
            .try_lock()
            .map_err(|_| "正在检查或下载更新。".to_owned())?;
        let stage = app.state::<DownloadStage>();
        if stage.installing.load(Ordering::Acquire) {
            return Err("更新正在安装。".into());
        }
        let (generation, version) = stage.ticket(expected).ok_or("请先下载并校验更新。")?;
        stage.clear_error();
        // A host-owned confirmation binds the exact verified release to a human
        // install decision. Main-world plugin scripts cannot silently restart
        // the app merely by invoking the narrow IPC.
        let prompt = crate::confirm::Prompt::new("安装更新", format!("安装 v{version} 并重启？"), "安装");
        if !crate::confirm::ask(window, prompt).await? {
            return Ok(Status::new(true, "verified", version));
        }
        crate::local_main(window)?;
        if stage.ticket(expected) != Some((generation, version.clone())) {
            return Err("更新包或窗口已变更，请重新检查。".into());
        }
        crate::close_ipc::request_renderer(
            window,
            crate::close_guard::CloseIntent::Install {
                generation,
                version: version.clone(),
            },
        )?;
        Ok(Status::new(true, "installing", version))
    }

    pub fn install_approved(window: &WebviewWindow, generation: u64, version: &str) {
        let app = window.app_handle();
        let stage = app.state::<DownloadStage>();
        if stage.installing.swap(true, Ordering::AcqRel) {
            return;
        }
        let result =
            (|| -> Result<(), String> {
                crate::local_main(window)?;
                if config(app).is_none() || std::env::args_os().count() != 1 {
                    return Err("更新配置或启动参数已失效。".into());
                }
                let _network = CHECK
                    .try_lock()
                    .map_err(|_| "正在检查或下载更新。".to_owned())?;
                // Hold the preexisting native state locks/permits until ShellExecute
                // returns or the updater process exits. No shutdown of a live SMU,
                // AI operation, pending MCP command, recording or project save.
                app.state::<crate::activity_windows::ActivityWindows>()
                    .with_update_idle(|| {
                        app.state::<crate::plugin_install::InstalledPlugins>().with_update_idle(|| {
                        app.state::<crate::tcp_runtime::TcpRuntime>().with_update_idle(|| {
            app.state::<crate::agent_transport::AgentTransport>().with_update_idle(|| {
            app.state::<crate::mcp_host::McpHost>().with_update_idle(|| {
            app.state::<crate::lan_web_ipc::LanWeb>().with_update_idle(|| {
            app.state::<crate::project::Projects>().with_update_idle(|| {
            app.state::<crate::screenshot_ipc::CaptureState>().with_update_idle(|| {
            app.state::<crate::plugin_authoring_ipc::AuthoringHost>().with_update_idle(|| {
                let verified=stage.take(generation,version)?;
                // Only Tauri's verified immutable NSIS artifact, no arbitrary
                // executable path or command line. On success Update::install
                // launches/restarts and exits. If launcher fails, leave the
                // renderer and all project state intact and request re-download.
                verified.update.restart_after_install(true).install(&verified.bytes)
                    .map_err(|_|"更新安装程序未能启动，请重新下载后重试。".into())
            })})})})})})})})
                    })
            })();
        stage.installing.store(false, Ordering::Release);
        if let Err(error) = result {
            stage.set_error(error);
        }
    }
}

#[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
pub use signed::{install_approved, DownloadStage};

#[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
pub(crate) fn ui_hot_key(app: &tauri::AppHandle) -> Option<String> {
    #[cfg(feature="paired-run-product-branded-proof")]
    if crate::lan_project_native::paired_run_branded_fixture_selected(){
        // A disposable public key only; never an updater config or production
        // endpoint. The actual native package selector verifies signatures.
        if app.config().identifier!="studio.dk.test.tauripreview"{return None}
        let root=crate::lan_project_native::paired_run_branded_fixture_root(app)?;
        let path=root.join("fixture-product.pub");
        let meta=std::fs::symlink_metadata(&path).ok()?;
        use std::os::windows::fs::MetadataExt;
        if !meta.is_file()||meta.file_attributes()&0x400!=0||meta.len()>2048||meta.len()==0{return None}
        let key=std::fs::read_to_string(path).ok()?.trim().to_owned();
        if key.is_empty()||key.len()>2048{return None}
        return Some(key)
    }
    signed::config(app).map(|config| config.pubkey)
}

#[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
pub(crate) fn host_document_generation(app: &tauri::AppHandle) -> Option<u64> {
    signed::document_generation(app)
}

// Missing or invalid configuration must not initialize the Tauri plugin:
// its config deserializer otherwise fails before the unsigned app can start.
#[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
pub fn register_if_configured(app: &tauri::AppHandle) -> tauri::Result<()> {
    if signed::config(app).is_some() {
        app.plugin(tauri_plugin_updater::Builder::new().build())?;
        crate::startup_trace::mark_preview_updater(&app.package_info().version);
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
            return Ok(signed::staged_status(&app));
        }
        return Ok(match signed::check(&app).await {
            Ok(Some(next)) => Status::new(true, "announced", next),
            Ok(None) => Status::new(true, "current", version),
            Err(()) => Status {
                enabled: true,
                status: "error",
                version,
                error: Some("更新索引不可用或无效。".into()),
            },
        });
    }
    // Keep both the normal unsigned preview and DKTS independent. No network request.
    let _ = (check, DKDS, DKTS);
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
                error: Some("下载或签名校验失败。".into()),
            },
        });
    }
    Ok(Status::new(false, "unsupported", version))
}

/// Reserve one native install intent; the close guard remains the only authority
/// for actual launch, and consumes the exact verified package once.
#[tauri::command]
pub async fn preview_update_request_install(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Status, String> {
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    let expected = signed::document_generation(&app);
    crate::local_main(&window)?;
    let version = app.package_info().version.to_string();
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    if signed::config(&app).is_some() {
        return signed::request_install(&app, &window, expected.ok_or("没有可用的主窗口。")?).await;
    }
    Ok(Status::new(false, "unsupported", version))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_release_path_no_stable_or_other_product() {
        assert_eq!(asset_url(DKDS,&semver::Version::parse("0.1.23").unwrap()).unwrap(),
            "https://github.com/davidkane0526/DK-Data-Studio/releases/download/dkds-tauri-preview-v0.1.23/DK-Data-Studio-Tauri-Preview-Setup-0.1.23-x64.exe");
        assert_eq!(asset_url(DKTS,&semver::Version::parse("0.1.23").unwrap()).unwrap(),
            "https://github.com/davidkane0526/DK-Test-Studio/releases/download/dkts-tauri-preview-v0.1.23/DK-Test-Studio-Tauri-Preview-Setup-0.1.23-x64.exe");
        assert!(channel_for("com.dk.datastudio").is_none());
        assert!(channel_for("studio.dk.test").is_none());
        assert_ne!(DKDS.index, DKTS.index);
        for v in ["0.1.2-beta", "0.1.2+test", "1000000000.1.2"] {
            assert!(asset_url(DKDS, &semver::Version::parse(v).unwrap()).is_none());
        }
    }
}
