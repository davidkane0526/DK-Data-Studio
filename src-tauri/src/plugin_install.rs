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
    #[serde(rename="trialIds",skip_serializing_if="Vec::is_empty")]
    pub trial_ids:Vec<String>,
}

#[derive(Clone, Serialize)]
pub struct EntryError { file: String, error: String }

#[derive(Serialize)]
#[serde(untagged)]
pub enum InstallResult { Immediate(Package), Pending(Pending) }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending { pub id: String, pub pending_version: String, pub package_digest:String, pub restart_required: bool }

pub enum Plan { New, Update(PackageSummary), Reinstall }

impl Plan {
    fn revision(&self) -> &str {
        match self { Self::New => "", Self::Update(p) => &p.sha256, Self::Reinstall => "removed" }
    }
}

struct Loaded { token: String, digest: String, declared: BTreeSet<String>, package: Package }

#[derive(Default)]
struct Session { rows: BTreeMap<String, Loaded>, errors: Option<Vec<EntryError>>, document_token: Option<String>, hot: Option<HotTrial>, top_trial: Option<ApprovedTopTrial>, top_retry:BTreeMap<String,(String,String,String)>, #[cfg(all(windows,feature="top-ci"))] main_fixture:Option<MainFixtureTrial> }

struct ApprovedTopTrial {
    previous_owner:crate::activity_hot_owner::Owner,
    product:bool,
    id:String,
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

// Exact first ordinary cooperative subtype. A route registration in main
// owns no task, algorithm or device grant; ExternalActivity::make enforces
// the same native ZIP/window scope again for the old and candidate bytes.
fn cooperative_route(m:&Value,activity:&str)->bool{
    m["pluginType"]=="tool"&&m["workspace"]["role"]=="top"&&m["workspace"]["routeOnly"]==true&&
        m["workspace"]["activity"]==activity&&m["window"]["artifactHydration"]=="live"&&
        m["systemCritical"]!=true&&m["defaultSuper"]!=true&&m["workspace"]["defaultSuper"]!=true&&
        crate::external_activity::manifest_activity(m)==Some(activity)&&
        m["capabilities"].as_array().is_some_and(|v|v.iter().any(|x|x=="top.cooperative-hot-update"))
}
fn same_top_manifest(old:&Value,next:&Value)->bool{
    let mut before=old.clone();let mut after=next.clone();
    let (Some(b),Some(a))=(before.as_object_mut(),after.as_object_mut())else{return false};
    b.remove("version");a.remove("version");before==after
}
// Opt-in stateless single-version provider with no additional native grants.
fn cooperative_algorithm(m:&Value)->bool{
    let empty=|v:&Value|v.is_null()||v.as_array().is_some_and(|a|a.is_empty());
    let word=|v:&Value|v.as_str().is_some_and(|x|!x.is_empty()&&x.bytes().next().is_some_and(|b|b.is_ascii_alphanumeric())&&x.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'.'|b'_'|b'-')));
    let a=&m["algorithmProvides"][0];
    m["pluginType"]=="algorithm"&&m["algorithmProvider"]==true&&
        m["requiresCore"]==serde_json::json!(["analysis.algorithms"])&&
        m["capabilities"]==serde_json::json!(["analysis.algorithm.cooperative-hot-update"])&&
        m["algorithmProvides"].as_array().is_some_and(|xs|xs.len()==1)&&
        word(&a["category"])&&word(&a["id"])&&a["title"].as_str().is_some_and(|x|!x.is_empty()&&x.trim()==x)&&a["version"]==m["version"]&&
        m["algorithmCategories"]==serde_json::json!([a["category"]])&&
        m["entry"].is_string()&&m["scripts"]==serde_json::json!([m["entry"]])&&
        m["systemCritical"]!=true&&m["defaultSuper"]!=true&&
        ["window","workspace","data","ui","platformPresentation"].iter().all(|k|m[*k].is_null())&&
        ["tasks","styles","dependencies","pluginDependencies"].iter().all(|k|empty(&m[*k]))
}
fn compatible_algorithm(old:&Value,next:&Value)->bool{
    if !cooperative_algorithm(old)||!cooperative_algorithm(next){return false;}
    let version=|m:&Value|m["version"].as_str().and_then(|v|semver::Version::parse(v).ok());
    let (Some(from),Some(to))=(version(old),version(next))else{return false;};
    if !to.cmp_precedence(&from).is_gt(){return false;}
    let mut normalized=next.clone();
    normalized["version"]=old["version"].clone();
    normalized["algorithmProvides"][0]["version"]=old["algorithmProvides"][0]["version"].clone();
    normalized==*old
}
pub(crate) fn hot_eligible(m: &Value) -> bool {
    if cooperative_algorithm(m){return true;}
    // Ordinary extension/theme path remains unchanged; no task or platform provider.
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

include!("external_dkts_revision.rs");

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
        if matches.next().is_some() || session.top_trial.as_ref().is_some_and(|trial|row.package.manifest["id"].as_str().is_some_and(|id|id.eq_ignore_ascii_case(&trial.id))) || session.hot.as_ref().is_some_and(|trial|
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
            let (mut candidates, mut errors) = scan(app_dir, builtins)?;
            // A signed external trial may fail immutable ZIP verification at
            // cold startup. Recover only its exact previous approved revision
            // under the store lock; other failed packages are untouched.
            if errors.iter().any(|row|row.file==crate::official_dkts_plugin::EXTERNAL_ID){
                let root=app_dir.join(STORE);
                if let Ok(Some(message))=plugin_revision::recover_failed_external_trial(&root,builtins){
                    (candidates,errors)=scan(app_dir,builtins)?;
                    errors.push(EntryError{file:crate::official_dkts_plugin::EXTERNAL_ID.into(),error:message});
                }
            }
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
        let trial_ids=external_trial_ids(app_dir,&session);
        Ok(Catalog { packages,errors:session.errors.clone().unwrap_or_default(),trial_ids })
    }

    // Host-owned recipe lookup only, not a renderer command or general asset path.
    pub(crate) fn resource_asset(&self, app_dir:&Path, builtins:&BTreeSet<String>, id:&str, asset:&str) -> Result<Option<Option<Vec<u8>>>,String> {
        let session=self.catalog_session(app_dir,builtins)?;
        // The new recipe is embedded-only and must not activate from a
        // renderer-visible but unconfirmed external trial archive.
        if asset=="resources/kult-v2.json"&&(session.top_trial.as_ref().is_some_and(|trial|trial.id==id)||session.hot.as_ref().is_some_and(|trial|trial.id==id)||external_trial_ids(app_dir,&session).iter().any(|trial|trial==id)){
            return Ok(Some(None));
        }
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
                return Ok(InstallResult::Pending(Pending {id:candidate.summary().id.clone(),pending_version:candidate.summary().version.clone(),package_digest:candidate.summary().sha256.clone(),restart_required:true}));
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
        if session.hot.is_some()||session.top_trial.is_some(){return Err("另一个插件正在热更新。".into());}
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
            !hot_eligible(&next.files().manifest) ||
            (previous.package.manifest["pluginType"]=="algorithm"&&!compatible_algorithm(&previous.package.manifest,&next.files().manifest)) {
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
    pub fn top_fixture_begin(&self,app_dir:&Path,builtins:&BTreeSet<String>,next:Candidate,owner:&crate::activity_hot_owner::Owner,
        grant:String)->Result<(String,String,crate::external_activity::ExternalActivity),String>{
        const ID:&str="org.dkds.fixture.nativetop";
        if std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||
            std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted")||
            !matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("native-top-hot-candidate-proof"|"native-top-hot-registry-proof")){
            return Err("TOP candidate is hosted-fixture only".into());
        }
        // This fixture uses the exact same approved durable selector as a
        // local ZIP update, rather than admitting raw candidate bytes into
        // the isolated TOP loader. The caller is still the fixed hosted proof.
        let digest=next.summary().sha256.clone();
        let version=next.summary().version.clone();
        if next.summary().id!=ID||owner.plugin_id!=ID{return Err("Fixture ZIP identity mismatch".into());}
        let approval=self.plan(app_dir,&next,builtins)?;
        if !matches!(self.install(app_dir,next,builtins,&approval)?,InstallResult::Pending(_)){
            return Err("Fixture candidate did not stage an update".into());
        }
        self.begin_approved_top_trial(app_dir,builtins,owner,&version,&digest,grant)
    }

    // Read-only admission for a hidden, exact already-approved ordinary
    // route owner. It never switches the durable selector or creates a new
    // revision/grant. The real checkpoint trial repeats all checks.
    pub(crate) fn approved_route_candidate(&self,app_dir:&Path,builtins:&BTreeSet<String>,id:&str,activity:&str,
        approved_version:&str,approved_digest:&str)->Result<bool,String>{
        let key=id.to_ascii_lowercase();
        if !plugin_stage::wire_id(id)||builtins.contains(&key)||id=="org.dkds.fixture.nativetop"{return Ok(false);}
        let session=self.catalog_session(app_dir,builtins)?;
        if session.hot.is_some()||session.top_trial.is_some(){return Ok(false);}
        let Some(previous)=session.rows.get(&key).filter(|r|r.package.manifest["id"]==id&&cooperative_route(&r.package.manifest,activity))else{return Ok(false)};
        let Some(old_version)=previous.package.manifest["version"].as_str()else{return Ok(false)};
        if !semver::Version::parse(approved_version).ok().zip(semver::Version::parse(old_version).ok())
            .is_some_and(|(n,o)|n.cmp_precedence(&o).is_gt())||approved_digest==previous.digest{return Ok(false);}
        // Two catalog entries for the same activity cannot produce a safe owner.
        if session.rows.values().filter(|r|crate::external_activity::manifest_activity(&r.package.manifest)==Some(activity)).count()!=1{return Ok(false);}
        let root=create_store(app_dir)?;let _store_lock=plugin_revision::lock(&root)?;
        let dir=root.join(&key);
        let Some(selected)=plugin_revision::read(&dir,id,builtins)?else{return Ok(false)};
        let next=if selected.summary().sha256==approved_digest{selected}else if selected.summary().sha256==previous.digest&&
            session.top_retry.get(&key).is_some_and(|(old,version,digest)|old==&previous.digest&&version==approved_version&&digest==approved_digest){
            plugin_revision::locked_revision(&dir,id,approved_digest,builtins)?
        }else{return Ok(false)};
        if next.summary().id!=id||next.summary().version!=approved_version||next.summary().sha256!=approved_digest{return Ok(false);}
        let old=plugin_revision::locked_revision(&dir,id,&previous.digest,builtins)?;
        Ok(same_top_manifest(&old.files().manifest,&next.files().manifest)&&cooperative_route(&next.files().manifest,activity)&&
            crate::external_activity::ExternalActivity::make(&old.files().manifest,&old.files().files,String::new()).is_some()&&
            crate::external_activity::ExternalActivity::make(&next.files().manifest,&next.files().files,String::new()).is_some())
    }

    // Internal selector seam. Not a production command: the hosted fixture
    // and native tests exercise the exact already-approved ZIP only. A future
    // real owner route must prove its owner/checkpoint and isolation first.
    pub(crate) fn begin_approved_top_trial(&self,app_dir:&Path,builtins:&BTreeSet<String>,owner:&crate::activity_hot_owner::Owner,
        approved_version:&str,approved_digest:&str,grant:String)
        ->Result<(String,String,crate::external_activity::ExternalActivity),String>{
        let id=owner.plugin_id.as_str();let old_version=owner.version.as_str();
        if !plugin_stage::wire_id(id)||builtins.contains(&id.to_ascii_lowercase()){
            return Err("TOP trial requires an ordinary approved external ID".into());
        }
        let key=id.to_ascii_lowercase();
        let mut session=self.catalog_session(app_dir,builtins)?;
        if session.hot.is_some()||session.top_trial.is_some(){return Err("Plugin trial already open".into());}
        let previous=session.rows.get(&key).filter(|p|p.package.manifest["id"]==id&&p.package.manifest["version"]==old_version&&crate::external_activity::manifest_activity(&p.package.manifest)==Some(owner.activity_id.as_str()))
            .ok_or("Exact old TOP version unavailable")?;
        let previous_digest=previous.digest.clone();
        let root=create_store(app_dir)?;
        let store_lock=plugin_revision::lock(&root)?;
        let dir=root.join(&key);
        let selected=plugin_revision::read(&dir,id,builtins)?.ok_or("No approved TOP selector")?;
        let product=id!="org.dkds.fixture.nativetop";
        let next=if selected.summary().sha256==approved_digest{selected}else if product&&selected.summary().sha256==previous_digest&&
            session.top_retry.get(&key).is_some_and(|(old,version,digest)|old==&previous_digest&&version==approved_version&&digest==approved_digest){
            plugin_revision::locked_revision(&dir,id,approved_digest,builtins)?
        }else{return Err("No exact approved TOP update or retry".into());};
        if next.summary().id!=id||next.summary().version!=approved_version||next.summary().sha256!=approved_digest
            ||next.summary().sha256==previous_digest||!semver::Version::parse(approved_version).ok()
                .zip(semver::Version::parse(old_version).ok()).is_some_and(|(n,o)|n.cmp_precedence(&o).is_gt()){
            return Err("Approved TOP selector does not match exact requested update".into());
        }
        let old=plugin_revision::locked_revision(&dir,id,&previous_digest,builtins)?;
        // Strict first subtype: all ownership/capability/window/worker and
        // dependency metadata identical; only the version may change. Ordinary
        // task-backed TOP stays prohibited by ExternalActivity::make.
        let after=&next.files().manifest;
        if !same_top_manifest(&old.files().manifest,after)||!matches!(after["pluginType"].as_str(),Some("tool"|"workbench"))||
            product&&!cooperative_route(after,&owner.activity_id){
            return Err("TOP candidate ownership contract changed".into());
        }
        let candidate=checked(next.summary(),next.files().clone(),builtins,&session.rows.keys().cloned().collect())?;
        let external=crate::external_activity::ExternalActivity::make(&candidate.package.manifest,&candidate.package.files,grant)
            .ok_or("Approved candidate has no permitted scoped TOP grant")?;
        let digest=candidate.digest.clone();let ticket=hot_token()?;
        // Start/crash/abort all resolve the old selector until exact candidate
        // publication. The approved bytes remain immutable in the revision store.
        plugin_revision::select(&dir,Some(&old),builtins)?;
        if product{session.top_retry.insert(key.clone(),(previous_digest.clone(),approved_version.to_owned(),approved_digest.to_owned()));}
        session.top_trial=Some(ApprovedTopTrial{previous_owner:owner.clone(),product,id:key,ticket:ticket.clone(),previous_digest,candidate,_store_lock:store_lock});
        Ok((ticket,digest,external))
    }
    pub(crate) fn finish_approved_top_trial(&self,app_dir:&Path,builtins:&BTreeSet<String>,ticket:&str,owner:&crate::activity_hot_owner::Owner,keep:bool,defer_restart:bool)->Result<(),String>{
        let mut session=self.lock()?;
        let trial=session.top_trial.as_ref().filter(|t|t.ticket==ticket&&&t.previous_owner==owner).ok_or("TOP trial stale")?;
        if !keep&&!defer_restart{session.top_trial=None;return Ok(());}
        if defer_restart&&(!trial.product||keep){return Err("Invalid TOP restart defer".into());}
        let id=trial.candidate.package.manifest["id"].as_str().ok_or("TOP trial identity missing")?;
        let key=trial.id.clone();
        let dir=app_dir.join(STORE).join(&key);
        let old=plugin_revision::read(&dir,id,builtins)?.ok_or("TOP old selector missing")?;
        if old.summary().sha256!=trial.previous_digest||
            session.rows.get(&key).is_none_or(|p|p.digest!=trial.previous_digest){return Err("TOP old package changed".into());}
        let next=plugin_revision::locked_revision(&dir,id,&trial.candidate.digest,builtins)?;
        plugin_revision::select(&dir,Some(&next),builtins)?;
        let committed=session.top_trial.take().expect("exact TOP trial");
        if keep{session.rows.insert(key.clone(),committed.candidate);}
        session.top_retry.remove(&key);
        Ok(())
    }

    pub fn abandon_product_top_trial(&self,ticket:&str,owner:&crate::activity_hot_owner::Owner){
        if let Ok(mut session)=self.lock(){if session.top_trial.as_ref().is_some_and(|t|t.product&&t.ticket==ticket&&&t.previous_owner==owner){session.top_trial=None;}}
    }

    #[cfg(all(windows,feature="top-ci"))]
    pub fn main_fixture_begin(&self,app_dir:&Path,builtins:&BTreeSet<String>,next:Candidate)->Result<(String,String,String),String>{
        const ID:&str="org.dkds.fixture.mainhot";
        if !crate::main_hot_fixture::selected(){return Err("Main hot fixture denied".into());}
        let mut session=self.catalog_session(app_dir,builtins)?;
        if session.hot.is_some()||session.top_trial.is_some()||session.main_fixture.is_some(){return Err("Competing plugin update".into());}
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
        if let Ok(mut session)=self.lock() { session.document_token=None; session.hot=None; session.top_trial=None; }
    }

    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    pub fn with_update_idle<T>(&self,f:impl FnOnce()->Result<T,String>)->Result<T,String>{
        let session=self.0.try_lock().map_err(|_|"插件正在更新。".to_owned())?;
        if session.hot.is_some()||session.top_trial.is_some(){return Err("插件正在热更新。".into());}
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
    fn approved_external_top_selector_retains_exact_owner_and_rolls_back_or_commits_without_main_candidate_grant(){
        let app=tempfile::tempdir().unwrap();
        let root=fs::canonicalize(app.path()).unwrap();
        let known=BTreeSet::new();
        let read=|s:&str|plugin_stage::verify(STANDARD.decode(s.trim()).unwrap(),&known).unwrap();
        let old=||read(include_str!("../../tests/fixtures/tauri-format2-hot-owner-sample.b64"));
        let new=||read(include_str!("../../tests/fixtures/tauri-format2-hot-candidate-sample.b64"));
        let id=old().summary().id.clone();
        let digest=new().summary().sha256.clone();
        let owner=crate::activity_hot_owner::Owner{plugin_id:id.clone(),owner_id:"tab".into(),project_id:"project".into(),
            tab_id:"tab".into(),activity_id:"fixture-native-top".into(),session_id:"dkds-top-old".into(),
            document_generation:"old-generation".into(),version:"1.0.0".into()};
        let version=|store:&InstalledPlugins|store.list(&root,&known).unwrap().packages[0].manifest["version"].as_str().unwrap().to_owned();
        let store=InstalledPlugins::default();
        store.install(&root,old(),&known,&Plan::New).unwrap();
        let old_grant=store.external_activity("fixture-native-top","old-grant".to_owned()).unwrap();
        let prior_script=old_grant.script("/old-grant/plugin.js").unwrap();
        let acknowledge=|store:&InstalledPlugins|{
            let plan=store.plan(&root,&new(),&known).unwrap();
            assert!(matches!(store.install(&root,new(),&known,&plan).unwrap(),InstallResult::Pending(_)));
        };
        let marker=root.join("unrelated-project");
        fs::write(&marker,b"preserve").unwrap();
        acknowledge(&store);
        assert_eq!(version(&store),"1.0.0");
        assert_eq!(version(&InstalledPlugins::default()),"1.1.0");
        assert!(store.begin_approved_top_trial(&root,&known,&owner,"1.1.0","wrong-digest","candidate-grant".into()).is_err());
        // Wrong request must not discard the already approved restart choice.
        assert_eq!(version(&InstalledPlugins::default()),"1.1.0");
        let (ticket,granted,candidate)=store.begin_approved_top_trial(&root,&known,&owner,"1.1.0",&digest,"candidate-grant".into()).unwrap();
        assert_eq!(granted,digest);
        assert_eq!(candidate.spec["version"],"1.1.0");
        assert_eq!(candidate.script("/candidate-grant/plugin.js").unwrap(),new().files().files["plugin.js"]);
        assert!(candidate.script("/old-grant/plugin.js").is_none());
        assert!(old_grant.script("/candidate-grant/plugin.js").is_none());
        assert_eq!(old_grant.script("/old-grant/plugin.js").unwrap(),prior_script);
        assert!(store.script("main","/candidate-grant/plugin.js").is_none());
        assert!(store.external_activity("fixture-native-top","another-grant".to_owned()).is_none());
        assert_eq!(version(&store),"1.0.0");
        assert_eq!(version(&InstalledPlugins::default()),"1.0.0");
        assert!(store.finish_approved_top_trial(&root,&known,"wrong-ticket",&owner,true,false).is_err());
        let mut foreign=owner.clone();foreign.document_generation="reloaded".into();
        assert!(store.finish_approved_top_trial(&root,&known,&ticket,&foreign,true,false).is_err());
        assert!(store.finish_approved_top_trial(&root,&known,&ticket,&foreign,false,false).is_err());
        store.finish_approved_top_trial(&root,&known,&ticket,&owner,false,false).unwrap();
        assert_eq!(version(&InstalledPlugins::default()),"1.0.0");
        assert!(store.external_activity("fixture-native-top","fresh-old".to_owned()).is_some());
        // A separate reviewed trial can commit only its own exact ticket.
        acknowledge(&store);
        let (ticket,_,_)=store.begin_approved_top_trial(&root,&known,&owner,"1.1.0",&digest,"next-grant".into()).unwrap();
        store.finish_approved_top_trial(&root,&known,&ticket,&owner,true,false).unwrap();
        assert!(store.finish_approved_top_trial(&root,&known,&ticket,&owner,true,false).is_err());
        assert_eq!(version(&store),"1.1.0");
        assert_eq!(version(&InstalledPlugins::default()),"1.1.0");
        assert_eq!(fs::read(marker).unwrap(),b"preserve");
        // Do not accidentally enable a task-backed ordinary TOP descriptor.
        let mut manifest=new().files().manifest.clone();
        manifest["tasks"]=serde_json::json!([{"id":"worker","entry":"plugin.js"}]);
        assert!(crate::external_activity::ExternalActivity::make(&manifest,&new().files().files,"denied".into()).is_none());
    }

    #[test]
    fn ordinary_route_exact_approved_failure_retry_and_restart_defer(){
        let app=tempfile::tempdir().unwrap();let root=fs::canonicalize(app.path()).unwrap();let known=BTreeSet::new();
        let read=|s:&str|plugin_stage::verify(STANDARD.decode(s.trim()).unwrap(),&known).unwrap();
        let old=||read(include_str!("../../tests/fixtures/tauri-format2-cooperative-route-old.b64"));
        let next=||read(include_str!("../../tests/fixtures/tauri-format2-cooperative-route-good.b64"));
        let owner=crate::activity_hot_owner::Owner{plugin_id:"com.example.cooperative-route-tool".into(),owner_id:"tab".into(),project_id:"p".into(),tab_id:"tab".into(),
            activity_id:"sdk-cooperative-route-tool".into(),session_id:"old".into(),document_generation:"g".into(),version:"1.0.0".into()};
        let store=InstalledPlugins::default();store.install(&root,old(),&known,&Plan::New).unwrap();
        let plan=store.plan(&root,&next(),&known).unwrap();let digest=next().summary().sha256.clone();
        let approved=|s:&InstalledPlugins,v:&str,d:&str|s.approved_route_candidate(&root,&known,&owner.plugin_id,&owner.activity_id,v,d).unwrap();
        assert!(!approved(&store,"1.2.0",&digest));
        assert!(matches!(store.install(&root,next(),&known,&plan).unwrap(),InstallResult::Pending(Pending{package_digest,..}) if package_digest==digest));
        assert!(approved(&store,"1.2.0",&digest));
        assert!(!approved(&store,"1.2.0",&"a".repeat(64)));
        assert!(!approved(&store,"1.0.0",&digest));
        assert!(!store.approved_route_candidate(&root,&known,&owner.plugin_id,"wrong-activity","1.2.0",&digest).unwrap());
        assert!(!store.approved_route_candidate(&root,&known,"other.plugin",&owner.activity_id,"1.2.0",&digest).unwrap());
        let version=|s:&InstalledPlugins|s.list(&root,&known).unwrap().packages[0].manifest["version"].as_str().unwrap().to_owned();
        // A preflight cannot change selection: the running registration is
        // still old and a normal restart still sees the approved next ZIP.
        assert_eq!(version(&store),"1.0.0");assert_eq!(version(&InstalledPlugins::default()),"1.2.0");
        let (ticket,grant,candidate)=store.begin_approved_top_trial(&root,&known,&owner,"1.2.0",&digest,"grant".into()).unwrap();
        assert_eq!(grant,digest);assert_eq!(candidate.spec["version"],"1.2.0");
        assert_eq!(version(&InstalledPlugins::default()),"1.0.0");
        store.finish_approved_top_trial(&root,&known,&ticket,&owner,false,false).unwrap(); // actual activation failure
        assert_eq!(version(&store),"1.0.0");assert_eq!(version(&InstalledPlugins::default()),"1.0.0");
        assert!(approved(&store,"1.2.0",&digest)); // exact recorded retry, not a new approval
        assert!(store.begin_approved_top_trial(&root,&known,&owner,"1.2.0",&"a".repeat(64),"wrong".into()).is_err());
        let (ticket,_,_)=store.begin_approved_top_trial(&root,&known,&owner,"1.2.0",&digest,"retry".into()).unwrap(); // exact reviewed ZIP, no plan/install again
        store.finish_approved_top_trial(&root,&known,&ticket,&owner,false,true).unwrap(); // not executed; approved restart
        assert_eq!(version(&store),"1.0.0");assert_eq!(version(&InstalledPlugins::default()),"1.2.0");
        let (ticket,_,_)=store.begin_approved_top_trial(&root,&known,&owner,"1.2.0",&digest,"next".into()).unwrap();
        store.finish_approved_top_trial(&root,&known,&ticket,&owner,true,false).unwrap();
        assert_eq!(version(&store),"1.2.0");assert_eq!(version(&InstalledPlugins::default()),"1.2.0");
        assert!(!approved(&store,"1.2.0",&digest));
    }

    #[test]
    #[ignore = "Requires exact disposable generated ZIPs from the Python CLI"]
    fn generated_pure_table_exact_approved_native_worker_trial(){
        let app=tempfile::tempdir().unwrap();let root=fs::canonicalize(app.path()).unwrap();let known=BTreeSet::new();
        let load=|key:&str|plugin_stage::verify(fs::read(std::env::var_os(key).expect("generated fixture path")).unwrap(),&known).unwrap();
        let old=||load("DKDS_GENERATED_PROOF_OLD");let next=||load("DKDS_GENERATED_PROOF_NEXT");
        let old_pkg=old();let manifest=&old_pkg.files().manifest;
        let id=old_pkg.summary().id.clone();let activity=manifest["workspace"]["activity"].as_str().unwrap().to_owned();
        let worker="generated-table-transform-run-workflow.js";
        assert!(crate::external_activity::pure_table_task(manifest));
        let owner=crate::activity_hot_owner::Owner{plugin_id:id.clone(),owner_id:"tab".into(),project_id:"p".into(),tab_id:"tab".into(),
            activity_id:activity.clone(),session_id:"old".into(),document_generation:"g".into(),version:"1.0.0".into()};
        let check_scope=|candidate:&crate::external_activity::ExternalActivity,pkg:&plugin_stage::Candidate|{
            assert_eq!(candidate.spec["packageFiles"][worker],pkg.files().files[worker]);
            assert!(candidate.spec["packageFiles"]["plugin.js"].is_null());
            assert!(candidate.spec["taskCoreSources"].is_null());
            assert_eq!(candidate.spec["packageManifest"],pkg.files().manifest);
        };
        let mut denied=manifest.clone();denied["tasks"][0]["imports"]=serde_json::json!(["other.js"]);
        assert!(crate::external_activity::ExternalActivity::make(&denied,&old_pkg.files().files,"deny".into()).is_none());
        denied=manifest.clone();denied["capabilities"]=serde_json::json!(["top.cooperative-hot-update"]);
        assert!(crate::external_activity::ExternalActivity::make(&denied,&old_pkg.files().files,"deny".into()).is_none());
        denied=manifest.clone();denied["requiresCore"].as_array_mut().unwrap().push(serde_json::json!("io"));
        assert!(crate::external_activity::ExternalActivity::make(&denied,&old_pkg.files().files,"deny".into()).is_none());
        let mut extra=old_pkg.files().files.clone();extra.insert("unlisted.js".into(),"unlisted".into());
        assert!(crate::external_activity::ExternalActivity::make(manifest,&extra,"deny".into()).is_none());
        let store=InstalledPlugins::default();store.install(&root,old(),&known,&Plan::New).unwrap();
        let initial=store.external_activity(&activity,"old-grant".into()).unwrap();check_scope(&initial,&old_pkg);
        let row=store.list(&root,&known).unwrap().packages.remove(0);
        let main_path=format!("/{}{}",row.script_base.strip_prefix(ORIGIN).unwrap(),worker);
        assert!(store.script("main",&main_path).is_none(),"worker is not in the main script grant");
        let mut owner_spec=initial.spec.clone();owner_spec["packageDigest"]=serde_json::json!(old_pkg.summary().sha256);
        let request=serde_json::from_value(serde_json::json!({"activityId":activity,"projectTabId":"tab","title":"Disposable",
            "project":{"format":"dk-data-studio-project","schemaVersion":3,"host":{"projectId":"p"},"plugins":{}},
            "artifactSnapshot":[],"artifactRevision":4})).unwrap();
        let session=crate::activity_session::Session::new("dkds-top-generated-old".into(),request,owner_spec).unwrap();
        assert_eq!(session.bootstrap().unwrap()["hotUpdateOwnerSupported"],true);
        assert_eq!(session.hot_owner_identity().unwrap().project_id,"p");
        let marker=root.join("unrelated-measurement");fs::write(&marker,b"protected synthetic raw").unwrap();
        let plan=store.plan(&root,&next(),&known).unwrap();let digest=next().summary().sha256.clone();
        assert!(matches!(store.install(&root,next(),&known,&plan).unwrap(),InstallResult::Pending(Pending{package_digest,..}) if package_digest==digest));
        assert!(store.approved_route_candidate(&root,&known,&id,&activity,"1.0.1",&digest).unwrap());
        assert!(!store.approved_route_candidate(&root,&known,&id,&activity,"1.0.1",&"a".repeat(64)).unwrap());
        let version=|s:&InstalledPlugins|s.list(&root,&known).unwrap().packages[0].manifest["version"].as_str().unwrap().to_owned();
        let (ticket,grant,candidate)=store.begin_approved_top_trial(&root,&known,&owner,"1.0.1",&digest,"candidate-grant".into()).unwrap();
        assert_eq!(grant,digest);check_scope(&candidate,&next());assert_eq!(version(&InstalledPlugins::default()),"1.0.0");
        assert!(store.external_activity(&activity,"other-grant".into()).is_none());
        store.finish_approved_top_trial(&root,&known,&ticket,&owner,false,false).unwrap();
        assert_eq!(version(&store),"1.0.0");assert_eq!(version(&InstalledPlugins::default()),"1.0.0");
        assert!(store.begin_approved_top_trial(&root,&known,&owner,"1.0.1",&"a".repeat(64),"wrong".into()).is_err());
        let recovered=store.external_activity(&activity,"recovered-old".into()).unwrap();check_scope(&recovered,&old_pkg);
        let (ticket,_,candidate)=store.begin_approved_top_trial(&root,&known,&owner,"1.0.1",&digest,"retry-grant".into()).unwrap();check_scope(&candidate,&next());
        store.finish_approved_top_trial(&root,&known,&ticket,&owner,true,false).unwrap();
        assert_eq!(version(&store),"1.0.1");assert_eq!(version(&InstalledPlugins::default()),"1.0.1");
        assert_eq!(store.export_loaded(&root,&id,&known).unwrap().bytes(),next().bytes());
        assert_eq!(fs::read(marker).unwrap(),b"protected synthetic raw");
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
    fn cooperative_algorithm_requires_exact_versioned_identity_and_no_other_effects(){
        let old=serde_json::json!({"id":"org.example.algorithm","version":"1.0.0","pluginType":"algorithm","algorithmProvider":true,
            "requiresCore":["analysis.algorithms"],"capabilities":["analysis.algorithm.cooperative-hot-update"],
            "algorithmProvides":[{"category":"transform","id":"scale","version":"1.0.0","title":"Scale"}],"algorithmCategories":["transform"],
            "entry":"plugin.js","scripts":["plugin.js"]});
        let mut next=old.clone();next["version"]="1.1.0".into();next["algorithmProvides"][0]["version"]="1.1.0".into();
        assert!(hot_eligible(&old)&&hot_eligible(&next)&&compatible_algorithm(&old,&next));
        assert!(!compatible_algorithm(&old,&old));
        assert!(!compatible_algorithm(&next,&old));
        let mut metadata=next.clone();metadata["algorithmProvides"][0]["title"]="Other".into();
        assert!(hot_eligible(&metadata));assert!(!compatible_algorithm(&old,&metadata));
        for (key,value) in [("tasks",serde_json::json!([{"id":"task"}])),("window",serde_json::json!({})),("capabilities",serde_json::json!(["analysis.algorithm.cooperative-hot-update","io"])),("pluginDependencies",serde_json::json!([{"id":"other"}]))]{
            let mut bad=next.clone();bad[key]=value;assert!(!hot_eligible(&bad));assert!(!compatible_algorithm(&old,&bad));
        }
        let mut bad=next.clone();bad["algorithmProvides"][0]["id"]="different".into();
        assert!(hot_eligible(&bad));assert!(!compatible_algorithm(&old,&bad));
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
