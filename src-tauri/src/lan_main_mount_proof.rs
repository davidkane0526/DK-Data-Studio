// Hosted top-ci observer only. No IPC, grant, data, or LAN route.
use std::{
    cell::RefCell,
    rc::Rc,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use webview2_com::{
    CoTaskMemPWSTR, ExecuteScriptCompletedHandler, Microsoft::Web::WebView2::Win32::ICoreWebView2,
    NavigationCompletedEventHandler, NavigationStartingEventHandler,
};
use windows::{
    core::{BOOL, PWSTR},
    Win32::UI::WindowsAndMessaging::*,
};

const TARGET: &str = "http://tauri.localhost/src/index.html";
#[derive(Default)]
struct Frame {
    active: Option<u64>,
    trusted: Option<u64>,
}
fn wait(mut ready: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        let mut msg = MSG::default();
        unsafe {
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                assert_ne!(msg.message, WM_QUIT);
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        if ready() {
            return;
        }
        assert!(Instant::now() < deadline, "main document/mount timeout");
        std::thread::sleep(Duration::from_millis(10));
    }
}
struct Observer {
    core: ICoreWebView2,
    frame: Rc<RefCell<Frame>>,
    start: i64,
    end: i64,
}
impl Drop for Observer {
    fn drop(&mut self) {
        *self.frame.borrow_mut() = Frame::default();
        unsafe {
            let _ = self.core.remove_NavigationCompleted(self.end);
            let _ = self.core.remove_NavigationStarting(self.start);
        }
    }
}
fn register(core: ICoreWebView2) -> windows::core::Result<Observer> {
    let frame = Rc::new(RefCell::new(Frame::default()));
    let next = Rc::clone(&frame);
    let starting = NavigationStartingEventHandler::create(Box::new(move |_, args| {
        let mut id = 0;
        let mut raw = PWSTR::null();
        let mut state = next.borrow_mut();
        *state = Frame::default();
        if let Some(args) = args {
            unsafe {
                args.NavigationId(&mut id)?;
                args.Uri(&mut raw)?;
            }
            if CoTaskMemPWSTR::from(raw).to_string() == TARGET {
                state.active = Some(id);
            }
        }
        Ok(())
    }));
    let next = Rc::clone(&frame);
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
            let mut state = next.borrow_mut();
            if state.active == Some(id)
                && success.as_bool()
                && CoTaskMemPWSTR::from(raw).to_string() == TARGET
            {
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
        start,
        end,
    })
}
fn query(observer: &Observer, id: u64, script: &str) -> serde_json::Value {
    assert_eq!(observer.frame.borrow().trusted, Some(id));
    let result = Rc::new(RefCell::new(None));
    let output = Rc::clone(&result);
    let handler = ExecuteScriptCompletedHandler::create(Box::new(move |error, json| {
        error?;
        *output.borrow_mut() = Some(json);
        Ok(())
    }));
    let source = CoTaskMemPWSTR::from(script);
    unsafe {
        observer
            .core
            .ExecuteScript(*source.as_ref().as_pcwstr(), &handler)
            .unwrap();
    }
    wait(|| result.borrow().is_some() || observer.frame.borrow().trusted != Some(id));
    assert_eq!(
        observer.frame.borrow().trusted,
        Some(id),
        "stale document response"
    );
    let json = result.borrow_mut().take().unwrap();
    serde_json::from_str(&json).expect("parse scope-only result")
}
fn one_mount(observer: &Observer, id: u64) -> serde_json::Value {
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        let value = query(
            observer,
            id,
            "window.__dkdsCoreMountWitness?.current() ?? null",
        );
        if value.is_object() {
            return value;
        }
        assert!(Instant::now() < deadline, "Core first mount not observed");
    }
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
    let exit = app.clone();
    window.with_webview(move |platform|{
        let result=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||{
            use windows::Win32::System::Com::{CoGetApartmentType, APTTYPE, APTTYPEQUALIFIER, APTTYPE_STA, APTTYPE_MAINSTA};
            let (mut apartment,mut qualifier)=(APTTYPE::default(),APTTYPEQUALIFIER::default());
            unsafe{CoGetApartmentType(&mut apartment,&mut qualifier).unwrap();}
            assert!(matches!(apartment,APTTYPE_STA|APTTYPE_MAINSTA),"native mount must occur on STA");
            use windows::core::Interface;
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment7;
            let environment=platform.environment().cast::<ICoreWebView2Environment7>().unwrap();
            let mut actual=PWSTR::null();
            unsafe{environment.UserDataFolder(&mut actual).unwrap();}
            assert_eq!(std::fs::canonicalize(CoTaskMemPWSTR::from(actual).to_string()).unwrap(),profile,"native View2 profile must equal the isolated precreated directory");
            let core=unsafe{platform.controller().CoreWebView2().unwrap()};
            let mut prior=PWSTR::null();
            unsafe{core.Source(&mut prior).unwrap();}
            assert!(matches!(CoTaskMemPWSTR::from(prior).to_string().as_str(),""|"about:blank"),"non-inert view before observer");

            let observer=register(core).expect("register both native handlers");
            let url=CoTaskMemPWSTR::from(TARGET);
            unsafe{observer.core.Navigate(*url.as_ref().as_pcwstr()).unwrap();}
            wait(||observer.frame.borrow().trusted.is_some());
            let first=observer.frame.borrow().trusted.unwrap();
            let first_mount=one_mount(&observer,first);
            let a=first_mount["tabId"].as_str().unwrap();
            let transitions=query(&observer,first,"window.__dkdsCoreMountWitness.remount()");
            let b=&transitions[0];let a2=&transitions[1];
            assert_ne!(b["tabId"],a);assert_eq!(a2["tabId"],a);
            let pa=first_mount["projectId"].as_str().filter(|s|!s.trim().is_empty()).expect("active A project ID");
            let pb=b["projectId"].as_str().filter(|s|!s.trim().is_empty()).expect("active B project ID");
            assert_eq!(a2["projectId"].as_str(),Some(pa));assert_ne!(pa,pb);

            assert!(first_mount["generation"].as_u64().unwrap()<b["generation"].as_u64().unwrap());
            assert!(b["generation"].as_u64().unwrap()<a2["generation"].as_u64().unwrap());
            assert_eq!(transitions[2],false,"old captureProjectScope survived same-tab remount");
            unsafe{observer.core.Reload().unwrap();}
            wait(||observer.frame.borrow().trusted.is_some_and(|id|id!=first));
            let second=observer.frame.borrow().trusted.unwrap();
            assert!(one_mount(&observer,second)["generation"].as_u64().is_some());
            let frame=Rc::clone(&observer.frame);
            drop(observer);
            assert!(frame.borrow().trusted.is_none());
            println!("PASS native main mount witness: native IDs {first},{second}; Core A/B/A monotone remount, stale scope invalid, teardown revoked");
        }));
        exit.exit(if result.is_ok(){0}else{1});
    })
}
