// Narrow official bundled DKTS self-update; unrelated ZIP readers remain external-only.
use serde::{Deserialize,Serialize};
use serde_json::Value;
use tauri::{AppHandle,Manager,WebviewWindow};

#[derive(Deserialize)]
#[serde(tag="operation",rename_all="camelCase",rename_all_fields="camelCase",deny_unknown_fields)]
pub enum Request {
    Check, List, Restore,
    Install { version:String, sha256:String },
    Settle { version:String, keep:bool },
    ExternalCheck { script_base:String, loaded_version:String, document_token:String },
    ExternalInstall { script_base:String, loaded_version:String, document_token:String, version:String, sha256:String },
    ExternalSettle { script_base:String, loaded_version:String, document_token:String, keep:bool },
}

pub(crate) const EXTERNAL_ID:&str="com.dkts.keithley-4200";
// Receipt is recorded only after native verification and one exact approval.
// It binds the immutable selected bytes and the prior approved revision; no project data is stored here.
#[derive(Clone,Deserialize,Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct ExternalReceipt {
    pub schema:u8, pub previous_digest:String, pub selected_digest:String,
    pub index:String, pub signature:String, pub trial:bool,
}
impl ExternalReceipt {
    pub(crate) fn validate(&self)->Result<(),String>{
        let digest=|v:&str|v.len()==64&&v.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b));
        if self.schema!=1||!digest(&self.previous_digest)||!digest(&self.selected_digest)||self.previous_digest==self.selected_digest||self.index.len()>22000||self.signature.len()>5500 {
            return Err("官方外部插件更新记录无效。".into());
        } Ok(())
    }
}
pub(crate) fn verify_external_receipt(record:&ExternalReceipt,candidate:&crate::plugin_stage::Candidate)->Result<(),String>{
    record.validate()?;
    if record.selected_digest!=candidate.summary().sha256{return Ok(());}
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    return signed::verify_external_receipt(record,candidate);
    #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
    Err("当前宿主不能验证已批准的官方外部 DKTS 更新。".into())
}

pub(crate) fn verify_external_record_identity(record:&ExternalReceipt)->Result<(),String>{
    record.validate()?;
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    return signed::verify_external_record_identity(record);
    #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
    Err("当前宿主不能验证官方外部更新记录。".into())
}

#[tauri::command]
pub async fn official_dkts_plugin(app:AppHandle,window:WebviewWindow,request:Request)->Result<Value,String>{
    crate::local_main(&window)?;
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    return signed::dispatch(app,window,request).await;
    #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
    { let _=(app,request); Err("此宿主未配置 DKTS 官方插件更新。".into()) }
}

// Capture before displaying the local picker; never substitute a later
// document generation after a chooser or network request.
pub(crate) fn local_install_generation(app:&AppHandle)->Option<u64> {
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    return crate::preview_update::host_document_generation(app);
    #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
    { let _=app; None }
}

// Native bytes only, from the same trusted local ZIP picker. This is not a
// renderer command and accepts no URL, arbitrary path, or manifest override.
pub(crate) async fn install_local(app:AppHandle,window:WebviewWindow,generation:Option<u64>,bytes:Vec<u8>)
    -> Result<Option<Value>,String> {
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    return signed::install_local(app,window,generation,bytes).await;
    #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
    { let _=(app,window,generation,bytes); Err("此宿主未配置 DKTS 官方插件更新，请使用正式 DKTS 桌面版。".into()) }
}

#[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
pub use signed::State;

#[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
pub(crate) use signed::{MainHotPin, pin_main_hot, verify_main_hot_pin, MainHotSelector,SignedMainSelector,MainHotRecoverySelector};
#[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
pub(crate) fn current_signed_main_identity(app:&AppHandle)->Result<(String,String),String>{signed::current_signed_main_identity(app)}
#[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
pub(crate) fn current_signed_run_identity(app:&AppHandle)->Result<(String,String),String>{signed::current_signed_run_identity(app)}
#[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
pub(crate) fn current_signed_archive_recovery_identity(app:&AppHandle)->Result<(String,String),String>{signed::current_signed_archive_recovery_identity(app)}
#[cfg(all(windows,target_arch="x86_64",feature="preview-updater",feature="top-ci"))]
pub(crate) use signed::stage_disposable_pending;
#[cfg(all(windows,target_arch="x86_64",feature="official-hot-main"))]
pub(crate) fn promote_higher_baseline(app:&AppHandle)->Result<(),String>{signed::promote_higher_baseline(app)}

#[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
pub fn script(app:&AppHandle,label:&str,path:&str)->Option<String>{
    signed::script(app,label,path)
}
#[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
pub fn script(_: &AppHandle,_:&str,_:&str)->Option<String>{None}

#[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
pub fn activity(app:&AppHandle,baseline:&Value,token:String)->Result<Option<crate::external_activity::ExternalActivity>,String>{
    signed::activity(app,baseline,token)
}
#[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
pub fn activity(_: &AppHandle,_:&Value,_:String)->Result<Option<crate::external_activity::ExternalActivity>,String>{Ok(None)}

#[allow(dead_code)] // OtherHost is the only state on hosts without the native updater.
pub(crate) enum KultResource {
    OtherHost,
    Pending,
    Bundled,
    Verified { revision: String, bytes: Option<Vec<u8>> },
}

#[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
pub(crate) fn active_kult_resource(app: &AppHandle, asset:&str) -> Result<KultResource,String> {
    if !matches!(asset,"resources/kult-v1.json"|"resources/kult-v2.json"){return Err("Unsupported host resource asset".into());}
    signed::active_kult_resource(app,asset)
}
#[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
pub(crate) fn active_kult_resource(_: &AppHandle, asset:&str) -> Result<KultResource,String> {
    if !matches!(asset,"resources/kult-v1.json"|"resources/kult-v2.json"){return Err("Unsupported host resource asset".into());}
    Ok(KultResource::OtherHost)
}

#[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
mod signed {
    use super::*;
    use crate::{data_read::read_local_bounded,plugin_install::Package,plugin_stage::ordinary_dir,plugin_zip};
    use base64::{engine::general_purpose::STANDARD,Engine};
    use minisign_verify::{PublicKey,Signature};
    use semver::Version;
    use serde::Serialize;
    use serde_json::json;
    use sha2::{Digest,Sha256};
    use std::{fs,io::{ErrorKind,Write},path::{Path,PathBuf},sync::Mutex,time::Duration};
    use crate::confirm::{ask,Prompt};

    const APP:&str="studio.dk.test.tauripreview";
    const ID:&str="com.dkts.keithley-4200";
    const ACTIVITY:&str="dkts-keithley-4200";
    const API:&str="1.19.0";
    const URL:&str="https://davidkane0526.github.io/DK-Test-Studio/plugin-2/";
    const CHANNEL_INDEX:&str="latest-recovery.json";
    const CHANNEL_SIG:&str="latest-recovery.json.sig";
    const INDEX:usize=16*1024;
    const SIGNATURE:usize=4096;
    const MAX_RECORD:u64=30*1024*1024;
    const FOLDER:&str="official-dkts-plugin-v1";
    const STORE:&str="selected.json";

