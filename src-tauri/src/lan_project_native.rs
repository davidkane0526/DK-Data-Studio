// Opt-in Windows native ownership. No server route or project data export.
use crate::lan_project_transport::{Document, Mount, ProjectTransport};
use serde::Deserialize;
use std::{
    cell::RefCell,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use webview2_com::{
    CoTaskMemPWSTR, ExecuteScriptCompletedHandler, Microsoft::Web::WebView2::Win32::ICoreWebView2,
    NavigationCompletedEventHandler, NavigationStartingEventHandler,
};
use windows::core::{BOOL, PWSTR};
const TARGET: &str = "http://tauri.localhost/src/index.html?dkdsNativeOwner=1";
const SCOPE_SCRIPT: &str = "window.__DKDSNativeProjectScope?.() ?? null";
type Shared = Arc<Mutex<NativeState>>;
thread_local! { static OBSERVER: RefCell<Option<Observer>> = const { RefCell::new(None) }; }

#[derive(Default)]
pub(crate) struct NativeProjectOwner(Shared, tokio::sync::Mutex<()>);
#[derive(Default)]
struct NativeState {
    owner: ProjectTransport,
    document: Option<Document>,
    scope: Option<(Scope, Mount)>,
}

#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Scope {
    project_id: String,
    tab_id: String,
    mount: u64,
}
struct Observer {
    core: ICoreWebView2,
    starting: i64,
    completed: i64,
}
impl Drop for Observer {
    fn drop(&mut self) {
        unsafe {
            let _ = self.core.remove_NavigationStarting(self.starting);
            let _ = self.core.remove_NavigationCompleted(self.completed);
        }
    }
}

pub(crate) fn selected() -> bool {
    std::env::args_os().any(|arg| arg == "--experimental-lan-current-project")
        && !cfg!(any(feature = "top-ci", feature = "dkts-shadow-ci"))
}

fn invalidate_event(state: &Shared) {
    if let Ok(mut s) = state.lock() {
        s.owner.native_metadata_failed();
        s.scope = None;
        s.document = None;
    }
}

pub(crate) fn start(app: &AppHandle) -> tauri::Result<()> {
    let window = app.get_webview_window("main").expect("main window");
    let state = app.state::<NativeProjectOwner>().inner().0.clone();
    window.with_webview(move |platform| {
        let result = (|| -> windows::core::Result<()> {
            let core = unsafe { platform.controller().CoreWebView2()? };
            let mut raw = PWSTR::null();
            unsafe {
                core.Source(&mut raw)?;
            }
            if !matches!(
                CoTaskMemPWSTR::from(raw).to_string().as_str(),
                "" | "about:blank"
            ) {
                return Err(windows::core::Error::from_hresult(windows::core::HRESULT(
                    0x80004005u32 as i32,
                )));
            }
            let starting_state = state.clone();
            let start = NavigationStartingEventHandler::create(Box::new(move |_, args| {
                // Invalidate before any COM getter: malformed/missing metadata
                // must never leave a previously attested document active.
                invalidate_event(&starting_state);
                let Some(args) = args else {
                    return Ok(());
                };
                let (mut id, mut raw) = (0, PWSTR::null());
                unsafe {
                    args.NavigationId(&mut id)?;
                    args.Uri(&mut raw)?;
                }
                let exact = CoTaskMemPWSTR::from(raw).to_string() == TARGET;
                if let Ok(mut s) = starting_state.lock() {
                    s.owner.started(id, exact);
                }
                Ok(())
            }));
            let completion_state = state.clone();
            let finish = NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else {
                    invalidate_event(&completion_state);
                    return Ok(());
                };
                let (mut id, mut success, mut raw) = (0, BOOL(0), PWSTR::null());
                let metadata = (|| -> windows::core::Result<()> {
                    unsafe {
                        args.NavigationId(&mut id)?;
                        args.IsSuccess(&mut success)?;
                        sender.Source(&mut raw)?;
                    }
                    Ok(())
                })();
                if let Err(error) = metadata {
                    invalidate_event(&completion_state);
                    return Err(error);
                }
                let exact = CoTaskMemPWSTR::from(raw).to_string() == TARGET;
                if let Ok(mut s) = completion_state.lock() {
                    if let Some(doc) = s.owner.completed(id, exact, success.as_bool()) {
                        s.document = Some(doc);
                        crate::startup_trace::mark("native-project-owner-document-attested");
                    }
                }
                Ok(())
            }));
            let (mut starting, mut completed) = (0, 0);
            unsafe {
                core.add_NavigationStarting(&start, &mut starting)?;
            }
            if let Err(e) = unsafe { core.add_NavigationCompleted(&finish, &mut completed) } {
                unsafe {
                    let _ = core.remove_NavigationStarting(starting);
                }
                return Err(e);
            }
            let observer = Observer {
                core: core.clone(),
                starting,
                completed,
            };
            OBSERVER.with(|slot| {
                slot.replace(Some(observer));
            });
            crate::startup_trace::mark("native-project-owner-observer-installed");
            let url = CoTaskMemPWSTR::from(TARGET);
            unsafe { core.Navigate(*url.as_ref().as_pcwstr()) }
        })();
        if result.is_err() {
            OBSERVER.with(|slot| drop(slot.take()));
            if let Ok(mut s) = state.lock() {
                s.owner.destroyed();
                s.scope = None;
                s.document = None;
            }
            eprintln!("Native current-project observer unavailable");
            // Recover the application UI without arming sharing.
            if let Ok(core) = unsafe { platform.controller().CoreWebView2() } {
                let url = CoTaskMemPWSTR::from(TARGET);
                unsafe {
                    let _ = core.Navigate(*url.as_ref().as_pcwstr());
                }
            }
        }
    })
}

