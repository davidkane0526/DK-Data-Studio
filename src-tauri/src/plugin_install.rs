// Installed, user-confirmed ZIPs are separate from earlier staging receipts.
use crate::{plugin_revision, plugin_stage::{self, Candidate, PackageSummary, VerifiedCatalogPackage}, plugin_zip::PluginZip};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet}, fs, io::Write, path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};
use tempfile::Builder;

const LIMIT: usize = 16;
const STORE: &str = "plugin-installed";
pub use crate::external_activity::ORIGIN;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Package {
    pub manifest: Value,
    pub files: BTreeMap<String, String>,
    pub script_base: String,
}

#[derive(Clone, Serialize, Default)]
pub struct Catalog {
    pub packages: Vec<Package>,
    pub errors: Vec<EntryError>,
}

#[derive(Clone, Serialize)]
pub struct EntryError { file: String, error: String }

#[derive(Serialize)]
#[serde(untagged)]
pub enum InstallResult { Immediate(Package), Pending(Pending) }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending { pub id: String, pub pending_version: String, pub restart_required: bool }

pub enum Plan { New, Update(PackageSummary), Reinstall }

impl Plan {
    fn revision(&self) -> &str {
        match self { Self::New => "", Self::Update(p) => &p.sha256, Self::Reinstall => "removed" }
    }
}

struct Loaded { token: String, digest: String, declared: BTreeSet<String>, package: Package }

#[derive(Default)]
struct Session { rows: BTreeMap<String, Loaded>, errors: Option<Vec<EntryError>>, document_token: Option<String>, hot: Option<HotTrial>, top_fixture: Option<TopFixtureTrial>, #[cfg(all(windows,feature="top-ci"))] main_fixture:Option<MainFixtureTrial> }

struct TopFixtureTrial {
    ticket:String,
    previous_digest:String,
    candidate:Loaded,
    _store_lock:fs::File,
}
#[cfg(all(windows,feature="top-ci"))]
struct MainFixtureTrial{
    previous_digest:String,candidate:Loaded,visible:bool,selector_published:bool,_store_lock:fs::File,
}
struct HotTrial {
    ticket: String,
    document_token: String,
    id: String,
    previous_digest: String,
    candidate: Loaded,
    // Keep the revision store exclusively locked while the candidate is being
    // restored. The durable selector remains on the known-good old revision.
    _store_lock: fs::File,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotBegin { ticket: String, package: Package }

fn hot_token()->Result<String,String> {
    let mut bytes=[0_u8;24];
    getrandom::fill(&mut bytes).map_err(|_|"无法建立热更新会话。".to_owned())?;
    Ok(bytes.iter().map(|b|format!("{b:02x}")).collect())
}

fn hot_eligible(m: &Value) -> bool {
    // First slice only: cooperative ordinary plugin, not a task, algorithm,
    // platform provider or SUPER workspace. Require an explicit extension type.
    let empty = |v: &Value| v.is_null() || v.as_array().is_some_and(|a|a.is_empty());
    let theme=m["pluginType"]=="theme" && m["requiresCore"]==serde_json::json!(["ui.theme"])
        && (empty(&m["capabilities"]) || m["capabilities"]==serde_json::json!(["ui.theme"]))
        && (empty(&m["scripts"]) || m["scripts"]==serde_json::json!([m["entry"]]))
        && empty(&m["styles"]) && empty(&m["algorithmProvides"]) && m["workspace"].is_null() && m["data"].is_null() && m["ui"].is_null()
        && m["platformPresentation"].is_null();
    (m["pluginType"]=="extension"||theme) && m["systemCritical"]!=true && m["defaultSuper"]!=true
        && m["workspace"]["defaultSuper"]!=true
        && m["algorithmProvider"]!=true
        && empty(&m["algorithmCategories"]) && empty(&m["tasks"])
        && empty(&m["pluginDependencies"]) && m["window"].is_null()
        && !matches!(m["kind"].as_str(),Some("system"|"workbench"))
        && (theme || m["kind"]!="theme")
        && !matches!(m["type"].as_str(),Some("system"|"workbench"))
        && (theme || m["type"]!="theme")
        && !matches!(m["workspace"]["role"].as_str(),Some("super"|"SUPER"|"workbench"))
}
#[derive(Default)]
pub struct InstalledPlugins(Mutex<Session>);

impl InstalledPlugins {
    fn lock(&self) -> Result<MutexGuard<'_, Session>, String> {
        self.0.lock().map_err(|_| "插件加载状态不可用。".into())
    }

    pub fn script(&self, label: &str, path: &str) -> Option<String> {
        if label != "main" { return None; }
        let (token, name) = path.strip_prefix('/')?.split_once('/')?;
        if name.is_empty() || !name.ends_with(".js") || !name.bytes().all(
            |b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'.' | b'-' | b'_'),
        ) { return None; }
        let session = self.0.lock().ok()?;
        #[cfg(all(windows,feature="top-ci"))]
        if let Some(trial)=session.main_fixture.as_ref().filter(|t|t.visible){
            if trial.candidate.token==token && trial.candidate.declared.contains(name){
                return trial.candidate.package.files.get(name).cloned();
            }
            // A reloaded renderer must not obtain the superseded main package.
            if session.rows.get("org.dkds.fixture.mainhot").is_some_and(|old|old.token==token){return None;}
        }
        let p = session.rows.values().chain(session.hot.iter().map(|trial| &trial.candidate))
            .find(|p| p.token == token && p.declared.contains(name))?;
        p.package.files.get(name).cloned()
    }

    pub fn external_activity(&self, activity:&str, token:String) -> Option<crate::external_activity::ExternalActivity> {
        let session=self.lock().ok()?;
        let mut matches=session.rows.values().filter(|row|
            crate::external_activity::manifest_activity(&row.package.manifest)==Some(activity));
        let row=matches.next()?;
        if matches.next().is_some() || session.top_fixture.as_ref().is_some_and(|_|row.package.manifest["id"]=="org.dkds.fixture.nativetop") || session.hot.as_ref().is_some_and(|trial|
            row.package.manifest["id"].as_str()==Some(trial.id.as_str())) {return None;}
        let mut scope=crate::external_activity::ExternalActivity::make(&row.package.manifest,&row.package.files,token)?;
        scope.spec["packageDigest"]=serde_json::json!(row.digest);
        Some(scope)
    }

