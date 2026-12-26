//! Separate, unopened signed distribution authority for the exact bundled
//! Pulse Sampler worker contract. The product channel is disabled until a
//! reviewed, independent signer is provisioned in the compiled trust file.
#![cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
use crate::{data_read::read_local_bounded,plugin_stage::ordinary_dir,plugin_zip,plugin_revision};
use base64::{Engine,engine::general_purpose::STANDARD};
use minisign_verify::{PublicKey,Signature};
use semver::Version;
use serde::{Deserialize,Serialize};
use serde_json::Value;
use tauri::{AppHandle,Manager,WebviewWindow};
use sha2::{Digest,Sha256};
use std::{fs,io::{ErrorKind,Write},path::{Path,PathBuf}};

const ID:&str="com.dkds.tools.pulse-sampler";
// Exact previously published boundary: an application bundling this same
// signed ZIP already contains the historical approved update's bytes.
const PULSE_33_SHA:&str="5c6a4f77b14ec7c1c6ca64d8fba554e5672aa37dd5424368fb4461773a321075";
const PULSE_34_SHA:&str="f9ff3f58cf96770e3d951d5ede9597a2c0d1dcb5906888927205d8a2393984bf";
const PULSE_34_BYTES:usize=74369;
const ACTIVITY:&str="pulse-sampler-tool";
const API:&str="1.19.0";
const SCHEMA:&str="dkds-bundled-tool-channel-v1";
const MAX_INDEX:usize=16*1024;
const MAX_SIGNATURE:usize=4096;
const MAX_STATE:u64=48*1024*1024; // three bounded signed ZIP records
const SELECTOR:&str="selected.json";
fn sha(bytes:&[u8])->String{format!("{:x}",Sha256::digest(bytes))}
fn hex(value:&str,len:usize)->bool{value.len()==len&&value.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
fn version(value:&str)->Option<Version>{
    let v=Version::parse(value).ok()?;
    (value.len()<=26&&v.pre.is_empty()&&v.build.is_empty()&&v.to_string()==value).then_some(v)
}
fn decode(raw:&str,max:usize)->Result<Vec<u8>,String>{
    if raw.len()>(max+2)/3*4{return Err("Signed bundled tool record exceeds limit".into());}
    let bytes=STANDARD.decode(raw).map_err(|_|"Invalid bundled tool encoding")?;
    if bytes.len()>max{return Err("Signed bundled tool record exceeds limit".into());}
    Ok(bytes)
}
#[derive(Clone,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Index {
    schema:String,id:String,activity:String,version:String,api_version:String,package_format:u8,
    bytes:usize,sha256:String,baseline_version:String,baseline_sha256:String,commit:String,
    minimum_core_version:String,
}
#[derive(Clone,Deserialize,Serialize)]
#[serde(deny_unknown_fields)]
struct Record { index:String,signature:String,archive:String }
#[derive(Clone)]
struct Baseline { manifest:Value,spec:Value,digest:String,version:Version,core:Version }
// The SDK ZIP writer supplies the documented default window.scripts=[];
// the built-in TOP catalog carries the authored manifest. Normalize only
// that missing field on the embedded catalog side. Explicit null/nonempty
// scripts and every other field still require exact equality.
fn matches_catalog_manifest(authored:&Value,packed:&Value)->bool{
    let mut catalog=authored.clone();
    let Some(window)=catalog.get_mut("window").and_then(Value::as_object_mut) else{return false;};
    if !window.contains_key("scripts"){window.insert("scripts".into(),serde_json::json!([]));}
    catalog==*packed
}
fn matches_worker_sources(spec:&Value,files:&std::collections::BTreeMap<String,String>)->bool{
    // The exact current Pulse task has no declared imports; its one source
    // must be identical to the sealed ZIP entry and no additional Core
    // worker sources are permitted.
    let Some(tasks)=spec["taskSources"].as_object() else{return false;};
    tasks.len()==1&&files.get("steady-state-task.js").is_some_and(|source|
        tasks.get("steady-state-task.js").and_then(Value::as_str)==Some(source.as_str()))&&
        spec["taskCoreSources"].as_object().is_some_and(|core|core.is_empty())
}
// The trusted baseline must really contain the cooperative lifecycle before
// its entry. No generic task-bearing external package gains an owner lease.
fn cooperative_scripts(manifest:&Value)->bool {
    let Some(scripts)=manifest["scripts"].as_array() else{return false;};
    let helper=serde_json::json!("cooperative-hot-lifecycle.js");
    let Some(entry)=scripts.iter().position(|v|v==&manifest["entry"]) else{return false;};
    entry>0&&scripts[entry-1]==helper&&scripts.iter().filter(|v|*v==&helper).count()==1
}
pub(crate) fn embedded_cooperative_digest(spec:&Value)->Option<String> {
    if spec["source"]!="builtin"||spec["pluginId"]!=ID||spec["activity"]!=ACTIVITY{return None;}
    let catalog=crate::window_catalog::WindowCatalog::bundled().ok()?;
    if catalog.spec(ACTIVITY)!=Some(spec){return None;}
    let (bytes,zip)=crate::plugin_export::builtin_zip(ID).ok()??;
    (cooperative_scripts(&zip.manifest)&&zip.files.contains_key("cooperative-hot-lifecycle.js")&&
        matches_catalog_manifest(&spec["packageManifest"],&zip.manifest)&&matches_worker_sources(spec,&zip.files)).then(||sha(bytes))
}
impl Baseline{
    fn embedded34(&self)->bool{self.version.to_string()=="1.9.34"&&self.digest==PULSE_34_SHA}
    // Accept only this one historical signed descriptor, after ordinary
    // signature and ZIP verification. Not a general compatibility floor.
    fn absorbs(&self,row:&Index)->bool{
        self.embedded34()&&row.baseline_version=="1.9.33"&&row.baseline_sha256==PULSE_33_SHA&&
        row.version=="1.9.34"&&row.sha256==PULSE_34_SHA&&row.bytes==PULSE_34_BYTES
    }
    fn embedded(core:&str)->Result<Self,String>{
        let (bytes,zip)=crate::plugin_export::builtin_zip(ID)?.ok_or("Bundled Pulse contract missing")?;
        let m=zip.manifest;
        if m["id"]!=ID||m["pluginType"]!="tool"||m["apiVersion"]!=API||
            m["workspace"]["role"]!="top"||m["workspace"]["activity"]!=ACTIVITY||m["window"]["activity"]!=ACTIVITY||
            m["window"]["persistence"]!="project"||m["window"]["artifactHydration"]!="live"||
            m["systemCritical"]==true||m["defaultSuper"]==true||m["workspace"]["defaultSuper"]==true||
            m["tasks"].as_array().is_none_or(|t|t.len()!=1||t[0]["id"]!="extract-steady-state"||t[0]["entry"]!="steady-state-task.js"){
            return Err("Bundled Pulse worker contract mismatch".into());
        }
        let baseline_version=m["version"].as_str().and_then(version).ok_or("Invalid bundled Pulse floor")?;
        let catalog=crate::window_catalog::WindowCatalog::bundled()?;
        let spec=catalog.spec(ACTIVITY).ok_or("Bundled Pulse window missing")?.clone();
        if spec["source"]!="builtin"||spec["pluginId"]!=ID||spec["version"]!=m["version"]||
            !matches_catalog_manifest(&spec["packageManifest"],&m)||
            !matches_worker_sources(&spec,&zip.files){
            return Err("Bundled Pulse window and sealed worker sources disagree".into());
        }
        Ok(Self{manifest:m,spec,digest:sha(bytes),version:baseline_version,core:version(core).ok_or("Invalid Core floor")?})
    }
    fn compatible(&self,next:&Value)->bool{
        let mut before=self.manifest.clone();let mut after=next.clone();
        let Some(before_obj)=before.as_object_mut() else{return false;};
        let Some(after_obj)=after.as_object_mut() else{return false;};
        before_obj.remove("version");after_obj.remove("version");
        // All authority metadata must remain byte-for-byte equivalent as
        // canonical JSON values, including task IDs/entry/imports, Core
        // requirements, capabilities, window roles and data permissions.
        // A reviewed helper may only be inserted immediately before entry;
        // an already cooperative baseline must keep its exact script order.
        let scripts=before_obj.remove("scripts");let proposed=after_obj.remove("scripts");
        let allowed=scripts.as_ref().and_then(Value::as_array).is_some_and(|old|
            proposed.as_ref().and_then(Value::as_array).is_some_and(|new|{
                if new==old{return true;}
                let helper=serde_json::json!("cooperative-hot-lifecycle.js");
                if old.contains(&helper){return false;}
                let Some(entry)=old.iter().position(|v|v==&self.manifest["entry"])else{return false;};
                let mut expected=old.clone();expected.insert(entry,helper);new==&expected
            }));
        allowed&&before==after
    }
}
// Only this module can construct a verified bundled-tool token. No public
// command accepts a key, manifest, source bytes or a baseline from renderer.
pub(crate) struct VerifiedBundledTool { index:Index,zip:plugin_zip::PluginZip,baseline_spec:Value }
impl VerifiedBundledTool {
    pub(crate) fn manifest(&self)->&Value{&self.zip.manifest}
    pub(crate) fn files(&self)->&std::collections::BTreeMap<String,String>{&self.zip.files}
    pub(crate) fn digest(&self)->&str{&self.index.sha256}
    pub(crate) fn baseline(&self)->&Value{&self.baseline_spec}
}
fn verify_index(raw:&[u8],signature:&str,key:&str,baseline:&Baseline)->Result<Index,String>{
    if raw.len()>MAX_INDEX{return Err("Signed bundled descriptor exceeds limit".into());}
    let key=String::from_utf8(decode(key,MAX_SIGNATURE)?).map_err(|_|"Invalid bundled-tool public key")?;
    let sig=String::from_utf8(decode(signature,MAX_SIGNATURE)?).map_err(|_|"Invalid bundled-tool signature")?;
    PublicKey::decode(&key).map_err(|_|"Invalid bundled-tool key")?.verify(raw,&Signature::decode(&sig).map_err(|_|"Invalid bundled-tool signature")?,false)
        .map_err(|_|"Bundled-tool signature rejected")?;
    let index:Index=serde_json::from_slice(raw).map_err(|_|"Invalid signed bundled-tool descriptor")?;
    let newer=index.baseline_version==baseline.version.to_string()&&index.baseline_sha256==baseline.digest&&
        version(&index.version).is_some_and(|v|v>baseline.version);
    if index.schema!=SCHEMA||index.id!=ID||index.activity!=ACTIVITY||index.api_version!=API||index.package_format!=2||
        (!newer&&!baseline.absorbs(&index))||version(&index.minimum_core_version).is_none_or(|v|v>baseline.core)||
        !hex(&index.commit,40)||!hex(&index.sha256,64)||!(1..=plugin_zip::MAX_INPUT_BYTES).contains(&index.bytes){
        return Err("Signed bundled-tool descriptor identity mismatch".into());
    }
    Ok(index)
}
fn verify(record:&Record,key:&str,baseline:&Baseline)->Result<VerifiedBundledTool,String>{
    let index=verify_index(&decode(&record.index,MAX_INDEX)?,&record.signature,key,baseline)?;
    let bytes=decode(&record.archive,plugin_zip::MAX_INPUT_BYTES)?;
    if bytes.len()!=index.bytes||sha(&bytes)!=index.sha256{return Err("Signed bundled-tool ZIP identity mismatch".into());}
    let zip=plugin_zip::read(&bytes)?;
    if zip.manifest["version"]!=index.version||!baseline.compatible(&zip.manifest)||
        !cooperative_scripts(&zip.manifest)||!zip.files.contains_key("cooperative-hot-lifecycle.js"){return Err("Signed bundled-tool ownership/worker contract changed".into());}
    Ok(VerifiedBundledTool{index,zip,baseline_spec:baseline.spec.clone()})
}
// Only a revalidated exact signed pending selector can construct this native
// token. Exact previous digest is retained for both embedded and already
// selected verified owners; version equality alone is insufficient.
pub(crate) struct StagedBundledTool { verified:VerifiedBundledTool,ticket:String,previous_version:Version,previous_digest:String }
impl StagedBundledTool {
    pub(crate) fn verified(&self)->&VerifiedBundledTool{&self.verified}
    pub(crate) fn ticket(&self)->&str{&self.ticket}
    pub(crate) fn old_version(&self)->String{self.previous_version.to_string()}
    pub(crate) fn old_digest(&self)->&str{&self.previous_digest}
}
#[derive(Default,Deserialize,Serialize)]
#[serde(deny_unknown_fields)]
struct State {
    selected:Option<Record>,pending:Option<Pending>,
    #[serde(default)] previous:Option<Record>,
}
#[derive(Deserialize,Serialize)]
#[serde(deny_unknown_fields)]
struct Pending { record:Record,ticket:String,previous_digest:String }
struct Selector<'a>{root:PathBuf,key:&'a str,baseline:&'a Baseline}
impl Selector<'_>{
    fn load(&self)->Result<State,String>{
        ordinary_dir(&self.root)?;
        let file=self.root.join(SELECTOR);
        match fs::symlink_metadata(&file){
            Err(e) if e.kind()==ErrorKind::NotFound=>Ok(State::default()),
            Err(e)=>Err(e.to_string()),
            Ok(_)=>serde_json::from_slice(&read_local_bounded(&file,MAX_STATE)?).map_err(|_|"Invalid bundled-tool selector".into()),
        }
    }
    fn save(&self,state:&State)->Result<(),String>{
        ordinary_dir(&self.root)?;
        let mut temp=tempfile::NamedTempFile::new_in(&self.root).map_err(|e|e.to_string())?;
        serde_json::to_writer(temp.as_file_mut(),state).map_err(|e|e.to_string())?;
        temp.flush().and_then(|_|temp.as_file().sync_all()).map_err(|e|e.to_string())?;
        temp.persist(self.root.join(SELECTOR)).map_err(|e|e.error.to_string())?;Ok(())
    }
    fn current(&self,state:&State)->Result<(Version,String),String>{
        match state.selected.as_ref(){
            Some(record)=>{let v=verify(record,self.key,self.baseline)?;Ok((version(&v.index.version).ok_or("Invalid selected bundled-tool version")?,v.index.sha256))},
            None=>Ok((self.baseline.version.clone(),self.baseline.digest.clone())),
        }
    }
    fn active_pending(&self,state:&State)->Result<Option<VerifiedBundledTool>,String>{
        let Some(pending)=state.pending.as_ref()else{return Ok(None);};
        let verified=verify(&pending.record,self.key,self.baseline)?;
        // Preserve the historical approved record on disk when the app itself
        // has installed those identical bytes. Expose no stale approval.
        Ok((!self.baseline.absorbs(&verified.index)).then_some(verified))
    }
    // Internal trusted-call seam. Future UI must bind this exact verified
    // record to the user's native approval before staging it. No such public
    // production caller or endpoint is introduced here.
    fn stage(&self,record:Record)->Result<(String,String),String>{self.stage_checked(record,||Ok(()))}
    fn stage_checked(&self,record:Record,still_current:impl FnOnce()->Result<(),String>)->Result<(String,String),String>{
        let verified=verify(&record,self.key,self.baseline)?;
        ordinary_dir(&self.root)?;
        let _lock=plugin_revision::lock(&self.root)?;
        let mut state=self.load()?;
        if self.active_pending(&state)?.is_some(){return Err("Bundled-tool trial already staged".into());}
        let (current,previous_digest)=self.current(&state)?;
        if version(&verified.index.version).is_none_or(|v|v<=current){return Err("Bundled-tool version not newer".into());}
        let mut random=[0u8;24];getrandom::fill(&mut random).map_err(|_|"Bundled-tool nonce unavailable")?;
        let ticket=random.iter().map(|b|format!("{b:02x}")).collect::<String>();
        let digest=verified.index.sha256;
        state.pending=Some(Pending{record,ticket:ticket.clone(),previous_digest});still_current()?;self.save(&state)?;
        Ok((ticket,digest))
    }
    fn pending_trial(&self,ticket:&str,digest:&str)->Result<StagedBundledTool,String>{
        ordinary_dir(&self.root)?;
        let _lock=plugin_revision::lock(&self.root)?;
        let state=self.load()?;
        let pending=state.pending.as_ref().filter(|p|p.ticket==ticket).ok_or("Bundled-tool ticket stale")?;
        let verified=verify(&pending.record,self.key,self.baseline)?;
        let (previous_version,before)=self.current(&state)?;
        if pending.previous_digest!=before||verified.digest()!=digest||version(&verified.index.version).is_none_or(|v|v<=previous_version){
            return Err("Bundled-tool staged owner identity changed".into());
        }
        Ok(StagedBundledTool{verified,ticket:ticket.into(),previous_version,previous_digest:before})
    }
    // Private atomic selector CAS. Production publication is only reachable
    // through Authority::commit after exact main and child acknowledgements.
    fn settle(&self,ticket:&str,digest:&str,publish:bool)->Result<(),String>{
        ordinary_dir(&self.root)?;
        let _lock=plugin_revision::lock(&self.root)?;
        let mut state=self.load()?;
        let pending=state.pending.as_ref().filter(|p|p.ticket==ticket).ok_or("Bundled-tool ticket stale")?;
        let candidate=verify(&pending.record,self.key,self.baseline)?;
        let (current,before)=self.current(&state)?;
        if candidate.index.sha256!=digest||before!=pending.previous_digest||
            version(&candidate.index.version).is_none_or(|v|v<=current){return Err("Bundled-tool selector CAS rejected".into());}
        let pending=state.pending.take().ok_or("Bundled-tool ticket stale")?;
        if publish{state.previous=state.selected.take();state.selected=Some(pending.record);}
        self.save(&state)
    }
}

