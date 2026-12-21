use crate::{plugin_export::{self,BUILTINS},plugin_install::InstalledPlugins,plugin_stage_ipc};
use serde::Serialize;
use serde_json::{json,Value};
use std::{collections::BTreeSet,sync::OnceLock};
use tauri::{AppHandle,Manager,WebviewWindow};

#[derive(Clone,Serialize)]
pub struct Row {
    source:&'static str,
    current:bool,
    installed:bool,
    manifest:Value,
}

fn row(source:&'static str, manifest:Value) -> Row {
    // Only data consumed by the shared catalog contract crosses the bridge.
    let algorithm_provides=manifest["algorithmProvides"].as_array().into_iter().flatten().map(|m|{
        json!({"category":m["category"],"id":m["id"],"version":m["version"],"title":m["title"]})
    }).collect::<Vec<_>>();
    let plugin_dependencies=manifest["pluginDependencies"].as_array().into_iter().flatten()
        .map(|m|json!({"id":m["id"]})).collect::<Vec<_>>();
    Row {source,current:true,installed:true,manifest:json!({
        "id":manifest["id"],"name":manifest["name"],"version":manifest["version"],
        "algorithmProvides":algorithm_provides,"pluginDependencies":plugin_dependencies
    })}
}

static BUNDLED:OnceLock<Result<Vec<Row>,String>>=OnceLock::new();
fn bundled() -> Result<Vec<Row>,String> {
    BUNDLED.get_or_init(||BUILTINS.iter().map(|(id,_,_)|
        plugin_export::builtin_manifest(id).map(|m|row("builtin",m))).collect()).clone()
}

#[tauri::command]
pub async fn plugin_algorithm_manifest_catalog(app:AppHandle,window:WebviewWindow) -> Result<Vec<Row>,String> {
    crate::local_main(&window)?;
    let dir=plugin_stage_ipc::installed_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut rows=bundled()?;
        let ids=BUILTINS.iter().map(|(id,_,_)|id.to_ascii_lowercase()).collect::<BTreeSet<_>>();
        let installed=app.state::<InstalledPlugins>().manifests(&dir,&ids)?;
        rows.extend(installed.into_iter().map(|m|row("external",m)));
        Ok(rows)
    }).await.map_err(|_|"无法读取算法包目录。".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bundled_catalog_includes_provider_declarations_without_source_files() {
        let rows=bundled().unwrap();
        assert_eq!(rows.len(),BUILTINS.len());
        let find=|id:&str|rows.iter().find(|r|r.manifest["id"].as_str()==Some(id)).unwrap();
        let peaks=find("builtin.resonance-detector-robust");
        assert!(peaks.manifest["algorithmProvides"].as_array().unwrap().iter().any(|a|a["id"]=="baseline-fwhm-v1"));
        let transport=find("builtin.standard-transport-algorithms");
        assert!(transport.manifest["algorithmProvides"].as_array().unwrap().iter().any(|a|a["id"]=="ter.high-low-ratio"));
        assert!(rows.iter().all(|r|r.manifest.as_object().unwrap().len()==5));
    }
}
