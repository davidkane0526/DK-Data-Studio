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
const SCRIPT_V2: &str = include_str!("../../sdk/plugin-resource-kult-range-v2.ps1");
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
struct ResourceProgress {
    status: Vec<ResourceStatus>,
    complete: std::collections::BTreeSet<String>,
}
#[derive(Default)]
pub struct ResourceRuntime {
    busy: AtomicBool,
    progress: Mutex<ResourceProgress>,
    wake: tokio::sync::Notify,
}
impl ResourceRuntime {
    fn set(&self, r: &Recipe, state: &str, detail: &str) {
        if let Ok(mut progress) = self.progress.lock() {
            let row = ResourceStatus { id:r.id.clone(), plugin_id:r.plugin_id.clone(), revision:r.revision.clone(), state:state.into(), detail:detail.into() };
            if let Some(current) = progress.status.iter_mut().find(|current| current.id == r.id) { *current=row; }
            else { progress.status.push(row); }
        }
    }
    fn forget(&self, r: &Recipe) {
        if let Ok(mut progress) = self.progress.lock() {
            progress.status.retain(|row| row.id != r.id); progress.complete.remove(&r.id);
        }
    }
    fn completed(&self, r: &Recipe) -> bool { self.progress.lock().map(|p| p.complete.contains(&r.id)).unwrap_or(true) }
    fn complete(&self, r: &Recipe) { if let Ok(mut p)=self.progress.lock(){p.complete.insert(r.id.clone());} }
    fn has_status(&self, r: &Recipe)->bool { self.progress.lock().map(|p|p.status.iter().any(|row|row.id==r.id)).unwrap_or(true) }
    fn request_retry(&self, recipes: &[Recipe], plugin_id: &str, local: bool) -> bool {
        if !local || !recipes.iter().any(|r|r.plugin_id==plugin_id) ||
            self.busy.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).is_err() { return false; }
        let accepted = if let Ok(mut p) = self.progress.lock() {
            let ids: Vec<String> = p.status.iter_mut().filter_map(|row| {
                if row.plugin_id != plugin_id || !recipes.iter().any(|r|r.id==row.id&&r.plugin_id==plugin_id) || !matches!(row.state.as_str(), "failed" | "unavailable") { return None; }
                row.state="retrying".into();row.detail.clear();Some(row.id.clone())
            }).collect();
            for id in &ids { p.complete.remove(id); }
            !ids.is_empty()
        } else { false };
        self.busy.store(false, Ordering::Release);
        if accepted { self.wake.notify_one(); }
        accepted
    }
    fn status(&self) -> Vec<ResourceStatus> {
        self.progress.lock().map(|p| p.status.clone()).unwrap_or_default()
    }
}
impl Recipe {
    fn embedded_only(&self) -> bool { self.id=="keithley-4200-kult-v2" }
    fn script(&self) -> &'static str { if self.embedded_only(){SCRIPT_V2}else{SCRIPT} }
}
fn recipes() -> Result<Vec<Recipe>, String> {
    let p: Policy = serde_json::from_str(POLICY).map_err(|_| "Invalid host resource policy.")?;
    if p.schema != 1 || p.recipes.is_empty() || p.recipes.len()>2 {
        return Err("Invalid host resource recipe count.".into());
    }
    let mut ids=std::collections::BTreeSet::new();
    for r in &p.recipes {
        let fixed=match r.id.as_str(){
            "keithley-4200-kult-v1"=>r.asset=="resources/kult-v1.json"&&r.url=="https://davidkane0526.github.io/DK-Test-Studio/kult/DKTS-KULT-resources-v1.json",
            "keithley-4200-kult-v2"=>r.asset=="resources/kult-v2.json"&&r.url=="https://davidkane0526.github.io/DK-Test-Studio/kult/DKTS-KULT-resources-v2.json"&&r.revision=="2026.12.28-v2"&&r.files.len()==1&&r.files[0].name=="Smutimed.c"&&r.libraries==serde_json::json!([{"name":"DKTSsmuRangeV2","modules":["Smutimed"]}]),
            _=>false,
        };
        if !fixed||r.plugin_id!="com.dkts.keithley-4200"||r.platform!="win32"||r.bytes>128*1024||!ids.insert(r.id.clone()) { return Err("Invalid host resource recipe identity.".into()); }
    }
    if !ids.contains("keithley-4200-kult-v1"){return Err("Legacy host resource recipe missing.".into());}
    Ok(p.recipes)
}
#[cfg(test)]
fn recipe() -> Result<Recipe,String>{recipes()?.into_iter().find(|r|!r.embedded_only()).ok_or("No legacy resource recipe".into())}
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
#[derive(Default)]
struct VerifiedFallback {
    value: Option<(String, String, String, String, usize, String, Vec<u8>)>,
}
impl VerifiedFallback {
    async fn bytes<F, Fut>(&mut self, r: &Recipe, embedded: Option<Vec<u8>>, fetch: F) -> Result<Vec<u8>, String>
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = Result<Vec<u8>, String>>,
    {
        // Present embedded content remains authoritative, even if corrupt.
        if let Some(raw) = embedded {
            verify(&raw, r)?;
            return Ok(raw);
        }
        if r.embedded_only(){return Err("This resource requires an embedded pinned asset.".into());}
        if let Some((id, plugin_id, revision, digest, size, url, raw)) = &self.value {
            if id == &r.id && plugin_id == &r.plugin_id && revision == &r.revision &&
                digest == &r.sha256 && *size == r.bytes && url == &r.url {
                verify(raw, r)?;
                return Ok(raw.clone());
            }
        }
        // Never cache a failed or unverified download. No recipe-supplied
        // location, file or stage is stored here, just verified immutable bytes.
        self.value = None;
        let raw = fetch().await?;
        verify(&raw, r)?;
        self.value = Some((r.id.clone(), r.plugin_id.clone(), r.revision.clone(),
            r.sha256.clone(), r.bytes, r.url.clone(), raw.clone()));
        Ok(raw)
    }
    fn clear(&mut self) {
        self.value = None;
    }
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
fn active_package(app: &AppHandle, r: &Recipe) -> Result<ActiveResource, String> {
    use crate::official_dkts_plugin::KultResource;
    match crate::official_dkts_plugin::active_kult_resource(app, &r.asset)? {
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
fn selected_resource(r:&Recipe, active:ActiveResource)->ActiveResource {
    if r.embedded_only() && matches!(&active,ActiveResource::Selected{embedded:None,..}) { ActiveResource::Absent } else { active }
}
fn active(app:&AppHandle,r:&Recipe)->Result<ActiveResource,String>{Ok(selected_resource(r,active_package(app,r)?))}
// The manager may reopen before the background scan has seen the new hot
// selection. Project only the fixed actually-selected v2 asset as waiting;
// no renderer-selected path, no V2 URL fallback, and no new invoke permission.
fn refresh_optional(app:&AppHandle,state:&ResourceRuntime,recipes:&[Recipe]) {
    if !cfg!(windows)||cfg!(any(feature="top-ci",feature="dkts-shadow-ci")){return;}
    if state.busy.compare_exchange(false,true,Ordering::AcqRel,Ordering::Acquire).is_err(){return;}
    let mut wake=false;
    for r in recipes.iter().filter(|r|r.embedded_only()) {
        match active(app,r) {
            Ok(ActiveResource::Selected{embedded:Some(raw),..})=>{
                if let Err(error)=verify(&raw,r){
                    state.forget(r);state.set(r,"unavailable",&error);
                }else if !state.has_status(r){state.set(r,"waiting-plugin","");wake=true;}
            }
            Ok(ActiveResource::Absent)=>state.forget(r),
            _=>(),
        }
    }
    state.busy.store(false,Ordering::Release);
    if wake{state.wake.notify_one();}
}
// One private job per attempted launch; the installer may create a separate
// compiler work tree inside it. Never scan or delete earlier jobs or vendor
// directories. Only an uncertain child lifetime retains its own directory.
struct StagedResource {
    temp: Option<tempfile::TempDir>,
    identity: StageDirectoryIdentity,
    job: PathBuf,
    bundle: PathBuf,
    script: PathBuf,
}
impl StagedResource {
    fn retain(&mut self) {
        // The owned child may still be using these inputs. Deliberately leave
        // this one job untouched rather than cleaning the directory under it.
        if let Some(temp) = self.temp.take() { let _ = temp.keep(); }
    }
}
impl StagedResource {
    fn cleanup(&mut self) -> Result<(), String> {
        if self.temp.is_none() { return Ok(()); }
        // Refuse cleanup if any of the original staging directory components
        // were replaced by a link/reparse point. TempDir handles only this
        // newly created job and does not follow symlinks during removal.
        if self.identity.verify(&self.job).is_err() {
            self.retain();
            return Err("Resource staging directory changed; cleanup skipped.".into());
        }
        if let Some(temp) = self.temp.take() {
            temp.close().map_err(|_| "Resource staging cleanup failed; private job retained.")?;
        }
        Ok(())
    }
}
impl Drop for StagedResource {
    fn drop(&mut self) { let _ = self.cleanup(); }
}
fn finish_stage(mut staged: StagedResource, attempted: bool, result: Result<&'static str, String>) -> (bool, Result<&'static str, String>) {
    match staged.cleanup() {
        Ok(()) => (attempted, result),
        // Treat a failed private cleanup as terminal for the background worker;
        // repeatedly creating jobs when Windows refuses removal would leak disk.
        Err(error) => {
            let prior = match result { Ok(status) => status.to_owned(), Err(previous) => previous };
            (true, Err(format!("Resource outcome {prior}; {error}")))
        }
    }
}
fn ordinary_stage_dirs(job: &Path) -> Result<(), String> {
    let dirs: Vec<&Path> = job.ancestors().take(4).collect();
    if dirs.len() != 4 { return Err("Invalid resource staging path.".into()); }
    for dir in dirs.into_iter().rev() { crate::plugin_stage::ordinary_dir(dir)?; }
    Ok(())
}
// A path is not proof of ownership: an ordinary directory can be replaced
// without links (e.g. a restore). Keep the actual directory alive and compare
// the filesystem's identity before any use or removal of the job pathname.
struct StageDirectoryIdentity {
    held: std::fs::File,
    key: (u64, u64),
}
fn open_stage_directory(job: &Path) -> Result<std::fs::File, String> {
    ordinary_stage_dirs(job)?;
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{FILE_READ_ATTRIBUTES, FILE_FLAG_BACKUP_SEMANTICS,
            FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_SHARE_DELETE};
        // Keep the file ID alive, but share deletion so our own TempDir::close
        // is not blocked. This handle never grants access to child files.
        options.access_mode(FILE_READ_ATTRIBUTES)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE);
    }
    let file = options.open(job).map_err(|_| "Resource staging identity unavailable.")?;
    ordinary_stage_dirs(job)?;
    Ok(file)
}
fn stage_directory_key(file: &std::fs::File) -> Result<(u64, u64), String> {
    let metadata = file.metadata().map_err(|_| "Resource staging identity unavailable.")?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("Resource staging directory is not ordinary.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok((metadata.dev(), metadata.ino()))
    }
    #[cfg(windows)]
    {
        use std::os::windows::{fs::MetadataExt, io::AsRawHandle};
        use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle, FILE_ATTRIBUTE_REPARSE_POINT};
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err("Resource staging directory is not ordinary.".into());
        }
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        if unsafe { GetFileInformationByHandle(file.as_raw_handle().cast(), &mut info) } == 0 {
            return Err("Resource staging identity unavailable.".into());
        }
        let index = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
        if index == 0 { return Err("Resource staging identity unavailable.".into()); }
        Ok((u64::from(info.dwVolumeSerialNumber), index))
    }
    #[cfg(not(any(unix, windows)))]
    { Err("Resource staging identity unavailable.".into()) }
}
impl StageDirectoryIdentity {
    fn capture(job: &Path) -> Result<Self, String> {
        let held = open_stage_directory(job)?;
        let key = stage_directory_key(&held)?;
        let identity = Self { held, key };
        identity.verify(job)?;
        Ok(identity)
    }
    fn verify(&self, job: &Path) -> Result<(), String> {
        let current = open_stage_directory(job)?;
        if stage_directory_key(&self.held)? != self.key || stage_directory_key(&current)? != self.key {
            return Err("Resource staging directory ownership changed.".into());
        }
        Ok(())
    }
}
#[derive(Debug)]
enum StageFailure {
    Unavailable(String),
    Retained(String),
}
impl From<String> for StageFailure {
    fn from(message: String) -> Self { Self::Unavailable(message) }
}
impl From<&str> for StageFailure {
    fn from(message: &str) -> Self { Self::Unavailable(message.into()) }
}
impl StageFailure {
    fn outcome(self) -> (bool, Result<&'static str, String>) {
        match self {
            Self::Unavailable(error) => (false, Err(error)),
            // A job could not be reclaimed safely. Do not create another job
            // automatically merely because a normal pre-launch error retries.
            Self::Retained(error) => (true, Err(error)),
        }
    }
}
fn stage(root: &Path, r: &Recipe, raw: &[u8]) -> Result<StagedResource, StageFailure> {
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
    let temp = tempfile::Builder::new()
        .prefix("kult-")
        .tempdir_in(&dir)
        .map_err(|_| "Resource staging failed.")?;
    let job = temp.path().to_owned();
    let identity = match StageDirectoryIdentity::capture(&job) {
        Ok(identity) => identity,
        Err(error) => {
            // Never allow automatic deletion when ownership was not established.
            let _ = temp.keep();
            return Err(StageFailure::Retained(error));
        }
    };
    let mut staged = StagedResource {
        identity,
        bundle: job.join("resource.json"),
        script: job.join("host-kult-installer.ps1"),
        job,
        temp: Some(temp),
    };
    let write = || -> Result<(), String> {
        staged.identity.verify(&staged.job)?;
        use std::io::Write;
        for (file, bytes) in [(&staged.bundle, raw), (&staged.script, r.script().as_bytes())] {
            std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(file)
                .and_then(|mut f| f.write_all(bytes))
                .map_err(|_| "Resource staging failed.")?;
        }
        Ok(())
    };
    if let Err(error) = write() {
        return match staged.cleanup() {
            Ok(()) => Err(StageFailure::Unavailable(error)),
            Err(cleanup) => Err(StageFailure::Retained(format!("{error}; {cleanup}"))),
        };
    }
    Ok(staged)
}
fn ordinary_resource_file(metadata: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 { return false; }
    }
    metadata.is_file() && !metadata.file_type().is_symlink()
}
fn open_resource_file(path: &Path) -> Result<std::fs::File, String> {
    let before = std::fs::symlink_metadata(path).map_err(|_| "Resource staging file unavailable.")?;
    if !ordinary_resource_file(&before) { return Err("Resource staging file is not ordinary.".into()); }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Open the final component itself and forbid writes/deletion while the
        // host validates and the fixed installer reads these exact inputs.
        options.custom_flags(0x00200000).share_mode(0x00000001);
    }
    let file = options.open(path).map_err(|_| "Resource staging file unavailable.")?;
    if !ordinary_resource_file(&file.metadata().map_err(|_| "Resource staging file unavailable.")?) {
        return Err("Resource staging file is not ordinary.".into());
    }
    Ok(file)
}
fn read_exact_stage_file(file: &mut std::fs::File, size: usize) -> Result<Vec<u8>, String> {
    use std::io::Read;
    if file.metadata().map_err(|_| "Resource staging file unavailable.")?.len() != size as u64 {
        return Err("Resource staging file length changed.".into());
    }
    let mut raw = Vec::new();
    file.take(size as u64 + 1).read_to_end(&mut raw).map_err(|_| "Resource staging file unavailable.")?;
    if raw.len() != size { return Err("Resource staging file length changed.".into()); }
    Ok(raw)
}
fn trusted_stage_inputs(staged: &StagedResource, r: &Recipe) -> Result<[std::fs::File; 2], String> {
    staged.identity.verify(&staged.job)?;
    let mut bundle = open_resource_file(&staged.bundle)?;
    let mut script = open_resource_file(&staged.script)?;
    verify(&read_exact_stage_file(&mut bundle, r.bytes)?, r)?;
    if read_exact_stage_file(&mut script, r.script().len())? != r.script().as_bytes() {
        return Err("Resource installer script changed.".into());
    }
    staged.identity.verify(&staged.job)?;
    Ok([bundle, script])
}
#[cfg(windows)]
fn launch(staged: &mut StagedResource, r: &Recipe) -> Result<&'static str, String> {
    let _trusted_inputs = trusted_stage_inputs(staged, r)?;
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
    let log = staged.job.join("installer-status.txt");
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
    .arg(&staged.script)
    .arg("-Bundle")
    .arg(&staged.bundle)
    .arg("-ExpectedSha256")
    .arg(&r.sha256)
    .current_dir(&staged.job)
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
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) => (),
            Err(_) => {
                staged.retain();
                return Err("Resource installation wait failed.".into());
            }
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            staged.retain();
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
fn launch(_: &mut StagedResource, _: &Recipe) -> Result<&'static str, String> {
    Err("Resource installer is Windows-only.".into())
}