    pub fn external_window_ids(&self) -> Vec<String> {
        self.lock().map(|session|session.rows.values().filter_map(|row|
            crate::external_activity::manifest_activity(&row.package.manifest).map(str::to_owned)).collect()).unwrap_or_default()
    }

    fn catalog_session(&self, app_dir: &Path, builtins: &BTreeSet<String>) -> Result<MutexGuard<'_,Session>,String> {
        let mut session = self.lock()?;
        if session.errors.is_none() {
            let (candidates, mut errors) = scan(app_dir, builtins)?;
            let usable = candidates.iter().map(|p| p.summary.id.to_ascii_lowercase()).collect::<BTreeSet<_>>();
            for c in candidates {
                let id = c.summary.id.to_ascii_lowercase();
                match checked(&c.summary,c.decoded,builtins,&usable) {
                    Ok(loaded) => { session.rows.insert(id,loaded); }
                    Err(error) => errors.push(EntryError { file:id,error }),
                }
            }
            session.errors = Some(errors);
        }
        Ok(session)
    }

    pub fn manifests(&self, app_dir:&Path, builtins:&BTreeSet<String>) -> Result<Vec<Value>,String> {
        let session=self.catalog_session(app_dir,builtins)?;
        Ok(session.rows.values().map(|p|p.package.manifest.clone()).collect())
    }

    pub fn list(&self, app_dir: &Path, builtins: &BTreeSet<String>) -> Result<Catalog, String> {
        let session=self.catalog_session(app_dir,builtins)?;
        let mut packages=session.rows.values().map(|p|p.package.clone()).collect::<Vec<_>>();
        #[cfg(all(windows,feature="top-ci"))]
        if let Some(trial)=session.main_fixture.as_ref().filter(|t|t.visible){
            let row=packages.iter_mut().find(|p|p.manifest["id"]=="org.dkds.fixture.mainhot").ok_or("Missing previous main fixture package")?;
            *row=trial.candidate.package.clone();
        }
        Ok(Catalog { packages,errors:session.errors.clone().unwrap_or_default() })
    }

    // Host-owned recipe lookup only, not a renderer command or general asset path.
    pub(crate) fn resource_asset(&self, app_dir:&Path, builtins:&BTreeSet<String>, id:&str, asset:&str) -> Result<Option<Option<Vec<u8>>>,String> {
        let session=self.catalog_session(app_dir,builtins)?;
        Ok(session.rows.get(id).filter(|row|row.package.manifest["id"].as_str()==Some(id))
            .map(|row|row.package.files.get(asset).map(|text|text.as_bytes().to_vec())))
    }

    // Match the version actually shown in this running session, not a
    // next-launch selector that an update/uninstall may have changed.
    pub fn export_loaded(&self, app_dir: &Path, id: &str, builtins: &BTreeSet<String>) -> Result<Candidate,String> {
        if !plugin_stage::wire_id(id) { return Err("无效的插件 ID。".into()); }
        let digest={
            let session=self.lock()?;
            let loaded=session.rows.get(&id.to_ascii_lowercase())
                .filter(|row|row.package.manifest["id"].as_str()==Some(id))
                .ok_or("找不到本次启动已加载的插件包。")?;
            loaded.digest.clone()
        };
        let root=app_dir.join(STORE);
        plugin_stage::ordinary_dir(app_dir)?;
        plugin_stage::ordinary_dir(&root)?;
        plugin_revision::locked_revision(&root.join(id.to_ascii_lowercase()),id,&digest,builtins)
    }

    pub fn plan(&self, app_dir: &Path, candidate: &Candidate, builtins: &BTreeSet<String>) -> Result<Plan, String> {
        let _rows = self.lock()?;
        let root = create_store(app_dir)?;
        let _lock = plugin_revision::lock(&root)?;
        plan(&root,candidate,builtins)
    }

    pub fn install(&self, app_dir: &Path, candidate: Candidate, builtins: &BTreeSet<String>, approved: &Plan) -> Result<InstallResult, String> {
        self.list(app_dir,builtins)?;
        let mut session = self.lock()?;
        #[cfg(all(windows,feature="top-ci"))]
        if session.main_fixture.is_some(){return Err("Main fixture update holds plugin lifecycle".into());}
        let root = create_store(app_dir)?;
        let _lock = plugin_revision::lock(&root)?;
        let actual = plan(&root,&candidate,builtins)?;
        if actual.revision() != approved.revision() { return Err("插件已变化，请重新选择 ZIP。".into()); }
        let (known, _) = scan(app_dir,builtins)?;
        if !matches!(&actual, Plan::Update(_)) && known.len() >= LIMIT { return Err("最多安装 16 个外部插件。".into()); }
        let ids = known.iter().map(|c|c.summary.id.to_ascii_lowercase()).collect();
        let prepared = checked(candidate.summary(),candidate.files().clone(),builtins,&ids)?;
        let id = candidate.summary().id.to_ascii_lowercase();
        match actual {
            Plan::New => persist(&root, &candidate)?,
            Plan::Update(_) | Plan::Reinstall => {
                plugin_revision::select(&root.join(id),Some(&candidate),builtins)?;
                return Ok(InstallResult::Pending(Pending {id:candidate.summary().id.clone(),pending_version:candidate.summary().version.clone(),restart_required:true}));
            }
        }
        let package = prepared.package.clone();
        session.rows.insert(id,prepared);
        Ok(InstallResult::Immediate(package))
    }

    // API is called by the bundled renderer only after the old plugin has
    // acquired its synchronous cooperative idle lease. This transaction does
    // not stop, unload, force-close, or change any project data.
    // Native PageLoadStarted/Destroyed rotates this challenge even for a
    // same-path reload. Core acquires it from its own document before begin,
    // then reuses the exact challenge together with the one-use trial ticket.
    pub fn hot_scope(&self)->Result<String,String>{
        let mut session=self.lock()?;
        if session.document_token.is_none(){session.document_token=Some(hot_token()?);}
        Ok(session.document_token.as_ref().expect("created scope").clone())
    }

    pub fn hot_begin(&self, app_dir:&Path, builtins:&BTreeSet<String>,
        id:&str, version:&str, expected_script_base:&str, document_token:&str) -> Result<HotBegin,String> {
        if !plugin_stage::wire_id(id) || builtins.contains(&id.to_ascii_lowercase()) {
            return Err("此插件不支持当前热更新范围。".into());
        }
        let mut session=self.catalog_session(app_dir,builtins)?;
        if session.document_token.as_deref()!=Some(document_token) {return Err("热更新文档已失效。".into());}
        if session.hot.is_some()||session.top_fixture.is_some(){return Err("另一个插件正在热更新。".into());}
        let key=id.to_ascii_lowercase();
        let previous=session.rows.get(&key).filter(|row|
            row.package.manifest["id"].as_str()==Some(id) &&
            row.package.script_base==expected_script_base &&
            hot_eligible(&row.package.manifest))
            .ok_or("当前插件版本或热更新范围已变化。")?;
        if session.rows.values().any(|row|row.package.manifest["pluginDependencies"].as_array()
            .is_some_and(|deps|deps.iter().any(|dep|dep["id"].as_str()
                .is_some_and(|d|d.eq_ignore_ascii_case(id))))) {
            return Err("存在依赖此插件的当前组件。".into());
        }
        let previous_digest=previous.digest.clone();
        let previous_version=previous.package.manifest["version"].as_str()
            .and_then(|v|semver::Version::parse(v).ok()).ok_or("原插件版本不支持热更新。")?;
        if !semver::Version::parse(version).is_ok_and(|next|next.cmp_precedence(&previous_version).is_gt()){
            return Err("热更新只能切换到更高的已批准版本。".into());
        }
        let root=create_store(app_dir)?;
        let store_lock=plugin_revision::lock(&root)?;
        let dir=root.join(&key);
        let old=plugin_revision::locked_revision(&dir,id,&previous_digest,builtins)?;
        let next=plugin_revision::read(&dir,id,builtins)?.ok_or("没有已批准的更新。")?;
        if next.summary().id!=id || next.summary().version!=version ||
            next.summary().sha256==previous_digest ||
            next.files().manifest["pluginType"]!=previous.package.manifest["pluginType"] ||
            !hot_eligible(&next.files().manifest) {
            return Err("已批准更新不匹配，或不支持热更新。".into());
        }
        let candidate=checked(next.summary(),next.files().clone(),builtins,
            &session.rows.keys().cloned().collect())?;
        // No renderer-supplied script or archive; read exact approved selector.
        // Secure random token, unlike a version string, is single-use.
        let ticket=hot_token()?;
        // Crash or document navigation before commit starts the original
        // version rather than accidentally activating a failed trial.
        plugin_revision::select(&dir,Some(&old),builtins)?;
        let package=candidate.package.clone();
        session.hot=Some(HotTrial {ticket:ticket.clone(),document_token:document_token.to_owned(),id:id.to_owned(),previous_digest,
            candidate,_store_lock:store_lock});
        Ok(HotBegin {ticket,package})
    }

    pub fn hot_finish(&self,app_dir:&Path,builtins:&BTreeSet<String>,ticket:&str,keep:bool,document_token:&str)
        -> Result<bool,String> {
        let mut session=self.lock()?;
        if session.document_token.as_deref()!=Some(document_token){return Err("热更新文档已失效。".into());}
        let trial=session.hot.as_ref().filter(|trial|trial.ticket==ticket && trial.document_token==document_token)
            .ok_or("热更新会话已失效。")?;
        if !keep {session.hot=None;return Ok(true);}
        let key=trial.id.to_ascii_lowercase();
        let previous=session.rows.get(&key).filter(|p|p.digest==trial.previous_digest)
            .ok_or("当前插件版本已变化。")?;
        let dir=app_dir.join(STORE).join(&key);
        let selected=plugin_revision::read(&dir,&trial.id,builtins)?.ok_or("原插件选择已变化。")?;
        if selected.summary().sha256!=previous.digest {return Err("原插件选择已变化。".into());}
        let new=plugin_revision::locked_revision(&dir,&trial.id,&trial.candidate.digest,builtins)?;
        plugin_revision::select(&dir,Some(&new),builtins)?;
        // No fallible operation after committing the durable selector.
        let committed=session.hot.take().expect("validated hot trial");
        session.rows.insert(key,committed.candidate);
        Ok(true)
    }

    // Hosted-only versioned TOP candidate. Unlike dormant main registration,
    // its scripts never enter the main script-grant namespace.
    #[cfg(all(windows,feature="top-ci"))]
    pub fn top_fixture_begin(&self,app_dir:&Path,builtins:&BTreeSet<String>,next:Candidate,old_version:&str,
        grant:String)->Result<(String,String,crate::external_activity::ExternalActivity),String>{
        const ID:&str="org.dkds.fixture.nativetop";
        if std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||
            std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted")||
            !matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("native-top-hot-candidate-proof"|"native-top-hot-registry-proof")){
            return Err("TOP candidate is hosted-fixture only".into());
        }
        let mut session=self.catalog_session(app_dir,builtins)?;
        if session.hot.is_some()||session.top_fixture.is_some(){return Err("Plugin trial already open".into());}
        let previous=session.rows.get(ID).filter(|p|p.package.manifest["version"].as_str()==Some(old_version))
            .ok_or("Exact old fixture version unavailable")?;
        if next.summary().id!=ID||!semver::Version::parse(&next.summary().version).ok()
            .zip(semver::Version::parse(old_version).ok()).is_some_and(|(n,o)|n.cmp_precedence(&o).is_gt())
            || previous.package.manifest["window"]!=next.files().manifest["window"]
            || previous.package.manifest["pluginDependencies"]!=next.files().manifest["pluginDependencies"]
            || previous.package.manifest["tasks"]!=next.files().manifest["tasks"]{
            return Err("Fixture candidate package scope changed".into());
        }
        let previous_digest=previous.digest.clone();
        let root=create_store(app_dir)?;
        let store_lock=plugin_revision::lock(&root)?;
        let dir=root.join(ID);
        let old=plugin_revision::read(&dir,ID,builtins)?.ok_or("Fixture old selector missing")?;
        if old.summary().sha256!=previous_digest{return Err("Fixture selector is not old version".into());}
        let candidate=checked(next.summary(),next.files().clone(),builtins,&session.rows.keys().cloned().collect())?;
        let external=crate::external_activity::ExternalActivity::make(&candidate.package.manifest,&candidate.package.files,grant)
            .ok_or("Fixture candidate has no scoped TOP grant")?;
        // Retain bytes without changing .next-start. Crash/abort still uses old.
        plugin_revision::retain(&dir,&next,builtins)?;
        let digest=candidate.digest.clone();let ticket=hot_token()?;
        session.top_fixture=Some(TopFixtureTrial{ticket:ticket.clone(),previous_digest,candidate,_store_lock:store_lock});
        Ok((ticket,digest,external))
    }
    #[cfg(all(windows,feature="top-ci"))]
    pub fn top_fixture_finish(&self,app_dir:&Path,builtins:&BTreeSet<String>,ticket:&str,keep:bool)->Result<(),String>{
        const ID:&str="org.dkds.fixture.nativetop";
        let mut session=self.lock()?;
        let trial=session.top_fixture.as_ref().filter(|t|t.ticket==ticket).ok_or("Fixture trial stale")?;
        if !keep{session.top_fixture=None;return Ok(());}
        let dir=app_dir.join(STORE).join(ID);
        let old=plugin_revision::read(&dir,ID,builtins)?.ok_or("Fixture old selector missing")?;
        if old.summary().sha256!=trial.previous_digest||
            session.rows.get(ID).is_none_or(|p|p.digest!=trial.previous_digest){return Err("Fixture old package changed".into());}
        let next=plugin_revision::locked_revision(&dir,ID,&trial.candidate.digest,builtins)?;
        plugin_revision::select(&dir,Some(&next),builtins)?;
        let committed=session.top_fixture.take().expect("exact fixture trial");
        session.rows.insert(ID.to_owned(),committed.candidate);
        Ok(())
    }

    #[cfg(all(windows,feature="top-ci"))]
    pub fn main_fixture_begin(&self,app_dir:&Path,builtins:&BTreeSet<String>,next:Candidate)->Result<(String,String,String),String>{
        const ID:&str="org.dkds.fixture.mainhot";
        if !crate::main_hot_fixture::selected(){return Err("Main hot fixture denied".into());}
        let mut session=self.catalog_session(app_dir,builtins)?;
        if session.hot.is_some()||session.top_fixture.is_some()||session.main_fixture.is_some(){return Err("Competing plugin update".into());}
        let previous=session.rows.get(ID).ok_or("Old main fixture missing")?;
        let manifest=&next.files().manifest;
        if next.summary().id!=ID||previous.package.manifest["version"]!="1.0.0"||next.summary().version!="1.1.0"||
            manifest["workspace"]!=previous.package.manifest["workspace"]||
            manifest["window"]!=previous.package.manifest["window"]||manifest["tasks"]!=previous.package.manifest["tasks"]||
            manifest["pluginDependencies"]!=previous.package.manifest["pluginDependencies"]{
            return Err("Main fixture immutable scope changed".into());
        }
        let previous_digest=previous.digest.clone();
        let root=create_store(app_dir)?;
        let store_lock=plugin_revision::lock(&root)?;
        let dir=root.join(ID);
        let old=plugin_revision::read(&dir,ID,builtins)?.ok_or("Old main selector missing")?;
        if old.summary().sha256!=previous_digest{return Err("Old main selector changed".into());}
        let candidate=checked(next.summary(),next.files().clone(),builtins,&session.rows.keys().cloned().collect())?;
        plugin_revision::retain(&dir,&next,builtins)?;
        let result=(previous_digest.clone(),candidate.digest.clone(),candidate.package.manifest["version"].as_str().ok_or("Candidate version missing")?.to_owned());
        session.main_fixture=Some(MainFixtureTrial{previous_digest,candidate,visible:false,selector_published:false,_store_lock:store_lock});
        Ok(result)
    }
    #[cfg(all(windows,feature="top-ci"))]
    pub fn main_fixture_visibility(&self,visible:bool)->Result<(),String>{
        let mut state=self.lock()?;let trial=state.main_fixture.as_mut().ok_or("Main fixture trial absent")?;
        trial.visible=visible;Ok(())
    }
    #[cfg(all(windows,feature="top-ci"))]
    pub fn main_fixture_restore_old_grant(&self,app_dir:&Path,builtins:&BTreeSet<String>)->Result<(),String>{
        const ID:&str="org.dkds.fixture.mainhot";
        let mut state=self.lock()?;
        let previous=state.main_fixture.as_ref().filter(|t|!t.selector_published).ok_or("Old fixture selector not restored")?.previous_digest.clone();
        let dir=app_dir.join(STORE).join(ID);
        let original=plugin_revision::locked_revision(&dir,ID,&previous,builtins)?;
        let old=checked(original.summary(),original.files().clone(),builtins,&state.rows.keys().cloned().collect())?;
        if state.rows.get(ID).is_none_or(|p|p.digest!=previous||p.token==old.token){return Err("Old fixture grant did not rotate".into());}
        state.rows.insert(ID.into(),old);
        state.main_fixture.as_mut().ok_or("Main fixture trial missing")?.visible=false;Ok(())
    }
    #[cfg(all(windows,feature="top-ci"))]
    pub fn main_fixture_selected(&self,app_dir:&Path,builtins:&BTreeSet<String>)->Result<String,String>{
        let session=self.lock()?;
        let trial=session.main_fixture.as_ref().ok_or("Main fixture trial absent")?;
        let dir=app_dir.join(STORE).join("org.dkds.fixture.mainhot");
        let c=plugin_revision::read(&dir,"org.dkds.fixture.mainhot",builtins)?.ok_or("Main fixture selector missing")?;
        if c.summary().sha256!=trial.previous_digest&&c.summary().sha256!=trial.candidate.digest{return Err("Unexpected main fixture selector".into());}
        Ok(c.summary().sha256.clone())
    }
    #[cfg(all(windows,feature="top-ci"))]
    pub fn main_fixture_publish(&self,app_dir:&Path,builtins:&BTreeSet<String>,keep:bool)->Result<String,String>{
        const ID:&str="org.dkds.fixture.mainhot";
        let mut state=self.lock()?;let trial=state.main_fixture.as_mut().ok_or("Main fixture trial absent")?;
        let dir=app_dir.join(STORE).join(ID);
        let old=plugin_revision::read(&dir,ID,builtins)?.ok_or("Main fixture selector missing")?;
        let expected=if trial.selector_published{&trial.candidate.digest}else{&trial.previous_digest};
        if old.summary().sha256!=*expected{return Err("Main fixture selector changed".into());}
        let target=if keep{&trial.candidate.digest}else{&trial.previous_digest};
        if keep&&!trial.visible{return Err("Main fixture candidate not visible to exact reload".into());}
        let next=plugin_revision::locked_revision(&dir,ID,target,builtins)?;
        plugin_revision::select(&dir,Some(&next),builtins)?;
        trial.selector_published=keep;Ok(next.summary().sha256.clone())
    }
    #[cfg(all(windows,feature="top-ci"))]
    pub fn main_fixture_finish(&self,app_dir:&Path,builtins:&BTreeSet<String>,keep:bool)->Result<(),String>{
        const ID:&str="org.dkds.fixture.mainhot";
        let mut state=self.lock()?;let trial=state.main_fixture.as_ref().ok_or("Main fixture trial absent")?;
        let dir=app_dir.join(STORE).join(ID);
        let selected=plugin_revision::read(&dir,ID,builtins)?.ok_or("Main fixture selector missing")?;
        if keep!=trial.selector_published||selected.summary().sha256!=*(if keep{&trial.candidate.digest}else{&trial.previous_digest}){
            return Err("Main fixture final selector mismatch".into());
        }
        let trial=state.main_fixture.take().expect("same lock");
        if keep{state.rows.insert(ID.into(),trial.candidate);}
        Ok(())
    }

    pub fn invalidate_hot(&self) {
        if let Ok(mut session)=self.lock() { session.document_token=None; session.hot=None; session.top_fixture=None; }
    }

    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    pub fn with_update_idle<T>(&self,f:impl FnOnce()->Result<T,String>)->Result<T,String>{
        let session=self.0.try_lock().map_err(|_|"插件正在更新。".to_owned())?;
        if session.hot.is_some()||session.top_fixture.is_some(){return Err("插件正在热更新。".into());}
        #[cfg(all(windows,feature="top-ci"))]
        if session.main_fixture.is_some(){return Err("Main fixture update holds plugin lifecycle".into());}
        f()
    }

    pub fn removal(&self, app_dir: &Path, id: &str, builtins: &BTreeSet<String>, expected: Option<&str>) -> Result<PackageSummary, String> {
        if !plugin_stage::wire_id(id) { return Err("无效的插件 ID。".into()); }
        self.list(app_dir,builtins)?;
        let _rows = self.lock()?;
        let root = create_store(app_dir)?;
        let _lock = plugin_revision::lock(&root)?;
        let absolute = root.join(id.to_ascii_lowercase());
        let target = plugin_revision::read(&absolute,id,builtins)?.ok_or("插件已安排卸载。")?;
        if target.summary().id != id { return Err("插件 ID 大小写与已安装版本不一致。".into()); }
        let (known, _) = scan(app_dir,builtins)?;
        for c in known.iter().filter(|c| c.summary.id != id) {
            if c.decoded.manifest["pluginDependencies"].as_array().is_some_and(|deps|
                deps.iter().any(|dep|dep["id"].as_str().is_some_and(|d| d.eq_ignore_ascii_case(id)))) {
                return Err(format!("请先卸载依赖此插件的 {}。",c.summary.name));
            }
        }
        if let Some(expected) = expected {
            if expected != target.summary().sha256 { return Err("插件已变化，请重新确认卸载。".into()); }
            plugin_revision::select(&absolute,None,builtins)?;
        }
        Ok(target.summary().clone())
    }
}

