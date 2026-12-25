use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const BOOTSTRAP_LIMIT: usize = 32 * 1024 * 1024;
const TRANSFER_LIMIT: usize = 16 * 1024 * 1024;
const CLOSE_RETRY: Duration = Duration::from_secs(15);
pub const LABEL_PREFIX: &str = "dkds-top-";
pub const PAGE: &str = "src/plugin-window/index.html";

#[derive(Clone,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct AutomaticPulse { pub version:String,pub package_digest:String }
#[derive(Clone,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct AutomaticExternal { pub plugin_id:String,pub version:String,pub package_digest:String }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenRequest {
    activity_id: String,
    project_tab_id: String,
    title: String,
    project: Value,
    artifact_snapshot: Option<Vec<Value>>,
    artifact_revision: u64,
    #[serde(default)] automatic_pulse:Option<AutomaticPulse>,
    #[serde(default)] automatic_external:Option<AutomaticExternal>,
}

impl OpenRequest {
    pub fn automatic_pulse(&self)->Option<&AutomaticPulse>{self.automatic_pulse.as_ref()}
    pub fn automatic_external(&self)->Option<&AutomaticExternal>{self.automatic_external.as_ref()}
    pub fn activity_id(&self) -> &str { &self.activity_id }
    pub fn project_tab_id(&self) -> &str { &self.project_tab_id }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FinalSnapshot {
    plugin_state: Value,
    artifact_delta: Option<Value>,
    #[serde(rename = "final")]
    final_: bool,
}

#[derive(PartialEq)]
enum Phase {
    Loading,
    Ready,
    Failed,
    Collecting(Instant),
    Pending,
    Applied,
}

#[derive(PartialEq, Debug)]
pub enum CloseAction {
    DestroyLoading,
    Capture,
    Wait,
}

pub struct Session {
    pub label: String,
    external: Option<crate::external_activity::ExternalActivity>,
    activity_id: String,
    tab_id: String,
    observation_project: Option<String>,
    observation_bundled: bool,
    plugin_id: String,
    hot_owner: Option<crate::activity_hot_owner::Owner>,
    signed_bundled_owner: bool,
    signed_bundled_candidate: bool,
    signed_bundled_digest:Option<String>,
    automatic_pulse:Option<AutomaticPulse>,
    automatic_external:Option<AutomaticExternal>,
    hot: crate::activity_hot_owner::Broker,
    fixture_seed: Option<Value>,
    live_hot_baseline: Option<LiveHotBaseline>,
    candidate_reserved: Option<String>,
    candidate: Option<crate::activity_hot_candidate::Trial>,
    retired: bool,
    retired_ticket: Option<String>,
    persistence: String,
    bootstrap: Value,
    phase: Phase,
    pending: Option<(String, Value)>,
    checkpoint: Option<(String, Value, [u8;32])>,
    checkpoint_receipt: Option<(String, bool, bool, [u8;32])>,
    last_checkpoint_receipt: Option<(String, bool, bool, bool, [u8;32], u64)>,
    checkpoint_sequence: u64,
    close_after_checkpoint: bool,
    checkpoint_focus_pending: bool,
    owner_import_contract: Option<Value>,
    import_sequence: u64,
    owner_import: Option<(String,Value)>,
    owner_import_receipt: Option<(String,bool)>,
    owner_import_last: Option<(String,bool,bool,u64)>,
    owner_import_focus_pending: bool,
    live_owner_artifacts: bool,
    owner_ack: u64,
    owner_pending: Option<(u64, Value)>,
}

fn bounded_project_key(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 && !value.chars().any(char::is_control)
}

fn limit_json<T:Serialize+?Sized>(value: &T, cap: usize) -> Result<(), String> {
    struct Counter(usize);
    impl std::io::Write for Counter {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            if bytes.len() > self.0 {
                return Err(std::io::Error::other("TOP message exceeds preview size limit"));
            }
            self.0 -= bytes.len();
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> { Ok(()) }
    }
    serde_json::to_writer(Counter(cap), value).map_err(|err| err.to_string())
}

// Derive the Core scoped import target only from the verified catalog. No
// renderer file seeds, importer IDs, arbitrary targets or path capabilities.
fn owner_import_contract(spec:&Value,plugin_id:&str)->Option<Value>{
    let manifest=&spec["packageManifest"];
    if manifest["id"].as_str()!=Some(plugin_id){return None;}
    let kind=manifest["pluginType"].as_str()?;
    let accepts=manifest["data"]["accepts"].as_array().cloned().unwrap_or_default();
    if kind!="workbench" && !(kind=="tool"&&manifest["workspace"]["role"].as_str().is_some_and(|r|r.eq_ignore_ascii_case("top"))&&!accepts.is_empty()){
        return None;
    }
    if accepts.len()>32||accepts.iter().any(|v|!v.as_str().is_some_and(|x|!x.is_empty()&&x.len()<=128&&!x.chars().any(char::is_control))){return None;}
    let label=manifest["workspace"]["title"].as_str().or_else(||manifest["name"].as_str()).unwrap_or(plugin_id);
    let icon=manifest["workspace"]["icon"].as_str().unwrap_or("◇");
    if label.len()>256||label.chars().any(char::is_control)||icon.len()>32||icon.chars().any(char::is_control){return None;}
    Some(json!({"consumerId":plugin_id,"label":label,"icon":icon,"accepts":accepts}))
}

// Only a verified native external descriptor can opt into the cooperative
// protocol. This grants no new data, device, worker or filesystem authority.
fn cooperative_external(spec:&Value)->bool {
    let manifest=&spec["packageManifest"];
    spec["source"]=="external"&&spec["artifactHydration"]=="live"&&spec["persistence"]=="project"&&
        manifest["id"]==spec["pluginId"]&&manifest["version"]==spec["version"]&&
        manifest["workspace"]["role"]=="top"&&manifest["workspace"]["routeOnly"]==true&&manifest["workspace"]["activity"]==spec["activity"]&&
        manifest["systemCritical"]!=true&&manifest["defaultSuper"]!=true&&manifest["workspace"]["defaultSuper"]!=true&&
        manifest["pluginType"]=="tool"&&
        crate::external_activity::manifest_activity(manifest)==spec["activity"].as_str()&&
        manifest["capabilities"].as_array().is_some_and(|v|v.iter().any(|x|x=="top.cooperative-hot-update"))
}
fn hot_digest(value:&Value)->Result<[u8;32],String>{
    use sha2::{Digest,Sha256};
    struct Sink(Sha256);
    impl std::io::Write for Sink {
        fn write(&mut self,bytes:&[u8])->std::io::Result<usize>{self.0.update(bytes);Ok(bytes.len())}
        fn flush(&mut self)->std::io::Result<()>{Ok(())}
    }
    let mut sink=Sink(Sha256::new());
    serde_json::to_writer(&mut sink,value).map_err(|_|"TOP witness encoding failed")?;
    Ok(sink.0.finalize().into())
}
// Native-owned witness, not a second project snapshot. Advance only on the
// existing exact acknowledged main<->TOP transfer. Any unsupported mutation
// is detected by the next all-row witness comparison and must defer.
struct LiveHotBaseline {
    initial_revision:u64, title:String, plugin_state:[u8;32], artifacts:Vec<(String,[u8;32])>,
}
impl LiveHotBaseline {
    fn row(row:&Value)->Result<(String,[u8;32]),String>{
        let id=row["id"].as_str().filter(|id|!id.is_empty()&&id.len()<=1024&&!id.chars().any(char::is_control))
            .ok_or("TOP witness artifact identity invalid")?;
        Ok((id.to_owned(),hot_digest(row)?))
    }
    fn new(bootstrap:&Value,id:&str)->Result<Self,String>{
        let mut witness=Self{initial_revision:bootstrap["artifactRevision"].as_u64().ok_or("TOP witness revision invalid")?,title:bootstrap["title"].as_str().unwrap_or("").to_owned(),
            plugin_state:hot_digest(&bootstrap["project"]["plugins"][id])?,artifacts:vec![]};
        for row in bootstrap["artifactSnapshot"].as_array().ok_or("TOP owner artifacts unavailable")? {
            witness.append(row)?;
        }
        Ok(witness)
    }
    fn append(&mut self,row:&Value)->Result<(),String>{
        let row=Self::row(row)?;
        if self.artifacts.iter().any(|old|old.0==row.0){return Err("TOP witness duplicate artifact".into());}
        self.artifacts.push(row);Ok(())
    }
    fn acknowledge(&mut self,snapshot:&Value)->Result<(),String>{
        if !snapshot["pluginState"].is_null(){self.plugin_state=hot_digest(&snapshot["pluginState"])?;}
        if !snapshot["artifactDelta"].is_null(){
            for row in snapshot["artifactDelta"]["upserts"].as_array().ok_or("TOP witness checkpoint invalid")? {self.append(row)?;}
        }
        Ok(())
    }
    fn matches(&self,witness:&crate::activity_hot_candidate::WorkspaceWitness)->Result<bool,String>{
        if witness.artifact_revision<self.initial_revision||witness.artifact_revision>9_007_199_254_740_991||
            hot_digest(&witness.plugin_state)?!=self.plugin_state||witness.artifact_snapshot.len()!=self.artifacts.len(){return Ok(false);}
        for (row,prior) in witness.artifact_snapshot.iter().zip(self.artifacts.iter()){
            if &Self::row(row)?!=prior{return Ok(false);}
        }
        Ok(true)
    }
}

impl Session {
    pub fn new(label: String, request: OpenRequest, spec: Value) -> Result<Self, String> {
        Self::new_inner(label,request,spec,false,None)
    }
    pub(crate) fn new_with_external(label:String,request:OpenRequest,spec:Value,external:Option<crate::external_activity::ExternalActivity>)->Result<Self,String>{
        #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
        if external.as_ref().is_some_and(|scope|scope.signed_bundled_digest().is_some()){
            return Self::new_signed_selected(label,request,external.expect("verified selected scope"));
        }
        let mut session=Self::new(label,request,spec)?;session.attach_external(external);Ok(session)
    }
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    pub(crate) fn new_signed_selected(label:String,request:OpenRequest,scope:crate::external_activity::ExternalActivity)->Result<Self,String>{
        let digest=scope.signed_bundled_digest().ok_or("Verified selected bundled scope missing").map(str::to_owned)?;
        if scope.spec["packageDigest"].as_str()!=Some(digest.as_str())||scope.spec["pluginId"]!="com.dkds.tools.pulse-sampler"||scope.spec["source"]!="override"{
            return Err("Verified selected bundled scope changed".into());
        }
        let mut session=Self::new_inner(label,request,scope.spec.clone(),false,Some(digest))?;
        session.attach_external(Some(scope));Ok(session)
    }
    fn new_inner(label: String, request: OpenRequest, spec: Value,signed_bundled_candidate:bool,verified_digest:Option<String>) -> Result<Self, String> {
        let plugin_id = spec["pluginId"].as_str().ok_or("Missing bundled plugin ID")?.to_owned();
        if spec["activity"].as_str() != Some(request.activity_id.as_str())
            || !bounded_project_key(&request.project_tab_id)
            || request.title.len() > 1024
            || request.project["format"] != "dk-data-studio-project"
            || request.project["schemaVersion"] != 3
            || !request.project["plugins"].as_object().is_some_and(|p| p.keys().all(|k| k == &plugin_id))
        {
            return Err("Invalid dedicated project bootstrap".into());
        }
        if let Some(automatic)=request.automatic_external.as_ref(){
            if request.automatic_pulse.is_some()||automatic.plugin_id!=plugin_id||!cooperative_external(&spec){
                return Err("Automatic external owner identity mismatch".into());
            }
        }
        let persistence = spec["persistence"].as_str().unwrap_or("project").to_owned();
        let owner_import_contract=owner_import_contract(&spec,&plugin_id);
        let live_owner_artifacts = persistence == "project" && spec["artifactHydration"] == "live"
            && request.artifact_snapshot.is_some();
        let observation_project = request.project["host"]["projectId"].as_str()
            .filter(|p| bounded_project_key(p)).map(str::to_owned);
        // Explicitly restrict the first transport proof to the synthetic
        // hosted TOP plugin. Production candidate handoff is not wired yet.
        let fixture=cfg!(feature="top-ci")
            && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")
            && matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("native-top-hot-owner-proof"|"native-top-hot-candidate-proof"|"native-top-hot-registry-proof"))
            && plugin_id=="org.dkds.fixture.nativetop";
        #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
        let signed_bundled_digest=verified_digest.or_else(||crate::signed_bundled_tool::embedded_cooperative_digest(&spec));
        #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
        let signed_bundled_digest=verified_digest;
        let signed_bundled_owner=signed_bundled_digest.is_some();
        let live_hot=(cooperative_external(&spec)||signed_bundled_owner||signed_bundled_candidate)&&live_owner_artifacts;
        let mut hot_owner=if fixture||live_hot {
            match (observation_project.as_ref(),spec["version"].as_str()) {
                (Some(project),Some(version))=>Some(crate::activity_hot_owner::Owner{
                    plugin_id:plugin_id.clone(),owner_id:request.project_tab_id.clone(),
                    project_id:project.clone(),tab_id:request.project_tab_id.clone(),
                    activity_id:request.activity_id.clone(),session_id:label.clone(),
                    document_generation:crate::activity_hot_owner::token()?,version:version.to_owned(),
                }),
                _=>None,
            }
        }else{None};
        let mut bootstrap = json!({
            "activityId": request.activity_id,
            "projectTabId": request.project_tab_id,
            "title": request.title,
            "project": request.project,
            "artifactSnapshot": request.artifact_snapshot,
            "artifactRevision": request.artifact_revision,
            "pluginWindow": spec,
            "prewarm": false,
            "hotUpdateOwnerSupported":hot_owner.is_some()
        });
        limit_json(&bootstrap, BOOTSTRAP_LIMIT)?;
        let fixture_seed=hot_owner.as_ref().filter(|_|fixture).filter(|_|{
            let phase=std::env::var("DKDS_TOP_QA_PHASE");
            (phase.as_deref()==Ok("native-top-hot-candidate-proof")&&bootstrap["artifactSnapshot"].as_array().is_some_and(Vec::is_empty))||
            (phase.as_deref()==Ok("native-top-hot-registry-proof")&&bootstrap["artifactSnapshot"].is_array())
        }).map(|_|bootstrap.clone());
        let live_hot_baseline=if live_hot&&hot_owner.is_some(){LiveHotBaseline::new(&bootstrap,&plugin_id).ok()}else{None};
        if !fixture&&live_hot_baseline.is_none(){hot_owner=None;bootstrap["hotUpdateOwnerSupported"]=json!(false);}
        if request.automatic_external.is_some()&&hot_owner.is_none(){return Err("Automatic external owner lacks exact live checkpoint scope".into());}
        Ok(Self {
            label,
            external:None,
            observation_project,
            observation_bundled: true,
            activity_id: request.activity_id,
            tab_id: request.project_tab_id,
            plugin_id,
            hot_owner,signed_bundled_owner,signed_bundled_candidate,signed_bundled_digest,automatic_pulse:request.automatic_pulse,automatic_external:request.automatic_external,hot:Default::default(),fixture_seed,live_hot_baseline,candidate_reserved:None,candidate:None,retired:false,retired_ticket:None,
            persistence,
            bootstrap,
            phase: Phase::Loading,
            pending: None,
            checkpoint: None,
            checkpoint_receipt: None,
            last_checkpoint_receipt: None,
            checkpoint_sequence: 0,
            close_after_checkpoint: false,
            checkpoint_focus_pending: false,
            owner_import_contract,
            import_sequence: 0,
            owner_import: None,
            owner_import_receipt: None,
            owner_import_last: None,
            owner_import_focus_pending: false,
            live_owner_artifacts,
            owner_ack: 0,
            owner_pending: None,
        })
    }

