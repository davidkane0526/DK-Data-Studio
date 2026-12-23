//! Native service draft. App wiring must pass signed staged config, never IPC values.
use super::{verify, Installed, Verified, DKDS, DKTS, LIMIT};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::Duration,
};

const CACHE_LIMIT: usize = LIMIT.div_ceil(3) * 4 + 8192;

/// Copy the signed, staged application configuration once at startup.
pub struct OwnedInstalled {
    pub identity: String,
    pub key_b64: String,
    pub app: String,
    pub core: String,
    pub build: u64,
    pub active_build: u64,
    pub bundled_icons: Vec<String>,
}
impl OwnedInstalled {
    fn view<'a>(&'a self, icons: &'a [&'a str]) -> Installed<'a> {
        Installed {
            identity: &self.identity,
            key_b64: &self.key_b64,
            app: &self.app,
            core: &self.core,
            build: self.build,
            active_build: self.active_build,
            bundled_icons: icons,
        }
    }
    fn icon_view(&self) -> Vec<&str> {
        self.bundled_icons.iter().map(String::as_str).collect()
    }
}
pub struct Service {
    installed: OwnedInstalled,
    cache: PathBuf,
    client: reqwest::Client,
    single_flight: tokio::sync::Mutex<()>,
    state: Mutex<State>,
}
struct State {
    active: Option<Verified>,
    status: &'static str,
    error: Option<&'static str>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    enabled: bool,
    status: &'static str,
    app_version: String,
    build_id: String,
    applied: bool,
    error: Option<&'static str>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Cache {
    bundle: String,
    signature: String,
}
impl Service {
    pub fn open(installed: OwnedInstalled, local_app_data: &Path) -> Result<Self, &'static str> {
        endpoint(&installed.identity, &installed.app)?;
        if installed.key_b64.is_empty()
            || semver::Version::parse(&installed.core)
                .map_or(true, |v| !v.pre.is_empty() || !v.build.is_empty())
        {
            return Err("UI patch signed configuration unavailable");
        }
        let root = local_app_data.join("verified-tauri-ui-v1");
        ensure_directory(&root)?;
        let client = reqwest::Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(25))
            .build()
            .map_err(|_| "UI patch HTTPS setup failed")?;
        let cache = root.join(&installed.app);
        let (active, error) = match latest_cache(&installed.view(&installed.icon_view()), &cache) {
            Ok(active) => (active, None),
            Err(e) => (None, Some(e)),
        };
        Ok(Self {
            installed,
            cache,
            client,
            single_flight: tokio::sync::Mutex::new(()),
            state: Mutex::new(State {
                active,
                status: if error.is_some() { "error" } else { "idle" },
                error,
            }),
        })
    }
    fn state(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
    pub fn css(&self) -> String {
        self.state()
            .active
            .as_ref()
            .map(|v| v.css.clone())
            .unwrap_or_default()
    }
    pub fn status(&self) -> Status {
        let state = self.state();
        Status {
            enabled: true,
            status: state.status,
            app_version: self.installed.app.clone(),
            build_id: format!(
                "a{}",
                state
                    .active
                    .as_ref()
                    .map_or(self.installed.build, |v| v.build)
            ),
            applied: state.active.is_some(),
            error: state.error,
        }
    }
    pub async fn check(&self) -> Status {
        let Ok(_flight) = self.single_flight.try_lock() else {
            return self.status();
        };
        {
            let mut state = self.state();
            state.status = "checking";
            state.error = None;
        }
        match self.fetch_and_commit().await {
            Ok(Some(active)) => {
                let mut state = self.state();
                state.active = Some(active);
                state.status = "updated";
            }
            Ok(None) => {
                self.state().status = "current";
            }
            Err(error) => {
                let mut state = self.state();
                state.status = "error";
                state.error = Some(error);
            }
        }
        self.status()
    }
    async fn fetch_and_commit(&self) -> Result<Option<Verified>, &'static str> {
        let url = endpoint(&self.installed.identity, &self.installed.app)?;
        let Some(bundle) = get(&self.client, &url, LIMIT, true).await? else {
            return Ok(None);
        };
        let sig = get(&self.client, &format!("{url}.sig"), 4096, false)
            .await?
            .ok_or("missing UI signature")?;
        let signature = std::str::from_utf8(&sig)
            .map_err(|_| "invalid UI signature encoding")?
            .trim_ascii();
        let icons = self.installed.icon_view();
        let installed = self.installed.view(&icons);
        let verified = verify(&installed, &bundle, signature)?;
        let latest = self
            .state()
            .active
            .as_ref()
            .map_or(self.installed.active_build, |v| v.build);
        if verified.build < latest {
            return Err("UI patch rollback rejected");
        }
        if verified.build == latest {
            return Ok(None);
        }
        let active = commit_cache(
            &installed,
            &self.cache,
            &Cache {
                bundle: STANDARD.encode(bundle),
                signature: signature.to_owned(),
            },
        )?;
        Ok(Some(active))
    }
}

