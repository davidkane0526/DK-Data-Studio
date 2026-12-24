//! Asks a person in the framework's own dialog style, outside the main page.
//! The question lives in a separate host-owned window. Plugin scripts run in
//! the main page, which has no permission to read or answer it.
use serde::{Deserialize, Serialize};
use std::{sync::Mutex, time::Duration};
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, webview::NewWindowResponse};
use tokio::sync::oneshot;

const PAGE: &str = "src/confirm-window/index.html";
const PREFIX: &str = "dkds-confirm-";
const WIDTH: f64 = 460.0;
const MIN_HEIGHT: f64 = 140.0;
const MAX_HEIGHT: f64 = 640.0;
const OPEN_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Clone, Serialize)]
pub struct Prompt {
    tone: &'static str,
    title: String,
    message: String,
    meta: Vec<(&'static str, String)>,
    accept: &'static str,
    cancel: Option<&'static str>,
}
impl Prompt {
    pub fn new(title: impl Into<String>, message: impl Into<String>, accept: &'static str) -> Self {
        Self { tone: "info", title: title.into(), message: message.into(), meta: Vec::new(), accept, cancel: Some("取消") }
    }
    pub fn warning(mut self) -> Self { self.tone = "warning"; self }
    /// A statement with nothing to decide.
    pub fn notice(mut self) -> Self { self.cancel = None; self }
    pub fn row(mut self, label: &'static str, value: impl Into<String>) -> Self {
        self.meta.push((label, value.into()));
        self
    }
}

struct Open { label: String, prompt: Prompt, ready: Option<oneshot::Sender<()>>, answer: Option<oneshot::Sender<bool>> }
#[derive(Default)]
struct Slot { serial: u64, open: Option<Open> }
#[derive(Default)]
pub struct Confirmations(Mutex<Slot>);
impl Confirmations {
    fn begin(&self, prompt: Prompt) -> Result<(String, oneshot::Receiver<()>, oneshot::Receiver<bool>), String> {
        let mut slot = self.0.lock().map_err(|_| "确认窗口不可用。")?;
        if slot.open.is_some() { return Err("另一个确认窗口已经打开。".into()); }
        slot.serial = slot.serial.checked_add(1).ok_or("确认窗口不可用。")?;
        let label = format!("{PREFIX}{}", slot.serial);
        let (ready, on_ready) = oneshot::channel();
        let (answer, on_answer) = oneshot::channel();
        slot.open = Some(Open { label: label.clone(), prompt, ready: Some(ready), answer: Some(answer) });
        Ok((label, on_ready, on_answer))
    }
    fn with<T>(&self, label: &str, run: impl FnOnce(&mut Open) -> T) -> Option<T> {
        self.0.lock().ok()?.open.as_mut().filter(|open| open.label == label).map(run)
    }
    fn answer(&self, label: &str, accepted: bool) {
        if let Some(Some(answer)) = self.with(label, |open| open.answer.take()) { let _ = answer.send(accepted); }
    }
    fn end(&self, label: &str) {
        if let Ok(mut slot) = self.0.lock() {
            if slot.open.as_ref().is_some_and(|open| open.label == label) { slot.open = None; }
        }
    }
}

/// Also runs when a caller gives up waiting, so a late click cannot approve.
struct Closing { app: AppHandle, label: String, parent: WebviewWindow }
impl Drop for Closing {
    fn drop(&mut self) {
        self.app.state::<Confirmations>().end(&self.label);
        // Enable the parent first, or Windows activates another application.
        let _ = self.parent.set_enabled(true);
        if let Some(child) = self.app.get_webview_window(&self.label) { let _ = child.destroy(); }
        let _ = self.parent.set_focus();
    }
}

fn own_page(url: &tauri::Url) -> bool {
    matches!((url.scheme(), url.host_str()), ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")))
        && url.port().is_none() && url.path() == format!("/{PAGE}") && url.query().is_none() && url.fragment().is_none()
}

pub async fn ask(parent: &WebviewWindow, prompt: Prompt) -> Result<bool, String> {
    let app = parent.app_handle().clone();
    let title = prompt.title.clone();
    let (label, ready, answer) = app.state::<Confirmations>().begin(prompt)?;
    let _closing = Closing { app: app.clone(), label: label.clone(), parent: parent.clone() };
    let failed = |_| "确认窗口未能打开。".to_owned();
    let (builder, revision) = crate::appearance_ipc::configure_child(&app,
        WebviewWindowBuilder::new(&app, label.clone(), WebviewUrl::App(PAGE.into())));
    let child = builder.title(title).inner_size(WIDTH, MAX_HEIGHT).decorations(false).resizable(false)
        .maximizable(false).minimizable(false).skip_taskbar(true).visible(false).disable_drag_drop_handler()
        .on_navigation(own_page).on_new_window(|_, _| NewWindowResponse::Deny)
        .parent(parent).map_err(failed)?.build().map_err(failed)?;
    crate::appearance_ipc::reconcile_child(&child, revision);
    let (closed_app, closed_label) = (app.clone(), label.clone());
    child.on_window_event(move |event| if matches!(event, WindowEvent::Destroyed) {
        closed_app.state::<Confirmations>().answer(&closed_label, false);
    });
    tokio::time::timeout(OPEN_TIMEOUT, ready).await.map_err(|_| "确认窗口未能打开。")?.map_err(|_| "确认窗口未能打开。")?;
    Ok(answer.await.unwrap_or(false))
}

fn height(requested: f64) -> f64 {
    if requested.is_finite() { requested.ceil().clamp(MIN_HEIGHT, MAX_HEIGHT) } else { MAX_HEIGHT }
}
fn show(window: &WebviewWindow, requested: f64) -> tauri::Result<()> {
    let height = height(requested);
    window.set_size(LogicalSize::new(WIDTH, height))?;
    if let Some(parent) = window.app_handle().get_webview_window("main") {
        let (origin, area, scale) = (parent.outer_position()?, parent.outer_size()?, parent.scale_factor()?);
        let offset = |outer: u32, inner: f64| ((f64::from(outer) - inner * scale) / 2.0).round() as i32;
        window.set_position(PhysicalPosition::new(origin.x + offset(area.width, WIDTH), origin.y + offset(area.height, height)))?;
        parent.set_enabled(false)?;
    }
    window.show()?;
    window.set_focus()
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
pub enum Request { View, Ready { height: f64 }, Answer { accepted: bool } }

#[tauri::command]
pub async fn confirm_dialog(window: WebviewWindow, request: Request) -> Result<Option<Prompt>, String> {
    let denied = || "Confirmation is limited to its own window.".to_owned();
    if !window.label().starts_with(PREFIX) || !window.url().is_ok_and(|url| own_page(&url)) { return Err(denied()); }
    let host = window.state::<Confirmations>();
    match request {
        Request::View => host.with(window.label(), |open| open.prompt.clone()).map(Some).ok_or_else(denied),
        Request::Ready { height } => {
            let ready = host.with(window.label(), |open| open.ready.take()).flatten().ok_or_else(denied)?;
            show(&window, height).map_err(|_| "确认窗口未能打开。")?;
            let _ = ready.send(());
            Ok(None)
        }
        Request::Answer { accepted } => { host.answer(window.label(), accepted); Ok(None) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn prompt() -> Prompt { Prompt::new("标题", "内容", "继续").warning().row("ID", "a.b") }
    #[test]
    fn one_question_at_a_time_and_only_its_window_answers_once() {
        let host = Confirmations::default();
        let (label, _ready, mut answer) = host.begin(prompt()).unwrap();
        assert!(host.begin(prompt()).is_err());
        host.answer("main", true);
        host.answer("dkds-confirm-99", true);
        assert!(answer.try_recv().is_err());
        host.answer(&label, false);
        host.answer(&label, true);
        assert_eq!(answer.try_recv(), Ok(false));
        host.end("dkds-confirm-99");
        assert!(host.begin(prompt()).is_err());
        host.end(&label);
        let (next, _, mut late) = host.begin(prompt()).unwrap();
        assert_ne!(next, label);
        host.answer(&label, true);
        assert!(late.try_recv().is_err(), "a late click on an old window must not approve the next question");
    }
    #[test]
    fn page_and_size_are_bounded() {
        let own = |text: &str| own_page(&text.parse().unwrap());
        assert!(own("http://tauri.localhost/src/confirm-window/index.html"));
        assert!(!own("http://tauri.localhost/src/index.html"));
        assert!(!own("https://example.com/src/confirm-window/index.html"));
        assert!(!own("http://tauri.localhost/src/confirm-window/index.html?x=1"));
        assert_eq!((height(1.0), height(200.2), height(9e9), height(f64::NAN)), (140.0, 201.0, 640.0, 640.0));
    }
    #[test]
    fn view_matches_the_shared_page() {
        let view = serde_json::to_value(prompt().notice()).unwrap();
        assert_eq!(view, serde_json::json!({"tone":"warning","title":"标题","message":"内容","meta":[["ID","a.b"]],"accept":"继续","cancel":null}));
        assert!(serde_json::from_value::<Request>(serde_json::json!({"op":"answer","accepted":true,"label":"x"})).is_err());
    }
}