    // Internal native candidate path: a signed pending selector and the
    // original verified owner's current acknowledged workspace are required.
    // No unbound candidate, renderer-selected manifest or new rights escape.
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    pub(crate) fn signed_bundled_staged_candidate(&self,label:String,stage:&crate::signed_bundled_tool::StagedBundledTool,
        grant:String,receipt:&str,revision:u64,witness:&crate::activity_hot_candidate::WorkspaceWitness)->Result<Self,String>{
        use crate::activity_hot_candidate::{Descriptor,Trial};
        if !self.signed_bundled_owner||!self.signed_bundled_digest_matches(stage.old_digest()){return Err("Exact previous signed bundled owner required".into());}
        let old=self.hot_owner_identity().filter(|o|o.version==stage.old_version()).ok_or("Bundled owner version changed")?;
        let checkpoint=self.hot_checkpoint(receipt,revision).ok_or("Exact bundled owner checkpoint required")?;
        let request=self.live_candidate_request(&checkpoint,witness)?;
        let scope=crate::external_activity::ExternalActivity::make_verified_bundled_tool(stage.verified(),grant).ok_or("Signed bundled worker scope invalid")?;
        let spec=scope.spec.clone();
        let mut candidate=Self::new_inner(label,request,spec.clone(),true,Some(stage.verified().digest().into()))?;
        let owner=candidate.hot_owner_identity().ok_or("Signed bundled candidate lost owner")?;
        candidate.attach_external(Some(scope));
        let mut trial=Trial::new_product(Descriptor{ticket:stage.ticket().into(),owner,previous_owner:old,
            pending:json!({"version":spec["version"],"packageDigest":stage.verified().digest()}),checkpoint})?;
        trial.bind_manifest(spec["packageManifest"].clone())?;
        candidate.attach_candidate(trial)?;
        Ok(candidate)
    }
    pub(crate) fn automatic_pulse(&self)->Option<AutomaticPulse>{self.automatic_pulse.clone()}
    pub(crate) fn set_automatic_pulse(&mut self,owner:Option<AutomaticPulse>){self.automatic_pulse=owner;}
    pub(crate) fn close_automatic_pulse(&self,version:&str,digest:&str)->bool{
        self.plugin_id=="com.dkds.tools.pulse-sampler"&&self.live_permission()&&!self.hot.blocked()&&self.candidate_reserved.is_none()&&
        self.automatic_pulse.as_ref().is_some_and(|v|v.version==version&&v.package_digest==digest)
    }
    pub(crate) fn automatic_external(&self)->Option<AutomaticExternal>{self.automatic_external.clone()}
    pub(crate) fn set_automatic_external(&mut self,owner:Option<AutomaticExternal>){self.automatic_external=owner;}
    pub(crate) fn close_automatic_external(&self,id:&str,version:&str,digest:&str)->bool{
        self.plugin_id==id&&self.live_permission()&&!self.hot.blocked()&&self.candidate_reserved.is_none()&&
            self.automatic_external.as_ref().is_some_and(|v|v.plugin_id==id&&v.version==version&&v.package_digest==digest)
    }
    pub(crate) fn signed_bundled_candidate(&self)->bool{self.signed_bundled_candidate}
    pub(crate) fn signed_bundled_digest(&self)->Option<&str>{self.signed_bundled_digest.as_deref()}
    pub(crate) fn signed_bundled_digest_matches(&self,digest:&str)->bool{self.signed_bundled_digest.as_deref()==Some(digest)}
    pub fn owns_plugin(&self,id:&str)->bool { self.plugin_id.eq_ignore_ascii_case(id) }