fn endpoint(identity: &str, app: &str) -> Result<String, &'static str> {
    let version = semver::Version::parse(app).map_err(|_| "invalid installed app version")?;
    if !version.pre.is_empty() || !version.build.is_empty() || app.len() > 32 {
        return Err("invalid installed app version");
    }
    let branch = match identity {
        DKDS => "DK-Data-Studio/refs/heads/feat/tauri-rust-desktop",
        DKTS => "DK-Test-Studio/refs/heads/feat/tauri-windows-shadow",
        _ => return Err("unrecognized native channel"),
    };
    Ok(format!("https://raw.githubusercontent.com/davidkane0526/{branch}/updates/tauri-preview/ui/{app}/bundle.json"))
}
async fn get(
    client: &reqwest::Client,
    url: &str,
    limit: usize,
    missing_current: bool,
) -> Result<Option<Vec<u8>>, &'static str> {
    let mut r = client
        .get(url)
        .send()
        .await
        .map_err(|_| "UI patch download failed")?;
    if missing_current && r.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if r.status() != reqwest::StatusCode::OK || r.content_length().is_some_and(|n| n > limit as u64)
    {
        return Err("unexpected UI patch response");
    }
    let mut data = Vec::new();
    while let Some(chunk) = r
        .chunk()
        .await
        .map_err(|_| "UI patch response interrupted")?
    {
        if chunk.len() > limit - data.len() {
            return Err("UI patch response exceeds limit");
        }
        data.extend_from_slice(&chunk);
    }
    if data.is_empty() {
        return Err("empty UI patch response");
    }
    Ok(Some(data))
}
fn link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const REPARSE_POINT: u32 = 0x400;
        if meta.file_attributes() & REPARSE_POINT != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}
fn ensure_directory(dir: &Path) -> Result<(), &'static str> {
    if !dir.is_absolute()
        || dir
            .components()
            .any(|p| matches!(p, std::path::Component::ParentDir))
    {
        return Err("untrusted UI cache directory");
    }
    for ancestor in dir.ancestors().collect::<Vec<_>>().into_iter().rev() {
        if ancestor.as_os_str().is_empty() {
            continue;
        }
        match fs::symlink_metadata(ancestor) {
            Ok(m) if m.is_dir() && !link(&m) => {}
            Ok(_) => return Err("UI cache directory redirects"),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if let Err(error) = fs::create_dir(ancestor) {
                    if error.kind() != std::io::ErrorKind::AlreadyExists {
                        return Err("failed to create UI cache directory");
                    }
                }
                let metadata =
                    fs::symlink_metadata(ancestor).map_err(|_| "UI cache directory unavailable")?;
                if !metadata.is_dir() || link(&metadata) {
                    return Err("UI cache directory redirects");
                }
            }
            Err(_) => return Err("UI cache directory unavailable"),
        }
    }
    Ok(())
}
fn load_cache(installed: &Installed<'_>, path: &Path) -> Result<Option<Verified>, &'static str> {
    ensure_directory(path.parent().ok_or("missing UI cache directory")?)?;
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_file() && !link(&m) && m.len() <= CACHE_LIMIT as u64 => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        _ => return Err("invalid UI cache path"),
    }
    let mut file = File::open(path)
        .map_err(|_| "UI cache unavailable")?
        .take((CACHE_LIMIT + 1) as u64);
    let mut data = Vec::new();
    file.read_to_end(&mut data)
        .map_err(|_| "UI cache read failed")?;
    if data.len() > CACHE_LIMIT {
        return Err("UI cache exceeds limit");
    }
    let cache: Cache = serde_json::from_slice(&data).map_err(|_| "invalid UI cache envelope")?;
    let bundle = STANDARD
        .decode(cache.bundle)
        .map_err(|_| "invalid UI cache bundle encoding")?;
    verify(installed, &bundle, &cache.signature).map(Some)
}
const MAX_CACHE_BUILDS: usize = 64;

fn latest_cache(
    installed: &Installed<'_>,
    directory: &Path,
) -> Result<Option<Verified>, &'static str> {
    ensure_directory(directory)?;
    let mut highest = None;
    for (index, entry) in fs::read_dir(directory)
        .map_err(|_| "UI cache listing unavailable")?
        .enumerate()
    {
        if index >= MAX_CACHE_BUILDS * 2 {
            return Err("UI cache directory entry limit");
        }
        let entry = entry.map_err(|_| "UI cache directory entry unavailable")?;
        let name = entry.file_name();
        let Some(build) = name
            .to_str()
            .and_then(|name| name.strip_prefix("build-"))
            .and_then(|name| name.strip_suffix(".json"))
            .and_then(|name| name.parse::<u64>().ok())
        else {
            continue;
        };
        if name != format!("build-{build}.json").as_str() || highest.map_or(false, |v| v >= build) {
            continue;
        }
        highest = Some(build);
    }
    let Some(build) = highest else {
        return Ok(None);
    };
    let verified = load_cache(installed, &directory.join(format!("build-{build}.json")))?
        .ok_or("UI cache changed during read")?;
    if verified.build != build {
        return Err("UI cache name and signed build differ");
    }
    Ok(Some(verified))
}