// Native provider owns trust configuration, never supplied by renderer.
// The default is deliberately empty until an independently provisioned
// channel is available. The same implementation is exercised with a hosted
// disposable provider; staging/restoring a pending record never changes the
// durable selection.
#[derive(Default)]
pub(crate) struct Authority(std::sync::Mutex<Option<Provider>>);
struct Provider{root:PathBuf,key:String,baseline:Baseline,product:bool,fixture_record:Option<Record>,startup:std::sync::Mutex<Option<Loaded>>}
struct Loaded{digest:String,package:crate::plugin_install::Package,trial:bool}
impl Loaded{
    fn new(value:&VerifiedBundledTool,trial:bool)->Result<Self,String>{
        let mut bytes=[0u8;24];getrandom::fill(&mut bytes).map_err(|_|"Signed startup grant unavailable")?;
        let token=bytes.iter().map(|b|format!("{b:02x}")).collect::<String>();
        Ok(Self{digest:value.digest().into(),package:crate::plugin_install::Package{
            manifest:value.manifest().clone(),files:value.files().clone(),script_base:format!("{}{token}/",crate::external_activity::ORIGIN)},trial})
    }
    fn same(&self,version:&str,digest:&str,script_base:&str)->bool{
        self.digest==digest&&self.package.manifest["version"].as_str()==Some(version)&&self.package.script_base==script_base
    }
    fn response(&self)->Value{serde_json::json!({"packages":[self.package],"trialIds":if self.trial{vec![ID]}else{vec![]},"digest":self.digest})}
    fn script(&self,path:&str)->Option<String>{
        let name=path.strip_prefix('/')?.strip_prefix(self.package.script_base.strip_prefix(crate::external_activity::ORIGIN)?)?;
        if !self.package.manifest["scripts"].as_array()?.iter().any(|v|v.as_str()==Some(name)){return None;}
        self.package.files.get(name).cloned()
    }
}
impl Provider{
    fn selector(&self)->Selector<'_>{Selector{root:self.root.clone(),key:&self.key,baseline:&self.baseline}}
}
pub(crate) struct PublishedBundledTool{ticket:String,digest:String}
impl PublishedBundledTool{
    pub(crate) fn matches(&self,ticket:&str,digest:&str)->bool{self.ticket==ticket&&self.digest==digest}
}
impl Authority{
    pub(crate) fn configure_product(&self,app:&AppHandle)->Result<(),String>{
        // The trust document is compiled into the reviewed desktop binary,
        // never supplied by a renderer, environment variable or downloaded.
        #[derive(Deserialize)] #[serde(rename_all="camelCase",deny_unknown_fields)]
        struct Trust{public_key:Option<String>}
        let trust:Trust=serde_json::from_str(include_str!("../signed-pulse-trust.json")).map_err(|_|"Invalid bundled tool trust configuration")?;
        let Some(key)=trust.public_key else{return Ok(());};
        if !matches!(app.config().identifier.as_str(),"com.dk.datastudio.tauripreview"|"studio.dk.test.tauripreview"){return Ok(());}
        let decoded=String::from_utf8(decode(&key,MAX_SIGNATURE)?).map_err(|_|"Invalid bundled tool key")?;
        PublicKey::decode(&decoded).map_err(|_|"Invalid bundled tool key")?;
        let material=|text:&str|->Option<String>{
            let raw=STANDARD.decode(text.lines().last()?.trim()).ok()?;
            (raw.len()==42).then(||sha(&raw[10..]))
        };
        let active=material(&decoded).ok_or("Invalid bundled tool key material")?;
        let known_app=crate::preview_update::ui_hot_key(app).and_then(|k|decode(&k,MAX_SIGNATURE).ok()).and_then(|b|String::from_utf8(b).ok()).and_then(|k|material(&k));
        if known_app.as_deref()==Some(active.as_str())||matches!(active.as_str(),
            "d9e872dc011f179ae7e99b2b606e72cf6343598327c4e0809bca0d5de7623133"|"97c11aa4ae34ff4f32f3bc97285faf817d8d6fcbfff253f3a35c4a432fc29a22"){
            return Err("Bundled tool signer must be independent".into());
        }
        let mut held=self.0.lock().map_err(|_|"Bundled authority unavailable")?;
        if held.is_some(){return Ok(());}
        let baseline=Baseline::embedded(include_str!(concat!(env!("OUT_DIR"),"/signed_pulse_core.txt")))?;
        if !cooperative_scripts(&baseline.manifest){return Err("Bundled Pulse lifecycle unavailable".into());}
        let base=app.path().app_local_data_dir().map_err(|e|e.to_string())?;
        fs::create_dir_all(&base).map_err(|e|e.to_string())?;ordinary_dir(&base)?;
        let root=base.join("signed-pulse-tool-v1");
        match fs::create_dir(&root){Ok(())=>(),Err(e) if e.kind()==ErrorKind::AlreadyExists=>(),Err(e)=>return Err(e.to_string())}
        ordinary_dir(&root)?;
        *held=Some(Provider{root,key,baseline,product:true,fixture_record:None,startup:Default::default()});Ok(())
    }
    pub(crate) fn product_available(&self)->bool{self.0.lock().ok().and_then(|p|p.as_ref().map(|x|x.product)).unwrap_or(false)}
    fn product_context(&self)->Result<(String,Baseline,Option<Record>),String>{
        let held=self.0.lock().map_err(|_|"Bundled authority unavailable")?;
        let p=held.as_ref().filter(|v|v.product).ok_or("Signed Pulse channel unavailable")?;
        Ok((p.key.clone(),p.baseline.clone(),p.fixture_record.clone()))
    }
    fn product_candidate(&self,row:&Index)->Result<Value,String>{
        self.with_provider(|selector|{
            let state=selector.load()?;let (current,_)=selector.current(&state)?;
            if let Some(approved)=selector.active_pending(&state)? {
                return Ok(serde_json::json!({"available":true,"approved":true,"version":approved.index.version,"sha256":approved.index.sha256}));
            }
            Ok(serde_json::json!({"available":version(&row.version).is_some_and(|v|v>current),"version":row.version,"sha256":row.sha256}))
        })
    }
    fn pending_product(&self)->Result<Option<Value>,String>{
        self.with_provider(|selector|{
            let state=selector.load()?;
            Ok(selector.active_pending(&state)?.map(|v|serde_json::json!({"available":true,"approved":true,"version":v.index.version,"sha256":v.index.sha256})))
        })
    }
    pub(crate) fn approved_candidate(&self,requested_version:&str,digest:&str)->Result<bool,String>{
        self.with_provider(|selector|{
            let state=selector.load()?;
            if let Some(v)=selector.active_pending(&state)? {
                if v.index.version==requested_version&&v.digest()==digest{return Ok(true);}
                return Err("Another approved Pulse update is pending".into());
            }
            Ok(false)
        })
    }
    fn product_current(&self)->Result<Value,String>{
        self.with_provider(|selector|{
            let (version,digest)=selector.current(&selector.load()?)?;
            Ok(serde_json::json!({"available":false,"version":version.to_string(),"sha256":digest}))
        })
    }
    // Proof-only provisioning accepts a disposable signed fixture on a
    // hosted runner, never an environment-provided production key. The
    // actual native provider methods and selector used below are identical.
    #[cfg(feature="top-ci")]
    pub(crate) fn hosted_fixture()->Result<Self,String>{
        if std::env::var("DKDS_TOP_QA_PHASE").as_deref()!=Ok("signed-bundled-pulse-proof"){
            return Ok(Self::default());
        }
        if std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted"){
            return Err("Disposable signed bundled proof requires hosted runner".into());
        }
        let runner=fs::canonicalize(PathBuf::from(std::env::var_os("RUNNER_TEMP").ok_or("Missing runner temp")?)).map_err(|e|e.to_string())?;
        let root=fs::canonicalize(PathBuf::from(std::env::var_os("DKDS_SIGNED_BUNDLED_TOOL_FIXTURE").ok_or("Missing signed proof fixture")?)).map_err(|e|e.to_string())?;
        if !root.starts_with(&runner)||root==runner{return Err("Signed bundled proof outside runner temp".into());}
        ordinary_dir(&root)?;
        let fixture:Value=serde_json::from_slice(&read_local_bounded(&root.join("fixture.json"),MAX_STATE)?).map_err(|_|"Invalid disposable signed proof")?;
        let key=fixture["publicKey"].as_str().ok_or("Missing disposable public key")?.to_owned();
        let record:Record=serde_json::from_value(fixture["valid"].clone()).map_err(|_|"Invalid disposable signed record")?;
        let product=std::env::var("DKDS_SIGNED_PULSE_PRODUCT").as_deref()==Ok("1");
        let real=std::env::var("DKDS_SIGNED_PULSE_PUBLIC_FEED").as_deref()==Ok("1");
        let baseline=Baseline::embedded("3.72.87")?;
        if real{
            // This option exists only in the already-confined hosted fixture.
            // Bind it to the reviewed public signer and expected signed
            // archive, then deliberately leave the fixture download empty:
            // check/install must fetch and verify the actual fixed HTTPS lane.
            let reviewed=include_str!("../../updates/bundled-pulse/signing-public-key.pub").trim();
            if !product||key!=reviewed{return Err("Real public Pulse proof signer mismatch".into());}
            verify(&record,&key,&baseline)?;
        }
        let provider=Provider{root:root.join("host-selector"),key,baseline,product,
            fixture_record:(product&&!real).then(||record.clone()),startup:Default::default()};
        match fs::create_dir(&provider.root){
            Ok(())=>{if !product{provider.selector().stage(record)?;}},
            Err(e) if e.kind()==ErrorKind::AlreadyExists=>{
                ordinary_dir(&provider.root)?;
                let selector=provider.selector();let state=selector.load()?;
                if state.selected.is_none(){return Err("Hosted restart requires successful signed selector publication".into());}
                selector.current(&state)?;
                if std::env::var("DKDS_SIGNED_PULSE_REPEAT").as_deref()==Ok("1"){
                    let next:Record=serde_json::from_value(fixture["next"].clone()).map_err(|_|"Invalid disposable repeat record")?;
                    selector.stage(next)?;
                }
            }
            Err(e)=>return Err(e.to_string())
        }
        Ok(Self(std::sync::Mutex::new(Some(provider))))
    }
    #[cfg(feature="top-ci")]
    pub(crate) fn fixture_identity(&self)->Result<Value,String>{
        if std::env::var("DKDS_TOP_QA_PHASE").as_deref()!=Ok("signed-bundled-pulse-proof")||std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted"){return Err("Signed Pulse fixture disabled".into());}
        self.with_provider(|selector|{
            let state=selector.load()?;
            if let Some(row)=state.pending.as_ref(){let value=verify(&row.record,selector.key,selector.baseline)?;return Ok(serde_json::json!({"version":value.manifest()["version"],"packageDigest":value.digest(),"reopen":false}));}
            if std::env::var("DKDS_SIGNED_PULSE_PRODUCT").as_deref()==Ok("1"){
                let fixture:Value=serde_json::from_slice(&read_local_bounded(&selector.root.parent().ok_or("Missing product proof root")?.join("fixture.json"),MAX_STATE)?).map_err(|_|"Invalid disposable signed proof")?;
                let record:Record=serde_json::from_value(fixture["valid"].clone()).map_err(|_|"Invalid disposable signed record")?;
                let value=verify(&record,selector.key,selector.baseline)?;
                return Ok(serde_json::json!({"version":value.index.version,"packageDigest":value.digest(),"reopen":false,"product":true,
                    "realFeed":std::env::var("DKDS_SIGNED_PULSE_PUBLIC_FEED").as_deref()==Ok("1")}));
            }
            let (version,digest)=selector.current(&state)?;Ok(serde_json::json!({"version":version.to_string(),"packageDigest":digest,"reopen":true}))
        })
    }
    // Only invoked after the ordinary native close handshake accepted the
    // exact restart intent and the process reached its final Exit event.
    pub(crate) fn promote_approved_restart(&self,version:&str,digest:&str)->Result<(),String>{
        if !self.product_available(){return Err("Signed Pulse product channel unavailable".into());}
        self.with_provider(|selector|{
            let state=selector.load()?;
            let pending=state.pending.as_ref().ok_or("No approved Pulse restart")?;
            let verified=verify(&pending.record,selector.key,selector.baseline)?;
            if verified.index.version!=version||verified.digest()!=digest{return Err("Approved Pulse restart identity changed".into());}
            selector.settle(&pending.ticket,digest,true)
        })
    }
    fn with_provider<T>(&self,f:impl FnOnce(&Selector<'_>)->Result<T,String>)->Result<T,String>{
        let held=self.0.lock().map_err(|_|"Signed bundled authority unavailable")?;
        let provider=held.as_ref().ok_or("Independent signed bundled channel unavailable")?;
        f(&provider.selector())
    }
    // Startup consumes only previously selected, independently verified ZIP.
    // No pending record is promoted by navigation or startup.
    pub(crate) fn startup_list(&self)->Result<Value,String>{
        let held=self.0.lock().map_err(|_|"Signed bundled authority unavailable")?;
        let Some(provider)=held.as_ref()else{return Ok(serde_json::json!({"packages":[],"trialIds":[]}));};
        let mut pin=provider.startup.lock().map_err(|_|"Signed bundled startup unavailable")?;
        if let Some(loaded)=pin.as_ref(){return Ok(loaded.response());}
        let selector=provider.selector();
        let _lock=plugin_revision::lock(&selector.root)?;
        let mut state=selector.load()?;
        let Some(record)=state.selected.as_ref()else{return Ok(serde_json::json!({"packages":[],"trialIds":[]}));};
        match verify(record,selector.key,selector.baseline){
            Ok(value) if selector.baseline.absorbs(&value.index)=>{
                // Exact same bytes are already bundled. Do not open a second
                // factory, mutate a historical selector or advertise a trial.
                Ok(serde_json::json!({"packages":[],"trialIds":[]}))
            }
            Ok(value)=>{let loaded=Loaded::new(&value,true)?;let response=loaded.response();*pin=Some(loaded);Ok(response)},
            Err(_)=>{
                let previous=state.previous.take();
                let verified=previous.as_ref().and_then(|r|verify(r,selector.key,selector.baseline).ok());
                state.selected=if verified.is_some(){previous}else{None};state.pending=None;
                let loaded=verified.as_ref().filter(|r|!selector.baseline.absorbs(&r.index)).map(|r|Loaded::new(r,true)).transpose()?;
                selector.save(&state)?;*pin=loaded;
                let mut response=pin.as_ref().map(Loaded::response).unwrap_or_else(||serde_json::json!({"packages":[],"trialIds":[]}));
                response["fallback"]=serde_json::json!("Signed Pulse revision failed verification; recovered previous trusted revision.");
                Ok(response)
            }
        }
    }
    pub(crate) fn startup_settle(&self,version:&str,digest:&str,script_base:&str,keep:bool)->Result<Value,String>{
        let held=self.0.lock().map_err(|_|"Signed bundled authority unavailable")?;
        let provider=held.as_ref().ok_or("Independent signed bundled channel unavailable")?;
        let mut pin=provider.startup.lock().map_err(|_|"Signed bundled startup unavailable")?;
        let loaded=pin.as_mut().filter(|r|r.same(version,digest,script_base)).ok_or("Signed bundled startup receipt stale")?;
        if !loaded.trial{return if keep{Ok(serde_json::json!({"ok":true}))}else{Err("Signed bundled startup already confirmed".into())};}
        let selector=provider.selector();let _lock=plugin_revision::lock(&selector.root)?;
        let mut state=selector.load()?;
        if selector.current(&state)?.1!=digest{return Err("Signed bundled startup selector changed".into());}
        if keep{loaded.trial=false;return Ok(serde_json::json!({"ok":true}));}
        let previous=state.previous.take();
        let verified=previous.as_ref().and_then(|r|verify(r,selector.key,selector.baseline).ok());
        let replacement=verified.as_ref().filter(|r|!selector.baseline.absorbs(&r.index)).map(|r|Loaded::new(r,true)).transpose()?;
        state.selected=if verified.is_some(){previous}else{None};state.pending=None;selector.save(&state)?;
        *pin=replacement;
        Ok(serde_json::json!({"ok":true,"package":pin.as_ref().map(|r|&r.package),"digest":pin.as_ref().map(|r|&r.digest)}))
    }
    pub(crate) fn startup_script(&self,label:&str,path:&str)->Option<String>{
        if label!="main"{return None;}
        let held=self.0.lock().ok()?;let pin=held.as_ref()?.startup.lock().ok()?;
        pin.as_ref()?.script(path)
    }
    pub(crate) fn invalidate_startup(&self){
        if let Ok(held)=self.0.lock(){if let Some(provider)=held.as_ref(){if let Ok(mut pin)=provider.startup.lock(){*pin=None;}}}
    }
    pub(crate) fn selected_activity(&self,baseline:&Value,token:String)->Result<Option<crate::external_activity::ExternalActivity>,String>{
        if baseline["pluginId"]!=ID||baseline["activity"]!=ACTIVITY{return Ok(None);}
        let held=self.0.lock().map_err(|_|"Signed bundled authority unavailable")?;
        let Some(provider)=held.as_ref()else{return Ok(None);};
        let pin=provider.startup.lock().map_err(|_|"Signed bundled startup unavailable")?;
        let selector=provider.selector();let _lock=plugin_revision::lock(&selector.root)?;
        let state=selector.load()?;
        let Some(record)=state.selected.as_ref()else{return Ok(None);};
        let selected=verify(record,selector.key,selector.baseline)?;
        if selector.baseline.absorbs(&selected.index){return Ok(None);}
        if !pin.as_ref().is_some_and(|r|!r.trial&&r.digest==selected.digest()){return Err("Signed Pulse main factory activation not confirmed".into());}
        crate::external_activity::ExternalActivity::make_verified_bundled_tool(&selected,token).map(Some).ok_or("Signed Pulse selected owner invalid".into())
    }
    pub(crate) fn pending(&self,version:&str,digest:&str)->Result<StagedBundledTool,String>{
        let held=self.0.lock().map_err(|_|"Signed bundled authority unavailable")?;
        let provider=held.as_ref().ok_or("Independent signed bundled channel unavailable")?;
        let pin=provider.startup.lock().map_err(|_|"Signed bundled running authority unavailable")?;
        let selector=provider.selector();
        let state=selector.load()?;
        let pending=state.pending.as_ref().ok_or("No approved signed bundled revision")?;
        let staged=selector.pending_trial(&pending.ticket,digest)?;
        if staged.verified.manifest()["version"].as_str()!=Some(version){return Err("Signed bundled approved version changed".into());}
        if staged.old_digest()!=selector.baseline.digest.as_str()&&!pin.as_ref().is_some_and(|r|!r.trial&&r.digest==staged.old_digest()){
            return Err("Signed bundled selected main factory not acknowledged".into());
        }
        Ok(staged)
    }
    pub(crate) fn discard(&self,ticket:&str,digest:&str)->Result<(),String>{
        self.with_provider(|selector|selector.settle(ticket,digest,false))
    }
    // Exact native owner CAS; called under ActivityWindows registry lock.
    // All fallible checks precede the single durable selector write. The
    // publication receipt cannot be constructed by renderer or generic TOP.
    pub(crate) fn commit(&self,host:&crate::signed_bundled_main_factory::Host,document:&str,ticket:&str,
        old:&crate::activity_session::Session,candidate:&crate::activity_session::Session,
        workspace:&crate::activity_hot_candidate::WorkspaceWitness)->Result<PublishedBundledTool,String>{
        use crate::activity_hot_candidate::Phase;
        let trial=candidate.candidate_trial().filter(|t|candidate.signed_bundled_candidate()&&t.product&&t.phase==Phase::PublishAck&&t.isolation_proven&&t.descriptor.ticket==ticket)
            .ok_or("Exact signed child publication not acknowledged")?;
        let previous=&trial.descriptor.previous_owner;
        let digest=trial.descriptor.pending["packageDigest"].as_str().ok_or("Missing signed digest")?;
        let receipt=trial.descriptor.checkpoint["receipt"].as_str().ok_or("Missing signed checkpoint")?;
        let revision=trial.descriptor.checkpoint["artifactRevision"].as_u64().ok_or("Missing signed revision")?;
        if old.hot_owner_identity().as_ref()!=Some(previous)||!old.hot_verified(ticket,receipt,revision){return Err("Exact old signed checkpoint changed".into());}
        old.live_hot_workspace(&trial.descriptor.checkpoint,workspace)?;
        let mut main=previous.clone();main.session_id="main".into();main.document_generation=document.into();
        let mut next=main.clone();next.version=trial.descriptor.owner.version.clone();
        host.with_exact_ack(ticket,document,&main,&next,old.signed_bundled_digest().ok_or("Missing previous signed digest")?,digest,||{
            let held=self.0.lock().map_err(|_|"Signed bundled authority unavailable")?;
            let provider=held.as_ref().ok_or("Independent signed bundled channel unavailable")?;
            let mut pin=provider.startup.lock().map_err(|_|"Signed bundled startup unavailable")?;
            let selector=provider.selector();
            let staged=selector.pending_trial(ticket,digest)?;
            if staged.old_version()!=previous.version||!old.signed_bundled_digest_matches(staged.old_digest())||staged.verified.manifest()["version"].as_str()!=Some(next.version.as_str()){return Err("Exact signed selector owner drift".into());}
            if staged.old_digest()!=provider.baseline.digest.as_str()&&!pin.as_ref().is_some_and(|r|!r.trial&&r.digest==staged.old_digest()){return Err("Signed bundled selected main factory changed".into());}
            let loaded=Loaded::new(staged.verified(),false)?;
            selector.settle(ticket,digest,true)?;
            *pin=Some(loaded);
            Ok(PublishedBundledTool{ticket:ticket.into(),digest:digest.into()})
        })
    }
}

