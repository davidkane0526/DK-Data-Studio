use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const BOOTSTRAP_LIMIT: usize = 32 * 1024 * 1024;
const TRANSFER_LIMIT: usize = 16 * 1024 * 1024;
const CLOSE_RETRY: Duration = Duration::from_secs(15);
pub const LABEL_PREFIX: &str = "dkds-top-";
pub const PAGE: &str = "src/plugin-window/index.html";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenRequest {
    activity_id: String,
    project_tab_id: String,
    title: String,
    project: Value,
    artifact_snapshot: Option<Vec<Value>>,
    artifact_revision: u64,
}

impl OpenRequest {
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
    plugin_id: String,
    persistence: String,
    bootstrap: Value,
    phase: Phase,
    pending: Option<(String, Value)>,
}

fn bounded_project_key(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 && !value.chars().any(char::is_control)
}

fn limit_json(value: &Value, cap: usize) -> Result<(), String> {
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

impl Session {
    pub fn new(label: String, request: OpenRequest, spec: Value) -> Result<Self, String> {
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
        let persistence = spec["persistence"].as_str().unwrap_or("project").to_owned();
        let bootstrap = json!({
            "activityId": request.activity_id,
            "projectTabId": request.project_tab_id,
            "title": request.title,
            "project": request.project,
            "artifactSnapshot": request.artifact_snapshot,
            "artifactRevision": request.artifact_revision,
            "pluginWindow": spec,
            "prewarm": false
        });
        limit_json(&bootstrap, BOOTSTRAP_LIMIT)?;
        Ok(Self {
            label,
            external:None,
            activity_id: request.activity_id,
            tab_id: request.project_tab_id,
            plugin_id,
            persistence,
            bootstrap,
            phase: Phase::Loading,
            pending: None,
        })
    }

    pub fn attach_external(&mut self, external: Option<crate::external_activity::ExternalActivity>) {
        self.external=external;
    }

    pub fn script(&self,path:&str)->Option<String>{
        if self.phase!=Phase::Loading {return None;}
        self.external.as_ref()?.script(path)
    }

    #[cfg(feature="top-ci")]
    pub fn fixture_device_owner(&self)->Option<&str>{
        (self.phase==Phase::Ready&&self.plugin_id=="org.dkds.fixture.nativetop").then_some(self.tab_id.as_str())
    }

    pub fn corresponds_to(&self, request: &OpenRequest) -> bool {
        self.activity_id == request.activity_id() && self.tab_id == request.project_tab_id()
    }

    pub fn bootstrap(&self) -> Result<&Value, String> {
        if self.phase != Phase::Loading { return Err("Bootstrap is no longer available".into()); }
        Ok(&self.bootstrap)
    }

    pub fn start_result(&mut self, ok: bool) -> bool {
        if self.phase != Phase::Loading { return false; }
        self.phase = if ok { Phase::Ready } else { Phase::Failed };
        // Do not keep a second full copy of the owner project's artifacts.
        self.bootstrap = Value::Null;
        self.external = None;
        true
    }

    pub fn close(&mut self, now: Instant) -> CloseAction {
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

    pub fn take(&self) -> Value {
        if let Some((token, snapshot)) = &self.pending {
            return json!({ "state":"pending", "token":token, "snapshot":snapshot });
        }
        json!({ "state":"open" })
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
    fn final_snapshot_cannot_supply_its_own_project_identity() {
        assert!(serde_json::from_value::<FinalSnapshot>(json!({
            "pluginState": {}, "artifactDelta": null, "final":true, "projectTabId":"other"
        })).is_err());
        assert!(serde_json::from_value::<FinalSnapshot>(json!({
            "pluginState": {}, "artifactDelta": null, "final":true
        })).is_ok());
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