fn plan(root: &Path, candidate: &Candidate, builtins: &BTreeSet<String>) -> Result<Plan,String> {
    let summary = candidate.summary();
    let dir = root.join(summary.id.to_ascii_lowercase());
    match fs::symlink_metadata(&dir) {
        Err(e) if e.kind()==std::io::ErrorKind::NotFound => return Ok(Plan::New),
        Err(e) => return Err(e.to_string()),
        Ok(_) => (),
    }
    let Some(current) = plugin_revision::read(&dir,&summary.id,builtins)? else {
        if plugin_revision::original(&dir,&summary.id,builtins)?.summary().id != summary.id {
            return Err("插件 ID 大小写必须与原安装完全一致。".into());
        }
        return Ok(Plan::Reinstall);
    };
    let previous = current.summary();
    if previous.id != summary.id { return Err("更新 ZIP 的插件 ID 大小写必须完全一致。".into()); }
    let parse = |s: &str| semver::Version::parse(s).map_err(|_| "更新要求新旧 ZIP 都使用有效的 SemVer 版本号。".to_owned());
    if !parse(&summary.version)?.cmp_precedence(&parse(&previous.version)?).is_gt() {
        return Err(format!("更新版本必须高于已安装版本 v{}。",previous.version));
    }
    Ok(Plan::Update(previous.clone()))
}

