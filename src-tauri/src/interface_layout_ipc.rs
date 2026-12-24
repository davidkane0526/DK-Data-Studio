use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, BTreeSet}, sync::{Mutex, MutexGuard}, time::{Duration, Instant}};
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::sync::oneshot;

// Live projection of the interface scale and density across the app's own
// windows. The renderer SettingsRegistry stays the only durable store; this
// module never writes a file and grants no project, data or device right.
const EVENT: &str = "dkds:tauri-interface-layout";
const REPLY_LIMIT: Duration = Duration::from_millis(3500);

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Density { #[default] Default, Compact, Spacious }

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile { schema: u8, ui_scale: f64, density: Density }
impl Default for Profile {
    fn default() -> Self { Self { schema: 1, ui_scale: 1.0, density: Density::Default } }
}
impl Profile {
    fn checked(self) -> Result<Self, String> {
        let percent=(self.ui_scale*100.0).round();
        if self.schema!=1 || !self.ui_scale.is_finite() || !(80.0..=150.0).contains(&percent)
            || (percent/100.0-self.ui_scale).abs()>1e-9 { return Err("INTERFACE_INVALID_PROFILE".into()); }
        Ok(self)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Action { Register, Project }

// Validate caller-controlled values without touching native windows, state or
// the serial projection lock. A secondary Register still inherits the host's
// active profile; it cannot choose its own scale.
fn requested_profile(action:Action, primary:bool, value:Profile)->Result<Profile,String>{
    if action==Action::Project||primary { value.checked() } else { Ok(value) }
}

fn trace(stage:&str){
    #[cfg(all(windows,feature="top-ci"))]
    if std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("data-center-top")
        && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
        && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted") {
        eprintln!("DKDS_TOP_LAYOUT_TRACE {stage}");
    }
    let _=stage;
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Phase { Prepare, Settle }

// Content size and monitor scale are native facts. `applied` is the zoom this
// host last set, so the page can separate Windows text scaling from our zoom.
#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Projection { id: u32, phase: Phase, value: Profile, width: u32, height: u32, scale_factor: f64, applied: f64 }

#[derive(Serialize)]
pub struct Outcome { primary: bool, windows: usize, value: Profile }

struct Waiting { label: String, message: Option<Projection>, reply: oneshot::Sender<bool> }

#[derive(Default)]
struct Rows { next: u32, active: Profile, surfaces: BTreeSet<String>, applied: BTreeMap<String,f64>, waiting: BTreeMap<u32,Waiting> }
impl Rows {
    fn enqueue(&mut self, label: &str, build: impl FnOnce(u32,f64)->Projection) -> (u32,oneshot::Receiver<bool>) {
        self.next=self.next.wrapping_add(1);
        let id=self.next;
        let (reply,receiver)=oneshot::channel();
        let applied=self.applied.get(label).copied().unwrap_or(1.0);
        self.waiting.insert(id,Waiting{label:label.into(),message:Some(build(id,applied)),reply});
        (id,receiver)
    }
    fn take(&mut self, label: &str) -> Option<Projection> {
        self.waiting.values_mut().filter(|row|row.label==label).find_map(|row|row.message.take())
    }
    fn answer(&mut self, label: &str, id: u32, ok: bool) -> bool {
        if !self.waiting.get(&id).is_some_and(|row|row.label==label&&row.message.is_none()) { return false; }
        self.waiting.remove(&id).is_some_and(|row|row.reply.send(ok).is_ok())
    }
    fn forget(&mut self, label: &str) {
        self.surfaces.remove(label);self.applied.remove(label);
        self.waiting.retain(|_,row|row.label!=label);
    }
}

#[derive(Default)]
pub struct InterfaceLayout { rows: Mutex<Rows>, serial: tokio::sync::Mutex<()> }
impl InterfaceLayout {
    fn rows(&self) -> Result<MutexGuard<'_,Rows>,String> {
        self.rows.lock().map_err(|_| "INTERFACE_STATE_UNAVAILABLE".into())
    }
}

fn main_url(url: &tauri::Url) -> bool {
    matches!((url.scheme(),url.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost")))
        && url.port().is_none() && url.username().is_empty() && url.password().is_none() && url.path()=="/src/index.html"
}
// A reloaded main document keeps its query (native owner or plugin update).
// Display scale carries no data right, so those documents still take part.
fn authorized(window: &WebviewWindow) -> bool {
    if window.label()=="main" { window.url().is_ok_and(|url|main_url(&url)) }
    else { crate::activity_windows::validate_owned_child(window).is_ok() }
}
fn alive(app: &AppHandle, label: &str) -> Option<WebviewWindow> { app.get_webview_window(label).filter(authorized) }

// Highest whole percentage that still leaves the page 600 x 360. A window that
// is already smaller at 100% keeps 100%.
fn highest_percent(width: u32, height: u32, factor: f64) -> u32 {
    let fit=(f64::from(width)/factor/600.0).min(f64::from(height)/factor/360.0);
    (fit*100.0+1e-6).floor().clamp(100.0,150.0) as u32
}

async fn exchange(app: &AppHandle, label: &str, phase: Phase, value: Profile) -> Result<(),String> {
    let Some(window)=alive(app,label) else { return Ok(()); };
    let size=window.inner_size().map_err(|_| "INTERFACE_WINDOW_NOT_READY")?;
    let scale_factor=window.scale_factor().map_err(|_| "INTERFACE_WINDOW_NOT_READY")?;
    // A minimized window reports no content size; the page then uses its own.
    let minimized=window.is_minimized().unwrap_or(false);
    let (width,height)=if minimized {(0,0)} else {(size.width,size.height)};
    let state=app.state::<InterfaceLayout>();
    let (id,mut receiver)=state.rows()?.enqueue(label,|id,applied|Projection{id,phase,value,width,height,scale_factor,applied});
    // The event only wakes the page. It fetches the message through scoped IPC.
    let _=window.eval(format!("window.dispatchEvent(new Event('{EVENT}'))"));
    let end=Instant::now()+REPLY_LIMIT;
    let answered=loop {
        match tokio::time::timeout(Duration::from_millis(120),&mut receiver).await {
            Ok(reply)=>break reply.unwrap_or(false),
            Err(_) if alive(app,label).is_none()||Instant::now()>=end=>break false,
            Err(_)=>(),
        }
    };
    state.rows()?.waiting.remove(&id);
    if answered || alive(app,label).is_none() { Ok(()) } else { Err("INTERFACE_WINDOW_NOT_READY".into()) }
}

async fn every(app: &AppHandle, labels: &[String], phase: Phase, value: Profile) -> Result<(),String> {
    let tasks=labels.iter().map(|label| {
        let (app,label)=(app.clone(),label.clone());
        tauri::async_runtime::spawn(async move { exchange(&app,&label,phase,value).await })
    }).collect::<Vec<_>>();
    let mut failed=None;
    for task in tasks {
        if let Err(error)=task.await.map_err(|_| "INTERFACE_WINDOW_NOT_READY".to_owned()).and_then(|row|row) { failed.get_or_insert(error); }
    }
    failed.map_or(Ok(()),Err)
}

async fn project(app: &AppHandle, labels: &[String], value: Profile) -> Result<(),String> {
    every(app,labels,Phase::Prepare,value).await?;
    for label in labels {
        let Some(window)=alive(app,label) else { continue; };
        let state=app.state::<InterfaceLayout>();
        let applied=state.rows()?.applied.get(label).copied();
        if applied.unwrap_or(1.0)==value.ui_scale { continue; }
        window.set_zoom(value.ui_scale).map_err(|_| "INTERFACE_ZOOM_NOT_APPLIED")?;
        state.rows()?.applied.insert(label.clone(),value.ui_scale);
    }
    every(app,labels,Phase::Settle,value).await
}

async fn request(window: WebviewWindow, action: Action, value: Profile) -> Result<Outcome,String> {
    let app=window.app_handle().clone();
    let state=app.state::<InterfaceLayout>();
    trace("serial-before");
    let _serial=state.serial.lock().await;
    trace("serial-after");
    if !authorized(&window) { return Err("INTERFACE_NOT_AN_APP_WINDOW".into()); }
    trace("authorized");
    let label=window.label().to_owned();
    let primary=label=="main";
    // URL/window liveness may cross to the WebView event loop and take the
    // ActivityWindows lock. Never run it under the Rows mutex. The serial
    // lease excludes Register/Project/configure_child while inspecting this
    // snapshot; native child labels are unique per created window.
    let snapshot=state.rows()?.surfaces.iter().cloned().collect::<Vec<_>>();
    trace("liveness-before");
    let gone=snapshot.into_iter().filter(|name|alive(&app,name).is_none()).collect::<Vec<_>>();
    trace("liveness-after");
    let (value,labels,previous)={
        let mut rows=state.rows()?;
        for name in gone { rows.forget(&name); }
        if action==Action::Project && (!primary||!rows.surfaces.contains(&label)) { return Err("INTERFACE_MAIN_ONLY".into()); }
        let value=if action==Action::Register&&!primary { rows.active } else { value };
        rows.surfaces.insert(label.clone());
        let labels=if primary { rows.surfaces.iter().cloned().collect() } else { vec![label] };
        (value,labels,rows.active)
    };
    if action==Action::Project {
        let mut highest=150;
        for name in &labels {
            let Some(row)=alive(&app,name) else { continue; };
            if row.is_minimized().unwrap_or(false) { continue; }
            if let (Ok(size),Ok(factor))=(row.inner_size(),row.scale_factor()) {
                highest=highest.min(highest_percent(size.width,size.height,factor));
            }
        }
        if (value.ui_scale*100.0).round() as u32>highest { return Err(format!("INTERFACE_WINDOW_TOO_SMALL:{highest}")); }
    }
    trace("projection-before");
    if let Err(error)=project(&app,&labels,value).await {
        // Restore every surviving window, even when one page has stopped.
        let mut restored=true;
        for name in &labels { restored&=project(&app,std::slice::from_ref(name),previous).await.is_ok(); }
        return Err(if restored {error} else {"INTERFACE_RESTORE_FAILED".into()});
    }
    state.rows()?.active=value;
    trace("projection-after");
    Ok(Outcome{primary,windows:labels.len(),value})
}

// A new dedicated window starts at the active scale, before its page registers.
pub async fn configure_child(window: &WebviewWindow) {
    let state=window.state::<InterfaceLayout>();
    let _serial=state.serial.lock().await;
    let scale={
        let Ok(mut rows)=state.rows() else { return; };
        // A fast child may already have completed Register while the builder
        // was returning. That projection owns its zoom; don't overwrite it.
        if rows.surfaces.contains(window.label()) { return; }
        rows.forget(window.label());
        rows.active.ui_scale
    };
    if scale!=1.0 && window.set_zoom(scale).is_ok() {
        if let Ok(mut rows)=state.rows(){rows.applied.insert(window.label().into(),scale);}
    }
}

#[tauri::command]
pub async fn interface_layout_request(window: WebviewWindow, action: Action, value: Profile) -> Result<Outcome,String> {
    trace("request-entry");
    let value=requested_profile(action,window.label()=="main",value).map_err(|error|{trace("invalid-profile-rejected");error})?;
    // Detached, so a reloading caller cannot stop a half-applied projection.
    tauri::async_runtime::spawn(request(window,action,value)).await.map_err(|_| "INTERFACE_WINDOW_NOT_READY".to_owned())?
}
#[tauri::command]
pub fn interface_layout_next(window: WebviewWindow) -> Result<Option<Projection>,String> {
    if !authorized(&window) { return Err("INTERFACE_NOT_AN_APP_WINDOW".into()); }
    Ok(window.state::<InterfaceLayout>().rows()?.take(window.label()))
}
#[tauri::command]
pub fn interface_layout_ack(window: WebviewWindow, id: u32, ok: bool) -> Result<bool,String> {
    if !authorized(&window) { return Err("INTERFACE_NOT_AN_APP_WINDOW".into()); }
    Ok(window.state::<InterfaceLayout>().rows()?.answer(window.label(),id,ok))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn message(id: u32, applied: f64) -> Projection {
        Projection{id,phase:Phase::Prepare,value:Profile::default(),width:1200,height:760,scale_factor:1.0,applied}
    }
    #[test]
    fn profile_accepts_only_whole_percentages_from_80_to_150() {
        let read=|text:&str|serde_json::from_str::<Profile>(text).map_err(|e|e.to_string()).and_then(Profile::checked);
        for scale in ["0.8","1","1.1","1.13","1.25","1.5"] {
            assert!(read(&format!(r#"{{"schema":1,"uiScale":{scale},"density":"compact"}}"#)).is_ok(),"{scale}");
        }
        for text in [r#"{"schema":1,"uiScale":0.79,"density":"default"}"#,r#"{"schema":1,"uiScale":1.51,"density":"default"}"#,
            r#"{"schema":1,"uiScale":1.255,"density":"default"}"#,r#"{"schema":2,"uiScale":1,"density":"default"}"#,
            r#"{"schema":1,"uiScale":1,"density":"huge"}"#,r#"{"schema":1,"uiScale":1,"density":"default","extra":1}"#,r#"{"schema":1,"uiScale":1}"#] {
            assert!(read(text).is_err(),"{text}");
        }
    }
    #[test]
    fn invalid_project_or_primary_register_is_rejected_before_projection() {
        let invalid=Profile {schema:1,ui_scale:1.6,density:Density::Default};
        assert_eq!(requested_profile(Action::Project,true,invalid).unwrap_err(),"INTERFACE_INVALID_PROFILE");
        assert_eq!(requested_profile(Action::Project,false,invalid).unwrap_err(),"INTERFACE_INVALID_PROFILE");
        assert_eq!(requested_profile(Action::Register,true,invalid).unwrap_err(),"INTERFACE_INVALID_PROFILE");
        // Secondary registration never uses the proposed value.
        assert_eq!(requested_profile(Action::Register,false,invalid).unwrap(),invalid);
    }
    #[test]
    fn magnified_windows_keep_the_minimum_page_size_on_any_monitor() {
        assert_eq!(highest_percent(1200,760,1.0),150);
        assert_eq!(highest_percent(1800,1140,1.5),150);
        assert_eq!(highest_percent(1200,760,1.5),133);
        assert_eq!(highest_percent(1200,500,1.0),138);
        assert_eq!(highest_percent(750,900,1.0),125);
        assert_eq!(highest_percent(400,300,1.0),100);
    }
    #[test]
    fn a_message_is_taken_once_and_answered_only_by_its_own_window() {
        let mut rows=Rows::default();
        rows.applied.insert("dkds-top-1".into(),1.25);
        let (id,mut receiver)=rows.enqueue("dkds-top-1",message);
        assert!(!rows.answer("dkds-top-1",id,true),"not taken yet");
        assert!(rows.take("main").is_none());
        assert_eq!(rows.take("dkds-top-1").unwrap().applied,1.25);
        assert!(rows.take("dkds-top-1").is_none());
        assert!(!rows.answer("main",id,true));
        assert!(rows.answer("dkds-top-1",id,true));
        assert!(receiver.try_recv().unwrap());
        assert!(!rows.answer("dkds-top-1",id,true));
        let (_,mut closed)=rows.enqueue("dkds-top-1",message);
        rows.forget("dkds-top-1");
        assert!(closed.try_recv().is_err()&&rows.waiting.is_empty()&&rows.applied.is_empty());
    }
    #[test]
    fn main_document_may_carry_an_owner_query_but_not_another_page_or_host() {
        let allowed=|text:&str|main_url(&text.parse().unwrap());
        assert!(allowed("http://tauri.localhost/src/index.html"));
        assert!(allowed("http://tauri.localhost/src/index.html?dkdsNativeOwner=1&dkdsMainHot=abc"));
        assert!(!allowed("http://tauri.localhost/src/plugin-window/index.html"));
        assert!(!allowed("http://tauri.localhost:8080/src/index.html"));
        assert!(!allowed("https://example.com/src/index.html"));
    }
}
