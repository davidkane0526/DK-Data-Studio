// Single-user, read-only dedicated control observation. This module has no
// Tauri window authority, IPC, application data, action or coordinate input.
use crate::activity_observation_registry as registry;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{sync::Mutex, time::{Duration, Instant}};
use tokio::sync::oneshot;

pub const DEADLINE: Duration = Duration::from_millis(900);
const MAX_NODES: usize = 120;
const MAX_ANCESTORS: usize = 160;
const MAX_BYTES: usize = 192 * 1024;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Args {
    pub limit: Option<usize>,
    pub offset: Option<usize>,
    pub semantic: Option<String>,
    pub include_offscreen: Option<bool>,
}
impl Args {
    pub fn bounded(mut self) -> Self {
        self.limit = Some(self.limit.unwrap_or(100).clamp(1, MAX_NODES));
        self.offset = Some(self.offset.unwrap_or(0).min(50000));
        self.semantic = self.semantic.filter(|s| s.len() <= 128 && !s.chars().any(char::is_control));
        self
    }
}
#[derive(Clone, Serialize)]
pub struct Ticket {
    pub id: String,
    pub args: Args,
}
// Constructible only by the real native observer after a taken ticket is
// matched and its reply sanitized. The public JSON is not an authority.
#[derive(Debug)]
pub struct VerifiedSnapshot {
    label: String,
    epoch: u64,
    observed_at: Instant,
    observer_ticket: String,
    snapshot: Value,
}
impl VerifiedSnapshot {
    pub fn as_value(&self) -> &Value { &self.snapshot }
    #[allow(dead_code)] // Consumed by the disconnected presentation broker proof.
    pub fn into_verified_parts(self) -> (String, u64, Instant, String, Value) {
        (self.label, self.epoch, self.observed_at, self.observer_ticket, self.snapshot)
    }
}
struct Pending {
    label: String,
    ticket: Ticket,
    expiry: Instant,
    taken: bool,
    send: oneshot::Sender<Option<VerifiedSnapshot>>,
}
#[derive(Default)]
struct Slot {
    epoch: u64,
    pending: Option<Pending>,
}
#[derive(Default)]
pub struct Broker(Mutex<Slot>);
impl Broker {
    pub fn epoch(&self) -> Option<u64> {
        Some(self.0.lock().ok()?.epoch)
    }
    pub fn invalidate(&self) {
        if let Ok(mut s) = self.0.lock() {
            s.epoch = s.epoch.wrapping_add(1);
            s.pending.take();
        }
    }
    pub fn begin(&self, epoch: u64, label: String, ticket: Ticket, now: Instant)
        -> Option<oneshot::Receiver<Option<VerifiedSnapshot>>> {
        let mut s = self.0.lock().ok()?;
        if s.epoch != epoch { return None; }
        if s.pending.as_ref().is_some_and(|p| p.expiry <= now) { s.pending.take(); }
        if s.pending.is_some() { return None; }
        let (send, receive) = oneshot::channel();
        s.pending = Some(Pending { label, ticket, expiry: now + DEADLINE, taken: false, send });
        Some(receive)
    }
    pub fn take(&self, label: &str, now: Instant) -> Option<Ticket> {
        let mut s = self.0.lock().ok()?;
        let p = s.pending.as_mut()?;
        if p.label != label || p.taken || p.expiry <= now { return None; }
        p.taken = true;
        Some(p.ticket.clone())
    }
    pub fn reply(&self, label: &str, id: &str, frame_activity: &str, value: Value, now: Instant) -> bool {
        let Ok(mut s) = self.0.lock() else { return false; };
        if !s.pending.as_ref().is_some_and(|p| {
            p.label == label && p.ticket.id == id && p.taken && p.expiry > now
        }) { return false; }
        let p = s.pending.take().expect("matching pending ticket");
        #[cfg(all(windows,target_arch="x86_64",feature="preview-updater",feature="top-ci"))]
        let trace_pulse=frame_activity=="pulse-sampler-tool"&&matches!(p.ticket.args.semantic.as_deref(),Some("window.close"|"pulse-sampler.analysis.extract"|"pulse-sampler.analysis.source"|"pulse-sampler.preview.generate"|"pulse-sampler.parameter.voltage-max"));
        let clean = sanitize(value, frame_activity, &p.ticket.args)
            .map(|snapshot| VerifiedSnapshot { label:p.label, epoch:s.epoch, observed_at:now, observer_ticket:p.ticket.id, snapshot });
        #[cfg(all(windows,target_arch="x86_64",feature="preview-updater",feature="top-ci"))]
        if trace_pulse{
            crate::signed_bundled_tool::pulse_product_trace(if clean.is_some(){"observation-sanitized"}else{"observation-sanitizer-refused"});
        }
        let _ = p.send.send(clean);
        true
    }
    pub fn cancel(&self, id: &str) {
        if let Ok(mut s) = self.0.lock() {
            if s.pending.as_ref().is_some_and(|p| p.ticket.id == id) { s.pending.take(); }
        }
    }
}