pub(crate) fn create_store(app_dir: &Path) -> Result<PathBuf,String> {
    fs::create_dir_all(app_dir).map_err(|e|e.to_string())?;
    plugin_stage::ordinary_dir(app_dir)?;
    let root=app_dir.join(STORE);
    match fs::create_dir(&root) {
        Ok(()) => (),
        Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists => (),
        Err(e) => return Err(e.to_string()),
    }
    plugin_stage::ordinary_dir(&root)?;
    Ok(root)
}

fn persist(root: &Path, candidate: &Candidate) -> Result<(),String> {
    let id=candidate.summary().id.to_ascii_lowercase();
    let target=root.join(id);
    match fs::symlink_metadata(&target) {
        Ok(_) => return Err("不能替换已有插件。".into()),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound => (),
        Err(e) => return Err(e.to_string()),
    }
    // One rename publishes both identity/digest (names) and the approved ZIP.
    // No unzip, copies to app assets, or renderer-writable destinations.
    let temp=Builder::new().prefix(".pending-").tempdir_in(root).map_err(|e|e.to_string())?;
    let file=temp.path().join(format!("{}.dkplugin",candidate.summary().sha256));
    let mut writer=fs::OpenOptions::new().create_new(true).write(true).open(file).map_err(|e|e.to_string())?;
    writer.write_all(candidate.bytes()).and_then(|_|writer.sync_all()).map_err(|e|e.to_string())?;
    drop(writer);
    fs::rename(temp.path(),target).map_err(|e| format!("插件未写入，未替换任何已有版本：{e}"))?;
    Ok(())
}