fn commit_cache(
    installed: &Installed<'_>,
    directory: &Path,
    cache: &Cache,
) -> Result<Verified, &'static str> {
    ensure_directory(directory)?;
    let candidate = verify(
        installed,
        &STANDARD
            .decode(&cache.bundle)
            .map_err(|_| "invalid UI cache bundle encoding")?,
        &cache.signature,
    )?;
    if let Some(current) = latest_cache(installed, directory)? {
        if current.build >= candidate.build {
            return Ok(current);
        }
    }
    let entries = fs::read_dir(directory)
        .map_err(|_| "UI cache listing unavailable")?
        .take(MAX_CACHE_BUILDS + 1)
        .count();
    if entries >= MAX_CACHE_BUILDS {
        return Err("UI cache version budget exhausted");
    }
    let mut temp =
        tempfile::NamedTempFile::new_in(directory).map_err(|_| "failed to stage UI cache")?;
    serde_json::to_writer(temp.as_file_mut(), cache).map_err(|_| "failed to encode UI cache")?;
    temp.flush()
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| "failed to flush UI cache")?;
    let dest = directory.join(format!("build-{}.json", candidate.build));
    if let Err(error) = temp.persist_noclobber(dest) {
        if error.error.kind() != std::io::ErrorKind::AlreadyExists {
            return Err("failed to create immutable UI cache envelope");
        }
    }
    // A competing process may have installed a newer signed build in the
    // interval above. Never replace it and return the highest observed build.
    latest_cache(installed, directory)?.ok_or("UI cache commit unavailable")
}

#[cfg(test)]
mod tests {
    use super::*;
    fn installed() -> Installed<'static> {
        Installed {
            identity: DKTS,
            key_b64: "bad",
            app: "0.3.126",
            core: "3.72.83",
            build: 0,
            active_build: 0,
            bundled_icons: &[],
        }
    }
    #[test]
    fn endpoint_has_no_caller_controlled_host_and_separates_products() {
        let a = endpoint(DKDS, "3.72.83").unwrap();
        let b = endpoint(DKTS, "0.3.126").unwrap();
        assert!(a.contains("DK-Data-Studio/refs/heads/feat/tauri-rust-desktop/"));
        assert!(b.ends_with("/updates/tauri-preview/ui/0.3.126/bundle.json"));
        for bad in ["0.3.126+foo", "0.3.126-rc", "https://example.com", "../"] {
            assert!(endpoint(DKTS, bad).is_err());
        }
        assert!(endpoint("studio.dk.test", "0.3.126").is_err());
    }
    #[test]
    fn invalid_cache_is_never_returned_or_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        // canonicalize to avoid /var -> /private/var on macOS.
        let dir = dir.path().canonicalize().unwrap();
        let path = dir.join("0.3.126.json");
        assert!(load_cache(&installed(), &path).unwrap().is_none());
        fs::write(&path, b"unrelated file").unwrap();
        let staged = Cache {
            bundle: "e30=".into(),
            signature: "invalid".into(),
        };
        assert!(commit_cache(&installed(), &dir, &staged).is_err());
        assert_eq!(fs::read(path).unwrap(), b"unrelated file");
    }
    #[test]
    fn signed_successive_builds_are_immutable_across_instances() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().canonicalize().unwrap();
        let mut install = installed();
        install.key_b64 = include_str!("ui-hot-fixtures/pubkey");
        let a: Cache = serde_json::from_str(include_str!("ui-hot-fixtures/602.json")).unwrap();
        let b: Cache = serde_json::from_str(include_str!("ui-hot-fixtures/603.json")).unwrap();
        assert_eq!(commit_cache(&install, &dir, &a).unwrap().build, 602);
        let old = fs::read(dir.join("build-602.json")).unwrap();
        assert_eq!(commit_cache(&install, &dir, &b).unwrap().build, 603);
        assert_eq!(commit_cache(&install, &dir, &a).unwrap().build, 603);
        assert_eq!(latest_cache(&install, &dir).unwrap().unwrap().build, 603);
        assert_eq!(fs::read(dir.join("build-602.json")).unwrap(), old);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        fs::rename(dir.join("build-603.json"), dir.join("build-604.json")).unwrap();
        assert!(latest_cache(&install, &dir).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn symlink_paths_and_files_fail_closed() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path().canonicalize().unwrap();
        let target = dir.join("target");
        fs::create_dir(&target).unwrap();
        let link = dir.join("folder");
        symlink(&target, &link).unwrap();
        assert!(ensure_directory(&link).is_err());
        let external = target.join("data");
        fs::write(&external, b"untouched").unwrap();
        let cache = dir.join("cache.json");
        symlink(&external, &cache).unwrap();
        assert!(load_cache(&installed(), &cache).is_err());
        assert_eq!(fs::read(external).unwrap(), b"untouched");
    }
}
