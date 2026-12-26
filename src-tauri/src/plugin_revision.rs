// Package revisions are immutable. Only the small next-start selector is replaced.
use crate::{data_read::read_local_bounded, plugin_stage::{self, Candidate}, plugin_zip::MAX_INPUT_BYTES};
use std::{collections::BTreeSet, fs, io::{self, Write}, path::{Path, PathBuf}};
use tempfile::NamedTempFile;

const SELECTOR: &str = ".next-start";
const REVISIONS: &str = ".revisions";
const EXTERNAL_RECEIPT:&str=".official-external-v1.json";
const EXTERNAL_RECEIPT_MAX:u64=32*1024;
pub(crate) fn external_receipt(dir:&Path)->Result<Option<crate::official_dkts_plugin::ExternalReceipt>,String>{
    plugin_stage::ordinary_dir(dir)?;
    let file=dir.join(EXTERNAL_RECEIPT);
    if !exists(&file)?{return Ok(None);}
    let record:crate::official_dkts_plugin::ExternalReceipt=serde_json::from_slice(&read_local_bounded(&file,EXTERNAL_RECEIPT_MAX)?).map_err(|_|"官方外部插件更新记录异常。")?;
    record.validate()?;Ok(Some(record))
}
pub(crate) fn write_external_receipt(dir:&Path,record:&crate::official_dkts_plugin::ExternalReceipt)->Result<(),String>{
    plugin_stage::ordinary_dir(dir)?;record.validate()?;
    // Refuse links and malformed existing records; never edit an unrelated file.
    external_receipt(dir)?;
    let bytes=serde_json::to_vec(record).map_err(|e|e.to_string())?;
    if bytes.len() as u64>EXTERNAL_RECEIPT_MAX{return Err("官方外部插件更新记录过大。".into());}
    stage(dir,&bytes)?.persist(dir.join(EXTERNAL_RECEIPT)).map_err(|e|e.error.to_string())?;Ok(())
}

fn exists(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

pub fn lock(root: &Path) -> Result<fs::File, String> {
    let path = root.join(".lifecycle-lock");
    let file = match fs::OpenOptions::new().read(true).write(true).create_new(true).open(&path) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if !meta.is_file() || meta.file_type().is_symlink() { return Err("插件锁文件异常。".into()); }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 { return Err("插件锁文件异常。".into()); }
            }
            fs::OpenOptions::new().read(true).write(true).open(path).map_err(|e| e.to_string())?
        }
        Err(e) => return Err(e.to_string()),
    };
    file.try_lock().map_err(|_| "另一个 DKDS 进程正在处理插件，请重试。".to_owned())?;
    Ok(file)
}