fn scan(app_dir: &Path,builtins: &BTreeSet<String>) -> Result<(Vec<VerifiedCatalogPackage>,Vec<EntryError>),String> {
    let root=app_dir.join(STORE);
    match fs::symlink_metadata(&root) {
        Err(e) if e.kind()==std::io::ErrorKind::NotFound => return Ok((vec![],vec![])),
        Err(e) => return Err(e.to_string()),
        Ok(_) => (),
    }
    plugin_stage::ordinary_dir(app_dir)?;
    plugin_stage::ordinary_dir(&root)?;
    let entries=fs::read_dir(&root).map_err(|e|e.to_string())?;
    let mut candidates=Vec::new();
    let mut errors=Vec::new();
    let mut dirs=entries.take(LIMIT*4+1).collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;
    if dirs.len()>LIMIT*4 { return Err("本地插件目录超过扫描限制。".into()); }
    dirs.sort_by_key(|row|row.file_name());
    for dir in dirs {
        let Some(id)=dir.file_name().to_str().map(str::to_owned) else { continue; };
        if !plugin_stage::wire_id(&id) || id!=id.to_ascii_lowercase() { continue; }
        if candidates.len()>=LIMIT {return Err("本地已安装插件超过数量限制。".into());}
        match plugin_revision::read(&dir.path(),&id,builtins) {
            Ok(Some(c))=>candidates.push(c.into_catalog()),
            Ok(None)=>(),
            Err(error)=>errors.push(EntryError{file:id,error}),
        }
    }
    Ok((candidates,errors))
}