pub fn start(app: AppHandle) {
    // Real packaged hosts only. Tests don't launch or probe a physical instrument.
    if !cfg!(windows) || cfg!(any(feature = "top-ci", feature = "dkts-shadow-ci")) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let Ok(recipes) = recipes() else { return };
        let mut fallbacks = std::collections::BTreeMap::<String,VerifiedFallback>::new();
        loop {
            let state = app.state::<ResourceRuntime>();
            if !state.busy.swap(true, Ordering::AcqRel) {
              for r in &recipes {
                if state.completed(r) && !r.embedded_only(){continue;}
                let fallback=fallbacks.entry(r.id.clone()).or_default();
                let mut launched = false;
                let result = async {
                    let (origin, embedded) = match active(&app, &r)? {
                        ActiveResource::Selected { origin, embedded } => (origin, embedded),
                        ActiveResource::Pending => return Ok(if r.embedded_only()&&!state.has_status(r)||state.completed(r){"known-terminal"}else{"waiting-plugin"}),
                        ActiveResource::Absent => {
                            fallback.clear();
                            if r.embedded_only(){state.forget(r);}else{state.set(r,"not-installed", "");}
                            return Ok("not-installed");
                        }
                    };
                    if state.completed(r){
                        if let Some(raw)=embedded.as_ref(){if let Err(error)=verify(raw,r){state.forget(r);return Err(error);}}
                        return Ok("known-terminal");
                    }
                    if !local_kult() {
                        state.set(
                            &r,
                            "not-local",
                            "KULT must be installed on the instrument Windows host.",
                        );
                        return Ok("not-local");
                    }
                    if r.embedded_only() && embedded.is_none(){return Ok("not-installed");}
                    let bytes = fallback.bytes(&r, embedded, || async {
                        state.set(&r, "downloading", "");
                        download(&r).await
                    }).await?;
                    // Re-read the active plugin after download to avoid a stale/uninstalled package.
                    if !still_selected(&origin, &r, active(&app, &r)?)? {
                        return Ok("waiting-plugin");
                    }
                    let root = app
                        .path()
                        .app_local_data_dir()
                        .map_err(|_| "Application resource directory unavailable.")?;
                    let recipe = (*r).clone();
                    let read_app = app.clone();
                    let (attempted, result) = tauri::async_runtime::spawn_blocking(move || {
                        let prepare = || -> Result<Option<_>, StageFailure> {
                            if !still_selected(&origin, &recipe, active(&read_app, &recipe)?)? {
                                return Ok(None);
                            }
                            Ok(Some(stage(&root, &recipe, &bytes)?))
                        };
                        match prepare() {
                            Ok(Some(mut staged)) => {
                                let selected = active(&read_app, &recipe).and_then(|active| still_selected(&origin, &recipe, active));
                                let (attempted, outcome) = match selected {
                                    Ok(true) => {
                                        read_app.state::<ResourceRuntime>().set(&recipe, "installing", "");
                                        (true, launch(&mut staged, &recipe))
                                    }
                                    Ok(false) => (false, Ok("waiting-plugin")),
                                    Err(error) => (false, Err(error)),
                                };
                                finish_stage(staged, attempted, outcome)
                            }
                            Ok(None) => (false, Ok("waiting-plugin")),
                            Err(error) => error.outcome(),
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
                        if !matches!(status, "not-local" | "not-installed" | "known-terminal") {
                            state.set(&r, status, "");
                        }
                        if status == "installed" {
                            state.complete(r)
                        }
                    }
                    Err(error) => {
                        state.set(&r, if launched { "failed" } else { "unavailable" }, &error);
                        if launched {
                            state.complete(r);
                        }
                    }
                }
              }
                state.busy.store(false, Ordering::Release);
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(60)) => {},
                _ = state.wake.notified() => {},
            }
        }
    });
}
#[tauri::command]
pub fn plugin_resource_status(
    window: WebviewWindow,
    state: State<'_, ResourceRuntime>,
) -> Result<Vec<ResourceStatus>, String> {
    crate::local_main(&window)?;
    refresh_optional(window.app_handle(),&state,&recipes()?);
    Ok(state.status())
}

