// Installed, user-confirmed ZIPs are separate from earlier staging receipts.
use crate::{data_read::read_local_bounded, plugin_stage::{self, Candidate}, plugin_zip::MAX_INPUT_BYTES};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet}, fs, io::Write, path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};
use tempfile::Builder;

const LIMIT: usize = 16;
const STORE: &str = "plugin-installed";
pub const ORIGIN: &str = "http://dkds-plugin.localhost/";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Package {
    pub manifest: Value,
    pub files: BTreeMap<String, String>,
    pub script_base: String,
}

#[derive(Serialize, Default)]
pub struct Catalog {
    pub packages: Vec<Package>,
    pub errors: Vec<EntryError>,
}

#[derive(Serialize)]
pub struct EntryError { file: String, error: String }

struct Loaded { token: String, declared: BTreeSet<String>, package: Package }

#[derive(Default)]
pub struct InstalledPlugins(Mutex<BTreeMap<String, Loaded>>);

impl InstalledPlugins {
    fn lock(&self) -> Result<MutexGuard<'_, BTreeMap<String, Loaded>>, String> {
        self.0.lock().map_err(|_| "插件加载状态不可用。".into())
    }

    pub fn script(&self, label: &str, path: &str) -> Option<String> {
        if label != "main" { return None; }
        let (token, name) = path.strip_prefix('/')?.split_once('/')?;
        if name.is_empty() || !name.ends_with(".js") || !name.bytes().all(
            |b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'.' | b'-' | b'_'),
        ) { return None; }
        let rows = self.0.lock().ok()?;
        let p = rows.values().find(|p| p.token == token && p.declared.contains(name))?;
        p.package.files.get(name).cloned()
    }

    pub fn list(&self, app_dir: &Path, builtins: &BTreeSet<String>) -> Result<Catalog, String> {
        let mut rows = self.lock()?;
        let (candidates, mut errors) = scan(app_dir, builtins)?;
        let usable = candidates.iter().map(|p| p.summary().id.to_ascii_lowercase()).collect::<BTreeSet<_>>();
        let mut packages = Vec::new();
        let mut retained = BTreeSet::new();
        for c in candidates {
            let id = c.summary().id.to_ascii_lowercase();
            let result = (|| {
                let loaded = checked(&c,builtins,&usable)?;
                // Refreshes of identical packages keep the same script URL.
                Ok::<_,String>(rows.entry(id.clone()).or_insert(loaded).package.clone())
            })();
            match result {
                Ok(pkg) => {retained.insert(id); packages.push(pkg);}
                Err(error) => errors.push(EntryError { file:id,error }),
            }
        }
        rows.retain(|id,_| retained.contains(id));
        Ok(Catalog { packages, errors })
    }

    pub fn install(&self, app_dir: &Path, candidate: Candidate, builtins: &BTreeSet<String>) -> Result<Package, String> {
        let mut rows = self.lock()?;
        let (known, _) = scan(app_dir,builtins)?;
        if known.len() >= LIMIT { return Err("预览最多安装 16 个外部插件。".into()); }
        let ids = known.iter().map(|c|c.summary().id.to_ascii_lowercase()).collect();
        let prepared = checked(&candidate,builtins,&ids)?;
        let id = candidate.summary().id.to_ascii_lowercase();
        if rows.contains_key(&id) { return Err("此预览不替换已有插件。".into()); }
        let root = create_store(app_dir)?;
        persist(&root, &candidate)?;
        let package = prepared.package.clone();
        rows.insert(id,prepared);
        Ok(package)
    }
}

fn create_store(app_dir: &Path) -> Result<PathBuf,String> {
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
        Ok(_) => return Err("此预览不替换已有插件。".into()),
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

fn scan(app_dir: &Path,builtins: &BTreeSet<String>) -> Result<(Vec<Candidate>,Vec<EntryError>),String> {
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
    if dirs.len()>LIMIT*4 { return Err("本地插件目录超过预览扫描限制。".into()); }
    dirs.sort_by_key(|row|row.file_name());
    for dir in dirs {
        let Some(id)=dir.file_name().to_str().map(str::to_owned) else { continue; };
        if !plugin_stage::wire_id(&id) || id!=id.to_ascii_lowercase() { continue; }
        if candidates.len()>=LIMIT {return Err("本地已安装插件超过预览数量限制。".into());}
        let read=(|| {
            plugin_stage::ordinary_dir(&dir.path())?;
            let mut children=fs::read_dir(dir.path()).map_err(|e|e.to_string())?;
            let f=children.next().ok_or("已安装插件目录为空。")?.map_err(|e|e.to_string())?;
            if children.next().is_some() { return Err("已安装插件目录内容异常。".into()); }
            let bytes=read_local_bounded(&f.path(),MAX_INPUT_BYTES as u64)?;
            let c=plugin_stage::verify(bytes,builtins)?;
            if c.summary().id.to_ascii_lowercase()!=id || f.file_name()!=std::ffi::OsString::from(format!("{}.dkplugin",c.summary().sha256)) {
                return Err("本地插件与安装时的 ID 或摘要不一致。".into());
            }
            Ok(c)
        })();
        match read {
            Ok(c)=>candidates.push(c),
            Err(error)=>errors.push(EntryError{file:id,error}),
        }
    }
    Ok((candidates,errors))
}

fn checked(c:&Candidate,builtins:&BTreeSet<String>,installed:&BTreeSet<String>) -> Result<Loaded,String> {
    let view=c.files()?;
    let manifest=view.manifest;
    if manifest["systemCritical"].as_bool()==Some(true) {
        return Err("外部插件不能声明为系统组件。".into());
    }
    if manifest["pluginDependencies"].as_array().is_some_and(|deps|deps.iter().any(|dep|{
        dep["id"].as_str().is_none_or(|id| {
            let id=id.to_ascii_lowercase();
            id==c.summary().id.to_ascii_lowercase() || (!builtins.contains(&id) && !installed.contains(&id))
        })
    })) {return Err("缺少当前预览已安装的插件依赖。".into());}
    let mut declared=BTreeSet::new();
    if let Some(entry)=manifest["entry"].as_str(){declared.insert(entry.to_owned());}
    for scripts in [&manifest["scripts"],&manifest["platformPresentation"]["desktop"]["scripts"]] {
        if let Some(scripts)=scripts.as_array(){declared.extend(scripts.iter().filter_map(Value::as_str).map(str::to_owned));}
    }
    let mut random=[0_u8;24];
    getrandom::fill(&mut random).map_err(|_| "不能建立插件脚本会话。".to_string())?;
    let token=random.iter().map(|b|format!("{b:02x}")).collect::<String>();
    let script_base=format!("{ORIGIN}{token}/");
    Ok(Loaded { token, declared, package: Package {manifest,files:view.files,script_base} })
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
        let p=store.install(&root,make(),&known).unwrap();
        assert!(store.install(&root,make(),&known).is_err());
        let entry=p.manifest["entry"].as_str().unwrap();
        let path=format!("/{}{}",p.script_base.strip_prefix(ORIGIN).unwrap(),entry);
        assert!(store.script("main",&path).is_some());
        assert!(store.script("dkds-top-demo",&path).is_none());
        assert!(store.script("main","/bad-token/entry.js").is_none());
        assert!(store.script("main",&format!("{path}?arbitrary")).is_none());
        let fresh=InstalledPlugins::default();
        let p2=fresh.list(&root,&known).unwrap().packages.remove(0);
        assert_eq!(p2.manifest,p.manifest);
        assert_ne!(p2.script_base,p.script_base);
        assert!(fresh.script("main",&path).is_none());
    }
}
