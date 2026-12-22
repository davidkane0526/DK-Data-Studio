use crate::{
    activity_session::{CloseAction, FinalSnapshot, OpenRequest, Session, LABEL_PREFIX, PAGE},
    local_main,
    window_catalog::WindowCatalog,
};
use serde_json::{json, Value};
use std::{collections::BTreeMap,sync::{Mutex, MutexGuard, atomic::{AtomicBool, Ordering}}, time::Instant};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window};
use tauri::webview::NewWindowResponse;

#[derive(Default)]
pub struct ActivityWindows(Mutex<BTreeMap<String, Session>>);

// Keep WebView2 processes and pending snapshots bounded in this preview.
const MAX_WINDOWS: usize = 8;

impl ActivityWindows {
    #[cfg(all(windows, target_arch="x86_64", feature="preview-updater"))]
    pub fn with_update_idle<T>(&self, f: impl FnOnce()->Result<T,String>) -> Result<T,String> {
        let _guard = self.0.try_lock().map_err(|_|"独立窗口正在处理任务。".to_owned())?;
        if !_guard.is_empty() { return Err("请先关闭独立窗口。".into()); }
        f()
    }

    fn lock(&self) -> Result<MutexGuard<'_, BTreeMap<String, Session>>, String> {
        self.0.lock().map_err(|_| "Dedicated window state is unavailable".into())
    }

    pub fn script(&self,label:&str,path:&str)->Option<String>{
        let sessions=self.lock().ok()?;
        sessions.get(label)?.script(path)
    }

    pub fn busy(&self) -> bool {
        self.lock().map(|guard| !guard.is_empty()).unwrap_or(true)
    }

    pub fn forget(&self, label: &str) {
        if let Ok(mut slot) = self.lock() {
            slot.remove(label);
        }
    }
}

fn token() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn local_child_url(url: &tauri::Url) -> bool {
    matches!((url.scheme(), url.host_str()), ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")))
        && url.path().strip_prefix('/') == Some(PAGE)
        && url.query().is_none()
}

fn local_child(window: &WebviewWindow) -> Result<(), String> {
    if !window.label().starts_with(LABEL_PREFIX)
        || !window.url().ok().as_ref().is_some_and(local_child_url)
    {
        return Err("Invalid local dedicated window".into());
    }
    Ok(())
}

pub fn validate_tcp_child(window:&WebviewWindow)->Result<(),String>{
    validate_owned_child(window)
}

pub fn validate_owned_child(window:&WebviewWindow)->Result<(),String>{
    local_child(window)?;
    let windows=window.state::<ActivityWindows>();
    let mut slot=windows.lock()?;
    child_session(window.label(),&mut slot).map(|_|())
}

fn child_session<'a>(label: &str, slot: &'a mut BTreeMap<String, Session>) -> Result<&'a mut Session, String> {
    slot.get_mut(label)
        .ok_or_else(|| "Unknown or stale native dedicated window".into())
}

#[cfg(feature="top-ci")]
pub fn fixture_device_owner(window:&WebviewWindow)->Result<String,String>{
    local_child(window)?;
    let windows=window.state::<ActivityWindows>();
    let mut slot=windows.lock()?;
    child_session(window.label(),&mut slot)?.fixture_device_owner().map(str::to_owned)
        .ok_or_else(||"not the active simulator workspace".into())
}