fn control_ref(v: &Value) -> Option<&str> {
    let full = v.as_str()?;
    let digits = full.strip_prefix('c')?;
    if !(1..=12).contains(&digits.len()) || digits.starts_with('0') ||
        !digits.bytes().all(|b| b.is_ascii_digit()) { return None; }
    Some(full)
}
fn role(v: &Value) -> &str {
    match v.as_str() {
        Some(r @ ("button" | "link" | "textbox" | "checkbox" | "radio" | "slider" | "spinbutton"
            | "combobox" | "switch" | "tab" | "menuitem" | "menuitemcheckbox" | "menuitemradio"
            | "summary" | "navigation" | "banner" | "contentinfo" | "main" | "aside" | "dialog"
            | "alertdialog" | "form" | "group" | "region" | "toolbar" | "tablist" | "menu"
            | "listbox" | "option" | "separator" | "section" | "header" | "footer" | "control")) => r,
        _ => "control",
    }
}
fn coords(v: &Value, names: &[&str]) -> Option<Value> {
    let mut out = serde_json::Map::new();
    for name in names {
        let n = v[*name].as_f64()?;
        if !(-1e6..=1e6).contains(&n) { return None; }
        out.insert((*name).to_owned(), json!(n));
    }
    Some(Value::Object(out))
}
fn node(v: &Value, detailed: bool, activity: &str, english: bool) -> Option<Value> {
    let tag = control_ref(&v["ref"])?;
    let parent = if v["parentRef"].is_null() { None } else { Some(control_ref(&v["parentRef"])?) };
    let role = role(&v["role"]);
    let static_control = v["staticKey"].as_str().and_then(|key| registry::lookup(activity,key))
        .filter(|e| e.role == role);
    let (name, semantic) = static_control
        .map(|e| (if english { e.en } else { e.zh },json!({"staticControl":e.semantic_id})))
        .unwrap_or((role,json!({})));
    let mut out = json!({"ref":tag,"role":role,"name":name,"parentRef":parent,"semantic":semantic});
    if detailed {
        let visibility = match v["visibility"].as_str() {
            Some("visible") => "visible", Some("offscreen") => "offscreen",
            Some("covered") => "covered", Some("clipped") => "clipped", _ => return None,
        };
        let mut state = serde_json::Map::new();
        for key in ["disabled", "readOnly", "pressed", "expanded", "selected", "checked"] {
            let val = &v["state"][key];
            if val.is_boolean() || matches!(val.as_str(), Some("true" | "false" | "mixed")) {
                state.insert(key.into(), val.clone());
            }
        }
        out["state"] = json!(state);
        out["bounds"] = coords(&v["bounds"], &["x","y","width","height"]).unwrap_or(Value::Null);
        out["point"] = if visibility == "visible" {
            coords(&v["point"], &["x","y"]).unwrap_or(Value::Null)
        } else { Value::Null };
        out["visibility"] = json!(visibility);
    }
    Some(out)
}
fn bounded_json(value: &Value, depth: usize, budget: &mut usize) -> bool {
    if depth > 9 || *budget < 8 { return false; }
    *budget -= 8;
    match value {
        Value::String(s) => s.len() <= 384 && budget.checked_sub(s.len()).is_some_and(|n| { *budget = n; true }),
        Value::Array(a) => a.len() <= MAX_ANCESTORS && a.iter().all(|v| bounded_json(v, depth+1, budget)),
        Value::Object(o) => o.len() <= 24 && o.iter().all(|(k,v)| k.len() <= 32 && bounded_json(v, depth+1, budget)),
        _ => true,
    }
}
fn sanitize(value: Value, activity: &str, args: &Args) -> Option<Value> {
    let mut budget = MAX_BYTES / 2; // Additional cap below applies to actual outgoing bytes.
    if !bounded_json(&value, 0, &mut budget) || value["schema"] != "dkds.ui.controls.v1"
        || value["frame"]["kind"] != "plugin-window" || value["frame"]["activity"].as_str() != Some(activity) { return None; }
    let rows = value["nodes"].as_array()?;
    let parents = value["ancestors"].as_array()?;
    if rows.len() > args.limit.unwrap_or(MAX_NODES).min(MAX_NODES) || parents.len() > MAX_ANCESTORS { return None; }
    let english = value["locale"] == "en";
    let nodes: Vec<_> = rows.iter().map(|n| node(n,true,activity,english)).collect::<Option<_>>()?;
    let ancestors: Vec<_> = parents.iter().map(|n| node(n,false,activity,english)).collect::<Option<_>>()?;
    let mut static_ids = std::collections::BTreeSet::new();
    for n in nodes.iter().chain(&ancestors) {
        if let Some(key) = n["semantic"]["staticControl"].as_str() {
            if !static_ids.insert(key) { return None; }
        }
    }
    if let Some(filter) = args.semantic.as_deref().filter(|s|!s.is_empty()) {
        registry::lookup(activity,filter)?;
        if nodes.iter().any(|n| n["semantic"]["staticControl"].as_str() != Some(filter)) { return None; }
    }
    use std::collections::{BTreeMap, BTreeSet};
    let mut parents_by_ref = BTreeMap::new();
    for n in nodes.iter().chain(&ancestors) {
        if parents_by_ref.insert(control_ref(&n["ref"])?, n["parentRef"].as_str()).is_some() { return None; }
    }
    for (start, parent) in &parents_by_ref {
        let mut visited = BTreeSet::from([*start]);
        let mut current = *parent;
        while let Some(next) = current {
            if !visited.insert(next) { return None; }
            current = *parents_by_ref.get(next)?;
        }
    }
    let offset = args.offset.unwrap_or(0);
    let next = value["nextOffset"].as_u64().filter(|n| *n == (offset+nodes.len()) as u64 && *n <= 50000);
    let viewport = coords(&value["viewport"], &["offsetLeft","offsetTop","width","height",
        "layoutWidth","layoutHeight","scale","devicePixelRatio","scrollX","scrollY"])?;
    let out = json!({"schema":"dkds.ui.controls.v1",
        "frame":{"id":"renderer-tauri-read-only-observation","kind":"plugin-window","activity":activity,"host":"tauri",
        "topLevel":true,"origin":{"x":0,"y":0,"relativeTo":"this-renderer"},"scope":"current-renderer-only"},
        "viewport":viewport,"nodes":nodes,"ancestors":ancestors,"offset":offset,"nextOffset":next,
        "truncated":value["truncated"].as_bool()==Some(true),"scanLimited":value["scanLimited"].as_bool()==Some(true),
        "coverage":"Read-only control metadata in the focused bundled activity window."});
    if serde_json::to_vec(&out).ok()?.len() > MAX_BYTES { return None; }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ticket(id:&str)->Ticket {
        Ticket{id:id.into(),args:Args{limit:Some(1),offset:None,semantic:None,include_offscreen:None}.bounded()}
    }
    fn sample()->Value {
        json!({"schema":"dkds.ui.controls.v1",
          "frame":{"kind":"plugin-window","activity":"activity.test","id":"forged","host":"wrong"},
          "viewport":{"offsetLeft":0,"offsetTop":0,"width":500,"height":500,"layoutWidth":500,"layoutHeight":500,"scale":1,"devicePixelRatio":1,"scrollX":0,"scrollY":0},
          "nodes":[{"ref":"c1","name":"https://bad.example/private","role":"button","semantic":{"activity":"x","tab":"forged-project","secret":"do not retain"},"state":{"disabled":false,"value":"secret"},"invoke":{"action":"forbidden"},"visibility":"visible","point":{"x":1,"y":5}}],
          "ancestors":[],"nextOffset":1})
    }
    #[test]
    fn ticket_is_single_use_bound_to_ready_selected_label_and_sanitizes_exact_output() {
        let b=Broker::default();
        let now=Instant::now();
        let epoch=b.epoch().unwrap();
        let mut result=b.begin(epoch,"owned".into(),ticket("one"),now).unwrap();
        assert!(b.begin(epoch,"owned".into(),ticket("extra"),now).is_none());
        assert!(b.take("sibling",now).is_none());
        assert!(!b.reply("owned","one","activity.test",sample(),now));
        assert_eq!(b.take("owned",now).unwrap().id,"one");
        assert!(b.take("owned",now).is_none());
        assert!(!b.reply("sibling","one","activity.test",sample(),now));
        assert!(!b.reply("owned","wrong","activity.test",sample(),now));
        assert!(b.reply("owned","one","activity.test",sample(),now));
        assert!(!b.reply("owned","one","activity.test",sample(),now));
        let verified=result.try_recv().unwrap().unwrap();
        let observed=verified.as_value();
        assert_eq!(observed["frame"]["id"],"renderer-tauri-read-only-observation");
        assert_eq!(observed["frame"]["host"],"tauri");
        assert_eq!(observed["nodes"][0]["name"],"button");
        for s in ["forged-project","invoke","forbidden","bad.example","secret"] {
            assert!(!observed.to_string().contains(s));
        }
    }
    #[test]
    fn focus_epoch_close_reload_and_expiry_revoke_observation_without_fallback() {
        let b=Broker::default();
        let now=Instant::now();
        let epoch=b.epoch().unwrap();
        let mut rx=b.begin(epoch,"owned".into(),ticket("one"),now).unwrap();
        assert!(b.take("owned",now).is_some());
        b.invalidate();
        assert!(rx.try_recv().is_err());
        assert!(b.begin(epoch,"owned".into(),ticket("stale"),now).is_none());
        assert!(!b.reply("owned","one","activity.test",sample(),now));
        let mut next=b.begin(b.epoch().unwrap(),"owned".into(),ticket("new"),now).unwrap();
        assert!(b.take("owned",now).is_some());
        assert!(!b.reply("owned","new","activity.test",sample(),now+DEADLINE));
        assert!(b.begin(b.epoch().unwrap(),"next".into(),ticket("later"),now+DEADLINE).is_some());
        assert!(next.try_recv().is_err());
    }
    #[test]
    fn duplicate_refs_and_invalid_ancestors_fail_with_room_for_two_rows() {
        let mut args=ticket("one").args;
        args.limit=Some(2);
        let mut candidate=sample();
        let mut child=sample()["nodes"][0].clone();
        child["ref"]=json!("c2"); child["parentRef"]=json!("c1");
        candidate["nodes"]=json!([sample()["nodes"][0].clone(),child.clone()]);
        assert!(sanitize(candidate, "activity.test", &args).is_some(), "two distinct refs allowed");
        candidate=sample();
        child["ref"]=json!("c1");
        candidate["nodes"]=json!([sample()["nodes"][0].clone(),child.clone()]);
        assert!(sanitize(candidate,"activity.test",&args).is_none(), "duplicate with limit 2");
        for parent in ["c99", "secret-name", "c0"] {
            candidate=sample(); candidate["nodes"][0]["parentRef"]=json!(parent);
            assert!(sanitize(candidate,"activity.test",&args).is_none());
        }
        candidate=sample();
        candidate["nodes"][0]["parentRef"]=json!("c2");
        candidate["ancestors"]=json!([{"ref":"c2","parentRef":"c1","role":"group"}]);
        assert!(sanitize(candidate,"activity.test",&args).is_none(),"cycle");
        candidate=sample();
        candidate["nodes"][0]["staticKey"]=json!("window.close");
        candidate["locale"]=json!("en");
        candidate["nodes"][0]["name"]=json!("private input");
        let out=sanitize(candidate,"activity.test",&args).unwrap();
        assert_eq!(out["nodes"][0]["name"],"Close window");
        assert!(!out.to_string().contains("private input"));
    }

    #[test]
    fn registered_control_is_bound_to_activity_role_localization_and_exact_filter() {
        let mut input=sample();
        input["frame"]["activity"]=json!("pulse");
        input["nodes"][0]["staticKey"]=json!("ter.display.apply");
        input["locale"]=json!("file:///private");
        let args=ticket("one").args;
        let out=sanitize(input.clone(),"pulse",&args).unwrap();
        assert_eq!(out["nodes"][0]["name"],"button");
        assert_eq!(out["nodes"][0]["semantic"],json!({}));
        assert!(!out.to_string().contains("private"));
        input["nodes"][0]["staticKey"]=json!("pulse.selection.all");
        let out=sanitize(input.clone(),"pulse",&args).unwrap();
        assert_eq!(out["nodes"][0]["name"],"全选");
        input["locale"]=json!("en");
        let out=sanitize(input.clone(),"pulse",&args).unwrap();
        assert_eq!(out["nodes"][0]["name"],"Select all files");
        assert_eq!(out["nodes"][0]["semantic"]["staticControl"],"pulse.selection.all");
        let mut exact=args.clone();
        exact.semantic=Some("pulse.selection.none".into());
        assert!(sanitize(input.clone(),"pulse",&exact).is_none());
        exact.semantic=Some("pulse.selection.all".into());
        assert!(sanitize(input.clone(),"pulse",&exact).is_some());
        input["nodes"][0]["role"]=json!("textbox");
        assert!(sanitize(input.clone(),"pulse",&exact).is_none());
        let out=sanitize(input,"pulse",&args).unwrap();
        assert_eq!(out["nodes"][0]["name"],"textbox");
    }
    #[test]
    fn duplicate_registered_key_rejects_whole_snapshot_even_with_distinct_refs() {
        let mut input = sample();
        input["frame"]["activity"] = json!("pulse");
        input["nodes"][0]["staticKey"] = json!("pulse.selection.all");
        let mut duplicate = input["nodes"][0].clone();
        duplicate["ref"] = json!("c2");
        let mut args = ticket("one").args;
        args.limit = Some(2);
        assert!(sanitize(input.clone(), "pulse", &args).is_some());
        let mut as_node = input.clone();
        as_node["nodes"].as_array_mut().unwrap().push(duplicate.clone());
        assert!(sanitize(as_node.clone(), "pulse", &args).is_none());
        args.semantic = Some("pulse.selection.all".into());
        assert!(sanitize(as_node, "pulse", &args).is_none());
        input["ancestors"] = json!([duplicate]);
        assert!(sanitize(input, "pulse", &args).is_none());
    }
    #[test]
    fn forged_activity_large_strings_deep_values_and_overlarge_page_fail_closed() {
        let args=ticket("one").args;
        assert!(sanitize(sample(),"mismatch",&args).is_none());
        let mut payload=sample();
        payload["nodes"][0]["name"]=json!("x".repeat(385));
        assert!(sanitize(payload,"activity.test",&args).is_none());
        let mut payload=sample();
        payload["ignored"]=(0..14).fold(Value::Null, |value,_|json!({"child":value}));
        assert!(sanitize(payload,"activity.test",&args).is_none());
        let mut payload=sample();
        payload["nodes"]=json!([sample()["nodes"][0].clone(),sample()["nodes"][0].clone()]);
        assert!(sanitize(payload,"activity.test",&args).is_none());
    }
}