// Fixed raw GitHub branch route, dedicated to this signed baseline namespace.
const CHANNEL:&str="https://raw.githubusercontent.com/davidkane0526/DK-Data-Studio/feat/tauri-rust-desktop/updates/bundled-pulse/";
async fn fetch_product(client:&reqwest::Client,name:&str,max:usize)->Result<Vec<u8>,String>{
    let mut response=client.get(format!("{CHANNEL}{name}")).send().await.map_err(|_|"Pulse update download failed")?;
    if response.status()==reqwest::StatusCode::NOT_FOUND{return Err("Pulse signed resource not found".into());}
    if !response.status().is_success()||response.content_length().is_some_and(|v|v>max as u64){return Err("Pulse update response invalid".into());}
    let mut out=Vec::new();
    while let Some(chunk)=response.chunk().await.map_err(|_|"Pulse update download incomplete")?{
        if chunk.len()>max-out.len(){return Err("Pulse update exceeds limit".into());}out.extend_from_slice(&chunk);
    }Ok(out)
}
fn product_document(app:&AppHandle,window:&WebviewWindow,generation:u64)->Result<(),String>{
    crate::local_main(window)?;
    if crate::preview_update::host_document_generation(app)!=Some(generation){return Err("Pulse update window changed".into());}
    Ok(())
}
// Hosted synthetic proof diagnostics only: fixed stage names, never fetched
// content, paths, project values, signing material, or arbitrary IPC errors.
pub(crate) fn pulse_product_trace(stage:&str){
    #[cfg(feature="top-ci")]
    if std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("signed-bundled-pulse-proof")
        && std::env::var("DKDS_SIGNED_PULSE_PRODUCT").as_deref()==Ok("1")
        && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
        && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted"){println!("DKDS_PULSE_NATIVE {stage}");}
    #[cfg(not(feature="top-ci"))]
    let _=stage;
}
pub(crate) async fn product_update(app:AppHandle,window:WebviewWindow,install:Option<(String,String)>)->Result<Value,String>{
    let is_install=install.is_some();
    pulse_product_trace(if is_install{"install-enter"}else{"check-enter"});
    let result=product_update_inner(app,window,install).await;
    pulse_product_trace(match &result{
        Ok(row) if !is_install && row["available"]==true=>"check-available",
        Ok(_) if !is_install=>"check-current",
        Ok(row) if row["cancelled"]==true=>"install-cancelled",
        Ok(_)=>"install-approved",
        Err(error)=>match error.as_str(){
            "Pulse update window unavailable"=>"document-unavailable--error",
            "Pulse update window changed"=>"document-changed--error",
            "Signed Pulse channel unavailable"|"Bundled authority unavailable"=>"product-context--error",
            "确认窗口未能打开。"=>"dialog-open--error",
            "另一个确认窗口已经打开。"=>"dialog-busy--error",
            _=>if is_install{"install--error"}else{"check--error"}
        }
    });
    result
}
async fn product_update_inner(app:AppHandle,window:WebviewWindow,install:Option<(String,String)>)->Result<Value,String>{
    let generation=crate::preview_update::host_document_generation(&app).ok_or("Pulse update window unavailable")?;
    product_document(&app,&window,generation)?;
    pulse_product_trace("document-ready");
    let authority=app.state::<Authority>();
    let (key,baseline,fixture)=authority.product_context()?;
    pulse_product_trace(if fixture.is_some(){"fixture-context-ready"}else{"channel-context-ready"});
    if let Some((v,d))=&install {
        if version(v).is_none()||!hex(d,64){return Err("Invalid Pulse update identity".into());}
        if authority.approved_candidate(v,d)?{return Ok(serde_json::json!({"approved":true,"version":v,"sha256":d}));}
    }
    if install.is_none(){if let Some(approved)=authority.pending_product()?{return Ok(approved);}}
    let client=reqwest::Client::builder().https_only(true).redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(5)).timeout(std::time::Duration::from_secs(25)).build().map_err(|_|"Pulse update connection unavailable")?;
    let (index,signature)=if let Some(record)=fixture.as_ref(){
        // Only initialized in the isolated, hosted top-ci fixture provider.
        (decode(&record.index,MAX_INDEX)?,record.signature.clone())
    }else{
        let raw=match fetch_product(&client,&format!("{}/latest.json",baseline.digest),MAX_INDEX).await{
            Ok(value)=>value,
            Err(error) if install.is_none()&&baseline.embedded34()&&error=="Pulse signed resource not found"=>{
                // No new baseline lane has been released yet. Prove the
                // exact historical current version using its immutable
                // signed descriptor only; never use this as an install
                // path or hide a network/invalid-signature failure.
                let prior=format!("{PULSE_33_SHA}/revisions/1.9.34/");
                let raw=fetch_product(&client,&format!("{prior}latest.json"),MAX_INDEX).await?;
                let signature=String::from_utf8(fetch_product(&client,&format!("{prior}latest.json.sig"),MAX_SIGNATURE).await?)
                    .map_err(|_|"Invalid Pulse signature encoding")?;
                let row=verify_index(&raw,signature.trim(),&key,&baseline)?;
                if !baseline.absorbs(&row){return Err("Historical bundled Pulse identity mismatch".into());}
                product_document(&app,&window,generation)?;
                return authority.product_current();
            }
            Err(error)=>return Err(error),
        };
        (raw,String::from_utf8(fetch_product(&client,&format!("{}/latest.json.sig",baseline.digest),MAX_SIGNATURE).await?).map_err(|_|"Invalid Pulse signature encoding")?.trim().to_owned())
    };
    let row=verify_index(&index,&signature,&key,&baseline)?;
    pulse_product_trace("index-verified");
    product_document(&app,&window,generation)?;
    let Some((requested,digest))=install else{return authority.product_candidate(&row);};
    if requested!=row.version||digest!=row.sha256{return Err("Pulse update changed; check again".into());}
    let bytes=if let Some(record)=fixture.as_ref(){decode(&record.archive,plugin_zip::MAX_INPUT_BYTES)?}else{fetch_product(&client,&format!("{}/Pulse-Sampler-v{}.dkplugin",baseline.digest,row.version),row.bytes).await?};
    let record=Record{index:STANDARD.encode(index),signature,archive:STANDARD.encode(bytes)};
    verify(&record,&key,&baseline)?;
    pulse_product_trace("archive-verified");
    product_document(&app,&window,generation)?;
    pulse_product_trace("dialog-requested");
    if !crate::confirm::ask(&window,crate::confirm::Prompt::new("更新脉冲与采样处理",format!("更新到 v{}？已保存工程数据不会修改。",row.version),"更新").row("SHA-256",&row.sha256)).await?{
        return Ok(serde_json::json!({"cancelled":true}));
    }
    product_document(&app,&window,generation)?;
    if !authority.approved_candidate(&requested,&digest)?{
        authority.with_provider(|s|s.stage_checked(record,||product_document(&app,&window,generation)))?;
    }
    Ok(serde_json::json!({"approved":true,"version":requested,"sha256":digest}))
}