pub(crate) fn retire(app: &AppHandle) {
    let state = app.state::<NativeProjectOwner>();
    if let Ok(mut s) = state.inner().0.lock() {
        s.owner.destroyed();
        s.scope = None;
        s.document = None;
    }
    OBSERVER.with(|slot| drop(slot.take()));
}
pub(crate) fn revoke(app: &AppHandle) {
    let state = app.state::<NativeProjectOwner>();
    if let Ok(mut s) = state.inner().0.lock() {
        s.owner.revoke();
    }
}

async fn observe(
    window: &WebviewWindow,
    state: &Shared,
) -> Result<(Document, Scope, Mount), String> {
    let initial = state
        .lock()
        .ok()
        .and_then(|s| s.document.clone())
        .ok_or("未观测到主窗口文档")?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let expected = initial.clone();
    let before = state.clone();
    window
        .with_webview(move |platform| {
            if !before
                .lock()
                .is_ok_and(|s| s.document.as_ref() == Some(&expected))
            {
                return;
            }
            let Ok(core) = (unsafe { platform.controller().CoreWebView2() }) else {
                return;
            };
            let mut raw = PWSTR::null();
            if unsafe { core.Source(&mut raw) }.is_err()
                || CoTaskMemPWSTR::from(raw).to_string() != TARGET
            {
                return;
            }
            let done = ExecuteScriptCompletedHandler::create(Box::new(move |status, json| {
                let _ = tx.send(if status.is_ok() && json.len() <= 4096 {
                    serde_json::from_str::<Scope>(&json).ok()
                } else {
                    None
                });
                Ok(())
            }));
            let cmd = CoTaskMemPWSTR::from(SCOPE_SCRIPT);
            unsafe {
                let _ = core.ExecuteScript(*cmd.as_ref().as_pcwstr(), &done);
            }
        })
        .map_err(|_| "无法检查当前项目")?;
    let scope = tokio::time::timeout(Duration::from_secs(4), rx)
        .await
        .ok()
        .and_then(Result::ok)
        .flatten()
        .ok_or("当前项目未就绪")?;
    let mut s = state.lock().map_err(|_| "无法检查当前项目")?;
    if s.document.as_ref() != Some(&initial) {
        return Err("主窗口文档已变更".into());
    }
    if let Some((current, mount)) = &s.scope {
        if current == &scope {
            return Ok((initial, scope, mount.clone()));
        }
    }
    let Some(mount) =
        s.owner
            .observe_mount(&initial, &scope.project_id, &scope.tab_id, scope.mount)
    else {
        s.owner.revoke();
        s.scope = None;
        return Err("当前项目已变更".into());
    };
    s.scope = Some((scope.clone(), mount.clone()));
    Ok((initial, scope, mount))
}

// Native parented dialog; no user-supplied scope, challenge, or grant. This
// exercises consent only and immediately discards any resulting approval.
// Do not retain grants or add a route until exact live Core scope is reobserved
// at every dispatch, completion, and release of bytes to the paired transport.
pub(crate) async fn prepare(
    app: &AppHandle,
    window: &WebviewWindow,
    pairing_current: impl Fn() -> bool + Send,
) -> Result<(), String> {
    if !selected() {
        return Err("当前项目共享未启用".into());
    }
    let host = app.state::<NativeProjectOwner>();
    let _modal = host
        .inner()
        .1
        .try_lock()
        .map_err(|_| "已有当前项目授权窗口")?;
    let state = host.inner().0.clone();
    let (doc, scope, mount) = observe(window, &state).await?;
    let ticket = {
        let mut s = state.lock().map_err(|_| "无法准备共享")?;
        if !pairing_current() {
            return Err("局域网配对已变更".into());
        }
        s.owner
            .begin_consent(&mount, Instant::now())
            .ok_or("无法准备共享")?
    };
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .message(
            "是否试用当前项目的共享确认流程？这只验证确认流程，不会分享项目数据，也不会保存授权。",
        )
        .title("试用共享确认")
        .parent(window)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |accepted| {
            let _ = tx.send(accepted);
        });
    let allowed = rx.await.unwrap_or(false);
    let same = allowed
        && observe(window, &state)
            .await
            .is_ok_and(|(d, s, _)| d == doc && s == scope);
    let result = {
        let mut s = state.lock().map_err(|_| "无法准备共享")?;
        let accepted = s
            .owner
            .finish_consent(&mount, &ticket, same && pairing_current(), Instant::now())
            .is_some();
        s.owner.revoke();
        accepted
    };
    if allowed && !result {
        return Err("当前项目或配对已变更，未完成确认".into());
    }
    Ok(())
}
