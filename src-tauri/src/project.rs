use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tempfile::NamedTempFile;

const CAP: usize = 128 * 1024 * 1024;
type Fingerprint = [u8; 32];
type Result<T> = std::result::Result<T, String>;
#[derive(Default)]
pub struct Projects(Mutex<HashMap<PathBuf, Fingerprint>>);

fn read(path: &Path) -> io::Result<Vec<u8>> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.file_type().is_file() || meta.len() > CAP as u64 {
        return Err(io::Error::other("Not a regular project file, or above the 128 MiB preview limit"));
    }
    let mut bytes = Vec::new();
    File::open(path)?.take(CAP as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > CAP {
        return Err(io::Error::other("Project is above the 128 MiB preview limit"));
    }
    Ok(bytes)
}

fn digest(bytes: &[u8]) -> Fingerprint {
    Sha256::digest(bytes).into()
}

fn check_name(path: &Path) -> Result<()> {
    let file = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
    if !file.to_ascii_lowercase().ends_with(".json") {
        return Err("Expected a JSON project path.".into());
    }
    Ok(())
}

fn canonical_project(content: &[u8]) -> Result<()> {
    if content.len() > CAP {
        return Err("Project is above the 128 MiB preview limit.".into());
    }
    let value: Value = serde_json::from_slice(content).map_err(|e| e.to_string())?;
    if value["format"].as_str() != Some("dk-data-studio-project")
        || value["schemaVersion"].as_u64() != Some(3)
        || value.get("datasets").is_some()
        || ["dataModel", "plugins", "host"]
            .iter()
            .any(|key| !value[*key].is_object())
    {
        return Err("Not a normalized DKDS project (schema 3).".into());
    }
    Ok(())
}

impl Projects {
    #[cfg(all(windows, target_arch="x86_64", feature="preview-updater"))]
    pub fn with_update_idle<T>(&self, f: impl FnOnce()->Result<T>) -> Result<T> {
        let _tracked = self.0.try_lock().map_err(|_|"项目正在保存。".to_owned())?;
        f()
    }

    pub fn open(&self, chosen: &Path) -> Result<(PathBuf, Vec<u8>)> {
        check_name(chosen)?;
        let bytes = read(chosen).map_err(|e| e.to_string())?;
        let path = fs::canonicalize(chosen).map_err(|e| e.to_string())?;
        self.0.lock().map_err(|e| e.to_string())?.insert(path.clone(), digest(&bytes));
        Ok((path, bytes))
    }

    pub fn save(&self, path: &Path, current: bool, content: &[u8], recovery: &Path) -> Result<PathBuf> {
        check_name(path)?;
        canonical_project(content)?;
        let directory = path.parent().ok_or("A project directory is required.")?;
        let directory = fs::canonicalize(directory).map_err(|e| e.to_string())?;
        let path = directory.join(path.file_name().ok_or("A project filename is required.")?);
        let mut tracked = self.0.lock().map_err(|e| e.to_string())?;
        let mut temp = NamedTempFile::new_in(&directory).map_err(|e| e.to_string())?;
        temp.write_all(content).and_then(|_| temp.as_file().sync_all()).map_err(|e| e.to_string())?;
        if current {
            let expected = tracked.get(&path).ok_or("This project path was not selected or saved in this session.")?;
            let old = read(&path).map_err(|e| e.to_string())?;
            if &digest(&old) != expected {
                return Err("The project was changed outside this window. Reopen it or save as a new file.".into());
            }
            // Keep an independent snapshot before replacement. If backup fails, fail closed.
            fs::create_dir_all(recovery).map_err(|e| e.to_string())?;
            let mut backup = tempfile::Builder::new().prefix("project-").suffix(".dkds.json")
                .tempfile_in(recovery).map_err(|e| e.to_string())?;
            backup.write_all(&old).and_then(|_| backup.as_file().sync_all()).map_err(|e| e.to_string())?;
            backup.keep().map_err(|e| e.error.to_string())?;
            if &digest(&read(&path).map_err(|e| e.to_string())?) != expected {
                return Err("The project changed while preparing its backup.".into());
            }
            temp.persist(&path).map_err(|e| e.error.to_string())?;
        } else {
            // Save As intentionally does not overwrite, even when the OS dialog offers it.
            temp.persist_noclobber(&path).map_err(|e| e.error.to_string())?;
        }
        tracked.insert(path.clone(), digest(content));
        Ok(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture(n: u32) -> Vec<u8> {
        format!(r#"{{"format":"dk-data-studio-project","schemaVersion":3,"dataModel":{{"count":{n}}},"plugins":{{}},"host":{{}}}}"#).into_bytes()
    }
    #[test]
    fn create_reopen_replace_and_backup() {
        let tmp = tempfile::tempdir().unwrap();
        let target = tmp.path().join("测量.dkds.json");
        let recovery = tmp.path().join("recovery");
        let state = Projects::default();
        state.save(&target, false, &fixture(1), &recovery).unwrap();
        let reopened = Projects::default();
        assert_eq!(reopened.open(&target).unwrap().1, fixture(1));
        reopened.save(&target, true, &fixture(2), &recovery).unwrap();
        assert_eq!(fs::read(&target).unwrap(), fixture(2));
        let backups: Vec<_> = fs::read_dir(recovery).unwrap().collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read(backups[0].as_ref().unwrap().path()).unwrap(), fixture(1));
    }
    #[test]
    fn historical_plain_json_names_are_openable_without_rewriting() {
        let tmp = tempfile::tempdir().unwrap();
        let old = tmp.path().join("历史采集.JSON");
        let copy = tmp.path().join("迁移副本.dkds.json");
        let recovery = tmp.path().join("recovery");
        let historical = br#"{"version":"3.26","datasets":[]}"#;
        fs::write(&old, historical).unwrap();
        let state = Projects::default();
        assert_eq!(state.open(&old).unwrap().1, historical);
        state.save(&copy, false, &fixture(1), &recovery).unwrap();
        assert_eq!(fs::read(&old).unwrap(), historical);
        assert_eq!(state.open(&copy).unwrap().1, fixture(1));
        // An intentional in-place save is supported like Electron, with backup.
        state.save(&old, true, &fixture(2), &recovery).unwrap();
        assert_eq!(fs::read(&old).unwrap(), fixture(2));
        assert_eq!(fs::read(fs::read_dir(&recovery).unwrap().next().unwrap().unwrap().path()).unwrap(), historical);
    }

    #[test]
    fn no_untracked_write_no_clobber_and_external_conflict() {
        let tmp = tempfile::tempdir().unwrap();
        let target = tmp.path().join("old.dkds.json");
        let recovery = tmp.path().join("recovery");
        fs::write(&target, fixture(1)).unwrap();
        let state = Projects::default();
        assert!(state.save(&target, true, &fixture(2), &recovery).is_err());
        assert!(state.save(&target, false, &fixture(2), &recovery).is_err());
        state.open(&target).unwrap();
        fs::write(&target, fixture(3)).unwrap();
        assert!(state.save(&target, true, &fixture(4), &recovery).is_err());
        assert!(state.save(&target, true, b"broken", &recovery).is_err());
        assert_eq!(fs::read(target).unwrap(), fixture(3));
    }
}