    pub fn candidate_staged(&self)->bool{self.candidate.as_ref().is_some_and(|t|t.staged()||t.product&&!t.presentation_ready)}
    pub fn live_permission(&self)->bool{!self.retired&&!self.candidate_staged()}
    pub fn native_io_allowed(&self)->bool{self.live_permission()&&!self.hot.lease_held()}
    pub fn hot_owner_identity(&self)->Option<crate::activity_hot_owner::Owner>{self.hot_owner.clone()}
    pub fn live_hot_workspace(&self,checkpoint:&Value,witness:&crate::activity_hot_candidate::WorkspaceWitness)->Result<(),String>{
        let owner=self.hot_owner.as_ref().ok_or("Live TOP owner unavailable")?;
        let baseline=self.live_hot_baseline.as_ref().ok_or("Live TOP witness unavailable")?;
        let receipt=checkpoint["receipt"].as_str().ok_or("Live TOP checkpoint receipt missing")?;
        let revision=checkpoint["artifactRevision"].as_u64().ok_or("Live TOP checkpoint revision missing")?;
        if self.hot.checkpoint(receipt,revision).as_ref()!=Some(checkpoint){return Err("Native TOP checkpoint is stale".into());}
        limit_json(&witness.artifact_snapshot,BOOTSTRAP_LIMIT)?;
        if self.retired||self.candidate_staged()||!self.hot_checkpoint_idle()||
            witness.project_id!=owner.project_id||witness.project_tab_id!=owner.tab_id||witness.plugin_id!=owner.plugin_id||
            witness.activity_id!=owner.activity_id||checkpoint["owner"]!=serde_json::to_value(owner).map_err(|_|"Invalid TOP owner")?||
            checkpoint["pluginState"]!=witness.plugin_state||!baseline.matches(witness)?{
            return Err("Live TOP owner workspace changed or contains a separate draft".into());
        }
        Ok(())
    }
    pub fn product_hot_owner(&self)->bool{self.live_hot_baseline.is_some()}
    #[cfg(all(windows,feature="top-ci"))]
    pub(crate) fn generated_fixture_completed_checkpoint(&self,id:&str)->bool{
        self.hot_checkpoint_idle()&&self.live_hot_baseline.as_ref().is_some_and(|w|w.artifacts.iter().any(|(key,_)|key==id))
    }
    pub fn live_candidate_request(&self,checkpoint:&Value,witness:&crate::activity_hot_candidate::WorkspaceWitness)->Result<OpenRequest,String>{
        self.live_hot_workspace(checkpoint,witness)?;
        let owner=self.hot_owner.as_ref().ok_or("TOP owner unavailable")?;
        let title=self.live_hot_baseline.as_ref().ok_or("TOP witness unavailable")?.title.clone();
        // Main supplied the authoritative exact rows and plugin-owned state.
        // No other plugin namespace or path is carried into the candidate.
        let mut plugins=serde_json::Map::new();plugins.insert(owner.plugin_id.clone(),checkpoint["pluginState"].clone());
        let project=json!({"format":"dk-data-studio-project","schemaVersion":3,"dataModel":{"schema":2,"artifacts":[]},"plugins":plugins,"host":{"projectId":owner.project_id}});
        Ok(OpenRequest{activity_id:owner.activity_id.clone(),project_tab_id:owner.tab_id.clone(),title,project,
            artifact_snapshot:Some(witness.artifact_snapshot.clone()),artifact_revision:witness.artifact_revision,automatic_pulse:None,automatic_external:None})
    }
    pub fn hot_checkpoint(&self,receipt:&str,revision:u64)->Option<Value>{
        if self.retired||self.candidate_staged()||self.candidate_reserved.is_some(){return None;}
        self.hot.checkpoint(receipt,revision)
    }
    pub fn hot_verified(&self,ticket:&str,receipt:&str,revision:u64)->bool{
        self.candidate_reserved.as_deref()==Some(ticket)&&!self.retired&&self.hot.verified_checkpoint(receipt,revision)
    }
    pub fn fixture_validate_workspace(&self,checkpoint:&Value,witness:&crate::activity_hot_candidate::WorkspaceWitness)->Result<(),String>{
        let seed=self.fixture_seed.as_ref().ok_or("Fixture has no authoritative seed")?;
        let owner=self.hot_owner.as_ref().ok_or("Fixture owner unavailable")?;
        if witness.project_id!=owner.project_id||witness.project_tab_id!=owner.tab_id||witness.plugin_id!=owner.plugin_id||
            witness.activity_id!=owner.activity_id||witness.artifact_revision>9_007_199_254_740_991||
            seed["artifactRevision"].as_u64()!=Some(witness.artifact_revision)||
            seed["artifactSnapshot"].as_array()!=Some(&witness.artifact_snapshot)||
            &seed["project"]["plugins"][owner.plugin_id.as_str()]!=&witness.plugin_state||
            checkpoint["pluginState"]!=witness.plugin_state||
            self.owner_pending.is_some()||self.owner_ack!=0 {
            return Err("Fixture authoritative workspace changed".into());
        }
        let encoded=serde_json::to_value(&witness.artifact_snapshot).map_err(|_|"Invalid fixture artifact snapshot")?;
        limit_json(&encoded,BOOTSTRAP_LIMIT)?;
        Ok(())
    }
    pub fn fixture_candidate_request(&self,checkpoint:&Value,workspace:Option<&crate::activity_hot_candidate::WorkspaceWitness>)->Result<OpenRequest,String>{
        let seed=self.fixture_seed.as_ref().ok_or("Fixture has no empty scoped seed")?;
        let owner=self.hot_owner.as_ref().ok_or("Fixture owner unavailable")?;
        if checkpoint["owner"]!=serde_json::to_value(owner).map_err(|_|"invalid fixture owner")?{
            return Err("Fixture checkpoint scope changed".into());
        }
        let revision=checkpoint["artifactRevision"].as_u64().ok_or("Fixture revision invalid")?;
        let artifact_snapshot=if std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-top-hot-registry-proof"){
            let witness=workspace.ok_or("Fixture authoritative workspace missing")?;
            self.fixture_validate_workspace(checkpoint,witness)?;
            witness.artifact_snapshot.clone()
        }else{vec![]};
        let mut project=seed["project"].clone();
        let plugins=project["plugins"].as_object_mut().ok_or("Fixture plugin namespace invalid")?;
        plugins.insert(owner.plugin_id.clone(),checkpoint["pluginState"].clone());
        Ok(OpenRequest{activity_id:owner.activity_id.clone(),project_tab_id:owner.tab_id.clone(),
            title:seed["title"].as_str().unwrap_or("Fixture").to_owned(),project,
            artifact_snapshot:Some(artifact_snapshot),artifact_revision:revision,automatic_pulse:None,automatic_external:None})
    }
    pub fn reserve_candidate(&mut self,ticket:&str){self.candidate_reserved=Some(ticket.to_owned());}
    pub fn clear_candidate_reservation(&mut self,ticket:&str){if self.candidate_reserved.as_deref()==Some(ticket){self.candidate_reserved=None;}}
    pub fn retire_exact(&mut self,ticket:&str){self.clear_candidate_reservation(ticket);self.retired=true;self.retired_ticket=Some(ticket.to_owned());}
    pub fn can_retire_exact(&self,ticket:&str)->bool{self.retired&&self.retired_ticket.as_deref()==Some(ticket)&&!self.hot.blocked()}
    pub fn attach_candidate(&mut self,trial:crate::activity_hot_candidate::Trial)->Result<(),String>{
        if self.hot_owner.as_ref()!=Some(&trial.descriptor.owner)||self.phase!=Phase::Loading{
            return Err("Candidate native bootstrap owner mismatch".into());
        }
        self.bootstrap["hotUpdateCandidate"]=serde_json::to_value(&trial.descriptor).map_err(|_|"Candidate descriptor invalid")?;
        limit_json(&self.bootstrap,BOOTSTRAP_LIMIT)?;self.candidate=Some(trial);Ok(())
    }
    pub fn candidate_trial(&self)->Option<&crate::activity_hot_candidate::Trial>{self.candidate.as_ref()}
    pub fn candidate_trial_mut(&mut self)->Option<&mut crate::activity_hot_candidate::Trial>{self.candidate.as_mut()}
    pub fn accept_candidate_ready(&mut self,receipt:crate::activity_hot_candidate::Ready)->Result<bool,String>{
        let trial=self.candidate.as_mut().ok_or("Not a native candidate")?;
        let result=trial.ready(receipt)?;
        self.bootstrap=Value::Null;self.external=None;Ok(result)
    }
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    pub(crate) fn publish_signed_bundled_candidate(&mut self,receipt:&crate::signed_bundled_tool::PublishedBundledTool)->bool{
        if !self.signed_bundled_candidate||!self.candidate.as_ref().is_some_and(|trial|
            receipt.matches(&trial.descriptor.ticket,trial.descriptor.pending["packageDigest"].as_str().unwrap_or(""))){return false;}
        self.publish_candidate_inner()
    }
    pub fn publish_candidate(&mut self)->bool{
        // Do not let generic TOP caller settle a separate signed bundled
        // owner. Main factory publication is not wired for that authority.
        if self.signed_bundled_candidate{return false;}
        self.publish_candidate_inner()
    }
    fn publish_candidate_inner(&mut self)->bool{
        if self.candidate.as_mut().is_some_and(|trial|trial.publish()){
            self.phase=Phase::Ready;self.bootstrap=Value::Null;self.external=None;true
        }else{false}
    }
    fn hot_checkpoint_idle(&self)->bool {
        self.phase==Phase::Ready && self.pending.is_none() && self.checkpoint.is_none()
            && self.checkpoint_receipt.is_none() && self.owner_import.is_none()
            && self.owner_import_receipt.is_none() && self.owner_pending.is_none()
    }
    pub fn hot_scope(&self)->Option<Value>{
        let owner=self.hot_owner.as_ref()?;
        if self.candidate_staged(){return None;}
        Some(json!({"owner":owner,"checkpointIdle":self.hot_checkpoint_idle()}))
    }
    pub fn hot_request(&mut self,owner:&crate::activity_hot_owner::Owner,op:crate::activity_hot_owner::Operation,args:Value,request_id:&str)->Result<String,String>{
        if self.hot_owner.as_ref()!=Some(owner)||!self.hot_checkpoint_idle()||self.candidate_staged()
            ||(self.retired&&op!=crate::activity_hot_owner::Operation::Release)
            ||(self.candidate_reserved.is_some()&&op!=crate::activity_hot_owner::Operation::VerifyCheckpoint){
            return Err("TOP owner or checkpoint is not current".into());
        }
        self.hot.request(owner,op,args,request_id)
    }
    pub fn hot_take(&mut self)->Option<crate::activity_hot_owner::Job>{
        let owner=self.hot_owner.as_ref()?;
        self.hot.take(owner)
    }
    pub fn hot_reply(&mut self,owner:&crate::activity_hot_owner::Owner,ticket:&str,value:Value)->Result<(),String>{
        if self.hot_owner.as_ref()!=Some(owner){return Err("TOP owner generation changed".into());}
        limit_json(&value,TRANSFER_LIMIT)?;
        self.hot.reply(owner,ticket,value)
    }
    pub fn hot_result(&mut self,ticket:&str)->Result<Option<Value>,String>{self.hot.result(ticket)}
    pub fn hot_orphan(&mut self){
        if let Some(owner)=&self.hot_owner{let _=self.hot.orphan(owner);}
    }

    pub fn attach_external(&mut self, external: Option<crate::external_activity::ExternalActivity>) {
        self.observation_bundled = external.as_ref().is_none_or(|scope|
            scope.spec["source"]=="override"&&scope.spec["pluginId"]=="com.dkts.keithley-4200");
        self.external=external;
    }

    pub fn script(&self,path:&str)->Option<String>{
        if self.phase!=Phase::Loading||self.candidate.as_ref().is_some_and(|t|t.phase!=crate::activity_hot_candidate::Phase::Loading) {return None;}
        self.external.as_ref()?.script(path)
    }

    #[cfg(feature="top-ci")]
    pub fn fixture_device_owner(&self)->Option<&str>{
        (self.phase==Phase::Ready&&self.native_io_allowed()&&self.plugin_id=="org.dkds.fixture.nativetop").then_some(self.tab_id.as_str())
    }

    // A detached window may use its manual file action only after its
    // bootstrap completed. Clipboard (which has no native chooser) is
    // restricted to bundled or verified official override code.
    fn verified_signed_pulse_owner(&self)->bool {
        self.signed_bundled_owner&&self.signed_bundled_digest.is_some()
            &&self.plugin_id=="com.dkds.tools.pulse-sampler"&&self.activity_id=="pulse-sampler-tool"
    }
    pub fn manual_io_ready(&self, signed_only:bool)->bool {
        // Independently verified, contract-compatible Pulse ZIP has the
        // bundled tool's manual native copy capability after publication.
        self.phase==Phase::Ready && self.native_io_allowed() &&
            (!signed_only||self.observation_bundled||self.verified_signed_pulse_owner())
    }

    pub fn observation_identity(&self) -> Option<(&str,&str,&str)> {
        // A native independently verified Pulse package has exactly the same
        // read-only static observation contract as the embedded baseline.
        if self.phase != Phase::Ready || !self.live_permission() || !(self.observation_bundled||self.verified_signed_pulse_owner()) { return None; }
        Some((self.tab_id.as_str(),self.observation_project.as_deref()?,self.activity_id.as_str()))
    }

    pub fn data_center_presentation_identity(&self) -> Option<(&str,&str,&str)> {
        (self.plugin_id=="builtin.data-center" && self.activity_id=="data-center")
            .then(|| self.observation_identity()).flatten()
    }

    pub fn can_reopen(&self) -> bool {
        self.live_permission()&&!self.hot.blocked()&&self.candidate_reserved.is_none()&&matches!(self.phase, Phase::Loading | Phase::Ready)
    }

    pub fn corresponds_to(&self, request: &OpenRequest) -> bool {
        self.live_permission()&&self.activity_id == request.activity_id() && self.tab_id == request.project_tab_id()
    }

    pub fn bootstrap(&self) -> Result<&Value, String> {
        if self.phase != Phase::Loading||self.bootstrap.is_null() { return Err("Bootstrap is no longer available".into()); }
        Ok(&self.bootstrap)
    }

    pub fn start_result(&mut self, ok: bool) -> bool {
        if self.phase != Phase::Loading { return false; }
        if let Some(trial)=self.candidate.as_mut(){
            if ok{return false;} // candidate Ready has a separate exact receipt
            trial.phase=crate::activity_hot_candidate::Phase::Failed;
        }
        self.phase = if ok { Phase::Ready } else { Phase::Failed };
        // Do not keep a second full copy of the owner project's artifacts.
        self.bootstrap = Value::Null;
        self.external = None;
        true
    }

    pub fn close(&mut self, now: Instant) -> CloseAction {
        if self.candidate_staged()||self.hot.blocked()||self.candidate_reserved.is_some(){return CloseAction::Wait;}
        if self.retired{return CloseAction::DestroyLoading;}
        if self.checkpoint.is_some() || self.checkpoint_receipt.is_some() || self.owner_import.is_some() || self.owner_import_receipt.is_some() {
            self.close_after_checkpoint = true;
            return CloseAction::Wait;
        }
        match self.phase {
            Phase::Failed | Phase::Loading => CloseAction::DestroyLoading,
            Phase::Ready => {
                self.phase = Phase::Collecting(now);
                CloseAction::Capture
            }
            Phase::Collecting(start) if now.saturating_duration_since(start) >= CLOSE_RETRY => {
                self.phase = Phase::Collecting(now);
                CloseAction::Capture
            }
            _ => CloseAction::Wait,
        }
    }

    pub fn cancel_capture(&mut self) {
        if matches!(self.phase, Phase::Collecting(_)) { self.phase = Phase::Ready; }
    }

    pub fn submit(&mut self, token: String, snapshot: FinalSnapshot) -> Result<(), String> {
        if !matches!(self.phase, Phase::Collecting(_)) || !snapshot.final_ {
            return Err("No dedicated window close is awaiting a final snapshot".into());
        }
        if self.persistence != "project" || snapshot.artifact_delta.as_ref().is_some_and(|d| {
            !d.is_object() || d.get("upserts").is_some_and(|v| !v.is_array())
                || d.get("removedIds").is_some_and(|v| !v.as_array().is_some_and(Vec::is_empty))
        }) {
            return Err("This preview cannot transfer a destructive or unsupported TOP snapshot".into());
        }
        let payload = json!({
            "projectTabId": self.tab_id,
            "activityId": self.activity_id,
            "pluginId": self.plugin_id,
            "persistence": self.persistence,
            "pluginState": snapshot.plugin_state,
            "artifactDelta": snapshot.artifact_delta,
            "final": true
        });
        limit_json(&payload, TRANSFER_LIMIT)?;
        self.pending = Some((token, payload));
        self.phase = Phase::Pending;
        Ok(())
    }

    // A non-final checkpoint uses the same owner-bound snapshot shape and
    // rejects destructive deltas. The receipt must be consumed before another
    // checkpoint or a final close can proceed.
    pub fn checkpoint_replay(&self, sequence:u64, nonce:&str)->bool {
        self.checkpoint_sequence==sequence && (self.checkpoint.as_ref().is_some_and(|r|r.0==nonce)
            || self.checkpoint_receipt.as_ref().is_some_and(|r|r.0==nonce)
            || self.last_checkpoint_receipt.as_ref().is_some_and(|r|r.0==nonce&&r.5==sequence))
    }
    pub fn submit_checkpoint(&mut self, sequence:u64, token:String, snapshot: FinalSnapshot, save: bool) -> Result<(), String> {
        use sha2::{Digest,Sha256};
        if !self.live_permission()||self.hot.blocked() || sequence==0 || token.len()!=32 || !token.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            || self.phase != Phase::Ready || snapshot.final_ || self.persistence != "project"
            || snapshot.artifact_delta.as_ref().is_some_and(|d| {
                !d.is_object() || !d.get("upserts").is_some_and(Value::is_array)
                    || !d.get("removedIds").is_some_and(|v| v.as_array().is_some_and(Vec::is_empty))
            })
        {
            return Err("Invalid TOP checkpoint".into());
        }
        let payload = json!({
            "projectTabId":self.tab_id, "activityId":self.activity_id, "pluginId":self.plugin_id,
            "persistence":self.persistence, "pluginState":snapshot.plugin_state,
            "artifactDelta":snapshot.artifact_delta, "final":false, "save":save
        });
        limit_json(&payload, TRANSFER_LIMIT)?;
        let digest:[u8;32]=Sha256::digest(serde_json::to_vec(&payload).map_err(|_|"TOP checkpoint encoding failed")?).into();
        if sequence==self.checkpoint_sequence {
            let same=self.checkpoint.as_ref().is_some_and(|r|r.0==token&&r.2==digest)
                || self.checkpoint_receipt.as_ref().is_some_and(|r|r.0==token&&r.3==digest)
                || self.last_checkpoint_receipt.as_ref().is_some_and(|r|r.0==token&&r.4==digest&&r.5==sequence);
            return if same {Ok(())}else{Err("Stale or changed TOP checkpoint".into())};
        }
        if self.checkpoint_sequence.checked_add(1)!=Some(sequence) || self.checkpoint.is_some() || self.checkpoint_receipt.is_some() || self.owner_import.is_some() || self.owner_import_receipt.is_some()
            || self.last_checkpoint_receipt.as_ref().is_some_and(|r|r.0==token)
        {return Err("Stale or concurrent TOP checkpoint".into());}
        self.checkpoint_sequence=sequence;
        self.checkpoint=Some((token,payload,digest));
        self.checkpoint_focus_pending=save;
        Ok(())
    }
    pub fn take_checkpoint_focus(&mut self)->bool {
        std::mem::take(&mut self.checkpoint_focus_pending)
    }
    pub fn ack_checkpoint(&mut self, token: &str, applied: bool, saved: bool) -> Result<(), String> {
        if self.checkpoint_receipt.as_ref().is_some_and(|r|r.0==token&&r.1==applied&&r.2==saved)
            || self.last_checkpoint_receipt.as_ref().is_some_and(|r|r.0==token&&r.1==applied&&r.2==saved) {
            return Ok(());
        }
        let (_,snapshot,digest)=self.checkpoint.as_ref().filter(|r|r.0==token)
            .ok_or("Stale TOP checkpoint acknowledgment")?;
        if saved && (!applied || snapshot["save"] != true) {
            return Err("Invalid TOP save acknowledgment".into());
        }
        let digest=*digest;
        if applied {
            if let Some(witness)=self.live_hot_baseline.as_mut(){if witness.acknowledge(snapshot).is_err(){self.live_hot_baseline=None;}}
        }
        self.checkpoint=None;
        self.checkpoint_focus_pending=false;
        self.checkpoint_receipt=Some((token.to_owned(),applied,saved,digest));
        Ok(())
    }
    pub fn checkpoint_result(&mut self, token: &str, consume: bool) -> Result<Value, String> {
        if self.checkpoint.as_ref().is_some_and(|r|r.0==token) {return Ok(Value::Null);}
        if let Some((_,applied,saved,close,_,_))=self.last_checkpoint_receipt.as_ref().filter(|r|r.0==token){
            return Ok(json!({"applied":applied,"saved":saved,"closeRequested":close}));
        }
        let (_,applied,saved,digest)=self.checkpoint_receipt.as_ref().filter(|r|r.0==token)
            .ok_or("Stale TOP checkpoint receipt")?;
        let out=json!({"applied":applied,"saved":saved,"closeRequested":self.close_after_checkpoint});
        if consume {
            self.last_checkpoint_receipt=Some((token.to_owned(),*applied,*saved,self.close_after_checkpoint,*digest,self.checkpoint_sequence));
            self.checkpoint_receipt=None;
            self.close_after_checkpoint=false;
        }
        Ok(out)
    }

    pub fn owner_import_replay(&self, sequence:u64, nonce:&str)->bool{
        self.import_sequence==sequence&&(self.owner_import.as_ref().is_some_and(|r|r.0==nonce)
          ||self.owner_import_receipt.as_ref().is_some_and(|r|r.0==nonce)
          ||self.owner_import_last.as_ref().is_some_and(|r|r.0==nonce&&r.3==sequence))
    }
    pub fn request_owner_import(&mut self,sequence:u64,nonce:String)->Result<(),String>{
        if !self.live_permission()||self.hot.blocked()||self.phase!=Phase::Ready||sequence==0||nonce.len()!=32||!nonce.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){
            return Err("Invalid TOP import action".into());
        }
        if self.owner_import_replay(sequence,&nonce){return Ok(());}
        let scope=self.owner_import_contract.as_ref().ok_or("No scoped import action for this TOP contract")?;
        if self.import_sequence.checked_add(1)!=Some(sequence)||self.owner_import.is_some()||self.owner_import_receipt.is_some()
           ||self.checkpoint.is_some()||self.checkpoint_receipt.is_some()||self.owner_import_last.as_ref().is_some_and(|r|r.0==nonce){
            return Err("Stale or concurrent TOP import action".into());
        }
        let request=json!({"projectTabId":self.tab_id,"activityId":self.activity_id,"pluginId":self.plugin_id,"scope":scope});
        self.import_sequence=sequence;
        self.owner_import=Some((nonce,request));
        self.owner_import_focus_pending=true;
        Ok(())
    }
    pub fn take_owner_import_focus(&mut self)->bool{std::mem::take(&mut self.owner_import_focus_pending)}
    pub fn ack_owner_import(&mut self,token:&str,applied:bool)->Result<(),String>{
        if self.owner_import_receipt.as_ref().is_some_and(|r|r.0==token&&r.1==applied)
           ||self.owner_import_last.as_ref().is_some_and(|r|r.0==token&&r.1==applied){return Ok(());}
        if self.owner_import.as_ref().is_none_or(|r|r.0!=token){return Err("Stale TOP import acknowledgment".into());}
        self.owner_import=None;
        self.owner_import_focus_pending=false;
        self.owner_import_receipt=Some((token.to_owned(),applied));
        Ok(())
    }
    pub fn owner_import_result(&mut self,token:&str,consume:bool)->Result<Value,String>{
        if self.owner_import.as_ref().is_some_and(|r|r.0==token){return Ok(Value::Null);}
        if let Some((_,applied,close,_))=self.owner_import_last.as_ref().filter(|r|r.0==token){
            return Ok(json!({"applied":applied,"closeRequested":close}));
        }
        let (_,applied)=self.owner_import_receipt.as_ref().filter(|r|r.0==token).ok_or("Stale TOP import receipt")?;
        let out=json!({"applied":applied,"closeRequested":self.close_after_checkpoint});
        if consume {
            self.owner_import_last=Some((token.to_owned(),*applied,self.close_after_checkpoint,self.import_sequence));
            self.owner_import_receipt=None;
            self.close_after_checkpoint=false;
        }
        Ok(out)
    }

    pub fn push_owner_artifact(&mut self, sequence: u64, artifact: Value) -> Result<(), String> {
        if !self.live_permission()||self.hot.blocked() || self.phase != Phase::Ready || !self.live_owner_artifacts || self.owner_pending.is_some()
            || sequence == 0 || self.owner_ack.checked_add(1) != Some(sequence)
            || artifact["transient"] == true
            || !artifact["id"].as_str().is_some_and(|id| !id.is_empty() && id.len() <= 1024 && !id.chars().any(char::is_control))
        {
            return Err("Owner artifact was not accepted for this dedicated window".into());
        }
        limit_json(&artifact, TRANSFER_LIMIT)?;
        self.owner_pending = Some((sequence, artifact));
        Ok(())
    }

    pub fn pull_owner_artifact(&mut self, applied: u64) -> Result<Value, String> {
        if !self.live_permission()||!self.live_owner_artifacts || self.phase != Phase::Ready { return Ok(Value::Null); }
        if self.owner_pending.as_ref().is_some_and(|(sequence, _)| *sequence == applied) {
            self.owner_ack = applied;
            if let (Some(witness),Some((_,artifact)))=(self.live_hot_baseline.as_mut(),self.owner_pending.as_ref()){
                if witness.append(artifact).is_err(){self.live_hot_baseline=None;}
            }
            self.owner_pending = None;
        } else if applied != self.owner_ack {
            return Err("Stale or mismatched owner artifact acknowledgment".into());
        }
        Ok(self.owner_pending.as_ref().map(|(sequence, artifact)| json!({
            "sequence":sequence, "artifact":artifact
        })).unwrap_or(Value::Null))
    }

    pub fn take(&self) -> Value {
        if self.retired{return json!({"state":"retired"});}
        if self.candidate_staged(){return json!({"state":"candidate"});}
        if let Some((token, snapshot)) = &self.pending {
            return json!({ "state":"pending", "token":token, "snapshot":snapshot });
        }
        if let Some((token,request))=&self.owner_import {
            return json!({"state":"owner-import","token":token,"request":request});
        }
        if let Some((token,snapshot,_))=&self.checkpoint {
            return json!({"state":"checkpoint","token":token,"snapshot":snapshot});
        }
        let can_send = !self.hot.blocked() && self.live_owner_artifacts && self.phase == Phase::Ready && self.owner_pending.is_none()
            && self.checkpoint_receipt.is_none() && self.owner_import_receipt.is_none();
        json!({ "state":"open", "canSendOwnerArtifact":can_send, "ownerArtifactAck":self.owner_ack })
    }

    pub fn ack(&mut self, token: &str, applied: bool) -> Result<bool, String> {
        if self.pending.as_ref().is_none_or(|p| p.0 != token) {
            return Err("Stale or mismatched TOP snapshot acknowledgment".into());
        }
        if applied {
            // Keep pending bytes until destroy succeeds. A retry never needs
            // to create a new snapshot or replay already applied changes.
            self.phase = Phase::Applied;
        } else if self.phase == Phase::Applied {
            return Err("The TOP snapshot was already accepted".into());
        } else {
            self.phase = Phase::Ready;
            self.pending = None;
        }
        Ok(applied)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Session {
        Session::new("dkds-top-001".into(), serde_json::from_value(json!({
            "activityId":"pulse", "projectTabId":"tab-1", "title":"项目",
            "project":{"format":"dk-data-studio-project","schemaVersion":3,"plugins":{"builtin.pulse":{}}},
            "artifactSnapshot":[], "artifactRevision":1
        })).unwrap(), json!({"activity":"pulse","pluginId":"builtin.pulse","persistence":"project"})).unwrap()
    }
    fn output(removed: bool) -> FinalSnapshot {
        FinalSnapshot {
            plugin_state: json!({"marker": 4}),
            artifact_delta: Some(json!({"upserts": [], "removedIds": if removed {vec!["previous"]} else {vec![]} })),
            final_: true,
        }
    }
    #[test]
    fn durable_product_publication_does_not_enable_native_rights_before_visibility_ack(){
        use crate::activity_hot_owner::Owner;
        use crate::activity_hot_candidate::{Descriptor,Trial,Ready};
        let old=Owner{plugin_id:"builtin.pulse".into(),owner_id:"tab-1".into(),project_id:"p".into(),tab_id:"tab-1".into(),
            activity_id:"pulse".into(),session_id:"old".into(),document_generation:"g1".into(),version:"1.0.0".into()};
        let mut owner=old.clone();owner.session_id="dkds-top-001".into();owner.document_generation="g2".into();owner.version="1.1.0".into();
        let mut session=sample();session.hot_owner=Some(owner.clone());
        let trial=Trial::new_product(Descriptor{ticket:"ticket".into(),owner:owner.clone(),previous_owner:old.clone(),
            pending:json!({"version":"1.1.0","packageDigest":"a".repeat(64)}),checkpoint:json!({"owner":old,"receipt":"r","artifactRevision":1,"pluginState":null})}).unwrap();
        session.attach_candidate(trial).unwrap();
        session.accept_candidate_ready(Ready{ticket:"ticket".into(),owner:owner.clone(),package_digest:"a".repeat(64),checkpoint_receipt:"r".into(),artifact_revision:1,restored:true}).unwrap();
        let trial=session.candidate_trial_mut().unwrap();trial.reserve_commit().unwrap();trial.reply("commit","ticket",&owner,"r",true).unwrap();
        trial.reserve_publish().unwrap();trial.reply("publish","ticket",&owner,"r",true).unwrap();
        assert!(session.publish_candidate());assert!(session.candidate_staged());assert!(!session.native_io_allowed());assert!(session.hot_scope().is_none());
        session.candidate_trial_mut().unwrap().presentation_ready=true;
        assert!(!session.candidate_staged());assert!(session.native_io_allowed());assert!(session.hot_scope().is_some());
    }
    #[test]
    fn ordinary_external_live_owner_registration_and_acknowledged_witness_are_exact(){
        use crate::activity_hot_owner::Operation;
        use crate::activity_hot_candidate::WorkspaceWitness;
        let spec=json!({"source":"external","activity":"ordinary","pluginId":"external.ordinary","version":"1.0.0","artifactHydration":"live","persistence":"project",
            "packageManifest":{"id":"external.ordinary","version":"1.0.0","pluginType":"tool","workspace":{"role":"top","activity":"ordinary","routeOnly":true},
                "capabilities":["top.cooperative-hot-update"],"window":{"activity":"ordinary","artifactHydration":"live","persistence":"project"}}});
        let request=||serde_json::from_value(json!({"activityId":"ordinary","projectTabId":"tab","title":"Test",
            "project":{"format":"dk-data-studio-project","schemaVersion":3,"host":{"projectId":"project"},"plugins":{"external.ordinary":{"a":1}}},
            "artifactSnapshot":[{"id":"old","y":[1,2]}],"artifactRevision":4})).unwrap();
        let mut unmarked=spec.clone();unmarked["packageManifest"]["capabilities"]=json!([]);
        assert!(Session::new("old".into(),request(),unmarked).unwrap().hot_owner_identity().is_none());
        let mut task=spec.clone();task["packageManifest"]["tasks"]=json!([{"id":"t"}]);
        assert!(Session::new("old".into(),request(),task).unwrap().hot_owner_identity().is_none());
        let mut alternate=spec.clone();alternate["source"]=json!("override");
        assert!(Session::new("old".into(),request(),alternate).unwrap().hot_owner_identity().is_none());
        let mut session=Session::new("dkds-top-old".into(),request(),spec).unwrap();
        assert_eq!(session.bootstrap().unwrap()["hotUpdateOwnerSupported"],true);
        let owner=session.hot_owner_identity().unwrap();assert_eq!(owner.project_id,"project");assert!(session.start_result(true));
        assert!(session.bootstrap().is_err());
        let appended=json!({"id":"new","y":[3,4]});
        session.push_owner_artifact(1,appended.clone()).unwrap();
        session.pull_owner_artifact(0).unwrap();
        session.pull_owner_artifact(1).unwrap();
        let next=FinalSnapshot{plugin_state:json!({"a":2}),artifact_delta:Some(json!({"upserts":[{"id":"child","y":[5,6]}],"removedIds":[]})),final_:false};
        let nonce="c".repeat(32);session.submit_checkpoint(1,nonce.clone(),next,false).unwrap();
        session.ack_checkpoint(&nonce,true,false).unwrap();session.checkpoint_result(&nonce,true).unwrap();
        let prepare=session.hot_request(&owner,Operation::Prepare,json!({"owner":owner}),&"a".repeat(32)).unwrap();session.hot_take();
        session.hot_reply(&owner,&prepare,json!({"ready":true,"owner":owner,"leaseId":"l"})).unwrap();session.hot_result(&prepare).unwrap();
        let ticket=session.hot_request(&owner,Operation::Checkpoint,json!({"owner":owner,"leaseId":"l"}),&"b".repeat(32)).unwrap();session.hot_take();
        let checkpoint=json!({"owner":owner,"leaseId":"l","receipt":"r","artifactRevision":3,"pluginState":{"a":2}});
        session.hot_reply(&owner,&ticket,checkpoint.clone()).unwrap();session.hot_result(&ticket).unwrap();
        let witness=WorkspaceWitness{project_id:"project".into(),project_tab_id:"tab".into(),plugin_id:"external.ordinary".into(),activity_id:"ordinary".into(),
            artifact_revision:6,artifact_snapshot:vec![json!({"id":"old","y":[1,2]}),appended,json!({"id":"child","y":[5,6]})],plugin_state:json!({"a":2})};
        assert!(session.live_hot_workspace(&checkpoint,&witness).is_ok());
        let mut changed=witness.clone();changed.artifact_snapshot[0]["y"]=json!([0,0]);assert!(session.live_hot_workspace(&checkpoint,&changed).is_err());
        let mut changed=witness.clone();changed.artifact_snapshot.pop();assert!(session.live_hot_workspace(&checkpoint,&changed).is_err());
        let mut changed=witness.clone();changed.plugin_state=json!({"a":3});assert!(session.live_hot_workspace(&checkpoint,&changed).is_err());
        let mut changed=witness.clone();changed.project_tab_id="sibling".into();assert!(session.live_hot_workspace(&checkpoint,&changed).is_err());
        let mut stale=checkpoint.clone();stale["receipt"]=json!("wrong");assert!(session.live_hot_workspace(&stale,&witness).is_err());
    }
    #[test]
    fn automatic_external_marker_is_exact_and_user_open_can_clear_it(){
        let mut s=sample();
        let id=s.plugin_id.clone();
        let marker=AutomaticExternal{plugin_id:id.clone(),version:"1.2.0".into(),package_digest:"b".repeat(64)};
        s.set_automatic_external(Some(marker));
        assert!(s.close_automatic_external(&id,"1.2.0",&"b".repeat(64)));
        assert!(!s.close_automatic_external("other","1.2.0",&"b".repeat(64)));
        assert!(!s.close_automatic_external(&id,"1.3.0",&"b".repeat(64)));
        assert!(!s.close_automatic_external(&id,"1.2.0",&"a".repeat(64)));
        s.reserve_candidate("t");assert!(!s.close_automatic_external(&id,"1.2.0",&"b".repeat(64)));s.clear_candidate_reservation("t");
        // The explicit ordinary reuse path removes the transient marker.
        s.set_automatic_external(None);
        assert!(!s.close_automatic_external(&id,"1.2.0",&"b".repeat(64)));
        assert!(s.can_reopen());
    }
    #[test]
    fn authoritative_fixture_rejects_missing_or_changed_owner_rows(){
        use crate::activity_hot_owner::Owner;
        use crate::activity_hot_candidate::WorkspaceWitness;
        let mut session=sample();
        let owner=Owner{plugin_id:"builtin.pulse".into(),owner_id:"tab-1".into(),project_id:"p".into(),
            tab_id:"tab-1".into(),activity_id:"pulse".into(),session_id:"dkds-top-001".into(),
            document_generation:"generation".into(),version:"1.0.0".into()};
        session.hot_owner=Some(owner.clone());
        let prior=json!({"id":"prior","x":[0,1],"y":[31,32]});
        session.fixture_seed=Some(json!({"artifactRevision":7,"artifactSnapshot":[prior],
            "project":{"plugins":{"builtin.pulse":{"qa":{"value":1}}}}}));
        let checkpoint=json!({"owner":owner,"pluginState":{"qa":{"value":1}},"artifactRevision":1});
        let witness=WorkspaceWitness{project_id:"p".into(),project_tab_id:"tab-1".into(),plugin_id:"builtin.pulse".into(),
            activity_id:"pulse".into(),artifact_revision:7,artifact_snapshot:vec![prior],plugin_state:json!({"qa":{"value":1}})};
        assert!(session.fixture_validate_workspace(&checkpoint,&witness).is_ok());
        let mut changed=witness.clone();changed.artifact_snapshot.clear();
        assert!(session.fixture_validate_workspace(&checkpoint,&changed).is_err());
        let mut changed=witness.clone();changed.artifact_revision+=1;
        assert!(session.fixture_validate_workspace(&checkpoint,&changed).is_err());
        let mut changed=witness;changed.plugin_state=json!({"qa":{"value":2}});
        assert!(session.fixture_validate_workspace(&checkpoint,&changed).is_err());
    }
    #[test]
    fn cooperative_hot_lease_blocks_close_and_regular_checkpoint_without_stopping() {
        use crate::activity_hot_owner::{Owner,Operation};
        let mut session=sample();assert!(session.start_result(true));
        let owner=Owner{plugin_id:"builtin.pulse".into(),owner_id:"tab-1".into(),project_id:"p".into(),
            tab_id:"tab-1".into(),activity_id:"pulse".into(),session_id:"dkds-top-001".into(),
            document_generation:"generation".into(),version:"1.0.0".into()};
        session.hot_owner=Some(owner.clone());
        let prepare=session.hot_request(&owner,Operation::Prepare,json!({"owner":owner}),&"a".repeat(32)).unwrap();
        assert_eq!(session.close(Instant::now()),CloseAction::Wait);
        assert!(!session.can_reopen());
        assert!(session.submit_checkpoint(1,"a".repeat(32),FinalSnapshot{final_:false,..output(false)},false).is_err());
        assert!(session.hot_take().is_some());
        session.hot_reply(&owner,&prepare,json!({"ready":true,"owner":owner,"leaseId":"lease"})).unwrap();
        session.hot_result(&prepare).unwrap();
        assert_eq!(session.close(Instant::now()),CloseAction::Wait);
        let release=session.hot_request(&owner,Operation::Release,json!({"owner":owner,"leaseId":"lease"}),&"b".repeat(32)).unwrap();
        session.hot_take();session.hot_reply(&owner,&release,json!({"state":"released"})).unwrap();
        session.hot_result(&release).unwrap();
        assert_eq!(session.close(Instant::now()),CloseAction::Capture);
    }
    #[test]
    fn non_final_checkpoint_binds_tab_ack_and_close_to_the_same_session() {
        let mut a=sample();let mut b=sample();
        let token="a".repeat(32);
        assert!(a.start_result(true));assert!(b.start_result(true));
        let output=||FinalSnapshot{final_:false,..output(false)};
        a.submit_checkpoint(1,token.clone(),output(),true).unwrap();
        a.submit_checkpoint(1,token.clone(),output(),true).unwrap();
        assert!(a.submit_checkpoint(1,token.clone(),output(),false).is_err());
        assert!(a.submit_checkpoint(2,"b".repeat(32),output(),true).is_err());
        let taken=a.take();assert_eq!(taken["state"],"checkpoint");
        assert_eq!(taken["snapshot"]["projectTabId"],"tab-1");
        assert_eq!(taken["snapshot"]["save"],true);
        assert!(a.take_checkpoint_focus());assert!(!a.take_checkpoint_focus());
        assert!(b.ack_checkpoint(&token,true,true).is_err());
        assert!(a.ack_checkpoint("bad",true,true).is_err());
        assert_eq!(a.close(Instant::now()),CloseAction::Wait);
        assert!(a.checkpoint_result(&token,false).unwrap().is_null());
        a.ack_checkpoint(&token,true,true).unwrap();
        assert_eq!(a.checkpoint_result(&token,false).unwrap()["saved"],true);
        assert_eq!(a.close(Instant::now()),CloseAction::Wait);
        assert_eq!(a.checkpoint_result(&token,true).unwrap()["closeRequested"],true);
        assert_eq!(a.checkpoint_result(&token,true).unwrap()["closeRequested"],true);
        a.submit_checkpoint(1,token.clone(),output(),true).unwrap();
        assert!(a.submit_checkpoint(1,token,output(),false).is_err());
        assert_eq!(a.close(Instant::now()),CloseAction::Capture);
    }
    #[test]
    fn checkpoint_rejects_deletion_final_and_forged_save_ack() {
        let mut a=sample();let token="a".repeat(32);assert!(a.start_result(true));
        assert!(a.submit_checkpoint(1,token.clone(),FinalSnapshot{final_:false,..output(true)},false).is_err());
        assert!(a.submit_checkpoint(1,token.clone(),output(false),false).is_err());
        a.submit_checkpoint(1,token.clone(),FinalSnapshot{final_:false,..output(false)},false).unwrap();
        assert!(a.ack_checkpoint(&token,true,true).is_err());
        a.ack_checkpoint(&token,true,false).unwrap();
        assert_eq!(a.checkpoint_result(&token,true).unwrap()["saved"],false);
        assert_eq!(a.take()["state"],"open");
        a.submit_checkpoint(2,"b".repeat(32),FinalSnapshot{final_:false,..output(false)},false).unwrap();
        assert!(a.submit_checkpoint(1,token,FinalSnapshot{final_:false,..output(false)},false).is_err());
    }
    #[test]
    fn verified_signed_pulse_observation_and_manual_copy_are_exact() {
        let mut s=sample();
        s.plugin_id="com.dkds.tools.pulse-sampler".into();
        s.activity_id="pulse-sampler-tool".into();
        s.observation_project=Some("project".into());
        s.observation_bundled=false;
        assert!(s.start_result(true));
        assert!(s.observation_identity().is_none());
        assert!(!s.manual_io_ready(true));
        s.signed_bundled_owner=true;
        assert!(s.observation_identity().is_none());
        assert!(!s.manual_io_ready(true));
        s.signed_bundled_digest=Some("a".repeat(64));
        assert_eq!(s.observation_identity(),Some(("tab-1","project","pulse-sampler-tool")));
        assert!(s.manual_io_ready(true));
        s.phase=Phase::Loading;assert!(!s.manual_io_ready(true));
        s.phase=Phase::Ready;
        assert!(s.data_center_presentation_identity().is_none());
        s.activity_id="pulse".into();
        assert!(s.observation_identity().is_none());assert!(!s.manual_io_ready(true));
        s.activity_id="pulse-sampler-tool".into();s.plugin_id="external.other".into();
        assert!(s.observation_identity().is_none());assert!(!s.manual_io_ready(true));
        s.plugin_id="com.dkds.tools.pulse-sampler".into();s.retired=true;
        assert!(s.observation_identity().is_none());assert!(!s.manual_io_ready(true));
    }
    #[test]
    fn manual_io_requires_ready_and_clipboard_requires_signed_scope() {
        let mut s=sample();
        assert!(!s.manual_io_ready(false));
        assert!(s.start_result(true));
        assert!(s.manual_io_ready(false)&&s.manual_io_ready(true));
        s.observation_bundled=false;
        assert!(s.manual_io_ready(false));
        assert!(!s.manual_io_ready(true));
        assert_eq!(s.close(Instant::now()),CloseAction::Capture);
        assert!(!s.manual_io_ready(false));
    }
    #[test]
    fn owner_import_is_catalog_scoped_and_receipt_defers_close() {
        let mut a=sample();let mut b=sample();let token="f".repeat(32);
        assert!(a.start_result(true));assert!(b.start_result(true));
        assert!(a.request_owner_import(1,token.clone()).is_err());
        a.owner_import_contract=owner_import_contract(&json!({"packageManifest":{
            "id":"builtin.pulse","pluginType":"tool","workspace":{"role":"top","title":"Pulse","icon":"◇"},
            "data":{"accepts":["data.table","science.transport.iv"]}
        }}),"builtin.pulse");
        a.request_owner_import(1,token.clone()).unwrap();
        a.request_owner_import(1,token.clone()).unwrap();
        let request=a.take();assert_eq!(request["state"],"owner-import");
        assert_eq!(request["request"]["projectTabId"],"tab-1");
        assert_eq!(request["request"]["scope"]["consumerId"],"builtin.pulse");
        assert_eq!(request["request"]["scope"]["accepts"],json!(["data.table","science.transport.iv"]));
        assert!(request["request"]["scope"].get("files").is_none());
        assert!(a.take_owner_import_focus());assert!(!a.take_owner_import_focus());
        assert!(b.ack_owner_import(&token,true).is_err());
        assert!(a.ack_owner_import("bad",true).is_err());
        assert_eq!(a.close(Instant::now()),CloseAction::Wait);
        a.ack_owner_import(&token,true).unwrap();
        assert_eq!(a.owner_import_result(&token,false).unwrap()["applied"],true);
        assert_eq!(a.close(Instant::now()),CloseAction::Wait);
        assert_eq!(a.owner_import_result(&token,true).unwrap()["closeRequested"],true);
        assert_eq!(a.owner_import_result(&token,true).unwrap()["closeRequested"],true);
        assert_eq!(a.close(Instant::now()),CloseAction::Capture);
        assert!(owner_import_contract(&json!({"packageManifest":{"id":"other","pluginType":"workbench"}}),"builtin.pulse").is_none());
        assert!(owner_import_contract(&json!({"packageManifest":{"id":"builtin.pulse","pluginType":"foundation"}}),"builtin.pulse").is_none());
    }
    #[test]
    fn final_snapshot_cannot_supply_its_own_project_identity() {
        assert!(serde_json::from_value::<FinalSnapshot>(json!({
            "pluginState": {}, "artifactDelta": null, "final":true, "projectTabId":"other"
        })).is_err());
        assert!(serde_json::from_value::<FinalSnapshot>(json!({
            "pluginState": {}, "artifactDelta": null, "final":true
        })).is_ok());
    }

    #[test]
    fn owner_delivery_is_bounded_to_live_ready_sessions_and_requires_matching_ack() {
        let mut s = sample();
        assert!(!s.take()["canSendOwnerArtifact"].as_bool().unwrap());
        s.live_owner_artifacts = true;
        let artifact = json!({"id":"owner-2","kind":"data.table"});
        assert!(s.push_owner_artifact(1, artifact.clone()).is_err());
        assert!(s.start_result(true));
        assert!(s.push_owner_artifact(2, artifact.clone()).is_err());
        assert!(s.push_owner_artifact(1, json!({"id":"draft","transient":true})).is_err());
        s.push_owner_artifact(1, artifact.clone()).unwrap();
        assert_eq!(s.take()["canSendOwnerArtifact"], false);
        assert!(s.push_owner_artifact(2, artifact.clone()).is_err());
        assert!(s.pull_owner_artifact(2).is_err());
        assert_eq!(s.pull_owner_artifact(0).unwrap()["artifact"], artifact);
        assert_eq!(s.pull_owner_artifact(0).unwrap()["sequence"], 1);
        assert_eq!(s.close(Instant::now()), CloseAction::Capture);
        assert!(s.pull_owner_artifact(1).unwrap().is_null());
        s.cancel_capture();
        assert!(s.pull_owner_artifact(1).unwrap().is_null());
        assert_eq!(s.take()["ownerArtifactAck"], 1);
        assert_eq!(s.take()["canSendOwnerArtifact"], true);
        assert!(s.push_owner_artifact(1, artifact).is_err());
    }

    #[test]
    fn a_closing_session_is_never_a_reuse_target() {
        let mut s=sample();
        assert!(s.can_reopen());
        assert!(s.start_result(true));
        assert!(s.can_reopen());
        assert_eq!(s.close(Instant::now()),CloseAction::Capture);
        assert!(!s.can_reopen());
        s.submit("final-token".into(),output(false)).unwrap();
        assert!(!s.can_reopen());
        assert!(s.ack("final-token",true).unwrap());
        assert!(!s.can_reopen());
    }

    #[test]
    fn awaits_the_matching_owner_ack_before_close() {
        let mut s = sample();
        let now=Instant::now();
        assert_eq!(s.close(now), CloseAction::DestroyLoading);
        assert!(s.bootstrap().is_ok());
        assert!(s.start_result(true));
        assert!(s.bootstrap().is_err());
        assert!(s.submit("unused".into(),output(false)).is_err());
        assert_eq!(s.close(now),CloseAction::Capture);
        assert_eq!(s.close(now),CloseAction::Wait);
        s.submit("a".into(),output(false)).unwrap();
        assert_eq!(s.take()["snapshot"]["projectTabId"],"tab-1");
        assert_eq!(s.take()["snapshot"]["pluginId"],"builtin.pulse");
        assert!(s.ack("wrong",true).is_err());
        assert!(!s.ack("a",false).unwrap());
        assert_eq!(s.close(now),CloseAction::Capture);
        assert!(s.submit("b".into(),output(true)).is_err());
        s.submit("b".into(),output(false)).unwrap();
        assert!(s.ack("a",true).is_err());
        assert!(s.ack("b",true).unwrap());
        assert_eq!(s.close(now),CloseAction::Wait);
    }
}