#[cfg(test)]
#[path="signed_bundled_tool_floor_tests.rs"]
mod floor_tests;

#[cfg(test)]
mod tests{
    use super::*;
    #[derive(Deserialize)]
    #[serde(rename_all="camelCase",deny_unknown_fields)]
    struct Fixture {public_key:String,wrong_key:String,valid:Record,next:Record,wrong_id:Record,wrong_digest:Record,task_drift:Record,permission_drift:Record,script_drift:Record}
    #[test]
    fn embedded_pulse_catalog_normalizes_only_missing_window_scripts_and_seals_worker(){
        let baseline=Baseline::embedded("3.72.87").unwrap();
        let authored=&baseline.spec["packageManifest"];
        assert!(matches_catalog_manifest(authored,&baseline.manifest));
        assert_eq!(baseline.manifest["window"]["scripts"],serde_json::json!([]));
        for bad in [serde_json::Value::Null,serde_json::json!(["extra.js"])]{
            let mut changed=authored.clone();changed["window"]["scripts"]=bad;
            assert!(!matches_catalog_manifest(&changed,&baseline.manifest));
        }
        let mut changed=authored.clone();changed["workspace"]["role"]=serde_json::json!("super");
        assert!(!matches_catalog_manifest(&changed,&baseline.manifest));
        let (_,zip)=crate::plugin_export::builtin_zip(ID).unwrap().unwrap();
        assert!(matches_worker_sources(&baseline.spec,&zip.files));
        let mut wrong=baseline.spec.clone();wrong["taskSources"]["steady-state-task.js"]=serde_json::json!("wrong");
        assert!(!matches_worker_sources(&wrong,&zip.files));
        let mut extra=baseline.spec.clone();extra["taskCoreSources"]["extra.js"]=serde_json::json!("wrong");
        assert!(!matches_worker_sources(&extra,&zip.files));
    }
    #[test]
    fn hosted_disposable_signed_pulse_exact_worker_selector_and_rollback(){
        let Some(root)=std::env::var_os("DKDS_SIGNED_BUNDLED_TOOL_FIXTURE").map(PathBuf::from) else{return;};
        assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(),Ok("true"));
        assert_eq!(std::env::var("RUNNER_ENVIRONMENT").as_deref(),Ok("github-hosted"));
        let runner=fs::canonicalize(PathBuf::from(std::env::var_os("RUNNER_TEMP").unwrap())).unwrap();
        let root=fs::canonicalize(root).unwrap();assert!(root.starts_with(&runner));ordinary_dir(&root).unwrap();
        let f:Fixture=serde_json::from_slice(&read_local_bounded(&root.join("fixture.json"),MAX_STATE).unwrap()).unwrap();
        let baseline=Baseline::embedded("3.72.87").unwrap();
        let valid=verify(&f.valid,&f.public_key,&baseline).unwrap();
        assert_eq!(valid.manifest()["id"],ID);
        let catalog=verify_index(&decode(&f.valid.index,MAX_INDEX).unwrap(),&f.valid.signature,&f.public_key,&baseline).unwrap();
        assert_eq!(catalog.sha256,valid.digest());
        assert!(verify_index(&decode(&f.valid.index,MAX_INDEX).unwrap(),&f.valid.signature,&f.wrong_key,&baseline).is_err());
        assert!(verify_index(&decode(&f.wrong_id.index,MAX_INDEX).unwrap(),&f.wrong_id.signature,&f.public_key,&baseline).is_err());
        assert!(verify(&f.valid,&f.wrong_key,&baseline).is_err());
        assert!(verify(&f.wrong_id,&f.public_key,&baseline).is_err());
        assert!(verify(&f.wrong_digest,&f.public_key,&baseline).is_err());
        assert!(verify(&f.task_drift,&f.public_key,&baseline).is_err());
        assert!(verify(&f.permission_drift,&f.public_key,&baseline).is_err());
        assert!(verify(&f.script_drift,&f.public_key,&baseline).is_err());
        let mut tampered=f.valid.clone();let mut bytes=decode(&tampered.archive,plugin_zip::MAX_INPUT_BYTES).unwrap();let pos=bytes.len()/2;bytes[pos]^=1;tampered.archive=STANDARD.encode(bytes);
        assert!(verify(&tampered,&f.public_key,&baseline).is_err());
        // Existing ordinary local ZIP and task-backed external scope remain
        // denied. The typed signed scope uses only embedded worker preludes.
        let known=std::collections::BTreeSet::from([ID.to_owned()]);
        assert!(crate::plugin_stage::verify(decode(&f.valid.archive,plugin_zip::MAX_INPUT_BYTES).unwrap(),&known).is_err());
        assert!(crate::external_activity::ExternalActivity::make(valid.manifest(),valid.files(),"ordinary".into()).is_none());
        let scope=crate::external_activity::ExternalActivity::make_verified_bundled_tool(&valid,"pulse-proof-grant".into()).unwrap();
        assert_eq!(scope.spec["source"],"override");assert_eq!(scope.spec["pluginId"],ID);
        assert_eq!(scope.spec["packageDigest"],valid.digest());
        assert_eq!(scope.spec["taskCoreSources"],baseline.spec["taskCoreSources"]);
        assert_eq!(scope.spec["packageFiles"]["steady-state-task.js"].as_str(),valid.files().get("steady-state-task.js").map(String::as_str));
        assert!(scope.script("/pulse-proof-grant/plugin.js").is_some());
        assert!(scope.script("/wrong-grant/plugin.js").is_none());
        assert!(scope.script("/pulse-proof-grant/../steady-state-task.js").is_none());
        // Disposable selector, exactly old selection until explicit CAS.
        let dir=tempfile::tempdir_in(&root).unwrap();
        let selector=Selector{root:dir.path().to_owned(),key:&f.public_key,baseline:&baseline};
        let initial=selector.load().unwrap();
        assert_eq!(selector.current(&initial).unwrap().1,baseline.digest);
        // An exact approved restart may select only after the normal close;
        // this native method has no renderer command path.
        let restart_dir=tempfile::tempdir_in(&root).unwrap();
        let restart=Authority(std::sync::Mutex::new(Some(Provider{root:restart_dir.path().to_owned(),key:f.public_key.clone(),baseline:baseline.clone(),product:true,fixture_record:None,startup:Default::default()})));
        restart.with_provider(|s|s.stage(f.valid.clone())).unwrap();
        let target_version=valid.index.version.clone();let target_digest=valid.digest().to_owned();
        assert!(restart.promote_approved_restart(&target_version,&"0".repeat(64)).is_err());
        assert!(restart.startup_list().unwrap()["packages"].as_array().unwrap().is_empty());
        restart.promote_approved_restart(&target_version,&target_digest).unwrap();
        let selected=restart.startup_list().unwrap();
        assert_eq!(selected["digest"],target_digest);assert_eq!(selected["trialIds"],json!([ID]));
        assert!(selector.stage_checked(f.valid.clone(),||Err("stale document".into())).is_err());
        assert!(selector.load().unwrap().pending.is_none());
        assert!(!dir.path().join(SELECTOR).exists());
        let (ticket,target)=selector.stage(f.valid.clone()).unwrap();
        assert_eq!(selector.current(&selector.load().unwrap()).unwrap().1,baseline.digest);
        // The real production Session constructor now gives the exact
        // embedded cooperative baseline its native owner. Its first signed
        // candidate can only be prepared from the authoritative checkpoint.
        use crate::activity_session::Session;
        use crate::activity_hot_candidate::{WorkspaceWitness,Ready};
        use crate::activity_hot_owner::Operation;
        use serde_json::json;
        let mut old=Session::new("dkds-top-pulse-old".into(),serde_json::from_value(json!({
            "activityId":ACTIVITY,"projectTabId":"tab","title":"Pulse owner",
            "project":{"format":"dk-data-studio-project","schemaVersion":3,"host":{"projectId":"project"},"plugins":{(ID):{"wave":[1,2]}}},
            "artifactSnapshot":[{"id":"old","y":[1,2]}],"artifactRevision":4
        })).unwrap(),baseline.spec.clone()).unwrap();
        assert!(old.start_result(true));
        old.set_automatic_pulse(Some(crate::activity_session::AutomaticPulse{version:valid.index.version.clone(),package_digest:target.clone()}));
        assert!(old.close_automatic_pulse(&valid.index.version,&target));
        assert!(!old.close_automatic_pulse(&valid.index.version,&"b".repeat(64)));
        // Ordinary open clears this marker; exact update cleanup cannot
        // close a user's now-requested workbench.
        old.set_automatic_pulse(None);
        assert!(!old.close_automatic_pulse(&valid.index.version,&target));
        let owner=old.hot_owner_identity().unwrap();
        let lease=old.hot_request(&owner,Operation::Prepare,json!({"owner":owner}),&"a".repeat(32)).unwrap();old.hot_take();
        old.hot_reply(&owner,&lease,json!({"ready":true,"owner":owner,"leaseId":"lease"})).unwrap();old.hot_result(&lease).unwrap();
        let job=old.hot_request(&owner,Operation::Checkpoint,json!({"owner":owner,"leaseId":"lease"}),&"b".repeat(32)).unwrap();old.hot_take();
        old.hot_reply(&owner,&job,json!({"owner":owner,"leaseId":"lease","receipt":"r","artifactRevision":4,"pluginState":{"wave":[1,2]}})).unwrap();old.hot_result(&job).unwrap();
        let witness=WorkspaceWitness{project_id:"project".into(),project_tab_id:"tab".into(),plugin_id:ID.into(),activity_id:ACTIVITY.into(),
            artifact_revision:4,artifact_snapshot:vec![json!({"id":"old","y":[1,2]})],plugin_state:json!({"wave":[1,2]})};
        assert!(selector.pending_trial(&ticket,&"a".repeat(64)).is_err());
        let staged=selector.pending_trial(&ticket,&target).unwrap();
        // The same exact signed selector supplies a private protocol grant
        // for the main factory; no renderer-callable constructor or key.
        let host=crate::signed_bundled_main_factory::Host::default();
        let mut main_owner=owner.clone();main_owner.session_id="main".into();main_owner.document_generation="main-document".into();
        assert!(host.reserve(&staged,&main_owner,"wrong-document").is_err());
        let grant=host.reserve(&staged,&main_owner,"main-document").unwrap();
        let base=grant["scriptBase"].as_str().unwrap().strip_prefix("http://dkds-plugin.localhost").unwrap();
        assert_eq!(grant["ticket"],ticket);assert_eq!(grant["packageDigest"],target);
        assert_eq!(grant["mainOwner"]["sessionId"],"main");
        assert_eq!(host.script("main",&format!("{base}cooperative-hot-lifecycle.js")).as_deref(),staged.verified().files().get("cooperative-hot-lifecycle.js").map(String::as_str));
        assert!(host.script("main",&format!("{base}../plugin.js")).is_none());
        assert!(host.script("dkds-top-pulse-new",&format!("{base}plugin.js")).is_none());
        assert_eq!(host.reserve(&staged,&main_owner,"main-document").unwrap(),grant);
        assert!(!host.finish(&ticket,"wrong-document"));
        let main_candidate:crate::activity_hot_owner::Owner=serde_json::from_value(grant["mainOwner"].clone()).unwrap();
        let receipt=grant["checkpointReceipt"].as_str().unwrap();
        assert!(!host.acknowledge(&ticket,"wrong-document",&main_candidate,receipt));
        assert!(!host.acknowledge(&ticket,"main-document",&main_owner,receipt));
        assert!(!host.acknowledge(&ticket,"main-document",&main_candidate,"wrong"));
        assert!(!host.acknowledged(&ticket,"main-document"));
        assert!(host.acknowledge(&ticket,"main-document",&main_candidate,receipt));
        assert!(host.acknowledged(&ticket,"main-document"));
        host.invalidate();assert!(!host.acknowledged(&ticket,"main-document"));assert!(host.script("main",&format!("{base}plugin.js")).is_none());
        println!("PASS exact signed bundled main factory grant and native document invalidation.");
        let mut changed=witness.clone();changed.artifact_snapshot[0]["y"]=json!([9,9]);
        assert!(old.signed_bundled_staged_candidate("dkds-top-mutated".into(),&staged,"pulse-proof-grant".into(),"r",4,&changed).is_err());
        let mut candidate=old.signed_bundled_staged_candidate("dkds-top-pulse-new".into(),&staged,"pulse-proof-grant".into(),"r",4,&witness).unwrap();
        assert!(candidate.signed_bundled_candidate());
        assert_eq!(candidate.bootstrap().unwrap()["artifactSnapshot"],json!(witness.artifact_snapshot));
        assert_eq!(candidate.bootstrap().unwrap()["project"]["plugins"][ID],witness.plugin_state);
        assert_eq!(candidate.bootstrap().unwrap()["pluginWindow"]["packageDigest"],target);
        assert!(candidate.script("/pulse-proof-grant/cooperative-hot-lifecycle.js").is_some());
        assert!(!candidate.live_permission()&&!candidate.native_io_allowed());
        let candidate_owner=candidate.hot_owner_identity().unwrap();
        candidate.accept_candidate_ready(Ready{ticket:ticket.clone(),owner:candidate_owner.clone(),package_digest:target.clone(),
            checkpoint_receipt:"r".into(),artifact_revision:4,restored:true}).unwrap();
        let trial=candidate.candidate_trial_mut().unwrap();trial.reserve_commit().unwrap();
        trial.reply("commit",&ticket,&candidate_owner,"r",true).unwrap();trial.reserve_publish().unwrap();
        trial.reply("publish",&ticket,&candidate_owner,"r",true).unwrap();
        // Generic publication still cannot enable signed bundled rights.
        assert!(!candidate.publish_candidate());assert!(!candidate.live_permission());
        assert_eq!(selector.current(&selector.load().unwrap()).unwrap().1,baseline.digest);
        let authority=Authority(std::sync::Mutex::new(Some(Provider{root:dir.path().to_owned(),key:f.public_key.clone(),baseline:Baseline::embedded("3.72.87").unwrap(),product:false,fixture_record:None,startup:Default::default()})));
        assert!(Authority::default().pending(valid.manifest()["version"].as_str().unwrap(),&target).is_err());
        assert!(authority.pending("0.0.0",&target).is_err());
        assert!(authority.pending(valid.manifest()["version"].as_str().unwrap(),&"c".repeat(64)).is_err());
        assert_eq!(authority.pending(valid.manifest()["version"].as_str().unwrap(),&target).unwrap().ticket(),ticket);
        assert!(authority.commit(&host,"main-document",&ticket,&old,&candidate,&witness).is_err());
        old.reserve_candidate(&ticket);
        let job=old.hot_request(&owner,Operation::VerifyCheckpoint,json!({"owner":owner,"leaseId":"lease","receipt":"r","artifactRevision":4}),&"c".repeat(32)).unwrap();
        old.hot_take();old.hot_reply(&owner,&job,json!(true)).unwrap();old.hot_result(&job).unwrap();
        candidate.candidate_trial_mut().unwrap().isolation_proven=true;
        assert!(authority.commit(&host,"main-document",&ticket,&old,&candidate,&witness).is_err());
        let grant=host.reserve(&staged,&main_owner,"main-document").unwrap();
        let receipt=grant["checkpointReceipt"].as_str().unwrap();
        assert!(host.acknowledge(&ticket,"main-document",&main_candidate,receipt));
        assert!(authority.commit(&host,"wrong-document",&ticket,&old,&candidate,&witness).is_err());
        assert!(authority.commit(&host,"main-document","wrong-ticket",&old,&candidate,&witness).is_err());
        assert!(authority.commit(&host,"main-document",&ticket,&old,&candidate,&changed).is_err());
        assert_eq!(selector.current(&selector.load().unwrap()).unwrap().1,baseline.digest);
        assert!(selector.settle(&ticket,&"a".repeat(64),true).is_err());
        assert!(selector.settle("stale",&target,true).is_err());
        let proof=authority.commit(&host,"main-document",&ticket,&old,&candidate,&witness).unwrap();
        assert_eq!(selector.current(&selector.load().unwrap()).unwrap().1,target);
        old.retire_exact(&ticket);assert!(candidate.publish_signed_bundled_candidate(&proof));
        assert!(!candidate.live_permission());assert!(!old.live_permission());
        candidate.candidate_trial_mut().unwrap().presentation_ready=true;
        assert!(candidate.live_permission());assert!(candidate.native_io_allowed());
        assert!(!candidate.publish_signed_bundled_candidate(&proof));
        assert!(authority.commit(&host,"main-document",&ticket,&old,&candidate,&witness).is_err());
        assert!(host.finish(&ticket,"main-document"));
        assert!(authority.selected_activity(&baseline.spec,"fresh-child".into()).unwrap().is_some());
        authority.invalidate_startup();assert!(authority.selected_activity(&baseline.spec,"fresh-child".into()).is_err());
        let startup=authority.startup_list().unwrap();let startup_package=&startup["packages"][0];let startup_base=startup_package["scriptBase"].as_str().unwrap();
        let version=startup_package["manifest"]["version"].as_str().unwrap();
        assert_eq!(startup["digest"],target);assert_eq!(startup["trialIds"],json!([ID]));
        let path=startup_base.strip_prefix("http://dkds-plugin.localhost").unwrap();
        assert!(authority.startup_script("main",&format!("{path}plugin.js")).is_some());
        assert!(authority.startup_script("child",&format!("{path}plugin.js")).is_none());
        assert!(authority.startup_script("main",&format!("{path}../plugin.js")).is_none());
        assert!(authority.startup_settle(version,&target,"wrong",true).is_err());
        assert!(authority.selected_activity(&baseline.spec,"fresh-child".into()).is_err());
        authority.startup_settle(version,&target,startup_base,true).unwrap();
        assert!(authority.selected_activity(&baseline.spec,"fresh-child".into()).unwrap().is_some());
        println!("PASS exact signed bundled native candidate and durable main-child CAS; generic publication remains closed.");
        let (second_ticket,second)=selector.stage(f.next.clone()).unwrap();
        assert_eq!(selector.current(&selector.load().unwrap()).unwrap().1,target);
        authority.discard(&second_ticket,&second).unwrap();
        assert_eq!(selector.current(&selector.load().unwrap()).unwrap().1,target);
        let next_verified=verify(&f.next,&f.public_key,&baseline).unwrap();
        let next_version=next_verified.manifest()["version"].as_str().unwrap().to_owned();
        let (second_ticket,second)=selector.stage(f.next).unwrap();
        let current_scope=authority.selected_activity(&baseline.spec,"repeat-source-grant".into()).unwrap().unwrap();
        let request=serde_json::from_value(json!({"activityId":ACTIVITY,"projectTabId":"tab","title":"Pulse repeat",
            "project":{"format":"dk-data-studio-project","schemaVersion":3,"host":{"projectId":"project"},"plugins":{(ID):witness.plugin_state}},
            "artifactSnapshot":witness.artifact_snapshot,"artifactRevision":4})).unwrap();
        let mut source=Session::new_signed_selected("dkds-top-reopened".into(),request,current_scope).unwrap();
        assert!(source.start_result(true));assert!(source.signed_bundled_digest_matches(&target));
        let source_owner=source.hot_owner_identity().unwrap();
        assert_eq!(source_owner.version,main_candidate.version);
        let lease=source.hot_request(&source_owner,Operation::Prepare,json!({"owner":source_owner}),&"d".repeat(32)).unwrap();
        source.hot_take();source.hot_reply(&source_owner,&lease,json!({"ready":true,"owner":source_owner,"leaseId":"repeat-lease"})).unwrap();source.hot_result(&lease).unwrap();
        let checkpoint=source.hot_request(&source_owner,Operation::Checkpoint,json!({"owner":source_owner,"leaseId":"repeat-lease"}),&"e".repeat(32)).unwrap();
        source.hot_take();source.hot_reply(&source_owner,&checkpoint,json!({"owner":source_owner,"leaseId":"repeat-lease","receipt":"repeat-r","artifactRevision":4,"pluginState":witness.plugin_state})).unwrap();source.hot_result(&checkpoint).unwrap();
        let repeat=authority.pending(&next_version,&second).unwrap();assert_eq!(repeat.old_digest(),target);
        assert!(old.signed_bundled_staged_candidate("wrong-old".into(),&repeat,"wrong-grant".into(),"r",4,&witness).is_err());
        let mut second_candidate=source.signed_bundled_staged_candidate("dkds-top-repeat-candidate".into(),&repeat,"repeat-grant".into(),"repeat-r",4,&witness).unwrap();
        assert!(second_candidate.signed_bundled_digest_matches(&second));
        let second_owner=second_candidate.hot_owner_identity().unwrap();
        second_candidate.accept_candidate_ready(Ready{ticket:second_ticket.clone(),owner:second_owner.clone(),package_digest:second.clone(),checkpoint_receipt:"repeat-r".into(),artifact_revision:4,restored:true}).unwrap();
        let trial=second_candidate.candidate_trial_mut().unwrap();trial.isolation_proven=true;trial.reserve_commit().unwrap();trial.reply("commit",&second_ticket,&second_owner,"repeat-r",true).unwrap();trial.reserve_publish().unwrap();trial.reply("publish",&second_ticket,&second_owner,"repeat-r",true).unwrap();
        source.reserve_candidate(&second_ticket);
        let verify_job=source.hot_request(&source_owner,Operation::VerifyCheckpoint,json!({"owner":source_owner,"leaseId":"repeat-lease","receipt":"repeat-r","artifactRevision":4}),&"f".repeat(32)).unwrap();
        source.hot_take();source.hot_reply(&source_owner,&verify_job,json!(true)).unwrap();source.hot_result(&verify_job).unwrap();
        let mut previous_main=source_owner.clone();previous_main.session_id="main".into();previous_main.document_generation="main-repeat".into();
        let grant=host.reserve(&repeat,&previous_main,"main-repeat").unwrap();assert_eq!(grant["previousPackageDigest"],target);
        let next_main=serde_json::from_value(grant["mainOwner"].clone()).unwrap();
        assert!(host.acknowledge(&second_ticket,"main-repeat",&next_main,grant["checkpointReceipt"].as_str().unwrap()));
        assert!(!second_candidate.publish_candidate());assert_eq!(selector.current(&selector.load().unwrap()).unwrap().1,target);
        let proof=authority.commit(&host,"main-repeat",&second_ticket,&source,&second_candidate,&witness).unwrap();
        source.retire_exact(&second_ticket);assert!(second_candidate.publish_signed_bundled_candidate(&proof));assert!(!second_candidate.live_permission());
        second_candidate.candidate_trial_mut().unwrap().presentation_ready=true;
        assert!(second_candidate.live_permission());assert!(!source.live_permission());assert!(host.finish(&second_ticket,"main-repeat"));
        assert_eq!(selector.current(&selector.load().unwrap()).unwrap().1,second);
        println!("PASS repeated exact signed bundled native selection from previously verified startup owner.");
        authority.invalidate_startup();let startup=authority.startup_list().unwrap();
        let selected=&startup["packages"][0];let version=selected["manifest"]["version"].as_str().unwrap();
        let base=selected["scriptBase"].as_str().unwrap();
        let recovered=authority.startup_settle(version,&second,base,false).unwrap();
        assert_eq!(recovered["digest"],target);assert_eq!(selector.current(&selector.load().unwrap()).unwrap().1,target);
        let fallback=&recovered["package"];let fallback_version=fallback["manifest"]["version"].as_str().unwrap();
        assert!(authority.selected_activity(&baseline.spec,"fresh-child".into()).is_err());
        authority.startup_settle(fallback_version,&target,fallback["scriptBase"].as_str().unwrap(),true).unwrap();
        assert!(authority.selected_activity(&baseline.spec,"fresh-child".into()).unwrap().is_some());
        println!("PASS verified startup selector, main activation gating, and previous signed revision rollback.");
        println!("PASS actual disposable signed bundled Pulse worker contract, separate key/ID/digest/task/permission rejection, exact old and rollback selector.");
    }
}