#[tauri::command]
pub async fn activity_window_open(
    app: AppHandle, window: WebviewWindow, request: OpenRequest,
    catalog: State<'_, WindowCatalog>, windows: State<'_, ActivityWindows>,
    installed: State<'_, crate::plugin_install::InstalledPlugins>,
) -> Result<Value, String> {
    local_main(&window)?;
    if !cfg!(feature = "experimental-top") {
        return Err("Native TOP windows are not enabled in this build".into());
    }
    let (label,spec) = {
        let mut slot = windows.lock()?;
        if let Some(session) = slot.values().find(|session| session.corresponds_to(&request)) {
            if !session.can_reopen() {
                return Err("该独立窗口正在关闭或启动失败，请先关闭后再打开。".into());
            }
            let label = session.label.clone();
            drop(slot);
            if let Some(child) = app.get_webview_window(&label) {
                if child.is_visible().unwrap_or(false) {
                    let _ = child.unminimize();
                    let _ = child.set_focus();
                }
            }
            return Ok(json!({"label":label,"reused":true}));
        }
        if slot.len() >= MAX_WINDOWS {
            return Err(format!("最多可同时打开 {MAX_WINDOWS} 个独立窗口，请先关闭一个。"));
        }
        let label = format!("{LABEL_PREFIX}{}", token()?);
        if slot.contains_key(&label) {
            return Err("无法分配独立窗口标识，请重试。".into());
        }
        let (spec, external)=if let Some(builtin)=catalog.spec(request.activity_id()){
            // The native grant uses the same in-process verified revision as
            // main. An incompatible signed contract never falls back to old code.
            let official=if builtin["pluginId"]=="com.dkts.keithley-4200"{
                let grant=format!("{}{}",token()?,&token()?[..16]);
                crate::official_dkts_plugin::activity(&app,builtin,grant)?
            }else{None};
            if let Some(official)=official{(official.spec.clone(),Some(official))}
            else{(builtin.clone(),None)}
        } else {
            let grant=format!("{}{}",token()?,&token()?[..16]);
            let scope=installed.external_activity(request.activity_id(),grant)
                .ok_or("Activity has no supported, unambiguous installed TOP window")?;
            (scope.spec.clone(),Some(scope))
        };
        let mut session=Session::new(label.clone(),request,spec.clone())?;
        session.attach_external(external);
        slot.insert(label.clone(), session);
        (label,spec)
    };
    let dimension = |key: &str| spec[key].as_u64().unwrap_or(0) as f64;
    let first_navigation = AtomicBool::new(true);
    let (builder,theme_revision)=crate::appearance_ipc::configure_child(&app,
        WebviewWindowBuilder::new(&app, label.clone(), WebviewUrl::App(PAGE.into())));
    let result = builder
        .title(format!("DK Data Studio · {}", spec["title"].as_str().unwrap_or("插件")))
        .inner_size(dimension("width"), dimension("height"))
        .min_inner_size(dimension("minWidth"), dimension("minHeight"))
        .visible(true)
        .decorations(false)
        .center()
        .disable_drag_drop_handler()
        .on_navigation(move |url| local_child_url(url) && first_navigation.swap(false, Ordering::AcqRel))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build();
    match result {
        Ok(child) => crate::appearance_ipc::reconcile_child(&child,theme_revision),
        Err(error) => {
            windows.forget(&label);
            return Err(error.to_string());
        }
    }
    Ok(json!({"label":label,"reused":false}))
}

#[tauri::command]
pub async fn activity_window_bootstrap(window: WebviewWindow, windows: State<'_, ActivityWindows>) -> Result<Value, String> {
    local_child(&window)?;
    let mut slot = windows.lock()?;
    child_session(window.label(), &mut slot)?.bootstrap().map(Value::clone)
}

#[tauri::command]
pub async fn activity_window_ready(window: WebviewWindow, windows: State<'_, ActivityWindows>) -> Result<bool, String> {
    local_child(&window)?;
    let mut slot = windows.lock()?;
    let session=child_session(window.label(), &mut slot)?;
    if !session.start_result(true) {
        return Err("Repeated dedicated window ready signal".into());
    }
    Ok(session.observation_identity().is_some())
}

#[tauri::command]
pub async fn activity_window_failed(window: WebviewWindow, windows: State<'_, ActivityWindows>) -> Result<(), String> {
    local_child(&window)?;
    let mut slot = windows.lock()?;
    child_session(window.label(), &mut slot)?.start_result(false);
    Ok(())
}

#[tauri::command]
pub async fn activity_window_control(window: WebviewWindow, windows: State<'_, ActivityWindows>, action: String) -> Result<Value, String> {
    local_child(&window)?;
    {
        let mut slot = windows.lock()?;
        child_session(window.label(), &mut slot)?;
    }
    match action.as_str() {
        "state" => Ok(()),
        "minimize" => window.minimize(),
        "maximize" => {
            if window.is_maximized().map_err(|e| e.to_string())? { window.unmaximize() } else { window.maximize() }
        }
        "drag" => window.start_dragging(),
        "cancel-close" => {
            let mut slot = windows.lock()?;
            child_session(window.label(), &mut slot)?.cancel_capture();
            return Ok(json!({"cancelled":true}));
        }
        "close" => {
            start_close(window, &windows);
            return Ok(json!({"closing":true}));
        }
        _ => return Err("Unrecognized dedicated window action".into()),
    }.map_err(|err| err.to_string())?;
    Ok(json!({"maximized":window.is_maximized().map_err(|err| err.to_string())?}))
}

