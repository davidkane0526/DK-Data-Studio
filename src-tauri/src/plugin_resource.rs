// Host-owned background resource installer. No shell IPC, arbitrary plugin
// command/path/URL, project access, or vendor script supplied by a package.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{AppHandle, Manager, State, WebviewWindow};

const POLICY: &str = include_str!("../../sdk/plugin-resource-recipes.json");
const SCRIPT: &str = include_str!("../../sdk/plugin-resource-kult.ps1");
const BUNDLED_IDS: &str = include_str!(concat!(env!("OUT_DIR"), "/tauri-builtin-plugin-ids.txt"));
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Recipe {
    id: String,
    plugin_id: String,
    revision: String,
    platform: String,
    asset: String,
    bytes: usize,
    sha256: String,
    url: String,
    libraries: Value,
    files: Vec<FileSpec>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct FileSpec {
    name: String,
    bytes: usize,
    sha256: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Policy {
    schema: u32,
    recipes: Vec<Recipe>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceStatus {
    id: String,
    plugin_id: String,
    revision: String,
    state: String,
    detail: String,
}
#[derive(Default)]
pub struct ResourceRuntime {
    busy: AtomicBool,
    status: Mutex<Vec<ResourceStatus>>,
    complete: AtomicBool,
}
impl ResourceRuntime {
    fn set(&self, r: &Recipe, state: &str, detail: &str) {
        if let Ok(mut rows) = self.status.lock() {
            *rows = vec![ResourceStatus {
                id: r.id.clone(),
                plugin_id: r.plugin_id.clone(),
                revision: r.revision.clone(),
                state: state.into(),
                detail: detail.into(),
            }]
        }
    }
    fn status(&self) -> Vec<ResourceStatus> {
        self.status.lock().map(|s| s.clone()).unwrap_or_default()
    }
}
fn recipe() -> Result<Recipe, String> {
    let p: Policy = serde_json::from_str(POLICY).map_err(|_| "Invalid host resource policy.")?;
    if p.schema != 1 || p.recipes.len() != 1 {
        return Err("Invalid host resource recipe count.".into());
    }
    let r = p.recipes.into_iter().next().unwrap();
    if r.id != "keithley-4200-kult-v1"
        || r.plugin_id != "com.dkts.keithley-4200"
        || r.platform != "win32"
        || r.asset != "resources/kult-v1.json"
        || r.url
            != "https://davidkane0526.github.io/DK-Test-Studio/kult/DKTS-KULT-resources-v1.json"
        || r.bytes > 128 * 1024
    {
        return Err("Invalid host resource recipe identity.".into());
    }
    Ok(r)
}
fn hash(raw: &[u8]) -> String {
    format!("{:x}", Sha256::digest(raw))
}
fn verify(raw: &[u8], r: &Recipe) -> Result<(), String> {
    if raw.len() != r.bytes || hash(raw) != r.sha256 {
        return Err("Plugin resource digest mismatch.".into());
    }
    let v: Value = serde_json::from_slice(raw).map_err(|_| "Invalid resource JSON.")?;
    let obj = v.as_object().ok_or("Invalid resource object.")?;
    if obj.len() != 6
        || v["schema"] != 1
        || v["pluginId"] != r.plugin_id
        || v["recipe"] != r.id
        || v["revision"] != r.revision
        || v["libraries"] != r.libraries
    {
        return Err("Plugin resource identity mismatch.".into());
    }
    let files = v["files"].as_array().ok_or("Missing resource files.")?;
    if files.len() != r.files.len() {
        return Err("Resource file count mismatch.".into());
    }
    for (file, spec) in files.iter().zip(&r.files) {
        let text = file["text"].as_str().ok_or("Invalid resource text.")?;
        if file.as_object().is_none_or(|f| f.len() != 4)
            || file["name"] != spec.name
            || file["sha256"] != spec.sha256
            || file["bytes"].as_u64() != Some(spec.bytes as u64)
            || text.len() != spec.bytes
            || hash(text.as_bytes()) != spec.sha256
        {
            return Err("Resource member mismatch.".into());
        }
    }
    Ok(())
}
async fn download(r: &Recipe) -> Result<Vec<u8>, String> {
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "Resource HTTP unavailable.")?;
    let mut response = http
        .get(&r.url)
        .send()
        .await
        .map_err(|_| "Resource download unavailable.")?;
    if response.status() != reqwest::StatusCode::OK
        || response
            .content_length()
            .is_some_and(|n| n > r.bytes as u64)
    {
        return Err("Resource download rejected.".into());
    }
    let mut raw = Vec::new();
    while let Some(part) = response
        .chunk()
        .await
        .map_err(|_| "Resource download failed.")?
    {
        if raw.len() + part.len() > r.bytes {
            return Err("Resource download exceeded pinned size.".into());
        }
        raw.extend_from_slice(&part)
    }
    verify(&raw, r)?;
    Ok(raw)
}
fn local_kult() -> bool {
    cfg!(windows)
        && Path::new(r"C:\S4200\sys\bin\Kult.exe").is_file()
        && Path::new(r"C:\S4200\kiuser\usrlib").is_dir()
}
fn bundled(app: &AppHandle, r: &Recipe) -> Option<Option<Vec<u8>>> {
    let resolver = app.asset_resolver();
    let manifest = resolver.get("src/plugins/dkts-4200a/plugin.json".to_owned())?;
    let value: Value = serde_json::from_slice(manifest.bytes()).ok()?;
    if value["id"] != r.plugin_id {
        return None;
    }
    Some(
        resolver
            .get(format!("src/plugins/dkts-4200a/{}", r.asset))
            .map(|asset| asset.bytes().to_vec()),
    )
}
#[derive(PartialEq, Eq)]
enum ResourceOrigin {
    Official(String),
    Legacy,
}
enum ActiveResource {
    Absent,
    Pending,
    Selected { origin: ResourceOrigin, embedded: Option<Vec<u8>> },
}
fn select_legacy(asset: Option<Option<Vec<u8>>>) -> ActiveResource {
    match asset {
        Some(embedded) => ActiveResource::Selected { origin: ResourceOrigin::Legacy, embedded },
        None => ActiveResource::Absent,
    }
}
fn still_selected(original: &ResourceOrigin, r: &Recipe, current: ActiveResource) -> Result<bool, String> {
    let ActiveResource::Selected { origin, embedded } = current else { return Ok(false); };
    if &origin != original { return Ok(false); }
    if let Some(bytes) = embedded { verify(&bytes, r)?; }
    Ok(true)
}
fn active(app: &AppHandle, r: &Recipe) -> Result<ActiveResource, String> {
    use crate::official_dkts_plugin::KultResource;
    match crate::official_dkts_plugin::active_kult_resource(app)? {
        KultResource::Pending => return Ok(ActiveResource::Pending),
        KultResource::Bundled => return Ok(select_legacy(bundled(app, r))),
        KultResource::Verified { revision, bytes } => return Ok(ActiveResource::Selected {
            origin: ResourceOrigin::Official(revision), embedded: bytes,
        }),
        KultResource::OtherHost => (),
    }

    let builtins = BUNDLED_IDS.lines().map(str::to_owned).collect();
    let dir = crate::plugin_stage_ipc::installed_dir(app)?;
    if let Some(resource) = app
        .state::<crate::plugin_install::InstalledPlugins>()
        .resource_asset(&dir, &builtins, &r.plugin_id, &r.asset)?
    {
        return Ok(select_legacy(Some(resource)));
    }
    Ok(select_legacy(bundled(app, r)))
}
fn stage(root: &Path, r: &Recipe, raw: &[u8]) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    verify(raw, r)?;
    std::fs::create_dir_all(root).map_err(|_| "Application resource directory unavailable.")?;
    crate::plugin_stage::ordinary_dir(root)?;
    let base = root.join("plugin-resources");
    if !base.exists() {
        std::fs::create_dir(&base).map_err(|_| "Resource storage unavailable.")?
    }
    crate::plugin_stage::ordinary_dir(&base)?;
    let dir = base.join(&r.id);
    if !dir.exists() {
        std::fs::create_dir(&dir).map_err(|_| "Resource storage unavailable.")?
    }
    crate::plugin_stage::ordinary_dir(&dir)?;
    let job = tempfile::Builder::new()
        .prefix("kult-")
        .tempdir_in(&dir)
        .map_err(|_| "Resource staging failed.")?
        .keep();
    let bundle = job.join("resource.json");
    let script = job.join("host-kult-installer.ps1");
    use std::io::Write;
    for (file, bytes) in [(&bundle, raw), (&script, SCRIPT.as_bytes())] {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(file)
            .and_then(|mut f| f.write_all(bytes))
            .map_err(|_| "Resource staging failed.")?
    }
    Ok((job, bundle, script))
}
#[cfg(windows)]
fn launch(job: &Path, bundle: &Path, script: &Path, r: &Recipe) -> Result<&'static str, String> {
    use std::{
        io::Read,
        os::windows::process::CommandExt,
        process::{Command, Stdio},
        time::Instant,
    };
    let root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or(PathBuf::from(r"C:\Windows"));
    if !root.is_absolute() {
        return Err("Windows system root unavailable.".into());
    }
    let exe = root.join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let log = job.join("installer-status.txt");
    let stdout = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&log)
        .map_err(|_| "Resource receipt unavailable.")?;
    let mut cmd = Command::new(exe);
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
    ])
    .arg(script)
    .arg("-Bundle")
    .arg(bundle)
    .arg("-ExpectedSha256")
    .arg(&r.sha256)
    .current_dir(job)
    .creation_flags(0x08000000)
    .stdin(Stdio::null())
    .stdout(Stdio::from(stdout))
    .stderr(Stdio::null())
    .env_clear();
    for k in [
        "SystemRoot",
        "WINDIR",
        "SystemDrive",
        "ComSpec",
        "PATHEXT",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramData",
    ] {
        if let Some(v) = std::env::var_os(k) {
            cmd.env(k, v);
        }
    }
    cmd.env("SystemRoot", &root);
    let mut child = cmd
        .spawn()
        .map_err(|_| "Could not launch the fixed resource installer.")?;
    let deadline = Instant::now() + Duration::from_secs(600);
    let done = loop {
        if let Some(s) = child
            .try_wait()
            .map_err(|_| "Resource installation wait failed.")?
        {
            break s;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            return Err("Resource installer timed out.".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    if !done.success() {
        return Err("KULT resource installation failed; inspect the local instrument host.".into());
    }
    let mut text = String::new();
    std::fs::File::open(log)
        .and_then(|f| f.take(8192).read_to_string(&mut text))
        .map_err(|_| "Resource receipt unavailable.")?;
    for line in text.lines().map(str::trim) {
        match line {
            "DKDS_RESOURCE_INSTALLED" | "DKDS_RESOURCE_PRESENT" => return Ok("installed"),
            "DKDS_RESOURCE_WAIT_IDLE" => return Ok("waiting-idle"),
            "DKDS_RESOURCE_NOT_LOCAL" => return Ok("not-local"),
            _ => (),
        }
    }
    Err("Missing resource installation receipt.".into())
}
#[cfg(not(windows))]
fn launch(_: &Path, _: &Path, _: &Path, _: &Recipe) -> Result<&'static str, String> {
    Err("Resource installer is Windows-only.".into())
}

pub fn start(app: AppHandle) {
    // Real packaged hosts only. Tests don't launch or probe a physical instrument.
    if !cfg!(windows) || cfg!(any(feature = "top-ci", feature = "dkts-shadow-ci")) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let Ok(r) = recipe() else { return };
        loop {
            let state = app.state::<ResourceRuntime>();
            if !state.complete.load(Ordering::Acquire) && !state.busy.swap(true, Ordering::AcqRel) {
                let mut launched = false;
                let result = async {
                    let (origin, embedded) = match active(&app, &r)? {
                        ActiveResource::Selected { origin, embedded } => (origin, embedded),
                        ActiveResource::Pending => return Ok("waiting-plugin"),
                        ActiveResource::Absent => {
                            state.set(&r, "not-installed", "");
                            return Ok("not-installed");
                        }
                    };
                    if !local_kult() {
                        state.set(
                            &r,
                            "not-local",
                            "KULT must be installed on the instrument Windows host.",
                        );
                        return Ok("not-local");
                    }
                    let bytes = if let Some(raw) = embedded {
                        verify(&raw, &r)?;
                        raw
                    } else {
                        state.set(&r, "downloading", "");
                        download(&r).await?
                    };
                    // Re-read the active plugin after download to avoid a stale/uninstalled package.
                    if !still_selected(&origin, &r, active(&app, &r)?)? {
                        return Ok("waiting-plugin");
                    }
                    let root = app
                        .path()
                        .app_local_data_dir()
                        .map_err(|_| "Application resource directory unavailable.")?;
                    let recipe = r.clone();
                    let read_app = app.clone();
                    let (attempted, result) = tauri::async_runtime::spawn_blocking(move || {
                        let prepare = || -> Result<Option<_>, String> {
                            if !still_selected(&origin, &recipe, active(&read_app, &recipe)?)? {
                                return Ok(None);
                            }
                            let paths = stage(&root, &recipe, &bytes)?;
                            Ok(still_selected(&origin, &recipe, active(&read_app, &recipe)?)?.then_some(paths))
                        };
                        match prepare() {
                            Ok(Some((job, bundle, script))) => {
                                read_app.state::<ResourceRuntime>().set(&recipe, "installing", "");
                                (true, launch(&job, &bundle, &script, &recipe))
                            }
                            Ok(None) => (false, Ok("waiting-plugin")),
                            Err(error) => (false, Err(error)),
                        }
                    })
                    .await
                    .map_err(|_| "Resource worker failed.")?;
                    launched = attempted;
                    result
                }
                .await;
                match result {
                    Ok(status) => {
                        if !matches!(status, "not-local" | "not-installed") {
                            state.set(&r, status, "");
                        }
                        if status == "installed" {
                            state.complete.store(true, Ordering::Release)
                        }
                    }
                    Err(error) => {
                        state.set(&r, if launched { "failed" } else { "unavailable" }, &error);
                        if launched {
                            state.complete.store(true, Ordering::Release);
                        }
                    }
                }
                state.busy.store(false, Ordering::Release);
            }
            tokio::time::sleep(Duration::from_secs(60)).await;
        }
    });
}
#[tauri::command]
pub fn plugin_resource_status(
    window: WebviewWindow,
    state: State<'_, ResourceRuntime>,
) -> Result<Vec<ResourceStatus>, String> {
    crate::local_main(&window)?;
    Ok(state.status())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recipe_is_fixed_and_rejects_tampered_bundle() {
        let r = recipe().unwrap();
        assert_eq!(r.plugin_id, "com.dkts.keithley-4200");
        assert!(verify(b"tampered", &r).is_err());
    }
    #[test]
    fn synthetic_exact_resource_rejects_member_path_and_missing_data() {
        let mut r = recipe().unwrap();
        let text = "source";
        let h = hash(text.as_bytes());
        r.files = vec![FileSpec {
            name: "Example.c".into(),
            bytes: text.len(),
            sha256: h.clone(),
        }];
        let mut v = serde_json::json!({"schema":1,"pluginId":r.plugin_id,"recipe":r.id,"revision":r.revision,"libraries":r.libraries,"files":[{"name":"Example.c","bytes":text.len(),"sha256":h,"text":text}]});
        let raw = serde_json::to_vec(&v).unwrap();
        r.bytes = raw.len();
        r.sha256 = hash(&raw);
        verify(&raw, &r).unwrap();
        v["files"][0]["name"] = serde_json::json!("../escape.c");
        let raw = serde_json::to_vec(&v).unwrap();
        r.bytes = raw.len();
        r.sha256 = hash(&raw);
        assert!(verify(&raw, &r).is_err());
    }
    #[cfg(windows)]
    #[test]
    fn native_hosted_windows_fixed_resource_launcher() {
        if std::env::var("DKDS_RESOURCE_WINDOWS_PROOF").as_deref() != Ok("1") {
            return;
        }
        assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
        assert_eq!(
            std::env::var("RUNNER_ENVIRONMENT").as_deref(),
            Ok("github-hosted")
        );
        assert!(!local_kult());
        let r = recipe().unwrap();
        let raw = std::fs::read(std::env::var_os("DKDS_KULT_RESOURCE_FIXTURE").unwrap()).unwrap();
        let root = tempfile::tempdir().unwrap();
        let (job, bundle, script) = stage(root.path(), &r, &raw).unwrap();
        assert_eq!(launch(&job, &bundle, &script, &r).unwrap(), "not-local");
    }
}


#[cfg(test)]
mod active_resource_tests {
    use super::*;
    #[test]
    fn active_selection_rejects_pending_and_replaced_revisions_and_invalid_embedded_bytes() {
        let recipe = recipe().unwrap();
        let pinned = ResourceOrigin::Official("first".into());
        assert!(!still_selected(&pinned, &recipe, ActiveResource::Pending).unwrap());
        assert!(!still_selected(&pinned, &recipe, select_legacy(Some(None))).unwrap());
        assert!(!still_selected(&pinned, &recipe, ActiveResource::Selected {
            origin: ResourceOrigin::Official("second".into()), embedded: None,
        }).unwrap());
        assert!(still_selected(&pinned, &recipe, ActiveResource::Selected {
            origin: ResourceOrigin::Official("first".into()), embedded: None,
        }).unwrap()); // Same missing asset may use the existing pinned download.
        assert!(still_selected(&pinned, &recipe, ActiveResource::Selected {
            origin: ResourceOrigin::Official("first".into()), embedded: Some(vec![1]),
        }).is_err()); // Present invalid asset must not fall back.
    }
}