    #[derive(Clone,Deserialize,Serialize)]
    #[serde(rename_all="camelCase",deny_unknown_fields)]
    struct Index {
        schema:String,id:String,version:String,api_version:String,package_format:u8,bytes:usize,
        sha256:String,file:String,url:String,commit:String,published_at:String,minimum_core_version:String,
    }
    #[derive(Clone,PartialEq,Eq,Deserialize,Serialize)]
    #[serde(deny_unknown_fields)]
    struct Record { index:String,signature:String,archive:String }
    #[derive(Deserialize,Serialize)]
    #[serde(deny_unknown_fields)]
    struct Watermark { index:String,signature:String }
    impl Watermark {
        fn verify(&self,key:&str)->Result<Index,String>{
            catalog(key,&decode(&self.index,INDEX)?,&self.signature)
        }
    }
    #[derive(Default,Deserialize,Serialize)]
    #[serde(deny_unknown_fields)]
    struct Selection {
        selected:Option<Record>,previous:Option<Record>,trial:bool,
        #[serde(default)] watermark:Option<Watermark>,
    }
    struct HostVersion { plugin:Version,core:Version }
    struct Loaded { package:Package, digest:String, trial:bool }
    #[derive(Default)]
    struct Session { checked:bool,loaded:Option<Loaded>,fallback:Option<&'static str>,hot_ticket:Option<String> }
    #[derive(Default)]
    pub struct State { session:Mutex<Session>, mutation:tokio::sync::Mutex<()> }