fn checked(summary:&PackageSummary,view:PluginZip,builtins:&BTreeSet<String>,installed:&BTreeSet<String>) -> Result<Loaded,String> {
    let manifest=view.manifest;
    if manifest["systemCritical"].as_bool()==Some(true) {
        return Err("外部插件不能声明为系统组件。".into());
    }
    if manifest["pluginDependencies"].as_array().is_some_and(|deps|deps.iter().any(|dep|{
        dep["id"].as_str().is_none_or(|id| {
            let id=id.to_ascii_lowercase();
            id==summary.id.to_ascii_lowercase() || (!builtins.contains(&id) && !installed.contains(&id))
        })
    })) {return Err("缺少已安装的插件依赖。".into());}
    let mut declared=BTreeSet::new();
    if let Some(entry)=manifest["entry"].as_str(){declared.insert(entry.to_owned());}
    for scripts in [&manifest["scripts"],&manifest["platformPresentation"]["desktop"]["scripts"]] {
        if let Some(scripts)=scripts.as_array(){declared.extend(scripts.iter().filter_map(Value::as_str).map(str::to_owned));}
    }
    let mut random=[0_u8;24];
    getrandom::fill(&mut random).map_err(|_| "不能建立插件脚本会话。".to_string())?;
    let token=random.iter().map(|b|format!("{b:02x}")).collect::<String>();
    let script_base=format!("{ORIGIN}{token}/");
    Ok(Loaded { token, digest:summary.sha256.clone(), declared, package: Package {manifest,files:view.files,script_base} })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD,Engine};

    #[test]
    fn approved_zip_survives_restart_and_only_its_declared_main_scripts_are_served() {
        let app=tempfile::tempdir().unwrap();
        let root=fs::canonicalize(app.path()).unwrap();
        let known=BTreeSet::new();
        let bytes=STANDARD.decode(include_str!("../../tests/fixtures/tauri-format2-sample.b64").trim()).unwrap();
        let store=InstalledPlugins::default();
        let make=||plugin_stage::verify(bytes.clone(),&known).unwrap();
        let InstallResult::Immediate(p)=store.install(&root,make(),&known,&Plan::New).unwrap() else { panic!("expected first install"); };
        assert!(store.install(&root,make(),&known,&Plan::New).is_err());
        let entry=p.manifest["entry"].as_str().unwrap();
        let path=format!("/{}{}",p.script_base.strip_prefix(ORIGIN).unwrap(),entry);
        assert!(store.script("main",&path).is_some());
        assert!(store.script("dkds-top-demo",&path).is_none());
        assert!(store.script("main","/bad-token/entry.js").is_none());
        assert!(store.script("main",&format!("{path}?arbitrary")).is_none());
        let fresh=InstalledPlugins::default();
        let before=crate::plugin_zip::test_read_count();
        let p2=fresh.list(&root,&known).unwrap().packages.remove(0);
        assert_eq!(crate::plugin_zip::test_read_count()-before,1,"one verification per cold installed ZIP");
        let fresh_path=format!("/{}{}",p2.script_base.strip_prefix(ORIGIN).unwrap(),entry);
        for _ in 0..3 {
            assert_eq!(fresh.list(&root,&known).unwrap().packages.len(),1);
            assert!(fresh.script("main",&fresh_path).is_some());
        }
        assert_eq!(crate::plugin_zip::test_read_count()-before,1,"warm catalog and script lookups reuse verified data");
        assert_eq!(p2.manifest,p.manifest);
        assert_ne!(p2.script_base,p.script_base);
        assert!(fresh.script("main",&path).is_none());
    }
    #[test]
    fn browse_directory_is_only_the_zip_store_and_never_replaces_other_paths() {
        let app=tempfile::tempdir().unwrap();
        let base=fs::canonicalize(app.path()).unwrap();
        let project=base.join("project.dkds.json");
        fs::write(&project,b"preserve raw data").unwrap();
        let folder=create_store(&base).unwrap();
        assert_eq!(folder,base.join(STORE));
        assert_eq!(create_store(&base).unwrap(),folder);
        assert!(fs::read_dir(&folder).unwrap().next().is_none());
        assert_eq!(fs::read(project).unwrap(),b"preserve raw data");
        fs::remove_dir(&folder).unwrap();
        fs::write(&folder,b"do not clobber").unwrap();
        assert!(create_store(&base).is_err());
        assert_eq!(fs::read(folder).unwrap(),b"do not clobber");
    }

    #[cfg(unix)]
    #[test]
    fn browsing_does_not_resolve_a_plugin_store_symlink() {
        let app=tempfile::tempdir().unwrap();
        let other=tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(other.path(),app.path().join(STORE)).unwrap();
        assert!(create_store(app.path()).is_err());
    }

    #[test]
    fn update_uninstall_and_reinstall_switch_only_the_next_session() {
        let app=tempfile::tempdir().unwrap();
        let root=fs::canonicalize(app.path()).unwrap();
        let known=BTreeSet::new();
        let read=|data:&str|plugin_stage::verify(STANDARD.decode(data.trim()).unwrap(),&known).unwrap();
        let old=||read(include_str!("../../tests/fixtures/tauri-format2-active-sample.b64"));
        let new=||read(include_str!("../../tests/fixtures/tauri-format2-update-sample.b64"));
        let id=old().summary().id.clone();
        let version=|store:&InstalledPlugins|store.list(&root,&known).unwrap().packages
            .first().map(|p|p.manifest["version"].as_str().unwrap().to_owned());
        let original=||root.join(STORE).join(&id).join(format!("{}.dkplugin",old().summary().sha256));
        let unrelated=root.join("project-data");
        fs::write(&unrelated,b"keep project data").unwrap();
        let store=InstalledPlugins::default();
        store.install(&root,old(),&known,&Plan::New).unwrap();
        assert_eq!(store.export_loaded(&root,&id,&known).unwrap().bytes(),old().bytes());
        assert!(store.export_loaded(&root,"../private",&known).is_err());
        let approval=store.plan(&root,&new(),&known).unwrap();
        assert!(store.install(&root,new(),&known,&Plan::New).is_err());
        assert!(matches!(store.install(&root,new(),&known,&approval).unwrap(),InstallResult::Pending(_)));
        assert!(store.plan(&root,&old(),&known).is_err());
        assert!(store.plan(&root,&new(),&known).is_err());
        assert_eq!(version(&store).as_deref(),Some("1.0.0"));
        let restart=InstalledPlugins::default();
        assert_eq!(version(&restart).as_deref(),Some("1.1.0"));
        assert!(restart.removal(&root,&id,&known,Some(&old().summary().sha256)).is_err());
        let current=restart.removal(&root,&id,&known,None).unwrap();
        restart.removal(&root,&id,&known,Some(&current.sha256)).unwrap();
        assert_eq!(version(&restart).as_deref(),Some("1.1.0"));
        let after=InstalledPlugins::default();
        assert!(version(&after).is_none());
        assert!(after.export_loaded(&root,&id,&known).is_err());
        assert_eq!(restart.export_loaded(&root,&id,&known).unwrap().bytes(),new().bytes());
        assert_eq!(fs::read(original()).unwrap(),old().bytes());
        assert_eq!(fs::read(unrelated).unwrap(),b"keep project data");
        let approval=after.plan(&root,&old(),&known).unwrap();
        assert!(matches!(approval,Plan::Reinstall));
        assert!(matches!(after.install(&root,old(),&known,&approval).unwrap(),InstallResult::Pending(_)));
        assert!(version(&after).is_none());
        assert_eq!(version(&InstalledPlugins::default()).as_deref(),Some("1.0.0"));
    }

    #[test]
    fn hot_trial_uses_exact_approved_version_and_retires_tokens_on_abort_or_commit() {
        let app=tempfile::tempdir().unwrap();
        let root=fs::canonicalize(app.path()).unwrap();
        let known=BTreeSet::new();
        let read=|data:&str|plugin_stage::verify(STANDARD.decode(data.trim()).unwrap(),&known).unwrap();
        let old=||read(include_str!("../../tests/fixtures/tauri-format2-active-sample.b64"));
        let new=||read(include_str!("../../tests/fixtures/tauri-format2-update-sample.b64"));
        let id=old().summary().id.clone();
        let store=InstalledPlugins::default();
        let InstallResult::Immediate(p)=store.install(&root,old(),&known,&Plan::New).unwrap() else {panic!("install")};
        let stage=||{
            let approval=store.plan(&root,&new(),&known).unwrap();
            assert!(matches!(store.install(&root,new(),&known,&approval).unwrap(),InstallResult::Pending(_)));
        };
        let script=|p:&Package| format!("/{}{}",p.script_base.strip_prefix(ORIGIN).unwrap(),p.manifest["entry"].as_str().unwrap());
        let prior=script(&p);
        let doc=store.hot_scope().unwrap();
        stage();
        assert!(store.hot_begin(&root,&known,&id,"1.1.0",&p.script_base,"wrong-doc").is_err());
        assert!(store.hot_begin(&root,&known,&id,"1.1.0","stale",&doc).is_err());
        assert!(store.hot_begin(&root,&known,&id,"2.0.0",&p.script_base,&doc).is_err());
        let trial=store.hot_begin(&root,&known,&id,"1.1.0",&p.script_base,&doc).unwrap();
        let candidate=script(&trial.package);
        assert!(store.script("main",&candidate).is_some());
        assert!(store.script("child",&candidate).is_none());
        assert!(store.script("main",&prior).is_some());
        assert_eq!(store.list(&root,&known).unwrap().packages[0].manifest["version"],"1.0.0");
        assert!(store.hot_finish(&root,&known,"wrong",true,&doc).is_err());
        assert!(store.hot_begin(&root,&known,&id,"1.1.0",&p.script_base,&doc).is_err());
        store.invalidate_hot();
        assert!(store.hot_finish(&root,&known,&trial.ticket,true,&doc).is_err());
        assert!(store.script("main",&candidate).is_none());
        assert_eq!(InstalledPlugins::default().list(&root,&known).unwrap().packages[0].manifest["version"],"1.0.0");
        let old_doc=doc;
        let doc=store.hot_scope().unwrap();
        assert_ne!(old_doc,doc);
        stage();
        assert!(store.hot_begin(&root,&known,&id,"1.1.0",&p.script_base,&old_doc).is_err());
        let trial=store.hot_begin(&root,&known,&id,"1.1.0",&p.script_base,&doc).unwrap();
        assert!(store.hot_finish(&root,&known,&trial.ticket,false,&doc).unwrap());
        assert!(store.script("main",&script(&trial.package)).is_none());
        stage();
        let trial=store.hot_begin(&root,&known,&id,"1.1.0",&p.script_base,&doc).unwrap();
        assert!(store.hot_finish(&root,&known,&trial.ticket,true,&doc).unwrap());
        assert!(store.hot_finish(&root,&known,&trial.ticket,true,&doc).is_err());
        assert!(store.script("main",&prior).is_none());
        assert!(store.script("main",&script(&trial.package)).is_some());
        assert_eq!(store.list(&root,&known).unwrap().packages[0].manifest["version"],"1.1.0");
        assert_eq!(InstalledPlugins::default().list(&root,&known).unwrap().packages[0].manifest["version"],"1.1.0");
    }
    #[test]
    fn ordinary_theme_approved_zip_restart_and_hot_trial_are_exact() {
        use base64::{Engine as _,engine::general_purpose::STANDARD};
        let app=tempfile::tempdir().unwrap();
        let root=fs::canonicalize(app.path()).unwrap();
        let known=BTreeSet::new();
        let read=|s:&str|plugin_stage::verify(STANDARD.decode(s.trim()).unwrap(),&known).unwrap();
        let old=||read(include_str!("../../tests/fixtures/tauri-format2-theme-hot-12.b64"));
        let new=||read(include_str!("../../tests/fixtures/tauri-format2-theme-hot-20.b64"));
        let id=old().summary().id.clone();
        assert!(hot_eligible(&old().files().manifest)&&hot_eligible(&new().files().manifest));
        let version=|store:&InstalledPlugins|store.list(&root,&known).unwrap().packages[0].manifest["version"].as_str().unwrap().to_owned();
        let marker=root.join("unrelated-project");
        fs::write(&marker,b"unchanged").unwrap();
        let store=InstalledPlugins::default();
        store.install(&root,old(),&known,&Plan::New).unwrap();
        let approval=store.plan(&root,&new(),&known).unwrap();
        assert!(matches!(store.install(&root,new(),&known,&approval).unwrap(),InstallResult::Pending(_)));
        assert_eq!(version(&store),"1.2.0");
        assert_eq!(version(&InstalledPlugins::default()),"2.0.0");
        let prior=store.list(&root,&known).unwrap().packages[0].clone();
        let doc=store.hot_scope().unwrap();
        let trial=store.hot_begin(&root,&known,&id,"2.0.0",&prior.script_base,&doc).unwrap();
        assert_eq!(trial.package.manifest["version"],"2.0.0");
        assert!(store.hot_finish(&root,&known,&trial.ticket,false,&doc).unwrap());
        assert_eq!(version(&InstalledPlugins::default()),"1.2.0");
        let approval=store.plan(&root,&new(),&known).unwrap();
        store.install(&root,new(),&known,&approval).unwrap();
        let trial=store.hot_begin(&root,&known,&id,"2.0.0",&prior.script_base,&doc).unwrap();
        assert!(store.hot_finish(&root,&known,&trial.ticket,true,&doc).unwrap());
        assert_eq!(version(&store),"2.0.0");
        assert_eq!(version(&InstalledPlugins::default()),"2.0.0");
        assert_eq!(store.export_loaded(&root,&id,&known).unwrap().bytes(),new().bytes());
        assert_eq!(fs::read(marker).unwrap(),b"unchanged");
        let mut effects=new().files().manifest.clone();
        effects["requiresCore"]=serde_json::json!(["ui.theme","io"]);
        assert!(!hot_eligible(&effects));
    }

    #[test]
    fn hot_contract_rejects_window_super_task_theme_and_dependency_manifests() {
        let base=serde_json::json!({"pluginType":"extension"});
        assert!(hot_eligible(&base));
        for (key,value) in [
            ("window",serde_json::json!({"activity":"demo"})),
            ("defaultSuper",serde_json::json!(true)),
            ("tasks",serde_json::json!([{"id":"test"}])),
            ("pluginType",serde_json::json!("theme")),
            ("pluginDependencies",serde_json::json!([{"id":"x"}])),
            ("systemCritical",serde_json::json!(true)),
            ("algorithmProvider",serde_json::json!(true)),
        ] {
            let mut m=base.clone();m[key]=value;
            assert!(!hot_eligible(&m),"{key}");
        }
    }

}