fn start_close(window: WebviewWindow, windows: &ActivityWindows) {
    let action = (|| {
        let mut slot = windows.lock()?;
        Ok::<_, String>(child_session(window.label(), &mut slot)?.close(Instant::now()))
    })();
    match action {
        Ok(CloseAction::DestroyLoading) => { let _ = window.destroy(); }
        Ok(CloseAction::Capture) if local_child(&window).is_ok() => {
            let _ = window.eval("void window.DKDSTauriActivityHost?.requestClose?.()");
        }
        _ => {}
    }
}

pub fn on_native_close(window: &Window) {
    let app=window.app_handle().clone();
    let label=window.label().to_owned();
    tauri::async_runtime::spawn(async move {
        if let Some(child)=app.get_webview_window(&label) {
            let windows=app.state::<ActivityWindows>();
            start_close(child,&windows);
        }
    });
}

#[tauri::command]
pub async fn activity_window_submit_snapshot(window: WebviewWindow, windows: State<'_, ActivityWindows>, snapshot: FinalSnapshot) -> Result<(), String> {
    local_child(&window)?;
    let mut slot = windows.lock()?;
    child_session(window.label(), &mut slot)?.submit(token()?, snapshot)
}

#[tauri::command]
pub async fn activity_window_take_snapshot(window: WebviewWindow, windows: State<'_, ActivityWindows>, label: String) -> Result<Value, String> {
    local_main(&window)?;
    let slot = windows.lock()?;
    Ok(slot.get(&label).map(Session::take).unwrap_or_else(|| json!({"state":"closed"})))
}

#[tauri::command]
pub async fn activity_window_push_owner_artifact(
    window: WebviewWindow, windows: State<'_, ActivityWindows>, label: String, sequence: u64, artifact: Value,
) -> Result<(), String> {
    local_main(&window)?;
    let mut slot = windows.lock()?;
    child_session(&label, &mut slot)?.push_owner_artifact(sequence, artifact)
}

#[tauri::command]
pub async fn activity_window_pull_owner_artifact(
    window: WebviewWindow, windows: State<'_, ActivityWindows>, applied: u64,
) -> Result<Value, String> {
    local_child(&window)?;
    let mut slot = windows.lock()?;
    child_session(window.label(), &mut slot)?.pull_owner_artifact(applied)
}