#[tauri::command]
pub fn plugin_resource_retry(
    window: WebviewWindow,
    state: State<'_, ResourceRuntime>,
    plugin_id: String,
) -> Result<bool, String> {
    crate::local_main(&window)?;
    let local = local_kult() && !cfg!(any(feature = "top-ci", feature = "dkts-shadow-ci"));
    let recipes=recipes()?;
    refresh_optional(window.app_handle(),&state,&recipes);
    Ok(state.request_retry(&recipes, &plugin_id, local))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_retry_resets_only_failed_or_unavailable_local_owner_and_rejects_duplicates() {
        let r = recipe().unwrap();
        let state = ResourceRuntime::default();
        state.set(&r, "failed", "fixture install failure");
        state.complete(&r);
        assert!(!state.request_retry(std::slice::from_ref(&r), "wrong.owner", true));
        assert!(!state.request_retry(std::slice::from_ref(&r), &r.plugin_id, false));
        state.busy.store(true, Ordering::Release);
        assert!(!state.request_retry(std::slice::from_ref(&r), &r.plugin_id, true));
        state.busy.store(false, Ordering::Release);
        assert!(state.request_retry(std::slice::from_ref(&r), &r.plugin_id, true));
        assert!(!state.completed(&r));
        assert_eq!(state.status()[0].state, "retrying");
        assert!(!state.request_retry(std::slice::from_ref(&r), &r.plugin_id, true));
        state.set(&r, "installed", "");
        state.complete(&r);
        assert!(!state.request_retry(std::slice::from_ref(&r), &r.plugin_id, true));
        state.set(&r, "unavailable", "fixture digest failure");
        assert!(state.request_retry(std::slice::from_ref(&r), &r.plugin_id, true));
        for blocked in ["waiting-idle", "not-local", "installing", "not-installed"] {
            state.set(&r, blocked, "");
            assert!(!state.request_retry(std::slice::from_ref(&r), &r.plugin_id, true));
        }
    }
    #[tokio::test]
    async fn optional_v2_embedded_selection_and_retry_do_not_reset_ready_v1() {
        let list=recipes().unwrap();
        let v1=list.iter().find(|r|!r.embedded_only()).unwrap();
        let Some(v2)=list.iter().find(|r|r.embedded_only()) else {return;};
        assert_ne!(v1.script(),v2.script());
        assert!(matches!(selected_resource(v2,ActiveResource::Selected{origin:ResourceOrigin::Legacy,embedded:None}),ActiveResource::Absent));
        assert!(matches!(selected_resource(v1,ActiveResource::Selected{origin:ResourceOrigin::Legacy,embedded:None}),ActiveResource::Selected{..}));
        assert!(matches!(selected_resource(v2,ActiveResource::Selected{origin:ResourceOrigin::Legacy,embedded:Some(vec![1])}),ActiveResource::Selected{..}));
        let state=ResourceRuntime::default();
        state.set(v1,"installed", "");state.complete(v1);
        state.set(v2,"failed", "fixture");state.complete(v2);
        assert!(!state.request_retry(&list,"unrelated.owner",true));
        assert!(state.request_retry(&list,&v1.plugin_id,true));
        assert!(state.completed(v1)&&!state.completed(v2));
        let rows=state.status();assert_eq!(rows.iter().find(|r|r.id==v1.id).unwrap().state,"installed");assert_eq!(rows.iter().find(|r|r.id==v2.id).unwrap().state,"retrying");
        assert!(!state.request_retry(&list,&v1.plugin_id,true));
        state.forget(v2);assert_eq!(state.status().len(),1);assert!(state.completed(v1));
        let mut fallback=VerifiedFallback::default();let fetched=std::cell::Cell::new(false);
        assert!(fallback.bytes(v2,None,||async{fetched.set(true);Ok(Vec::new())}).await.is_err());assert!(!fetched.get());
        if let Some(path)=std::env::var_os("DKDS_KULT_RESOURCE_V2_FIXTURE"){
            let raw=std::fs::read(path).unwrap();verify(&raw,v2).unwrap();
            assert_eq!(fallback.bytes(v2,Some(raw.clone()),||async{fetched.set(true);Ok(Vec::new())}).await.unwrap(),raw);
            assert!(!fetched.get());
        }
    }
    #[tokio::test]
    async fn fallback_downloads_once_across_waiting_failure_and_manual_retry() {
        use std::cell::Cell;
        let mut r = recipe().unwrap();
        let text = "fixture source";
        let digest = hash(text.as_bytes());
        r.files = vec![FileSpec { name: "Example.c".into(), bytes: text.len(), sha256: digest.clone() }];
        let raw = serde_json::to_vec(&serde_json::json!({"schema":1,"pluginId":r.plugin_id,"recipe":r.id,"revision":r.revision,"libraries":r.libraries,"files":[{"name":"Example.c","bytes":text.len(),"sha256":digest,"text":text}]})).unwrap();
        r.bytes = raw.len(); r.sha256 = hash(&raw);
        let gets = Cell::new(0);
        let fetch = || { gets.set(gets.get()+1); std::future::ready(Ok(raw.clone())) };
        let mut cache = VerifiedFallback::default();
        let runtime = ResourceRuntime::default();
        assert_eq!(cache.bytes(&r, None, fetch).await.unwrap(), raw);
        runtime.set(&r, "waiting-idle", "");
        assert_eq!(cache.bytes(&r, None, fetch).await.unwrap(), raw);
        runtime.set(&r, "failed", "fixture");
        runtime.complete(&r);
        assert!(runtime.request_retry(std::slice::from_ref(&r), &r.plugin_id, true));
        assert_eq!(cache.bytes(&r, None, fetch).await.unwrap(), raw);
        runtime.set(&r, "installed", "");
        assert_eq!(gets.get(), 1);
        assert!(cache.bytes(&r, Some(vec![0]), fetch).await.is_err());
        assert_eq!(gets.get(), 1);
        let mut revised = r.clone(); revised.revision = "changed".into();
        assert!(cache.bytes(&revised, None, fetch).await.is_err());
        assert_eq!(gets.get(), 2);
        cache.clear();
        assert!(cache.bytes(&r, None, || std::future::ready(Err("network failed".into()))).await.is_err());
        assert_eq!(cache.bytes(&r, None, fetch).await.unwrap(), raw);
        assert_eq!(gets.get(), 3);
    }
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
        let mut staged = stage(root.path(), &r, &raw).unwrap();
        let job = staged.job.clone();
        assert_eq!(launch(&mut staged, &r).unwrap(), "not-local");
        drop(staged);
        assert!(!job.exists());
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

#[cfg(test)]
mod stage_lifecycle_tests {
    use super::*;
    fn fixture(revision: &str, text: &str) -> (Recipe, Vec<u8>) {
        let mut r = recipe().unwrap();
        r.revision = revision.into();
        let h = hash(text.as_bytes());
        r.files = vec![FileSpec { name:"Example.c".into(), bytes:text.len(), sha256:h.clone() }];
        let raw = serde_json::to_vec(&serde_json::json!({"schema":1,"pluginId":r.plugin_id,"recipe":r.id,"revision":r.revision,"libraries":r.libraries,"files":[{"name":"Example.c","bytes":text.len(),"sha256":h,"text":text}]})).unwrap();
        r.bytes=raw.len(); r.sha256=hash(&raw);
        (r,raw)
    }
    fn generated_files(staged: &StagedResource, receipt: &str) {
        std::fs::write(staged.job.join("installer-status.txt"), receipt).unwrap();
        let work=staged.job.join("kult-build-fixture");
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(work.join("generated.dll"), vec![0u8;32768]).unwrap();
    }
    #[test]
    fn waiting_early_late_then_installed_reclaims_only_the_owned_attempt() {
        let root=tempfile::tempdir().unwrap();
        let (r,raw)=fixture("test-a","source-A");
        let recipe_dir=root.path().join("plugin-resources").join(&r.id);
        let previous=recipe_dir.join("kult-old-preserved");
        std::fs::create_dir_all(&previous).unwrap();
        std::fs::write(previous.join("note.txt"),b"never touch old jobs").unwrap();
        for step in 0..100 {
            let staged=stage(root.path(),&r,&raw).unwrap();
            let job=staged.job.clone();
            let handles=trusted_stage_inputs(&staged,&r).unwrap();
            assert!(!job.join("installer-status.txt").exists());
            if step%2==0 { generated_files(&staged,"DKDS_RESOURCE_WAIT_IDLE"); }
            else { std::fs::write(job.join("installer-status.txt"),b"DKDS_RESOURCE_WAIT_IDLE").unwrap(); }
            drop(handles);
            assert_eq!(finish_stage(staged,true,Ok("waiting-idle")),(true,Ok("waiting-idle")));
            assert!(!job.exists());
            assert_eq!(std::fs::read_dir(&recipe_dir).unwrap().count(),1);
        }
        let staged=stage(root.path(),&r,&raw).unwrap();
        let job=staged.job.clone();
        generated_files(&staged,"DKDS_RESOURCE_INSTALLED");
        assert_eq!(finish_stage(staged,true,Ok("installed")),(true,Ok("installed")));
        assert!(!job.exists());
        assert_eq!(std::fs::read(previous.join("note.txt")).unwrap(),b"never touch old jobs");
    }
    #[test]
    fn normal_failure_manual_retry_and_changed_recipe_never_reuse_a_receipt_or_stage() {
        let root=tempfile::tempdir().unwrap();
        let (r,raw)=fixture("test-a","source-A");
        let first=stage(root.path(),&r,&raw).unwrap();
        let first_job=first.job.clone();generated_files(&first,"OLD FAILED RECEIPT");
        assert_eq!(finish_stage(first,true,Err("synthetic child exited with failure".into())),(true,Err("synthetic child exited with failure".into())));
        assert!(!first_job.exists());
        let retry=stage(root.path(),&r,&raw).unwrap();
        assert_ne!(retry.job,first_job);assert!(!retry.job.join("installer-status.txt").exists());
        let (new_recipe,new_raw)=fixture("test-b","source-B");
        assert!(trusted_stage_inputs(&retry,&new_recipe).is_err());
        let stale=retry.job.clone();assert_eq!(finish_stage(retry,false,Ok("waiting-plugin")),(false,Ok("waiting-plugin")));assert!(!stale.exists());
        let next=stage(root.path(),&new_recipe,&new_raw).unwrap();
        assert!(trusted_stage_inputs(&next,&r).is_err());
        drop(trusted_stage_inputs(&next,&new_recipe).unwrap());
        let next_job=next.job.clone();assert_eq!(finish_stage(next,true,Ok("installed")),(true,Ok("installed")));assert!(!next_job.exists());
    }
    #[test]
    fn changed_bundle_or_fixed_script_is_refused_and_the_attempt_can_be_reclaimed() {
        let root=tempfile::tempdir().unwrap();let (r,raw)=fixture("test-a","source-A");
        for script_tampered in [false,true] {
            let staged=stage(root.path(),&r,&raw).unwrap();let job=staged.job.clone();
            if script_tampered {
                let mut edited=SCRIPT.as_bytes().to_vec();edited[0]^=1;std::fs::write(&staged.script,edited).unwrap();
            } else {
                let mut edited=raw.clone();edited[0]^=1;std::fs::write(&staged.bundle,edited).unwrap();
            }
            assert!(trusted_stage_inputs(&staged,&r).is_err());drop(staged);assert!(!job.exists());
        }
    }
    #[test]
    fn uncertain_owned_child_attempt_is_retained_but_later_cleanup_never_scans_it() {
        let root=tempfile::tempdir().unwrap();let (r,raw)=fixture("test-a","source-A");
        let mut uncertain=stage(root.path(),&r,&raw).unwrap();generated_files(&uncertain,"UNKNOWN");
        let uncertain_job=uncertain.job.clone();uncertain.retain();
        let _=finish_stage(uncertain,true,Err("synthetic process state uncertain".into()));
        let later=stage(root.path(),&r,&raw).unwrap();let later_job=later.job.clone();
        assert_eq!(finish_stage(later,true,Ok("installed")),(true,Ok("installed")));
        assert!(uncertain_job.join("kult-build-fixture").join("generated.dll").exists());assert!(!later_job.exists());
    }
    #[cfg(unix)]
    #[test]
    fn links_are_not_opened_or_followed_and_replaced_stage_stops_background_cleanup() {
        use std::os::unix::fs::symlink;
        let root=tempfile::tempdir().unwrap();let (r,raw)=fixture("test-a","source-A");
        let external=root.path().join("unrelated-user-fixture");std::fs::create_dir(&external).unwrap();
        let original=external.join("script.txt");std::fs::write(&original,SCRIPT).unwrap();
        let staged=stage(root.path(),&r,&raw).unwrap();
        std::fs::remove_file(&staged.script).unwrap();symlink(&original,&staged.script).unwrap();
        assert!(trusted_stage_inputs(&staged,&r).is_err());let job=staged.job.clone();drop(staged);assert!(!job.exists());
        assert_eq!(std::fs::read(&original).unwrap(),SCRIPT.as_bytes());
        let staged=stage(root.path(),&r,&raw).unwrap();let job=staged.job.clone();let moved=job.with_extension("moved");
        std::fs::rename(&job,&moved).unwrap();symlink(&external,&job).unwrap();assert!(trusted_stage_inputs(&staged,&r).is_err());
        let (terminal,result)=finish_stage(staged,false,Ok("waiting-plugin"));assert!(terminal&&result.is_err());
        assert!(moved.exists());assert_eq!(std::fs::read(&original).unwrap(),SCRIPT.as_bytes());
    }
    #[cfg(windows)]
    #[test]
    fn launch_input_handles_deny_writes_and_replacement_until_closed() {
        let root=tempfile::tempdir().unwrap();let (r,raw)=fixture("test-a","source-A");
        let staged=stage(root.path(),&r,&raw).unwrap();let handles=trusted_stage_inputs(&staged,&r).unwrap();
        assert!(std::fs::write(&staged.script,b"tampered").is_err());
        assert!(std::fs::remove_file(&staged.bundle).is_err());
        drop(handles);assert_eq!(finish_stage(staged,true,Ok("waiting-idle")),(true,Ok("waiting-idle")));
    }
    #[test]
    fn ordinary_stage_replacement_is_not_ours_and_must_remain_untouched() {
        assert_eq!(StageFailure::Retained("ownership unknown".into()).outcome(),(true,Err("ownership unknown".into())));
        assert_eq!(StageFailure::Unavailable("no resource".into()).outcome(),(false,Err("no resource".into())));
        let root=tempfile::tempdir().unwrap();let (r,raw)=fixture("test-a","source-A");
        let staged=stage(root.path(),&r,&raw).unwrap();let job=staged.job.clone();let moved=job.with_extension("original-owned");
        std::fs::rename(&job,&moved).unwrap();std::fs::create_dir(&job).unwrap();
        let sentinel=job.join("synthetic-unrelated-user-sentinel.txt");std::fs::write(&sentinel,b"untouched").unwrap();
        // Even if the substitute happens to have the exact signed inputs, it is not our job.
        std::fs::write(job.join("resource.json"),&raw).unwrap();
        std::fs::write(job.join("host-kult-installer.ps1"),SCRIPT).unwrap();
        let rejected=trusted_stage_inputs(&staged,&r).is_err();
        let (terminal,result)=finish_stage(staged,false,Ok("waiting-plugin"));
        assert_eq!(std::fs::read(&sentinel).ok().as_deref(),Some(b"untouched".as_slice()),"cleanup touched a replacement ordinary directory");
        assert!(rejected&&terminal&&result.is_err());
        assert!(moved.join("resource.json").is_file());
    }
}
