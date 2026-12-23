use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{State, WebviewWindow};

const BUNDLED: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/tauri-builtin-windows.json"));

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManifestRow {
    source: String,
    mode: String,
    activity: String,
    plugin_id: String,
    artifact_hydration: String,
    persistence: String,
    width: u32,
    height: u32,
    min_width: u32,
    min_height: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowSummary {
    activity: String,
    plugin_id: String,
    artifact_hydration: String,
    persistence: String,
    #[serde(skip_serializing_if="Option::is_none")]
    version:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")]
    package_digest:Option<String>,
}

pub struct WindowCatalog(BTreeMap<String, (WindowSummary, Value)>);

fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

impl WindowCatalog {
    pub fn bundled() -> Result<Self, &'static str> {
        Self::load(BUNDLED)
    }

    fn load(bytes: &[u8]) -> Result<Self, &'static str> {
        let entries: Vec<Value> = serde_json::from_slice(bytes).map_err(|_| "Invalid TOP catalog JSON")?;
        if !(1..=64).contains(&entries.len()) {
            return Err("Invalid TOP catalog entry count");
        }
        let mut result = BTreeMap::new();
        for value in entries {
            let row = ManifestRow::deserialize(&value).map_err(|_| "Invalid TOP contract fields")?;
            if row.source != "builtin"
                || row.mode != "dedicated"
                || !identifier(&row.activity)
                || !identifier(&row.plugin_id)
                || !matches!(row.artifact_hydration.as_str(), "live" | "project")
                || !matches!(row.persistence.as_str(), "project" | "memory" | "none")
                || !(320..=4096).contains(&row.width)
                || !(240..=4096).contains(&row.height)
                || !(320..=row.width).contains(&row.min_width)
                || !(240..=row.height).contains(&row.min_height)
            {
                return Err("Invalid bundled TOP window contract");
            }
            let summary = WindowSummary {
                activity: row.activity.clone(),
                plugin_id: row.plugin_id,
                artifact_hydration: row.artifact_hydration,
                persistence: row.persistence,
                version:None,package_digest:None,
            };
            if result.insert(row.activity, (summary, value)).is_some() {
                return Err("Duplicate bundled TOP activity");
            }
        }
        Ok(Self(result))
    }

    pub(crate) fn spec(&self, activity: &str) -> Option<&Value> {
        self.0.get(activity).map(|entry| &entry.1)
    }

    fn summaries(&self) -> Vec<WindowSummary> {
        self.0.values().map(|entry| entry.0.clone()).collect()
    }
}

#[tauri::command]
pub async fn activity_window_catalog(
    window: WebviewWindow, catalog: State<'_, WindowCatalog>,
    installed: State<'_, crate::plugin_install::InstalledPlugins>,
) -> Result<Vec<WindowSummary>, String> {
    crate::local_main(&window)?;
    let mut rows=catalog.summaries();
    if cfg!(all(windows,feature="experimental-top")) {
        let mut seen=std::collections::BTreeSet::new();
        for activity in installed.external_window_ids() {
            if catalog.spec(&activity).is_some() || !seen.insert(activity.clone()) {continue;}
            let Some(scope)=installed.external_activity(&activity,String::new()) else {continue;};
            let row=ManifestRow::deserialize(&scope.spec).map_err(|_| "Invalid external TOP description")?;
            rows.push(WindowSummary {activity,plugin_id:row.plugin_id,artifact_hydration:row.artifact_hydration,
                persistence:row.persistence,
                version:scope.spec["version"].as_str().map(str::to_owned),
                package_digest:scope.spec["packageDigest"].as_str().filter(|d|d.len()==64&&d.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))).map(str::to_owned)});
        }
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn embedded_builtins_have_unique_safe_summary_entries() {
        let catalog = WindowCatalog::bundled().unwrap();
        assert!(!catalog.0.is_empty());
        assert!(catalog.0.contains_key("data-center"));
        let summaries = serde_json::to_value(catalog.summaries()).unwrap();
        for row in summaries.as_array().unwrap() {
            assert_eq!(row.as_object().unwrap().len(), 4);
            assert!(row.get("entry").is_none());
            assert!(row.get("taskSources").is_none());
        }
    }

    #[test]
    fn duplicate_external_or_malformed_contracts_are_rejected() {
        let source: Vec<Value> = serde_json::from_slice(BUNDLED).unwrap();
        let good = source[0].clone();
        let mut external = good.clone();
        external["source"] = json!("external");
        let mut escaped = good.clone();
        escaped["activity"] = json!("../other");
        let mut invalid_size = good.clone();
        invalid_size["minWidth"] = json!(10_000);
        for rows in [vec![good.clone(), good], vec![external], vec![escaped], vec![invalid_size]] {
            assert!(WindowCatalog::load(&serde_json::to_vec(&rows).unwrap()).is_err());
        }
    }
}