#[tauri::command]
pub async fn activity_window_ack_snapshot(
    app: AppHandle, window: WebviewWindow, windows: State<'_, ActivityWindows>,
    label: String, token: String, applied: bool,
) -> Result<(), String> {
    local_main(&window)?;
    let child = app.get_webview_window(&label).ok_or("TOP window no longer exists")?;
    local_child(&child)?;
    let destroy = {
        let mut slot = windows.lock()?;
        child_session(child.label(), &mut slot)?.ack(&token, applied)?
    };
    if destroy {
        child.destroy().map_err(|err| err.to_string())?;
    } else {
        child.eval("void window.DKDSTauriActivityHost?.rejectClose?.()").map_err(|err| err.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn child_cannot_navigate_to_a_main_or_external_document() {
        for good in ["tauri://localhost/src/plugin-window/index.html", "http://tauri.localhost/src/plugin-window/index.html"] {
            assert!(local_child_url(&good.parse().unwrap()));
        }
        for bad in ["http://tauri.localhost/src/index.html", "https://example.org/src/plugin-window/index.html",
            "https://tauri.localhost.example.org/src/plugin-window/index.html", "https://tauri.localhost/src/plugin-window/index.html?state=x"] {
            assert!(!local_child_url(&bad.parse().unwrap()));
        }
    }
}

// Focus is selected by the native host, never a renderer-provided HWND or label.
use crate::activity_observation::{Args as ObservationArgs, Broker as ObservationBroker, Ticket as ObservationTicket, DEADLINE as OBSERVATION_DEADLINE};

#[cfg(windows)]
fn focused_observation_window(app: &AppHandle) -> Option<WebviewWindow> {
    let foreground=crate::activity_focus::foreground()?;
    let exact=foreground.unique(app.webview_windows().into_values().filter_map(|w| {
        let handle=w.hwnd().ok()?.0 as usize;
        Some((handle,w))
    }))?;
    // Dispatching Tauri getters can yield. Reject a changed foreground rather
    // than falling back to a different app window or the previously focused one.
    (crate::activity_focus::foreground()==Some(foreground)).then_some(exact)
}
#[cfg(not(windows))]
fn focused_observation_window(app: &AppHandle) -> Option<WebviewWindow> {
    let mut focused = None;
    for (_, window) in app.webview_windows() {
        if !window.is_focused().ok()? { continue; }
        if focused.is_some() || !window.is_visible().ok()? || window.is_minimized().ok()? { return None; }
        focused = Some(window);
    }
    focused
}
fn remains_focused_observation_window(expected: &WebviewWindow) -> bool {
    let Some(current)=focused_observation_window(expected.app_handle()) else { return false; };
    if current.label()!=expected.label(){return false;}
    #[cfg(windows)]
    {
        let (Ok(a),Ok(b))=(current.hwnd(),expected.hwnd()) else {return false;};
        return a==b && crate::activity_focus::foreground().is_some_and(|f|f.is_exact(a.0 as usize));
    }
    #[cfg(not(windows))]
    true
}

#[cfg(all(windows, feature = "top-ci"))]
pub(crate) fn focus_fixture_window(app: &AppHandle, role: &str) -> Option<WebviewWindow> {
    if role=="main" {
        let window=app.get_webview_window("main")?;
        local_main(&window).ok()?;
        return Some(window);
    }
    if !matches!(role,"data-center"|"pulse-sampler-tool"){return None;}
    let windows=app.state::<ActivityWindows>();
    let slot=windows.lock().ok()?;
    let mut ready=slot.values().filter(|s|
        s.observation_identity().is_some_and(|(_,_,activity)|activity==role));
    let found=ready.next()?.label.clone();
    if ready.next().is_some(){return None;}
    drop(slot);
    let window=app.get_webview_window(&found)?;
    observation_child(&window).then_some(window)
}
fn observation_child(window: &WebviewWindow) -> bool {
    local_child(window).is_ok() && window.url().ok().is_some_and(|url| {
        url.fragment().is_none() && url.port().is_none() && url.username().is_empty() && url.password().is_none()
    })
}
#[derive(PartialEq, Eq)]
enum ObservationMain {
    Standard,
    #[cfg(windows)]
    Lan(crate::lan_project_native::ObservationOwner),
}
async fn observation_main(window: &WebviewWindow, project: &str, tab: &str) -> Option<ObservationMain> {
    local_main(window).ok()?;
    let url = window.url().ok()?;
    if url.fragment().is_some() || url.port().is_some() || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    if url.query().is_none() { return Some(ObservationMain::Standard); }
    #[cfg(windows)]
    if url.as_str() == crate::lan_project_native::TARGET {
        return crate::lan_project_native::observation_owner(window, project, tab).await.map(ObservationMain::Lan);
    }
    #[cfg(not(windows))]
    let _ = (project, tab);
    None
}
fn unavailable(reason: &str) -> Value {
    json!({"state":"unavailable","reason":reason})
}

#[tauri::command]
pub async fn activity_controls_inspect(
    app: AppHandle, window: WebviewWindow, windows: State<'_, ActivityWindows>, broker: State<'_, ObservationBroker>,
    project_id: String, tab_id: String, args: ObservationArgs,
) -> Result<Value, String> {
    if project_id.is_empty() || project_id.len()>128 || tab_id.is_empty() || tab_id.len()>128
        || project_id.chars().chain(tab_id.chars()).any(char::is_control) { return Ok(unavailable("no-current-project")); }
    let Some(epoch) = broker.epoch() else { return Ok(unavailable("observer-unavailable")); };
    let Some(owner) = observation_main(&window, &project_id, &tab_id).await else {
        return Ok(unavailable("no-verified-observation-owner"));
    };
    if broker.epoch()!=Some(epoch) { return Ok(unavailable("focus-or-window-changed")); }

    let Some(target) = focused_observation_window(&app) else { return Ok(unavailable("no-focused-owned-window")); };
    if target.label()==window.label() {
        if !remains_focused_observation_window(&window) || broker.epoch()!=Some(epoch) {
            return Ok(unavailable("focus-or-window-changed"));
        }
        return Ok(json!({"state":"use-current"}));
    }
    let label = target.label().to_owned();
    if !observation_child(&target) { return Ok(unavailable("focused-window-not-owned")); }
    {
        let slot=windows.lock()?;
        let Some((tab,project,activity))=slot.get(&label).and_then(Session::observation_identity) else {
            return Ok(unavailable("focused-window-not-bundled-or-project-changed"));
        };
        if tab!=tab_id || project!=project_id { return Ok(unavailable("focused-window-not-bundled-or-project-changed")); }
        if args.semantic.as_deref().is_some_and(|s| !s.is_empty() && crate::activity_observation_registry::lookup(activity,s).is_none()) {
            return Ok(unavailable("unknown-static-semantic-filter"));
        }
    }
    if !remains_focused_observation_window(&target) || broker.epoch()!=Some(epoch) {
        return Ok(unavailable("focus-or-window-changed"));
    }
    let id=token()?;
    let ticket=ObservationTicket{id:id.clone(),args:args.bounded()};
    let Some(receive)=broker.begin(epoch,label.clone(),ticket,Instant::now()) else { return Ok(unavailable("focus-changed-or-observer-busy")); };
    let answer=tokio::time::timeout(OBSERVATION_DEADLINE,receive).await;
    broker.cancel(&id);
    let Ok(Ok(Some(snapshot)))=answer else { return Ok(unavailable("no-verified-response")); };
    if broker.epoch()!=Some(epoch) ||
        observation_main(&window, &project_id, &tab_id).await.as_ref()!=Some(&owner) ||
        !observation_child(&target) || !remains_focused_observation_window(&target) {
        return Ok(unavailable("focus-or-window-changed"));
    }
    {
        let slot=windows.lock()?;
        if !slot.get(&label).and_then(Session::observation_identity)
            .is_some_and(|(tab,project,_)| tab==tab_id && project==project_id) { return Ok(unavailable("project-changed")); }
    }
    if !remains_focused_observation_window(&target) || broker.epoch()!=Some(epoch) {
        return Ok(unavailable("focus-or-window-changed"));
    }
    Ok(json!({"state":"observed","snapshot":snapshot}))
}

#[tauri::command]
pub async fn activity_controls_take(
    window: WebviewWindow, windows: State<'_, ActivityWindows>, broker: State<'_, ObservationBroker>,
) -> Result<Option<Value>,String> {
    if !observation_child(&window) || !remains_focused_observation_window(&window) {
        return Ok(None);
    }
    let registry = {
        let slot=windows.lock()?;
        let Some((_,_,activity))=slot.get(window.label()).and_then(Session::observation_identity) else { return Ok(None); };
        crate::activity_observation_registry::entries(activity).collect::<Vec<_>>()
    };
    if !remains_focused_observation_window(&window) { return Ok(None); }
    Ok(broker.take(window.label(),Instant::now()).map(|ticket| {
        json!({"id":ticket.id,"args":ticket.args,"registry":registry})
    }))
}

#[tauri::command]
pub async fn activity_controls_reply(
    window: WebviewWindow, windows: State<'_, ActivityWindows>, broker: State<'_, ObservationBroker>,
    ticket: String, snapshot: Value,
) -> Result<bool,String> {
    if ticket.len()!=32 || !ticket.bytes().all(|b| b.is_ascii_hexdigit()) ||
        !observation_child(&window) || !remains_focused_observation_window(&window) { return Ok(false); }
    let activity = {
        let slot=windows.lock()?;
        let Some((_,_,activity))=slot.get(window.label()).and_then(Session::observation_identity) else { return Ok(false); };
        activity.to_owned()
    };
    if !remains_focused_observation_window(&window) { return Ok(false); }
    Ok(broker.reply(window.label(),&ticket,&activity,snapshot,Instant::now()))
}