    fn version(text:&str)->Option<Version>{
        if text.is_empty()||text.len()>26{return None;}
        let v=Version::parse(text).ok()?;
        (v.pre.is_empty()&&v.build.is_empty()&&v.major<100_000_000&&v.minor<100_000_000&&v.patch<100_000_000
            &&v.to_string()==text).then_some(v)
    }
    fn hex(value:&str,len:usize)->bool{
        value.len()==len&&value.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))
    }
    fn decode(raw:&str,max:usize)->Result<Vec<u8>,String>{
        if raw.len()>(max+2)/3*4{return Err("官方插件签名或包超过大小限制。".into());}
        let bytes=STANDARD.decode(raw).map_err(|_|"无效的官方插件编码。")?;
        if bytes.len()>max{return Err("官方插件签名或包超过大小限制。".into());}
        Ok(bytes)
    }
    fn parse_index(raw:&[u8])->Result<Index,String>{
        if raw.is_empty()||raw.len()>INDEX{return Err("官方插件索引大小无效。".into());}
        let row:Index=serde_json::from_slice(raw).map_err(|_|"官方插件索引格式不符。")?;
        if row.schema!="dkts-plugin-channel-v1"||row.id!=ID||row.api_version!=API||row.package_format!=2||
           version(&row.version).is_none()||version(&row.minimum_core_version).is_none()||!(1..=plugin_zip::MAX_INPUT_BYTES).contains(&row.bytes)||
           !hex(&row.sha256,64)||!hex(&row.commit,40)||row.published_at.len()>40||
           row.file!=format!("DKTS-4200A-native-v{}.dkplugin",row.version)||row.url!=format!("{URL}{}",row.file){
            return Err("官方 DKTS 插件索引身份不符。".into());
        }
        Ok(row)
    }
    fn catalog(key:&str,raw:&[u8],signature:&str)->Result<Index,String>{
        let key=String::from_utf8(decode(key,SIGNATURE)?).map_err(|_|"官方插件公钥格式不符。")?;
        let sig=String::from_utf8(decode(signature,SIGNATURE)?).map_err(|_|"官方插件签名格式不符。")?;
        let key=PublicKey::decode(&key).map_err(|_|"官方插件公钥格式不符。")?;
        let sig=Signature::decode(&sig).map_err(|_|"官方插件签名格式不符。")?;
        key.verify(raw,&sig,false).map_err(|_|"官方 DKTS 插件目录签名校验失败。")?;
        parse_index(raw)
    }
    fn verify_zip(row:&Index,bytes:&[u8])->Result<plugin_zip::PluginZip,String>{
        if bytes.len()!=row.bytes||format!("{:x}",Sha256::digest(bytes))!=row.sha256{
            return Err("官方 DKTS 插件包大小或摘要不符。".into());
        }
        let pkg=plugin_zip::read(bytes)?;
        let m=&pkg.manifest;
        if m["id"]!=ID||m["version"]!=row.version||m["apiVersion"]!=API||
           m["pluginType"]!="workbench"||m["workspace"]["activity"]!=ACTIVITY||m["window"]["activity"]!=ACTIVITY||
           m["systemCritical"].as_bool()==Some(true){
            return Err("官方 DKTS 插件包身份或工作区不符。".into());
        }
        Ok(pkg)
    }
    fn check_core(row:&Index,host:&HostVersion)->Result<(),String>{
        if version(&row.minimum_core_version).is_none_or(|min|min>host.core){
            return Err("此 DKTS 插件需要更新主程序后才能使用安全恢复。".into());
        }
        Ok(())
    }
    impl Record {
        fn verify(&self,key:&str,floor:&HostVersion)->Result<(Index,plugin_zip::PluginZip),String>{
            let (row,zip)=self.verify_historical(key,floor)?;
            if version(&row.version).is_none_or(|v|v<=floor.plugin){
                return Err("插件版本不高于发行版内置版本。".into());
            }
            Ok((row,zip))
        }
        // Recovery-only signed read. Never used for staging a candidate.
        fn verify_historical(&self,key:&str,floor:&HostVersion)->Result<(Index,plugin_zip::PluginZip),String>{
            let row=catalog(key,&decode(&self.index,INDEX)?,&self.signature)?;
            check_core(&row,floor)?;
            let bytes=decode(&self.archive,plugin_zip::MAX_INPUT_BYTES)?;
            let zip=verify_zip(&row,&bytes)?;
            Ok((row,zip))
        }
    }
    fn read(base:&Path)->Result<Selection,String>{
        let folder=base.join(FOLDER);
        match fs::symlink_metadata(&folder){
            Err(e) if e.kind()==ErrorKind::NotFound=>return Ok(Selection::default()),
            Err(_)=>return Err("无法读取官方插件目录。".into()),
            Ok(_)=>(),
        }
        ordinary_dir(base)?;ordinary_dir(&folder)?;
        let file=folder.join(STORE);
        match fs::symlink_metadata(&file){
            Err(e) if e.kind()==ErrorKind::NotFound=>return Ok(Selection::default()),
            Err(_)=>return Err("无法读取官方插件状态。".into()),
            Ok(_)=>(),
        }
        serde_json::from_slice(&read_local_bounded(&file,MAX_RECORD)?).map_err(|_|"官方插件状态损坏。".into())
    }
    fn restore_builtin(base:&Path,key:&str,still_current:impl FnOnce()->Result<(),String>)->Result<(),String>{
        let folder=initialise_dir(base)?;
        let _lock=crate::plugin_revision::lock(&folder)?;
        let watermark=read(base).ok().and_then(|row|row.watermark).filter(|row|row.verify(key).is_ok());
        save_locked_checked(&folder,&Selection{selected:None,previous:None,trial:false,watermark},still_current)
    }
    fn save_locked(folder:&Path,selection:&Selection)->Result<(),String>{
        save_locked_checked(folder,selection,||Ok(()))
    }
    fn save_locked_checked(folder:&Path,selection:&Selection,still_current:impl FnOnce()->Result<(),String>)->Result<(),String>{
        let mut temp=tempfile::NamedTempFile::new_in(folder).map_err(|_|"不能暂存官方插件状态。")?;
        serde_json::to_writer(temp.as_file_mut(),selection).map_err(|_|"不能写入官方插件状态。")?;
        temp.flush().and_then(|_|temp.as_file().sync_all()).map_err(|_|"不能保存官方插件状态。")?;
        still_current()?;
        temp.persist(folder.join(STORE)).map_err(|_|"不能原子更换官方插件状态。")?;
        Ok(())
    }
    include!("official_dkts_baseline_migration.rs");
    fn build_loaded(row:Index,zip:plugin_zip::PluginZip,trial:bool)->Result<Loaded,String>{build_loaded_digest(row.sha256,zip,trial)}
    fn build_loaded_digest(digest:String,zip:plugin_zip::PluginZip,trial:bool)->Result<Loaded,String>{
        let mut bytes=[0_u8;24];
        getrandom::fill(&mut bytes).map_err(|_|"不能建立官方插件脚本授权。")?;
        let token=bytes.iter().map(|b|format!("{b:02x}")).collect::<String>();
        Ok(Loaded{digest,trial,package:Package{manifest:zip.manifest,files:zip.files,
            script_base:format!("{}{token}/",crate::external_activity::ORIGIN)}})
    }
    #[cfg(feature="paired-peer")]
    pub(super) fn paired_status_version(app:&AppHandle)->Option<[u16;3]>{
        let (_,_,floor)=configured(app).ok()?;
        let state=app.state::<State>();
        let session=state.session.lock().ok()?;
        if !session.checked||session.hot_ticket.is_some()||session.loaded.as_ref().is_some_and(|row|row.trial){return None;}
        let v=match &session.loaded{Some(row)=>version(row.package.manifest["version"].as_str()?)?,None=>floor.plugin};
        Some([u16::try_from(v.major).ok()?,u16::try_from(v.minor).ok()?,u16::try_from(v.patch).ok()?])
    }
    /// Native-only structural support query. No fetch, selection mutation or
    /// activation. Current in-memory verified signed session is authority;
    /// a staged archive or unconfirmed trial cannot claim to be current.
    pub(super) fn current_signed_main_identity(app:&AppHandle)->Result<(String,String),String>{
        let (_,_,floor)=configured(app)?;
        let state=app.state::<State>();
        let live=state.session.lock().map_err(|_|"官方插件当前运行身份不可用。")?;
        if !live.checked||live.hot_ticket.is_some()||live.fallback.is_some(){return Err("官方插件当前运行身份尚未确认。".into());}
        if let Some(row)=live.loaded.as_ref(){
            if row.trial||!hex(&row.digest,64){return Err("官方插件当前版本尚未确认。".into());}
            let active=row.package.manifest["version"].as_str().and_then(version).ok_or("官方插件当前版本无效。")?;
            if active<floor.plugin{return Err("已恢复历史插件，当前发行版基线待下次普通启动。".into());}
            return Ok((active.to_string(),row.digest.clone()));
        }
        let (bytes,zip)=crate::plugin_export::builtin_zip(ID)?.ok_or("发行版内置官方插件缺失。")?;
        if zip.manifest["version"].as_str()!=Some(floor.plugin.to_string().as_str()){return Err("发行版内置官方插件身份变化。".into());}
        Ok((floor.plugin.to_string(),format!("{:x}",Sha256::digest(bytes))))
    }
    // Product run support exists only in an official verified manifest with
    // the exact private SDK bridge script. The immutable bundled archive is
    // parsed/hashed once, not repeatedly on every scoped status or receipt.
    #[cfg(feature="paired-run-product-candidate")]
    pub(super) fn current_signed_run_identity(app:&AppHandle)->Result<(String,String),String>{
        static BUNDLED:std::sync::OnceLock<Result<(String,String),String>>=std::sync::OnceLock::new();
        current_signed_run_support(app,false,&BUNDLED)
    }
    #[cfg(feature="paired-run-product-candidate")]
    pub(super) fn current_signed_archive_recovery_identity(app:&AppHandle)->Result<(String,String),String>{
        static BUNDLED:std::sync::OnceLock<Result<(String,String),String>>=std::sync::OnceLock::new();
        current_signed_run_support(app,true,&BUNDLED)
    }
    #[cfg(feature="paired-run-product-candidate")]
    fn current_signed_run_support(app:&AppHandle,recovery:bool,bundled:&std::sync::OnceLock<Result<(String,String),String>>)->Result<(String,String),String>{
        let (_,_,floor)=configured(app)?;
        let state=app.state::<State>();
        let live=state.session.lock().map_err(|_|"官方插件当前运行身份不可用。")?;
        if !live.checked||live.hot_ticket.is_some()||live.fallback.is_some(){return Err("官方插件当前运行身份尚未确认。".into())}
        let supports=|manifest:&Value|manifest["scripts"].as_array().is_some_and(|scripts|
            scripts.iter().any(|s|s.as_str()==Some("paired-routine-bridge.js"))&&
            (!recovery||scripts.iter().any(|s|s.as_str()==Some("paired-archive-recovery.js"))));
        if let Some(row)=live.loaded.as_ref(){
            if row.trial||!hex(&row.digest,64)||!supports(&row.package.manifest){return Err("当前官方插件尚不支持选定流程控制。".into())}
            let active=row.package.manifest["version"].as_str().and_then(version).ok_or("官方插件当前版本无效。")?;
            if active<floor.plugin{return Err("官方插件当前版本尚未确认。".into())}
            return Ok((active.to_string(),row.digest.clone()))
        }
        let identity=bundled.get_or_init(||{
            let (bytes,zip)=crate::plugin_export::builtin_zip(ID)?.ok_or("发行版内置官方插件缺失。")?;
            if !supports(&zip.manifest){return Err("当前官方插件尚不支持选定流程控制。".into())}
            Ok((zip.manifest["version"].as_str().and_then(version).ok_or("发行版内置官方插件无效。")?.to_string(),format!("{:x}",Sha256::digest(bytes))))
        }).clone()?;
        if identity.0!=floor.plugin.to_string(){return Err("发行版内置官方插件身份变化。".into())}
        Ok(identity)
    }
    fn configured(app:&AppHandle)->Result<(PathBuf,String,HostVersion),String>{
        if app.config().identifier!=APP{return Err("仅 DKTS 官方宿主可更新此插件。".into());}
        let key=crate::preview_update::ui_hot_key(app).ok_or("没有配置 DKTS 专用发布公钥。")?;
        let mut seal=include_str!(concat!(env!("OUT_DIR"),"/tauri-dkts-plugin-version.txt")).lines();
        let plugin=seal.next().and_then(version).ok_or("发行版插件版本无效。")?;
        let core=seal.next().and_then(version).ok_or("发行版 Core 版本无效。")?;
        if seal.next().is_some(){return Err("发行版宿主身份无效。".into());}
        #[cfg(feature="paired-run-product-branded-proof")]
        if crate::lan_project_native::paired_run_branded_fixture_selected(){
            let base=crate::lan_project_native::paired_run_branded_fixture_root(app).ok_or("Branded fixture profile unavailable")?.join("product-signed-plugin-profile");
            fs::create_dir_all(&base).map_err(|_|"Cannot create isolated product signed profile")?;ordinary_dir(&base)?;
            return Ok((base,key,HostVersion{plugin,core}));
        }
        #[cfg(feature="official-hot-main-proof")]
        if crate::main_hot_product_e2e::selected(app){
            let base=crate::main_hot_product_e2e::root(app)?.join("official-product-proof-profile");
            fs::create_dir_all(&base).map_err(|e|e.to_string())?;ordinary_dir(&base)?;return Ok((base,key,HostVersion{plugin,core}));
        }
        #[cfg(all(windows,feature="top-ci",feature="preview-updater"))]
        if crate::main_hot_product_fixture::selected(){
            let root=crate::plugin_stage_ipc::installed_dir(app)?;
            let root=fs::canonicalize(&root).map_err(|_|"Disposable signed fixture directory unavailable")?;
            let runner=std::env::var_os("RUNNER_TEMP").map(PathBuf::from).ok_or("Missing hosted runner directory")?;
            let runner=fs::canonicalize(runner).map_err(|_|"Hosted runner directory unavailable")?;
            if !root.starts_with(&runner){return Err("Disposable signed fixture root escaped hosted runner directory".into());}
            let base=root.join("official-product-proof-profile");
            fs::create_dir_all(&base).map_err(|_|"Cannot create disposable signed profile")?;ordinary_dir(&base)?;
            return Ok((base,key,HostVersion{plugin,core}));
        }
        Ok((app.path().app_local_data_dir().map_err(|_|"不能打开本机插件目录。")?,key,HostVersion{plugin,core}))
    }
    fn compatible_top(app:&AppHandle,zip:&plugin_zip::PluginZip)->Result<(),String>{
        let windows=app.state::<crate::window_catalog::WindowCatalog>();
        let baseline=windows.spec(ACTIVITY).ok_or("发行版没有对应的 DKTS 独立窗口声明。")?;
        if crate::external_activity::ExternalActivity::make_official_dkts(&zip.manifest,&zip.files,String::new(),baseline).is_none(){
            return Err("官方插件需要新的独立窗口运行环境，请先更新完整 DKTS。".into());
        }
        Ok(())
    }
    fn verified_session(state:&State,base:&Path,key:&str,floor:&HostVersion,check_top:impl Fn(&plugin_zip::PluginZip)->Result<(),String>)->Result<Value,String>{
        let mut s=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
        if !s.checked {
            let pick=(||->Result<(),String>{
                let record=read(base)?;
                if let Some(current)=record.selected {
                    match current.verify(key,floor).and_then(|(row,zip)|{check_top(&zip)?;Ok((row,zip))}){
                        Ok((row,zip))=>s.loaded=Some(build_loaded(row,zip,record.trial)?),
                        Err(_)=>{
                            s.fallback=Some("官方插件更新无法验证，已恢复安全版本。");
                            if let Some((row,zip))=record.previous.and_then(|r|r.verify(key,floor).ok()).filter(|(_,zip)|check_top(zip).is_ok()){
                                s.loaded=Some(build_loaded(row,zip,false)?);
                            }
                        }
                    }
                }
                Ok(())
            })();
            if pick.is_err(){s.fallback=Some("官方插件更新不可读，使用发行版内置版本。");}
            s.checked=true;
        }
        Ok(json!({"packages":s.loaded.iter().map(|r|&r.package).collect::<Vec<_>>(),
            "trialIds":if s.hot_ticket.is_none()&&s.loaded.as_ref().is_some_and(|r|r.trial){vec![ID]}else{vec![]},
            "fallback":s.fallback}))
    }
    include!("official_dkts_main_hot.rs");
    include!("official_dkts_recovery.rs");
    fn route<'a>(package:&Package,path:&'a str)->Option<&'a str>{
        let name=path.strip_prefix(package.script_base.strip_prefix(crate::external_activity::ORIGIN)?)?;
        let declared=package.manifest["entry"].as_str()==Some(name)||
            [&package.manifest["scripts"],&package.manifest["platformPresentation"]["desktop"]["scripts"]]
                .iter().any(|rows|rows.as_array().is_some_and(|rows|rows.iter().any(|x|x.as_str()==Some(name))));
        declared.then_some(name)
    }
    pub fn script(app:&AppHandle,label:&str,path:&str)->Option<String>{
        if app.config().identifier!=APP||label!="main"{return None;}
        let data=app.state::<State>();
        let session=data.session.lock().ok()?;
        let loaded=session.loaded.as_ref()?;
        loaded.package.files.get(route(&loaded.package,path.strip_prefix('/')?)?).cloned()
    }
    pub fn activity(app:&AppHandle,baseline:&Value,token:String)->Result<Option<crate::external_activity::ExternalActivity>,String>{
        if app.config().identifier!=APP||baseline["activity"]!=ACTIVITY||baseline["pluginId"]!=ID{return Ok(None);}
        let state=app.state::<State>();
        let session=state.session.lock().map_err(|_|"官方 DKTS 插件状态不可用。")?;
        let Some(loaded)=session.loaded.as_ref() else {return Ok(None);};
        if loaded.trial||session.hot_ticket.is_some() {return Err("DKTS 正在确认更新后的首次启动，确认完成后可打开独立窗口。".into());}
        crate::external_activity::ExternalActivity::make_official_dkts(
            &loaded.package.manifest,&loaded.package.files,token,baseline)
            .map(Some).ok_or_else(||"官方 DKTS 更新的独立窗口声明不能加载。请使用主窗口或恢复发行版内置版本。".into())
    }
    pub(super) fn active_kult_resource(app: &AppHandle,asset:&str) -> Result<super::KultResource,String> {
        if app.config().identifier != APP || crate::preview_update::ui_hot_key(app).is_none() {
            return Ok(super::KultResource::OtherHost);
        }
        let state = app.state::<State>();
        let session = state.session.lock().map_err(|_|"官方 DKTS 插件状态不可用。")?;
        kult_resource(&session,asset)
    }

    fn kult_resource(session: &Session,asset:&str) -> Result<super::KultResource,String> {
        if !matches!(asset,"resources/kult-v1.json"|"resources/kult-v2.json"){return Err("Unsupported host resource asset".into());}
        if !session.checked || session.hot_ticket.is_some() || session.loaded.as_ref().is_some_and(|loaded| loaded.trial) {
            return Ok(super::KultResource::Pending);
        }
        let Some(loaded) = session.loaded.as_ref() else {
            return Ok(super::KultResource::Bundled);
        };
        // The immutable package already passed its native signature, identity and
        // archive checks. This function has no caller-controlled path or ZIP input.
        let raw = loaded.package.files.get(asset);
        if raw.is_some_and(|raw| raw.len() > 128 * 1024) {
            return Err("官方 DKTS KULT 资源超出大小限制。".into());
        }
        Ok(super::KultResource::Verified {
            revision: loaded.digest.clone(),
            bytes: raw.map(|raw| raw.as_bytes().to_vec()),
        })
    }

    async fn fetch(client:&reqwest::Client,url:&str,max:usize)->Result<Vec<u8>,String>{
        let mut response=client.get(url).send().await.map_err(|_|"无法联系 DKTS 官方插件通道。")?;
        if response.status()!=reqwest::StatusCode::OK||response.content_length().is_some_and(|n|n>max as u64){
            return Err("官方插件通道响应无效。".into());
        }
        let mut out=Vec::new();
        while let Some(chunk)=response.chunk().await.map_err(|_|"官方插件下载未完成。")?{
            if chunk.len()>max-out.len(){return Err("官方插件通道响应超过大小限制。".into());}
            out.extend_from_slice(&chunk);
        }
        Ok(out)
    }
    async fn latest(client:&reqwest::Client,key:&str)->Result<(Vec<u8>,String,Index),String>{
        let raw=fetch(client,&format!("{URL}{CHANNEL_INDEX}"),INDEX).await?;
        let sig=fetch(client,&format!("{URL}{CHANNEL_SIG}"),SIGNATURE).await?;
        let sig=std::str::from_utf8(&sig).map_err(|_|"官方插件签名格式不符。")?.trim().to_owned();
        let row=catalog(key,&raw,&sig)?;
        Ok((raw,sig,row))
    }
    fn client()->Result<reqwest::Client,String>{
        reqwest::Client::builder().https_only(true).redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(25)).build()
            .map_err(|_|"不能连接官方插件通道。".into())
    }
    fn initialise_dir(base:&Path)->Result<PathBuf,String>{
        fs::create_dir_all(base).map_err(|_|"不能创建本机插件目录。")?;
        ordinary_dir(base)?;
        let folder=base.join(FOLDER);
        match fs::create_dir(&folder){
            Ok(())=>(),Err(e) if e.kind()==ErrorKind::AlreadyExists=>(),
            Err(_)=>return Err("不能创建官方插件目录。".into()),
        }
        ordinary_dir(&folder)?;
        Ok(folder)
    }
    fn install(base:&Path,key:&str,floor:&HostVersion,row:&Index,record:Record,still_current:impl FnOnce()->Result<(),String>)->Result<Value,String>{
        let folder=initialise_dir(base)?;
        let _lock=crate::plugin_revision::lock(&folder)?;
        let old=read(base)?;
        let verified_current=old.selected.and_then(|r|r.verify(key,floor).ok().map(|(index,_)|(r,index)));
        let verified_previous=old.previous.and_then(|r|r.verify(key,floor).ok().map(|(index,_)|(r,index)));
        let current_floor=verified_current.as_ref().into_iter().chain(verified_previous.as_ref())
            .filter_map(|(_,i)|version(&i.version)).max().unwrap_or_else(||floor.plugin.clone());
        if let Some(seen)=old.watermark.as_ref().map(|r|r.verify(key)).transpose()? {
            let trusted=version(&seen.version).ok_or("官方插件版本记录异常。")?;
            let requested=version(&row.version).ok_or("官方插件版本无效。")?;
            // Restoring the built-in does not erase the highest accepted signed
            // identity. A fresh native approval may retry exactly that identity.
            if requested<trusted||(requested==trusted&&row.sha256!=seen.sha256){
                return Err("已拒绝过旧或被重新打包的官方插件版本。".into());
            }
        }
        if version(&row.version).is_none_or(|v|v<=current_floor){
            return Err(format!("插件版本必须高于当前有效版本：{} ≤ {}",row.version,current_floor));
        }
        let previous=if old.trial{verified_previous}else{verified_current.or(verified_previous)}.map(|(r,_)|r);
        save_locked_checked(&folder,&Selection{selected:Some(record),previous,trial:true,watermark:old.watermark},still_current)?;
        Ok(json!({"pendingVersion":row.version,"requiresRestart":true,"installationKind":"override"}))
    }
    fn settle(state:&State,base:&Path,key:&str,floor:&HostVersion,target:&str,keep:bool,check_top:impl Fn(&plugin_zip::PluginZip)->Result<(),String>)->Result<Value,String>{
        let folder=initialise_dir(base)?;
        let _guard=crate::plugin_revision::lock(&folder)?;
        let mut live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
        let Some(running)=live.loaded.as_ref().filter(|p|p.trial&&p.package.manifest["version"]==target) else{return Ok(json!({"ok":false}));};
        let mut selected=read(base)?;
        let matches=selected.selected.as_ref().and_then(|r|{
            let index=decode(&r.index,INDEX).ok()?;
            let item=catalog(key,&index,&r.signature).ok()?;
            let bytes=decode(&r.archive,plugin_zip::MAX_INPUT_BYTES).ok()?;
            (bytes.len()==item.bytes&&format!("{:x}",Sha256::digest(&bytes))==item.sha256
                &&item.version==target&&item.sha256==running.digest).then_some(())
        }).is_some();
        if !matches||!selected.trial{return Ok(json!({"ok":false}));}
        if keep{
            let actual=selected.selected.as_ref().ok_or("找不到待确认官方插件。")?;
            let target_version=version(target).ok_or("官方插件版本无效。")?;
            let known=selected.watermark.as_ref().map(|w|w.verify(key)).transpose()?;
            if known.as_ref().and_then(|row|version(&row.version)).is_none_or(|v|v<=target_version){
                selected.watermark=Some(Watermark{index:actual.index.clone(),signature:actual.signature.clone()});
            }
            selected.trial=false;save_locked(&folder,&selected)?;
            if let Some(running)=&mut live.loaded{running.trial=false;}
            return Ok(json!({"ok":true}));
        }
        let recovered=selected.previous.take().and_then(|r|r.verify(key,floor).ok().map(|(i,z)|(r,i,z))).filter(|(_,_,zip)|check_top(zip).is_ok());
        let (record,loaded)=match recovered{
            Some((r,i,z))=>(Some(r),Some(build_loaded(i,z,false)?)),
            None=>(None,None),
        };
        save_locked(&folder,&Selection{selected:record,previous:None,trial:false,watermark:selected.watermark})?;
        live.loaded=loaded;live.checked=true;
        Ok(json!({"ok":true,"package":live.loaded.as_ref().map(|r|&r.package)}))
    }
    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]fn native_owner_query_allows_only_the_selected_exact_bundled_route(){
            let standard=tauri::Url::parse("http://tauri.localhost/src/index.html").unwrap();
            let selected=tauri::Url::parse(crate::lan_project_native::TARGET).unwrap();
            assert!(native_owner_query_allowed(&standard,false));
            assert!(native_owner_query_allowed(&standard,true));
            // Both compiled-default and explicit experimental selection use
            // this native owner; an unselected marker is never sufficient.
            assert!(native_owner_query_allowed(&selected,true));
            assert!(!native_owner_query_allowed(&selected,false));
            for raw in ["http://tauri.localhost/src/index.html?other=1",
                "http://tauri.localhost/src/index.html?dkdsNativeOwner=1&other=1",
                "http://tauri.localhost/src/index.html?dkdsNativeOwner=1#other",
                "http://tauri.localhost:8080/src/index.html?dkdsNativeOwner=1",
                "http://someone@tauri.localhost/src/index.html?dkdsNativeOwner=1",
                "http://tauri.localhost/src/index.html?dkdsNativeOwner=1&dkdsNativeOwner=1",
                "https://tauri.localhost/src/index.html?dkdsNativeOwner=1",
                "http://tauri.localhost/src/plugin-window/index.html?dkdsNativeOwner=1"] {
                assert!(!native_owner_query_allowed(&tauri::Url::parse(raw).unwrap(),true));
            }
        }

        #[test]
        fn main_hot_pin_compares_entire_approved_selection_and_actual_running_bytes(){
            let floor=HostVersion{plugin:version("0.8.258").unwrap(),core:version("3.72.86").unwrap()};
            let mut live=Session{checked:true,..Session::default()};
            let old=running_identity(&live,&floor,b"exact bundled ZIP").unwrap();
            assert_eq!(old.0,"0.8.258");
            assert_ne!(old.1,running_identity(&live,&floor,b"different ZIP").unwrap().1);
            live.checked=false;
            assert!(running_identity(&live,&floor,b"exact bundled ZIP").is_err());
            let record=Record{index:"index".into(),signature:"signature".into(),archive:"archive".into()};
            let pin=MainHotPin{old_version:old.0,old_digest:old.1,candidate_version:"0.8.259".into(),
                candidate_digest:"b".repeat(64),candidate_record:record.clone(),previous_record:None,
                watermark:None,document_generation:27};
            let mut selection=Selection{selected:Some(record.clone()),trial:true,..Selection::default()};
            assert!(exact_pin_selection(&selection,&pin));
            selection.selected.as_mut().unwrap().archive.push('x');
            assert!(!exact_pin_selection(&selection,&pin));
            selection.selected=Some(record.clone());selection.previous=Some(record);
            assert!(!exact_pin_selection(&selection,&pin));
            selection.previous=None;selection.watermark=Some(Watermark{index:"changed".into(),signature:"sig".into()});
            assert!(!exact_pin_selection(&selection,&pin));
            selection.watermark=None;selection.trial=false;
            assert!(!exact_pin_selection(&selection,&pin));
        }
        #[test]
        fn hosted_disposable_signed_main_selector_pin_and_record_tamper(){
            // Real generated disposable signer; ordinary unit runs intentionally
            // do not fabricate a signature witness or use a production key.
            let Some(dir)=std::env::var_os("DKDS_SIGNED_MAIN_SELECTOR_FIXTURE")else{return};
            assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(),Ok("true"));
            assert_eq!(std::env::var("RUNNER_ENVIRONMENT").as_deref(),Ok("github-hosted"));
            let dir=PathBuf::from(dir);
            let raw=fs::read(dir.join("fixture.json")).unwrap();
            let input:Value=serde_json::from_slice(&raw).unwrap();
            let key=input["publicKey"].as_str().unwrap();
            let record:Record=serde_json::from_value(input["record"].clone()).unwrap();
            let temp=tempfile::tempdir().unwrap();
            let base=fs::canonicalize(temp.path()).unwrap();
            let folder=initialise_dir(&base).unwrap();
            let selection=Selection{selected:Some(record.clone()),previous:None,trial:true,watermark:None};
            save_locked(&folder,&selection).unwrap();
            let host=HostVersion{plugin:version("0.8.258").unwrap(),core:version("3.72.86").unwrap()};
            let state=State::default();state.session.lock().unwrap().checked=true;
            let bytes=b"exact synthetic embedded old plugin archive";
            let index=catalog(key,&decode(&record.index,INDEX).unwrap(),&record.signature).unwrap();
            let check_top=|zip:&plugin_zip::PluginZip|{
                if zip.manifest["workspace"]["activity"]!=ACTIVITY||zip.manifest["window"]["activity"]!=ACTIVITY{Err("fixture TOP shape changed".into())}else{Ok(())}
            };
            let pin=pin_from_verified(&state,&base,key,&host,7,&index.version,&index.sha256,bytes,check_top).unwrap();
            assert_eq!(pin.old_version(),"0.8.258");
            assert_eq!(pin.old_digest(),format!("{:x}",Sha256::digest(bytes)));
            assert_eq!(pin.candidate_digest(),index.sha256);
            assert!(exact_pin_selection(&read(&base).unwrap(),&pin));
            assert!(pin_from_verified(&state,&base,key,&host,7,&index.version,&"9".repeat(64),bytes,check_top).is_err());
            let mut changed=record;let mut archive=decode(&changed.archive,plugin_zip::MAX_INPUT_BYTES).unwrap();archive[0]^=1;changed.archive=STANDARD.encode(archive);
            save_locked(&folder,&Selection{selected:Some(changed),previous:None,trial:true,watermark:None}).unwrap();
            assert!(!exact_pin_selection(&read(&base).unwrap(),&pin));
            assert!(pin_from_verified(&state,&base,key,&host,7,&index.version,&index.sha256,bytes,check_top).is_err());
            println!("PASS actual disposable official signature and exact native signed pending selector pin; archive tamper rejected.");
        }
        fn fixture()->Value{
            json!({"schema":"dkts-plugin-channel-v1","id":ID,"version":"0.8.259","apiVersion":API,
                "packageFormat":2,"bytes":100,"sha256":"a".repeat(64),"commit":"b".repeat(40),
                "file":"DKTS-4200A-native-v0.8.259.dkplugin",
                "url":format!("{URL}DKTS-4200A-native-v0.8.259.dkplugin"),"publishedAt":"2026-12-22T10:45:05Z","minimumCoreVersion":"3.72.86"})
        }
        fn bytes(v:&Value)->Vec<u8>{serde_json::to_vec(v).unwrap()}
        #[test]
        fn v2_resource_signed_index_floor_requires_the_real_new_core() {
            let mut row=fixture();
            row["version"]=json!("0.8.287");
            row["file"]=json!("DKTS-4200A-native-v0.8.287.dkplugin");
            row["url"]=json!(format!("{URL}DKTS-4200A-native-v0.8.287.dkplugin"));
            row["minimumCoreVersion"]=json!("3.72.126");
            let parsed=parse_index(&bytes(&row)).unwrap();
            for old in ["3.72.87","3.72.125"] {
                let host=HostVersion{plugin:version("0.8.286").unwrap(),core:version(old).unwrap()};
                assert_eq!(check_core(&parsed,&host).unwrap_err(),"此 DKTS 插件需要更新主程序后才能使用安全恢复。");
            }
            let host=HostVersion{plugin:version("0.8.286").unwrap(),core:version("3.72.126").unwrap()};
            assert!(check_core(&parsed,&host).is_ok());
            // Earlier signed-compatible records remain eligible on both
            // generations; the new floor is a property of the new index only.
            let prior=parse_index(&bytes(&fixture())).unwrap();
            assert!(check_core(&prior,&host).is_ok());
        }
        #[test]fn only_exact_official_catalog_and_plain_increasing_version_format(){
            let row=fixture();
            let parsed=parse_index(&bytes(&row)).unwrap();
            assert_eq!(parsed.version,"0.8.259");
            let mut host=HostVersion{plugin:version("0.8.258").unwrap(),core:version("3.72.85").unwrap()};
            assert!(check_core(&parsed,&host).is_err());
            host.core=version("3.72.86").unwrap();
            assert!(check_core(&parsed,&host).is_ok());
            for (key,value) in [
                ("id",json!("builtin.attack")),("apiVersion",json!("1.20.0")),("version",json!("0.8.259-beta")),
                ("url",json!("https://example.com/DKTS-4200A-native-v0.8.259.dkplugin")),
                ("file",json!("../DKTS-4200A-native-v0.8.259.dkplugin")),("bytes",json!(plugin_zip::MAX_INPUT_BYTES+1)),
                ("packageFormat",json!(1)),("extra",json!(true))
            ]{let mut bad=row.clone();bad[key]=value;assert!(parse_index(&bytes(&bad)).is_err(),"{key}");}
        }
        #[test]fn local_same_bundled_version_is_noop_and_older_release_cannot_install(){
            let row=parse_index(&bytes(&fixture())).unwrap();
            let mut host=HostVersion{plugin:version("0.8.259").unwrap(),core:version("3.72.86").unwrap()};
            let state=Selection::default();
            assert!(local_notice(&row,&host,&state,"bad-key").unwrap().unwrap().contains("无需重复安装"));
            host.plugin=version("0.8.260").unwrap();
            assert!(local_notice(&row,&host,&state,"bad-key").is_err());
            host.plugin=version("0.8.258").unwrap();
            assert!(local_notice(&row,&host,&state,"bad-key").unwrap().is_none());
        }
        #[test]fn stale_native_document_cannot_publish_a_prepared_update(){
            let folder=tempfile::tempdir().unwrap();
            save_locked(folder.path(),&Selection::default()).unwrap();
            let old=fs::read(folder.path().join(STORE)).unwrap();
            let pending=Selection { trial:true,..Selection::default() };
            let result=save_locked_checked(folder.path(),&pending,||Err("stale".into()));
            assert_eq!(result.unwrap_err(),"stale");
            assert_eq!(fs::read(folder.path().join(STORE)).unwrap(),old);
            assert_eq!(fs::read_dir(folder.path()).unwrap().count(),1);
        }
        #[test]fn kult_uses_only_the_confirmed_running_revision_and_fixed_recipe_path(){
            use super::super::KultResource;
            let mut session = Session::default();
            assert!(matches!(kult_resource(&session,"resources/kult-v1.json").unwrap(), KultResource::Pending));
            session.checked=true;
            assert!(matches!(kult_resource(&session,"resources/kult-v1.json").unwrap(), KultResource::Bundled));
            session.loaded=Some(Loaded{
                package:Package{manifest:json!({"id":ID,"version":"0.8.259"}),
                    files:std::collections::BTreeMap::from([
                        ("resources/kult-v1.json".into(),"active".into()),
                        ("resources/other.json".into(),"wrong".into())
                    ]),script_base:String::new()},
                digest:"a".repeat(64),trial:true,
            });
            assert!(matches!(kult_resource(&session,"resources/kult-v1.json").unwrap(), KultResource::Pending));
            session.loaded.as_mut().unwrap().trial=false;
            assert!(matches!(kult_resource(&session,"resources/kult-v1.json").unwrap(), KultResource::Verified {revision,bytes:Some(raw)} if revision=="a".repeat(64) && raw==b"active"));
            assert!(matches!(kult_resource(&session,"resources/kult-v2.json").unwrap(), KultResource::Verified {bytes:None,..}));
            assert!(kult_resource(&session,"resources/other.json").is_err());
            session.loaded.as_mut().unwrap().package.files.insert("resources/kult-v2.json".into(),"active-v2".into());
            assert!(matches!(kult_resource(&session,"resources/kult-v2.json").unwrap(),KultResource::Verified{bytes:Some(raw),..} if raw==b"active-v2"));
            let current=session.loaded.as_mut().unwrap();
            current.package.files.remove("resources/kult-v1.json");
            assert!(matches!(kult_resource(&session,"resources/kult-v1.json").unwrap(), KultResource::Verified {bytes:None,..}));
            session.loaded.as_mut().unwrap().package.files.insert("resources/kult-v1.json".into(),"x".repeat(128*1024+1));
            assert!(kult_resource(&session,"resources/kult-v1.json").is_err());
        }
        #[test]fn format_or_sha_cannot_replace_signature_and_script_grant_is_declared_only(){
            let row=fixture();
            assert!(catalog("bad-key",&bytes(&row),"").is_err());
            assert!(verify_zip(&parse_index(&bytes(&row)).unwrap(),&vec![0;100]).is_err());
            let p=Package{manifest:json!({"entry":"plugin.js","scripts":["plugin.js","support.js"]}),
                files:Default::default(),script_base:format!("{}{}/",crate::external_activity::ORIGIN,"a".repeat(48))};
            assert_eq!(route(&p,&format!("{}/plugin.js","a".repeat(48))),Some("plugin.js"));
            assert!(route(&p,&format!("{}/../plugin.js","a".repeat(48))).is_none());
            assert!(route(&p,&format!("{}/opaque.js","a".repeat(48))).is_none());
            assert!(route(&p,&format!("{}/plugin.js","b".repeat(48))).is_none());
        }
    }
    // The same bundled main document gains exactly one native-owner marker
    // when the authenticated current-project route is selected. Do not admit
    // arbitrary query parameters or an unselected owner.
    fn native_owner_query_allowed(url:&tauri::Url,owner_selected:bool)->bool {
        url.query().is_none() || (owner_selected && url.as_str()==crate::lan_project_native::TARGET)
    }
    fn native_document(app:&AppHandle,window:&WebviewWindow,expected:u64)->Result<(),String>{
        crate::local_main(window)?;
        let url=window.url().map_err(|_|"不能核对 DKTS 主窗口。")?;
        if url.port().is_some()||!url.username().is_empty()||url.password().is_some()||
           !native_owner_query_allowed(&url,crate::lan_project_native::selected())||url.fragment().is_some()||
           crate::preview_update::host_document_generation(app)!=Some(expected){
            return Err("DKTS 主窗口已变化，请重新检查插件更新。".into());
        }
        Ok(())
    }
    fn local_notice(row:&Index,floor:&HostVersion,selected:&Selection,key:&str)->Result<Option<String>,String>{
        let requested=version(&row.version).ok_or("官方插件版本无效。")?;
        if requested<floor.plugin {
            return Err(format!("所选插件 v{} 低于发行版内置版本 v{}，不需要覆盖安装。",row.version,floor.plugin));
        }
        if requested==floor.plugin {
            return Ok(Some(format!("官方插件 v{} 与发行版内置版本相同，无需重复安装；现有插件状态不变。",row.version)));
        }
        if let Some((current,_))=selected.selected.as_ref().and_then(|record|record.verify(key,floor).ok()) {
            if current.version==row.version && current.sha256==row.sha256 {
                return Ok(Some(format!("官方插件 v{} 已保存在本机，无需重复安装。若尚未生效，请重启程序。",row.version)));
            }
        }
        Ok(None)
    }

    // Exact hosted disposable source is compiled only for separate proof
    // builds; actual production uses the existing pinned network channel.
    async fn latest_for(app:&AppHandle,client:&reqwest::Client,key:&str)->Result<(Vec<u8>,String,Index),String>{
        #[cfg(feature="official-hot-main-proof")]
        if crate::main_hot_product_e2e::selected(app){
            let record:Record=serde_json::from_slice(&crate::main_hot_product_e2e::record(app)?).map_err(|_|"无效测试签名记录")?;
            let index=decode(&record.index,INDEX)?;let row=catalog(key,&index,&record.signature)?;
            return Ok((index,record.signature,row));
        }
        let _=app;latest(client,key).await
    }
    async fn package_for(app:&AppHandle,client:&reqwest::Client,key:&str,row:&Index)->Result<Vec<u8>,String>{
        #[cfg(feature="official-hot-main-proof")]
        if crate::main_hot_product_e2e::selected(app){
            let record:Record=serde_json::from_slice(&crate::main_hot_product_e2e::record(app)?).map_err(|_|"无效测试签名记录")?;
            let signed=catalog(key,&decode(&record.index,INDEX)?,&record.signature)?;
            if signed.version!=row.version||signed.sha256!=row.sha256||signed.bytes!=row.bytes{return Err("测试签名源已变化".into());}
            let bytes=decode(&record.archive,plugin_zip::MAX_INPUT_BYTES)?;verify_zip(&signed,&bytes)?;return Ok(bytes);
        }
        let _=(app,key);fetch(client,&row.url,row.bytes).await
    }
    async fn review_install(app:AppHandle,window:WebviewWindow,generation:u64,base:PathBuf,key:String,
        floor:HostVersion,index:Vec<u8>,signature:String,row:Index,bytes:Vec<u8>,local:bool)
        -> Result<Value,String> {
        native_document(&app,&window,generation)?;
        check_core(&row,&floor)?;
        let host=app.clone();
        let (row,record)=tauri::async_runtime::spawn_blocking(move||{
            let zip=verify_zip(&row,&bytes).map_err(|error|if local {
                format!("所选 ZIP 与当前 DKTS 官方签名发布不一致：{error}。请下载当前官方包或使用插件的检查更新。")
            } else {error})?;
            compatible_top(&host,&zip)?;
            Ok::<_,String>((row,Record{index:STANDARD.encode(index),signature,archive:STANDARD.encode(bytes)}))
        }).await.map_err(|_|"不能校验官方插件更新。")??;
        let gate=app.state::<State>();
        let _serial=gate.mutation.lock().await;
        ordinary_mutation_allowed(&gate)?;
        native_document(&app,&window,generation)?;
        if local {
            // Handle exact already-present release identities as no-op before
            // asking to install. No version floor, watermark or file is changed.
            let notice_base=base.clone();
            let notice_row=row.clone();
            let notice_key=key.clone();
            let notice_floor=HostVersion{plugin:floor.plugin.clone(),core:floor.core.clone()};
            let notice=tauri::async_runtime::spawn_blocking(move||local_notice(&notice_row,&notice_floor,&read(&notice_base)?,&notice_key))
                .await.map_err(|_|"不能核对本机官方插件版本。")??;
            native_document(&app,&window,generation)?;
            if let Some(notice)=notice {
                ask(&window,Prompt::new("无需安装官方 DKTS 插件",notice,"确定").notice()).await?;
                return Ok(json!({"unchanged":true}));
            }
        }
        #[cfg(feature="official-hot-main")]
        let hot_supported=!local&&crate::main_hot_official_host::capability(&app,&window);
        #[cfg(not(feature="official-hot-main"))]
        let hot_supported=false;
        if hot_supported {
            // Exact prior native-approved pending identity: retry from idle
            // without a second dialog, download or selector mutation.
            let prior=read(&base)?;
            if prior.trial&&prior.selected.as_ref().is_some_and(|old|old==&record){
                drop(_serial);
                #[cfg(feature="official-hot-main")]
                {
                    if !crate::main_hot_official_host::schedule(&app,&window,&row.version,&row.sha256)? {
                        crate::main_hot_official_host::restart_into_pending(&app);
                    }
                    return Ok(json!({"ok":true,"version":row.version,"pendingVersion":row.version,"requiresRestart":false,"hotPending":true,"installationKind":"official-signed"}));
                }
                #[cfg(not(feature="official-hot-main"))]
                return Err("官方插件已暂存。".into());
            }
        }
        let review=if hot_supported{format!("更新到 v{}？必要时会自动重启，正在运行的测量会先安全停止。",row.version)}
            else{format!("更新到 v{}？重启后生效。",row.version)};
        if !ask(&window,Prompt::new("更新 DKTS 插件",review,"更新")).await?{
            return Ok(json!({"cancelled":true}));
        }
        native_document(&app,&window,generation)?;
        let host=app.clone();let install_window=window.clone();
        #[cfg(feature="official-hot-main")]
        let approved=(row.version.clone(),row.sha256.clone());
        let result=tauri::async_runtime::spawn_blocking(move||{
            native_document(&host,&install_window,generation)?;
            install(&base,&key,&floor,&row,record,||native_document(&host,&install_window,generation))
        }).await.map_err(|_|"不能保存官方插件更新。")??;
        drop(_serial);
        #[cfg(feature="official-hot-main")]
        if hot_supported{
            if !crate::main_hot_official_host::schedule(&app,&window,&approved.0,&approved.1)?{
                crate::main_hot_official_host::restart_into_pending(&app);
            }
            return Ok(json!({"ok":true,"version":approved.0,"pendingVersion":approved.0,"requiresRestart":false,"hotPending":true,"installationKind":"official-signed"}));
        }
        Ok(result)
    }

    pub(super) async fn install_local(app:AppHandle,window:WebviewWindow,generation:Option<u64>,bytes:Vec<u8>)
        -> Result<Option<Value>,String> {
        let generation=generation.ok_or("没有可用的 DKTS 主窗口，请重新选择插件 ZIP。")?;
        native_document(&app,&window,generation)?;
        let setup=app.clone();
        let (base,key,floor)=tauri::async_runtime::spawn_blocking(move||configured(&setup)).await
            .map_err(|_|"不能读取官方插件配置。")??;
        native_document(&app,&window,generation)?;
        // Only the existing pinned URL and trusted signing key. No ZIP-supplied
        // metadata can select a URL, version or digest.
        let (index,signature,row)=latest_for(&app,&client()?,&key).await?;
        native_document(&app,&window,generation)?;
        let result=review_install(app,window,generation,base,key,floor,index,signature,row,bytes,true).await?;
        if result["cancelled"]==true || result["unchanged"]==true {Ok(None)} else {Ok(Some(result))}
    }

    include!("official_dkts_external.rs");

    pub async fn dispatch(app:AppHandle,window:WebviewWindow,request:Request)->Result<Value,String>{
        #[cfg(feature="paired-run-product-branded-proof")]
        if crate::lan_project_native::paired_run_branded_fixture_selected()&&!matches!(&request,Request::List){
            return Err("Hosted branded selector proof has no external update operations".into())
        }
        let request=match request {
            Request::ExternalCheck{script_base,loaded_version,document_token}=>return external_check(app,window,script_base,loaded_version,document_token).await,
            Request::ExternalInstall{script_base,loaded_version,document_token,version,sha256}=>return external_install(app,window,script_base,loaded_version,document_token,version,sha256).await,
            Request::ExternalSettle{script_base,loaded_version,document_token,keep}=>return external_settle(app,window,script_base,loaded_version,document_token,keep).await,
            other=>other,
        };
        let generation=crate::preview_update::host_document_generation(&app).ok_or("没有可用的 DKTS 主窗口。")?;
        native_document(&app,&window,generation)?;
        let setup=app.clone();
        let (base,key,floor)=tauri::async_runtime::spawn_blocking(move||configured(&setup)).await
            .map_err(|_|"不能读取官方插件配置。")??;
        native_document(&app,&window,generation)?;
        match request {
            Request::ExternalCheck{..}|Request::ExternalInstall{..}|Request::ExternalSettle{..}=>Err("无效的官方外部插件请求。".into()),
            Request::Check => {
                let (_,_,row)=latest_for(&app,&client()?,&key).await?;
                check_core(&row,&floor)?;
                let pending=tauri::async_runtime::spawn_blocking(move || {
                    let state=read(&base).ok()?;
                    if !state.trial{return None;}
                    state.selected?.verify(&key,&floor).ok().map(|(index,_)|index.version)
                }).await.map_err(|_|"不能读取待启用插件版本。")?;
                let mut result=json!(row);
                result["pendingVersion"]=json!(pending.unwrap_or_default());
                #[cfg(feature="official-hot-main")]
                if let Ok((installed,_))=current_signed_main_identity(&app){
                    let state=crate::main_hot_official_host::public_status(&app);
                    let supported=crate::main_hot_official_host::capability(&app,&window)||state.is_some();
                    if supported{
                        result["hotUpdate"]=json!(true);result["installedVersion"]=json!(installed);
                        if let Some(state)=state{result["hotState"]=json!(state.state);result["hotStateVersion"]=json!(state.version);
                           if let Some(v)=state.pending_version{result["pendingVersion"]=json!(v);}
                           if let Some(v)=crate::main_hot_official_host::deferred_reason(&app){result["hotReason"]=json!(v);}}
                    }
                }
                Ok(result)
            }
            Request::List=>tauri::async_runtime::spawn_blocking(move||verified_session(&app.state::<State>(),&base,&key,&floor,|zip|compatible_top(&app,zip)))
                .await.map_err(|_|"不能读取官方插件状态。")?,
            Request::Install{version:expected_version,sha256}=>{
                if version(&expected_version).is_none()||!hex(&sha256,64){return Err("缺少已确认的准确插件版本。".into());}
                let http=client()?;
                let (index,signature,row)=latest_for(&app,&http,&key).await?;
                native_document(&app,&window,generation)?;
                check_core(&row,&floor)?;
                if row.version!=expected_version||row.sha256!=sha256||version(&row.version).is_none_or(|v|v<=floor.plugin){
                    return Err("官方插件目录已变更，请重新检查更新。".into());
                }
                let bytes=package_for(&app,&http,&key,&row).await?;
                native_document(&app,&window,generation)?;
                review_install(app,window,generation,base,key,floor,index,signature,row,bytes,false).await
            }
            Request::Settle{version,keep}=>{
                let gate=app.state::<State>();
                let _serial=gate.mutation.lock().await;
        ordinary_mutation_allowed(&gate)?;
                native_document(&app,&window,generation)?;
                let native=app.clone();
                tauri::async_runtime::spawn_blocking(move||{
                    native_document(&native,&window,generation)?;
                    settle(&native.state::<State>(),&base,&key,&floor,&version,keep,|zip|compatible_top(&native,zip))
                })
                    .await.map_err(|_|"不能确认官方插件启动结果。")?
            }
            Request::Restore=>{
                if !ask(&window,Prompt::new("恢复内置 DKTS 插件","重启后恢复发行版内置 DKTS 插件。工程和测量数据不变。","恢复").warning()).await?{return Ok(json!(false));}
                native_document(&app,&window,generation)?;
                let gate=app.state::<State>();
                let _serial=gate.mutation.lock().await;
        ordinary_mutation_allowed(&gate)?;
                let native=app.clone();
                tauri::async_runtime::spawn_blocking(move||{
                    native_document(&native,&window,generation)?;
                    restore_builtin(&base,&key,||native_document(&native,&window,generation)).map(|_|json!(true))
                })
                    .await.map_err(|_|"不能恢复发行版插件。")?
            }
        }
    }
}

#[cfg(all(windows,target_arch="x86_64",feature="preview-updater",feature="paired-peer"))]
pub(crate) fn paired_status_version(app:&tauri::AppHandle)->Option<[u16;3]>{signed::paired_status_version(app)}
#[cfg(all(feature="paired-peer",not(all(windows,target_arch="x86_64",feature="preview-updater"))))]
pub(crate) fn paired_status_version(_: &tauri::AppHandle)->Option<[u16;3]>{None}