fn digest(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn verified(path: &Path, id: &str, builtins: &BTreeSet<String>) -> Result<Candidate, String> {
    let c = plugin_stage::verify(read_local_bounded(path, MAX_INPUT_BYTES as u64)?, builtins)?;
    if !c.summary().id.eq_ignore_ascii_case(id) ||
        path.file_name().and_then(|f| f.to_str()) != Some(format!("{}.dkplugin", c.summary().sha256).as_str()) {
        return Err("本地插件与安装时的 ID 或摘要不一致。".into());
    }
    Ok(c)
}

// None means explicitly uninstalled; malformed metadata never silently falls back.
pub fn read(dir: &Path, id: &str, builtins: &BTreeSet<String>) -> Result<Option<Candidate>, String> {
    plugin_stage::ordinary_dir(dir)?;
    let selector = dir.join(SELECTOR);
    if exists(&selector)? {
        let sel = read_local_bounded(&selector, 64)?;
        let selection = std::str::from_utf8(&sel).map_err(|_| "插件启动记录异常。")?;
        if selection == "removed" { return Ok(None); }
        if !digest(selection) { return Err("插件启动记录异常。".into()); }
        let revisions = dir.join(REVISIONS);
        plugin_stage::ordinary_dir(&revisions)?;
        let candidate=verified(&revisions.join(format!("{selection}.dkplugin")), id, builtins)?;
        if id==crate::official_dkts_plugin::EXTERNAL_ID{
            if let Some(record)=external_receipt(dir)?{crate::official_dkts_plugin::verify_external_receipt(&record,&candidate)?;}
        }
        return Ok(Some(candidate));
    }
    original(dir,id,builtins).map(Some)
}

pub fn original(dir: &Path, id: &str, builtins: &BTreeSet<String>) -> Result<Candidate,String> {
    plugin_stage::ordinary_dir(dir)?;
    let mut original: Option<PathBuf> = None;
    let entries=fs::read_dir(dir).map_err(|e|e.to_string())?.take(9).collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;
    if entries.len()>8 {return Err("已安装插件目录内容异常。".into());}
    for item in entries {
        let name = item.file_name();
        if let Some(s) = name.to_str().and_then(|s| s.strip_suffix(".dkplugin")) {
            if !digest(s) || original.replace(item.path()).is_some() {
                return Err("已安装插件目录内容异常。".into());
            }
        }
    }
    verified(&original.ok_or("找不到原始插件 ZIP。")?, id, builtins)
}

// A running session can export its immutable revision even while another
// revision (or uninstall) is queued. Do not follow the next-start selector.
pub fn locked_revision(dir: &Path, id: &str, sha: &str, builtins: &BTreeSet<String>) -> Result<Candidate,String> {
    if !digest(sha) { return Err("插件存档摘要无效。".into()); }
    plugin_stage::ordinary_dir(dir)?;
    let name=format!("{sha}.dkplugin");
    let original=dir.join(&name);
    let candidate=if exists(&original)? {
        verified(&original,id,builtins)?
    } else {
        let revisions=dir.join(REVISIONS);
        plugin_stage::ordinary_dir(&revisions)?;
        verified(&revisions.join(name),id,builtins)?
    };
    if candidate.summary().id!=id { return Err("插件 ID 与已加载版本不一致。".into()); }
    Ok(candidate)
}

fn stage(dir: &Path, bytes: &[u8]) -> Result<NamedTempFile, String> {
    let mut t = NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    t.write_all(bytes).and_then(|_| t.as_file().sync_all()).map_err(|e| e.to_string())?;
    Ok(t)
}

// The caller holds the store-wide lock, and has revalidated the expected revision.
pub fn retain(dir: &Path, package: &Candidate, builtins: &BTreeSet<String>) -> Result<(), String> {
    plugin_stage::ordinary_dir(dir)?;
    let summary=package.summary();
    let revisions=dir.join(REVISIONS);
    match fs::create_dir(&revisions) {
        Ok(()) => (),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
        Err(e) => return Err(e.to_string()),
    }
    plugin_stage::ordinary_dir(&revisions)?;
    let path=revisions.join(format!("{}.dkplugin",summary.sha256));
    if exists(&path)? { verified(&path,&summary.id,builtins)?; }
    else {
        if fs::read_dir(&revisions).map_err(|e|e.to_string())?.take(33).count()>=32 {
            return Err("此插件保留的历史 ZIP 已达上限（32 个）。".into());
        }
        stage(&revisions,package.bytes())?.persist_noclobber(path).map_err(|e|e.error.to_string())?;
    }
    Ok(())
}
pub fn select(dir: &Path, package: Option<&Candidate>, builtins: &BTreeSet<String>) -> Result<(), String> {
    plugin_stage::ordinary_dir(dir)?;
    let next=if let Some(package)=package {
        retain(dir,package,builtins)?;
        package.summary().sha256.as_str()
    } else { "removed" };
    stage(dir,next.as_bytes())?.persist(dir.join(SELECTOR)).map_err(|e|e.error.to_string())?;
    Ok(())
}

// Cold-start recovery only, and only for the still-selected, signature-verified
// external DKTS trial. This never removes an archive or rolls back a newer
// manually approved selector. A malformed/unsigned receipt cannot authorize recovery.
pub(crate) fn recover_failed_external_trial(root:&Path,builtins:&BTreeSet<String>)->Result<Option<String>,String>{
    let id=crate::official_dkts_plugin::EXTERNAL_ID;
    if builtins.contains(id){return Ok(None);}
    plugin_stage::ordinary_dir(root)?;
    let _lock=lock(root)?;let dir=root.join(id);
    let Some(receipt)=external_receipt(&dir)?.filter(|r|r.trial)else{return Ok(None);};
    if !exists(&dir.join(SELECTOR))?{return Ok(None);}
    let selected=read_local_bounded(&dir.join(SELECTOR),64)?;
    if selected.as_slice()!=receipt.selected_digest.as_bytes(){return Ok(None);}
    // Recheck under the lock; a stale first scan cannot trigger rollback.
    if read(&dir,id,builtins).is_ok(){return Ok(None);}
    crate::official_dkts_plugin::verify_external_record_identity(&receipt)?;
    let previous=locked_revision(&dir,id,&receipt.previous_digest,builtins)?;
    select(&dir,Some(&previous),builtins)?;
    Ok(Some(format!("官方 DKTS 外部更新校验失败，已恢复之前的 v{}。",previous.summary().version)))
}
