// An isolated ZIP staging area, not an executable plugin source.
use crate::{data_read::read_local_bounded, plugin_zip};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs, io::Write, path::Path};
use tempfile::NamedTempFile;

const CAP: u64 = plugin_zip::MAX_INPUT_BYTES as u64;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageSummary {
    pub id: String,
    pub name: String,
    pub version: String,
    pub api_version: String,
    pub assets: usize,
    pub sha256: String,
}

pub struct Candidate {
    summary: PackageSummary,
    bytes: Vec<u8>,
    decoded: plugin_zip::PluginZip,
}

pub(crate) struct VerifiedCatalogPackage {
    pub(crate) summary: PackageSummary,
    pub(crate) decoded: plugin_zip::PluginZip,
}

impl Candidate {
    pub fn summary(&self) -> &PackageSummary { &self.summary }
    pub fn files(&self) -> &plugin_zip::PluginZip { &self.decoded }
    pub fn bytes(&self) -> &[u8] { &self.bytes }
    pub fn into_bytes(self) -> Vec<u8> { self.bytes }
    // Catalog callers have no need to hold a second copy of the original ZIP.
    pub(crate) fn into_catalog(self) -> VerifiedCatalogPackage {
        VerifiedCatalogPackage { summary:self.summary, decoded:self.decoded }
    }
}

pub(crate) fn wire_id(id: &str) -> bool {
    let mut chars = id.bytes();
    id.len() <= 96 && chars.next().is_some_and(|b| b.is_ascii_alphanumeric())
        && chars.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && !id.ends_with('.')
        && !matches!(id.split('.').next().unwrap_or("").to_ascii_lowercase().as_str(),
            "con" | "prn" | "aux" | "nul" | "com1" | "com2" | "com3" | "com4" | "com5" | "com6" | "com7" | "com8" |
            "com9" | "lpt1" | "lpt2" | "lpt3" | "lpt4" | "lpt5" | "lpt6" | "lpt7" | "lpt8" | "lpt9")
}

fn text_field<'a>(m: &'a Value, field: &str) -> Result<&'a str, String> {
    m[field].as_str().filter(|s| !s.trim().is_empty() && s.len() <= 500 && !s.chars().any(char::is_control))
        .ok_or_else(|| format!("ZIP 插件缺少有效清单字段：{field}"))
}

fn read_archive(path: &Path) -> Result<Vec<u8>, String> {
    if !path.extension().and_then(|s| s.to_str()).is_some_and(|s| ["dkplugin", "zip"].iter().any(|ext| s.eq_ignore_ascii_case(ext))) {
        return Err("请选择 SDK Format 2 的 ZIP 插件包（.dkplugin 或 .zip）。".into());
    }
    read_local_bounded(path, CAP)
}

pub fn prepare(path: &Path, bundled_ids: &BTreeSet<String>) -> Result<Candidate, String> {
    verify(read_archive(path)?, bundled_ids)
}

// Only the normal, native local-install picker can route the exact bundled
// DKTS identity to its separate signed-channel verifier. Other candidate
// readers (including installed-registry scan and authoring) stay external-only.
pub(crate) enum PreparedInstall { External(Candidate), OfficialDkts(Vec<u8>) }

pub(crate) fn prepare_install(path: &Path, bundled_ids: &BTreeSet<String>) -> Result<PreparedInstall, String> {
    classify_install(read_archive(path)?, bundled_ids)
}

fn classify_install(bytes: Vec<u8>, bundled_ids: &BTreeSet<String>) -> Result<PreparedInstall, String> {
    let pkg = plugin_zip::read(&bytes)?;
    classify_decoded(bytes,pkg,bundled_ids)
}

fn classify_decoded(bytes:Vec<u8>,pkg:plugin_zip::PluginZip,bundled_ids:&BTreeSet<String>)->Result<PreparedInstall,String> {
    if pkg.manifest["id"].as_str()==Some("com.dkts.keithley-4200") &&
       bundled_ids.contains("com.dkts.keithley-4200") {
        return Ok(PreparedInstall::OfficialDkts(bytes));
    }
    verify_decoded(bytes,pkg,bundled_ids).map(PreparedInstall::External)
}

pub fn verify(bytes: Vec<u8>, bundled_ids: &BTreeSet<String>) -> Result<Candidate, String> {
    let pkg = plugin_zip::read(&bytes)?;
    verify_decoded(bytes,pkg,bundled_ids)
}

fn verify_decoded(bytes:Vec<u8>,pkg:plugin_zip::PluginZip,bundled_ids:&BTreeSet<String>)->Result<Candidate,String> {
    let m = &pkg.manifest;
    let id = text_field(m, "id")?;
    let lower = id.to_ascii_lowercase();
    if !wire_id(id) { return Err("插件 ID 格式无效。".into()); }
    if lower == "com.dkds.keithley-4200" {
        return Err("此文件使用旧版 4200A 插件 ID（com.dkds.keithley-4200）。请使用当前正式 DKTS 插件包（com.dkts.keithley-4200）；旧工程的数据迁移不依赖覆盖安装。".into());
    }
    if bundled_ids.contains(&lower) && lower=="com.dkts.keithley-4200" {
        return Err("这是内置 DKTS 插件，请通过插件管理器的本地 ZIP 安装或官方检查更新入口进行签名验证。".into());
    }
    if lower.starts_with("builtin.") || bundled_ids.contains(&lower) {
        return Err(format!("插件 ID {id} 属于此程序的内置插件；此内置插件暂不支持本地 ZIP 覆盖，请使用完整程序更新。"));
    }
    let summary = PackageSummary {
        id: id.into(), name: text_field(m, "name")?.into(), version: text_field(m, "version")?.into(),
        api_version: text_field(m, "apiVersion")?.into(), assets: pkg.files.len(),
        sha256: format!("{:x}", Sha256::digest(&bytes)),
    };
    Ok(Candidate { summary, bytes, decoded:pkg })
}

