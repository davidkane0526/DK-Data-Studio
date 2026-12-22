// Hosted top-ci observer only. No IPC, grant, data, or LAN route.
use std::{
    cell::RefCell,
    sync::{mpsc, Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use webview2_com::{
    CoTaskMemPWSTR, ExecuteScriptCompletedHandler, Microsoft::Web::WebView2::Win32::ICoreWebView2,
    NavigationCompletedEventHandler, NavigationStartingEventHandler,
};
use windows::core::{BOOL, PWSTR};

const TARGET: &str = "http://tauri.localhost/src/index.html";
#[derive(Clone, Copy, Debug, Default)]
struct Frame {
    active: Option<u64>,
    trusted: Option<u64>,
    last_start: Option<(u64, bool)>,
    last_end: Option<(u64, bool, bool)>,
}
fn wait(frame: &Arc<Mutex<Frame>>, label: &str, mut ready: impl FnMut(&Frame) -> bool) {
    let until = Instant::now() + Duration::from_secs(12);
    loop {
        let observed = *frame.lock().unwrap();
        if ready(&observed) {
            return;
        }
        assert!(Instant::now() < until, "{label} timeout: {observed:?}");
        std::thread::sleep(Duration::from_millis(10));
    }
}
thread_local! { static OBSERVER: RefCell<Option<Observer>> = const { RefCell::new(None) }; }
struct Observer {
    core: ICoreWebView2,
    frame: Arc<Mutex<Frame>>,
    start: Option<i64>,
    end: Option<i64>,
}
impl Observer {
    fn detach(&mut self) -> bool {
        let end = self.end.take().is_none_or(|token| unsafe {
            self.core.remove_NavigationCompleted(token).is_ok()
        });
        let start = self.start.take().is_none_or(|token| unsafe {
            self.core.remove_NavigationStarting(token).is_ok()
        });
        *self.frame.lock().unwrap_or_else(|err| err.into_inner()) = Frame::default();
        end && start
    }
}
impl Drop for Observer {
    fn drop(&mut self) {
        let _ = self.detach();
    }
}
fn register(core: ICoreWebView2, frame: Arc<Mutex<Frame>>) -> windows::core::Result<Observer> {
    let next = Arc::clone(&frame);
    let starting = NavigationStartingEventHandler::create(Box::new(move |_, args| {
        let mut id = 0;
        let mut raw = PWSTR::null();
        let mut state = next.lock().unwrap();
        *state = Frame::default();
        if let Some(args) = args {
            unsafe {
                args.NavigationId(&mut id)?;
                args.Uri(&mut raw)?;
            }
            let exact = CoTaskMemPWSTR::from(raw).to_string() == TARGET;
            state.last_start = Some((id, exact));
            if exact {
                state.active = Some(id);
            }
        }
        Ok(())
    }));
    let next = Arc::clone(&frame);
    let completed = NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
        if let (Some(sender), Some(args)) = (sender, args) {
            let mut id = 0;
            let mut success = BOOL(0);
            let mut raw = PWSTR::null();
            unsafe {
                args.NavigationId(&mut id)?;
                args.IsSuccess(&mut success)?;
                sender.Source(&mut raw)?;
            }
            let mut state = next.lock().unwrap();
            let exact = CoTaskMemPWSTR::from(raw).to_string() == TARGET;
            state.last_end = Some((id, success.as_bool(), exact));
            if state.active == Some(id) && success.as_bool() && exact {
                state.trusted = Some(id);
            }
        }
        Ok(())
    }));
    let (mut start, mut end) = (0, 0);
    unsafe {
        core.add_NavigationStarting(&starting, &mut start)?;
    }
    if let Err(err) = unsafe { core.add_NavigationCompleted(&completed, &mut end) } {
        unsafe {
            let _ = core.remove_NavigationStarting(start);
        }
        return Err(err);
    }
    Ok(Observer {
        core,
        frame,
        start: Some(start),
        end: Some(end),
    })
}
fn on_sta(window: &WebviewWindow, run: impl FnOnce(ICoreWebView2) + Send + 'static) {
    window
        .with_webview(move |platform| {
            // Return to the real Tauri event loop after submitting each operation.
            run(unsafe { platform.controller().CoreWebView2().unwrap() });
        })
        .expect("dispatch native proof step");
}
fn query(
    window: &WebviewWindow,
    frame: &Arc<Mutex<Frame>>,
    id: u64,
    script: &'static str,
) -> serde_json::Value {
    assert_eq!(frame.lock().unwrap().trusted, Some(id));
    let (tx, rx) = mpsc::channel();
    let scope = Arc::clone(frame);
    on_sta(window, move |core| {
        if scope.lock().unwrap().trusted != Some(id) {
            let _ = tx.send(None);
            return;
        }
        let handler = ExecuteScriptCompletedHandler::create(Box::new(move |error, json| {
            let current = scope.lock().unwrap().trusted == Some(id);
            let _ = tx.send((error.is_ok() && current).then_some(json));
            Ok(())
        }));
        let source = CoTaskMemPWSTR::from(script);
        unsafe {
            core.ExecuteScript(*source.as_ref().as_pcwstr(), &handler)
                .unwrap();
        }
    });
    let json = rx
        .recv_timeout(Duration::from_secs(4))
        .expect("native scope reply timeout")
        .expect("stale/failed native scope reply");
    assert_eq!(frame.lock().unwrap().trusted, Some(id));
    serde_json::from_str(&json).expect("parse scope-only result")
}
fn one_mount(window: &WebviewWindow, frame: &Arc<Mutex<Frame>>, id: u64) -> serde_json::Value {
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        let value = query(
            window,
            frame,
            id,
            "window.__dkdsCoreMountWitness?.current() ?? null",
        );
        if value.is_object() {
            return value;
        }
        assert!(
            Instant::now() < deadline,
            "Core first mount not observed after native completion"
        );
        std::thread::sleep(Duration::from_millis(25));
    }
}
// Closed set of UI observations. No UI event, update check, install or caller JS.
const UPDATER_DOM: &str = r#"(() => {
    if (location.href !== 'http://tauri.localhost/src/index.html' || window.top !== window)
        return null;
    const read = id => {
        const all = document.querySelectorAll('#' + id);
        if (all.length !== 1) return null;
        const node = all[0];
        const style = getComputedStyle(node), r = node.getBoundingClientRect();
        const candidate = node.textContent.trim().slice(0, 32);
        const label = /^(v[0-9.]+|软件更新|Software Update|检查|Check|下载并安装|Download and Install)$/.test(candidate)
            ? candidate : null;
        return {visible:r.width>0 && r.height>0 && style.visibility!=='hidden' && style.display!=='none',
            enabled:node instanceof HTMLButtonElement ? !node.disabled : null,label};
    };
    const host = window.DKDSTauriPreviewUpdateHost;
    const status = window.__dkdsUpdaterStatusWitness;
    if (!status) return null;
    return {bridge:['status','check','download','install'].every(k=>typeof host?.[k]==='function'),status,
        badge:read('appVersionBtn'),menu:read('updateBtn'),dock:read('updatePanel'),
        check:read('onlineUpdateCheckBtn'),install:read('onlineUpdateInstallBtn')};
})()"#;
fn verify_updater_dom(
    window: &WebviewWindow,
    frame: &Arc<Mutex<Frame>>,
    id: u64,
    expected_native_version: &str,
) {
    let deadline = Instant::now() + Duration::from_secs(8);
    let value = loop {
        let v = query(window, frame, id, UPDATER_DOM);
        if v.is_object() {
            break v;
        }
        assert!(Instant::now() < deadline, "Updater DOM/status witness not available");
        std::thread::sleep(Duration::from_millis(50));
    };
    assert_eq!(value["bridge"], true);
    assert_eq!(value["status"]["state"], "unsupported");
    assert_eq!(value["status"]["version"], expected_native_version);
    assert_eq!(value["status"]["enabled"], false);
    assert_eq!(value["badge"]["visible"], true);
    assert_eq!(value["badge"]["enabled"], false);
    assert!(value["badge"]["label"].as_str().is_some_and(|label| label.starts_with('v')));
    for key in ["menu", "dock", "check", "install"] {
        assert_eq!(value[key]["visible"], false, "visible updater control in unsigned fixture");
    }
    println!("PASS native updater DOM witness (unsupported fixture, no updates): {value}");
}
pub(crate) fn selected() -> bool {
    std::env::var("GITHUB_ACTIONS").as_deref() == Ok("true")
        && std::env::var("RUNNER_ENVIRONMENT").as_deref() == Ok("github-hosted")
        && std::env::var("DKDS_TOP_QA_PHASE").as_deref() == Ok("native-main-mount-proof")
        && std::env::args().any(|arg| arg == "--native-main-mount-proof")
}
pub(crate) fn start(app: &AppHandle) -> tauri::Result<()> {
    assert_eq!(
        app.config().identifier,
        "com.dk.datastudio.mainmountfixture"
    );
    let profile = std::fs::canonicalize(
        std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").expect("isolated WebView2 profile"),
    )
    .expect("precreated WebView2 profile");
    let window = app
        .get_webview_window("main")
        .expect("bundled fixture main");
    let mut rows = app
        .config()
        .app
        .windows
        .iter()
        .filter(|row| row.label == "main");
    let main = rows.next().expect("configured fixture main");
    let (kind, inert) = match &main.url {
        // Pinned Tauri JSON deserializer classifies every non-HTTP(S)
        // parsed URL as CustomProtocol, including literal about:blank.
        tauri::WebviewUrl::CustomProtocol(url) => {
            ("custom-protocol", url.as_str() == "about:blank")
        }
        tauri::WebviewUrl::External(_) => ("external", false),
        tauri::WebviewUrl::App(_) => ("app", false),
        _ => ("other", false),
    };
    let unique = rows.next().is_none();
    println!("Fixture main config: label=main unique={unique} visible={} urlKind={kind} exactInertUrl={inert}",main.visible);
    assert!(
        unique && !main.visible && inert,
        "expected one hidden main configured with literal about:blank"
    );
    let frame = Arc::new(Mutex::new(Frame::default()));
    let native_frame = Arc::clone(&frame);
    window.with_webview(move |platform| {
        use windows::Win32::System::Com::{
            CoGetApartmentType, APTTYPE, APTTYPEQUALIFIER, APTTYPE_MAINSTA, APTTYPE_STA,
        };
        let (mut apartment, mut qualifier) = (APTTYPE::default(), APTTYPEQUALIFIER::default());
        unsafe {
            CoGetApartmentType(&mut apartment, &mut qualifier).unwrap();
        }
        assert!(
            matches!(apartment, APTTYPE_STA | APTTYPE_MAINSTA),
            "native mount must occur on STA"
        );
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment7;
        use windows::core::Interface;
        let environment = platform
            .environment()
            .cast::<ICoreWebView2Environment7>()
            .unwrap();
        let mut actual = PWSTR::null();
        unsafe {
            environment.UserDataFolder(&mut actual).unwrap();
        }
        assert_eq!(
            std::fs::canonicalize(CoTaskMemPWSTR::from(actual).to_string()).unwrap(),
            profile,
            "native View2 profile must equal the isolated precreated directory"
        );
        let core = unsafe { platform.controller().CoreWebView2().unwrap() };
        let mut prior = PWSTR::null();
        unsafe {
            core.Source(&mut prior).unwrap();
        }
        assert!(
            matches!(
                CoTaskMemPWSTR::from(prior).to_string().as_str(),
                "" | "about:blank"
            ),
            "non-inert view before observer"
        );

        let observer =
            register(core, Arc::clone(&native_frame)).expect("register both native handlers");
        let url = CoTaskMemPWSTR::from(TARGET);
        let core = observer.core.clone();
        OBSERVER.with(|slot| assert!(slot.replace(Some(observer)).is_none()));
        unsafe {
            core.Navigate(*url.as_ref().as_pcwstr()).unwrap();
        }
        println!("Fixture STA observer mounted; submitted first native Navigate");
    })?;
    let exit = app.clone();
    std::thread::spawn(move || {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            wait(&frame, "native initial completion", |f| f.trusted.is_some());
            let first = frame.lock().unwrap().trusted.unwrap();
            println!("Fixture native first completion id={first}");
            let first_mount = one_mount(&window, &frame, first);
            if std::env::var("DKDS_NATIVE_MOUNT_CLOSE_TRIAL").as_deref() == Ok("1") {
                const CLOSE_DOM: &str = r#"(() => {
                  if(location.href!=='http://tauri.localhost/src/index.html'||window.top!==window)return null;
                  const d=window.__dkdsCloseTrail;
                  if(!d)return null;
                  const pick=(v,options)=>options.includes(v)?v:'unexpected';
                  const visibleUnsavedPrompt=Array.from(document.querySelectorAll('.dkds-dialog[aria-modal=true]'))
                    .slice(0,8).some(e=>e.getBoundingClientRect().width>0&&e.textContent.includes('退出 DK Data Studio？'));
                  return {bridge:pick(d.bridge,['loaded','guard-installed','normal-request-entered']),
                    guard:pick(d.guard,['not-entered','entered','dirty-prompt','clean','waiting-vetoes','vetoes-settled']),
                    dirty:Number.isInteger(d.dirty)&&d.dirty>=0&&d.dirty<=128?d.dirty:null,
                    reply:pick(d.reply,['not-sent','invoking-allow','invoking-deny','ack','ipc-error']),
                    updateCheck:pick(d.updateCheck,['disabled-fixture']),visibleUnsavedPrompt};
                })()"#;
                // Wait for the real native WorkspaceReady receipt, not just the JS mount.
                let trace = std::env::temp_dir().join(format!("dkds-startup-{}.tsv", std::process::id()));
                let ready_deadline = Instant::now() + Duration::from_secs(8);
                let ready_observed = loop {
                    if let Ok(file) = std::fs::File::open(&trace) {
                        use std::io::{BufRead, BufReader, Read};
                        if BufReader::new(file.take(24 * 1024)).lines().take(120).map_while(Result::ok)
                            .any(|line| line.strip_prefix("workspace-ready\t")
                                .is_some_and(|tail| {
                                    let fields: Vec<_> = tail.split('\t').collect();
                                    fields.len() == 2 && fields.iter().all(|v| !v.is_empty() &&
                                        v.len() <= 16 && v.bytes().all(|b| b.is_ascii_digit()))
                                })) {
                            break Instant::now();
                        }
                    }
                    assert!(Instant::now() < ready_deadline, "Missing native workspace-ready receipt; no close requested");
                    std::thread::sleep(Duration::from_millis(20));
                };
                println!("Fixture close trial observed native workspace-ready.");
                let close_at = ready_observed + Duration::from_secs(20);
                // Probe the fixed document before the scheduled close, not after starting the deadline.
                std::thread::sleep(Duration::from_secs(18));
                let before = query(&window, &frame, first, CLOSE_DOM);
                assert_eq!(before["bridge"], "guard-installed");
                println!("Fixture close trial before normal close: {before}");
                assert!(Instant::now() < close_at, "Native close probe missed the comparable deadline; no close requested");
                std::thread::sleep(close_at.saturating_duration_since(Instant::now()));
                println!("Fixture native close request after readiness: {}ms", ready_observed.elapsed().as_millis());
                window.close().expect("queue original native window close event");
                for delay in [1, 2, 4] {
                    std::thread::sleep(Duration::from_secs(delay));
                    let after = query(&window, &frame, first, CLOSE_DOM);
                    println!("Fixture close trial after normal close: {after}");
                }
                panic!("Native normal close did not exit the fixture; no prompt answered or permission bypassed");
            }

            verify_updater_dom(&window, &frame, first, &exit.package_info().version.to_string());
            let a = first_mount["tabId"].as_str().unwrap();
            let transitions = query(
                &window,
                &frame,
                first,
                "window.__dkdsCoreMountWitness.remount()",
            );
            let b = &transitions[0];
            let a2 = &transitions[1];
            assert_ne!(b["tabId"], a);
            assert_eq!(a2["tabId"], a);
            let pa = first_mount["projectId"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .expect("active A project ID");
            let pb = b["projectId"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .expect("active B project ID");
            assert_eq!(a2["projectId"].as_str(), Some(pa));
            assert_ne!(pa, pb);
            assert!(
                first_mount["generation"].as_u64().unwrap() < b["generation"].as_u64().unwrap()
            );
            assert!(b["generation"].as_u64().unwrap() < a2["generation"].as_u64().unwrap());
            assert_eq!(
                transitions[2], false,
                "old captureProjectScope survived same-tab remount"
            );
            println!("Fixture Core A/B/A scopes verified; requesting Reload");
            on_sta(&window, |core| unsafe {
                core.Reload().unwrap();
            });
            wait(&frame, "native reload completion", |f| {
                f.trusted.is_some_and(|id| id != first)
            });
            let second = frame.lock().unwrap().trusted.unwrap();
            assert!(one_mount(&window, &frame, second)["generation"]
                .as_u64()
                .is_some());
            (first, second)
        }));
        let (tx, rx) = mpsc::channel();
        let dispatched = window.with_webview(move |_| {
            let removed = OBSERVER.with(|slot| {
                slot.take().is_some_and(|mut observer| observer.detach())
            });
            let _ = tx.send(removed);
        });
        let retired = match dispatched {
            Ok(()) => match rx.recv_timeout(Duration::from_secs(4)) {
                Ok(true) => frame.lock().is_ok_and(|f| f.trusted.is_none()),
                Ok(false) => {
                    eprintln!("Fixture STA could not unregister both native observers");
                    false
                }
                Err(err) => {
                    eprintln!("Fixture STA teardown acknowledgement failed: {err}");
                    false
                }
            },
            Err(err) => {
                eprintln!("Fixture STA teardown dispatch failed: {err}");
                false
            }
        };
        if let Ok((first, second)) = result {
            if retired {
                println!("PASS native main mount witness: native IDs {first},{second}; Core A/B/A monotone remount, stale scope invalid, teardown revoked");
                exit.exit(0);
                return;
            }
        }
        exit.exit(1);
    });
    Ok(())
}
