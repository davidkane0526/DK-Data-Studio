use serde::Serialize;
use serde_json::Value;
use std::{fs,path::{Path,PathBuf},time::{SystemTime,UNIX_EPOCH}};
use tauri::{AppHandle,Manager,WebviewWindow};

const LIMIT:usize=1024*1024;
const KIND:&str="dkds.automation-test-report";

#[derive(Debug, Serialize)]
pub struct SavedReport {
    name:String,
    size:usize,
}

fn directory(base:&Path) -> Result<PathBuf,String> {
    let unavailable=||"无法访问本应用的诊断目录。".to_owned();
    fs::create_dir_all(base).map_err(|_|unavailable())?;
    crate::plugin_stage::ordinary_dir(base).map_err(|_|unavailable())?;
    let target=base.join("diagnostics");
    match fs::create_dir(&target) {
        Ok(())=>(),
        Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>(),
        Err(_)=>return Err(unavailable()),
    }
    crate::plugin_stage::ordinary_dir(&target).map_err(|_|unavailable())?;
    Ok(target)
}

fn save(base:&Path,report:&str) -> Result<SavedReport,String> {
    if report.len()>LIMIT { return Err("诊断日志超过 1 MiB。".into()); }
    let mut payload:Value=serde_json::from_str(report).map_err(|_|"诊断日志格式无效。")?;
    if payload["kind"].as_str()!=Some(KIND)||payload["schema"].as_u64()!=Some(1)
        ||!payload["counts"].is_object()||!payload["results"].is_array() {
        return Err("诊断日志格式无效。".into());
    }
    // The host records only runtime identity. No absolute destination,
    // environment variables, project data or other device-specific inputs.
    payload["desktopEnvironment"]=serde_json::json!({
        "runtime":"tauri","platform":std::env::consts::OS,"arch":std::env::consts::ARCH
    });
    let bytes=serde_json::to_vec(&payload).map_err(|_|"无法生成诊断日志。")?;
    let elapsed=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"系统时间无效。")?;
    let mut nonce=[0u8;8];
    getrandom::fill(&mut nonce).map_err(|_|"无法建立唯一诊断日志文件名。")?;
    let name=format!("dkds-automation-{}-{:016x}.json",elapsed.as_millis(),u64::from_le_bytes(nonce));
    let dir=directory(base)?;
    crate::export::persist_new(&dir.join(&name),"json",&bytes)
        .map_err(|_|"未能保存诊断日志，已有文件未被覆盖。".to_owned())?;
    Ok(SavedReport { name,size:bytes.len() })
}

#[tauri::command]
pub async fn diagnostics_save_report(app:AppHandle,window:WebviewWindow,report:String) -> Result<SavedReport,String> {
    crate::local_main(&window)?;
    let base=app.path().app_local_data_dir().map_err(|_|"应用目录不可用。".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || save(&base,&report)).await
        .map_err(|_|"保存诊断日志未完成。".to_owned())?
}

#[tauri::command]
pub async fn diagnostics_open_folder(app:AppHandle,window:WebviewWindow) -> Result<bool,String> {
    crate::local_main(&window)?;
    #[cfg(windows)]
    {
        let base=app.path().app_local_data_dir().map_err(|_|"应用目录不可用。".to_owned())?;
        tauri::async_runtime::spawn_blocking(move || {
            crate::local_main(&window)?;
            crate::windows_folder::open_directory(&directory(&base)?)?;
            Ok(true)
        }).await.map_err(|_|"无法打开诊断目录。".to_owned())?
    }
    #[cfg(not(windows))]
    {
        let _=app;
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostic_reports_are_bounded_local_unique_and_never_clobber() {
        let root=tempfile::tempdir().unwrap();
        let project=root.path().join("existing.dkds.json");
        fs::write(&project,b"existing data").unwrap();
        assert!(save(root.path(),"{}").is_err());
        assert!(save(root.path(),&"x".repeat(LIMIT+1)).is_err());
        assert!(!root.path().join("diagnostics").exists());
        let report=r#"{"schema":1,"kind":"dkds.automation-test-report","counts":{"pass":1},"results":[{"id":"runtime.shell","status":"pass"}]}"#;
        let first=save(root.path(),report).unwrap();
        let second=save(root.path(),report).unwrap();
        assert_ne!(first.name,second.name);
        let output=fs::read(root.path().join("diagnostics").join(&first.name)).unwrap();
        assert_eq!(first.size,output.len());
        let body:Value=serde_json::from_slice(&output).unwrap();
        assert_eq!(body["desktopEnvironment"]["runtime"],"tauri");
        assert_eq!(body["results"][0]["status"],"pass");
        assert_eq!(serde_json::to_value(first).unwrap().as_object().unwrap().len(),2);
        assert_eq!(fs::read(project).unwrap(),b"existing data");
    }

    #[cfg(unix)]
    #[test]
    fn diagnostics_refuses_symlinked_output() {
        let root=tempfile::tempdir().unwrap();
        let outside=tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(),root.path().join("diagnostics")).unwrap();
        assert!(directory(root.path()).is_err());
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(),0);
    }
}