pub(crate) fn ordinary_dir(path: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(path).map_err(|err| err.to_string())?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err("插件暂存目录不能是链接或重解析点。".into());
        }
    }
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err("插件暂存目录不是普通本地目录。".into());
    }
    Ok(())
}

pub fn commit(app_dir: &Path, candidate: Candidate) -> Result<PackageSummary, String> {
    fs::create_dir_all(app_dir).map_err(|err| err.to_string())?;
    ordinary_dir(app_dir)?;
    let stage = app_dir.join("plugin-staging");
    match fs::create_dir(&stage) {
        Ok(()) => (),
        Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => (),
        Err(err) => return Err(err.to_string()),
    }
    ordinary_dir(&stage)?;
    persist(&stage, &candidate.summary.id, &candidate.bytes)?;
    Ok(candidate.summary)
}

fn persist(dir: &Path, id: &str, bytes: &[u8]) -> Result<(), String> {
    if !wire_id(id) { return Err("无效的插件 ID。".into()); }
    let target = dir.join(format!("{}.dkplugin", id.to_ascii_lowercase()));
    let mut tmp = NamedTempFile::new_in(dir).map_err(|err| err.to_string())?;
    tmp.write_all(bytes).and_then(|_| tmp.as_file().sync_all()).map_err(|err| err.to_string())?;
    tmp.persist_noclobber(target).map_err(|err| {
        if err.error.kind() == std::io::ErrorKind::AlreadyExists {
            "此插件已暂存；预览暂不替换已有插件包。".into()
        } else { err.error.to_string() }
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_replaces_existing_zip_or_uses_the_manifest_as_a_path() {
        let dir = tempfile::tempdir().unwrap();
        assert!(persist(dir.path(), "../x", b"rejected").is_err());
        assert!(persist(dir.path(), "aux.test", b"rejected").is_err());
        persist(dir.path(), "example.Safe", b"original").unwrap();
        assert!(persist(dir.path(), "EXAMPLE.SAFE", b"overwrite").is_err());
        assert_eq!(fs::read(dir.path().join("example.safe.dkplugin")).unwrap(), b"original");
    }

    #[test]
    fn stages_original_bytes_from_the_sdk_zip_and_blocks_reserved_ids() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let raw = STANDARD.decode(include_str!("../../tests/fixtures/tauri-format2-sample.b64").trim()).unwrap();
        let root = tempfile::tempdir().unwrap();
        let source = fs::canonicalize(root.path()).unwrap().join("selected.dkplugin");
        fs::write(&source, &raw).unwrap();
        let candidate = prepare(&source, &BTreeSet::new()).unwrap();
        let id = candidate.summary().id.to_ascii_lowercase();
        assert!(prepare(&source, &BTreeSet::from([id.clone()])).is_err());
        let app = root.path().join("app");
        commit(&app, candidate).unwrap();
        assert_eq!(fs::read(app.join("plugin-staging").join(format!("{id}.dkplugin"))).unwrap(), raw);
    }

    #[test]
    fn only_exact_bundled_dkts_identity_routes_native_picker_to_official_verification() {
        let ids=BTreeSet::from(["com.dkts.keithley-4200".to_owned(),"org.example.bundle".to_owned()]);
        let pkg=|id|plugin_zip::PluginZip{
            manifest:serde_json::json!({"id":id,"name":"Test","version":"0.8.259","apiVersion":"1.19.0"}),
            files:Default::default(),
        };
        // Routing is not installing or trusting: all other readers still deny
        // this exact bundled identity, and the original ZIP goes to signature verification.
        let raw=vec![1,2,3];
        assert!(matches!(classify_decoded(raw.clone(),pkg("com.dkts.keithley-4200"),&ids).unwrap(),
            PreparedInstall::OfficialDkts(bytes) if bytes==raw));
        assert!(verify_decoded(vec![],pkg("com.dkts.keithley-4200"),&ids).is_err());
        for id in ["COM.DKTS.KEITHLEY-4200","com.dkds.keithley-4200","builtin.other","org.example.bundle"] {
            assert!(classify_decoded(vec![],pkg(id),&ids).is_err(),"{id}");
        }
        // Canonical DKTS on a host without the bundled plugin remains the
        // existing external plugin install path, not the dedicated updater.
        assert!(matches!(classify_decoded(vec![],pkg("com.dkts.keithley-4200"),&BTreeSet::new()).unwrap(),
            PreparedInstall::External(_)));
    }

    #[cfg(unix)]
    #[test]
    fn does_not_stage_through_a_link() {
        let root = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(other.path(), root.path().join("plugin-staging")).unwrap();
        let candidate = Candidate { summary: PackageSummary { id:"example.test".into(), name:"test".into(),
            version:"1.0.0".into(), api_version:"1.19.0".into(), assets:1, sha256:"".into() }, bytes: vec![],
            decoded:plugin_zip::PluginZip{manifest:Value::Null,files:Default::default()} };
        assert!(commit(root.path(), candidate).is_err());
        assert!(other.path().read_dir().unwrap().next().is_none());
    }
}
