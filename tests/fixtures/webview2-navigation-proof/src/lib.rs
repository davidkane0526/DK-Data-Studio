// Test-only candidate for the actual WebView2 main-document witness. No IPC.
#[derive(Default, Debug)]
struct NavigationWitness {
    active: Option<u64>,
    finished: Option<u64>,
    retired: bool,
}
impl NavigationWitness {
    // Only native main WebView2 NavigationStarting may call this. Redirects may
    // reuse an ID; another begin still invalidates prior document approval.
    fn start(&mut self, id: u64) -> bool {
        if self.retired {
            return false;
        }
        self.active = Some(id);
        self.finished = None;
        true
    }
    // Native NavigationCompleted supplies the same NavigationId; trust must be
    // computed from the actual top-level Source after completion, not from JS.
    fn finish(&mut self, id: u64, success: bool, trusted_main_source: bool) -> bool {
        if self.retired || self.active != Some(id) || self.finished.is_some() {
            return false;
        }
        self.active = None;
        if !success || !trusted_main_source {
            return false;
        }
        self.finished = Some(id);
        true
    }
    fn is_finished(&self, id: u64) -> bool {
        !self.retired && self.finished == Some(id)
    }
    fn destroy(&mut self) {
        self.retired = true;
        self.active = None;
        self.finished = None;
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn overlapping_same_url_completion_cannot_authorize_new_document() {
        let mut s = NavigationWitness::default();
        assert!(s.start(10));
        assert!(s.start(11));
        assert!(!s.finish(10, true, true));
        assert!(!s.is_finished(11));
        assert!(s.finish(11, true, true));
        assert!(s.is_finished(11));
        assert!(!s.finish(11, true, true));
        assert!(!s.finish(10, true, true));
    }
    #[test]
    fn reload_retires_existing_document_even_when_same_url() {
        let mut s = NavigationWitness::default();
        s.start(7);
        assert!(s.finish(7, true, true));
        s.start(8);
        assert!(!s.is_finished(7));
        assert!(!s.finish(7, true, true));
        assert!(s.finish(8, true, true));
    }
    #[test]
    fn untrusted_or_failed_finish_never_mints_witness() {
        let mut s = NavigationWitness::default();
        s.start(4);
        assert!(!s.finish(4, false, true));
        assert!(!s.finish(4, true, true));
        s.start(5);
        assert!(!s.finish(5, true, false));
        assert!(!s.is_finished(5));
    }
    #[test]
    fn redirect_reusing_native_id_still_requires_successful_finish() {
        let mut s = NavigationWitness::default();
        s.start(2);
        s.start(2);
        assert!(s.finish(2, true, true));
        assert!(s.is_finished(2));
    }
    #[test]
    fn unknown_finish_and_destroy_fail_closed() {
        let mut s = NavigationWitness::default();
        assert!(!s.finish(2, true, true));
        s.start(2);
        s.destroy();
        assert!(!s.finish(2, true, true));
        assert!(!s.start(3));
    }
}

// Local compile-only proof of the pinned WebView2 COM signatures. This is not
// attached to the normal app, its IPC, any LAN listener, or any user project.
#[cfg(target_os = "windows")]
mod native {
    use super::NavigationWitness;
    use std::{cell::RefCell, rc::Rc};
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;
    use webview2_com::{
        CoTaskMemPWSTR, NavigationCompletedEventHandler, NavigationStartingEventHandler,
    };
    use windows::core::{Result, BOOL, PWSTR};

    #[derive(Clone, Copy, Debug)]
    enum Event {
        Start {
            id: u64,
            target: bool,
        },
        Complete {
            id: u64,
            success: bool,
            accepted: bool,
        },
    }
    fn record(
        events: &Rc<RefCell<Vec<Event>>>,
        state: &Rc<RefCell<NavigationWitness>>,
        event: Event,
    ) {
        let mut events = events.borrow_mut();
        if events.len() >= 128 {
            state.borrow_mut().destroy();
            return;
        }
        events.push(event);
    }
    struct Observer {
        core: ICoreWebView2,
        witness: Rc<RefCell<NavigationWitness>>,
        events: Rc<RefCell<Vec<Event>>>,
        starting: i64,
        completed: i64,
    }
    impl Observer {
        // Call exclusively on the WebView's STA. Only a fixture with a
        // separately owned, inert window may navigate after this returns.
        fn register(core: &ICoreWebView2, exact_fixture_url: String) -> Result<Self> {
            let witness = Rc::new(RefCell::new(NavigationWitness::default()));
            let events = Rc::new(RefCell::new(Vec::new()));
            let start_events = Rc::clone(&events);
            let target_url = exact_fixture_url.clone();
            let start_state = Rc::clone(&witness);
            let start = NavigationStartingEventHandler::create(Box::new(move |_sender, args| {
                let mut id = 0;
                let Some(args) = args else {
                    start_state.borrow_mut().destroy();
                    return Ok(());
                };
                if unsafe { args.NavigationId(&mut id) }.is_err() {
                    start_state.borrow_mut().destroy();
                    return Ok(());
                }
                let mut uri = PWSTR::null();
                let result = unsafe { args.Uri(&mut uri) };
                let uri = CoTaskMemPWSTR::from(uri);
                if result.is_err() {
                    start_state.borrow_mut().destroy();
                    return Ok(());
                }
                start_state.borrow_mut().start(id);
                record(
                    &start_events,
                    &start_state,
                    Event::Start {
                        id,
                        target: uri.to_string() == target_url,
                    },
                );
                Ok(())
            }));
            let finish_state = Rc::clone(&witness);
            let finish_events = Rc::clone(&events);
            let complete =
                NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                    let (Some(sender), Some(args)) = (sender, args) else {
                        finish_state.borrow_mut().destroy();
                        return Ok(());
                    };
                    let mut id = 0;
                    let mut ok = BOOL(0);
                    let mut source = PWSTR::null();
                    if unsafe { args.NavigationId(&mut id) }.is_err()
                        || unsafe { args.IsSuccess(&mut ok) }.is_err()
                    {
                        finish_state.borrow_mut().destroy();
                        return Ok(());
                    }
                    let result = unsafe { sender.Source(&mut source) };
                    let source = CoTaskMemPWSTR::from(source);
                    if result.is_err() {
                        finish_state.borrow_mut().destroy();
                        return Ok(());
                    }
                    let accepted = finish_state.borrow_mut().finish(
                        id,
                        ok.as_bool(),
                        source.to_string() == exact_fixture_url,
                    );
                    record(
                        &finish_events,
                        &finish_state,
                        Event::Complete {
                            id,
                            success: ok.as_bool(),
                            accepted,
                        },
                    );
                    Ok(())
                }));
            let mut starting = 0;
            let mut completed = 0;
            unsafe {
                core.add_NavigationStarting(&start, &mut starting)?;
            }
            if let Err(error) = unsafe { core.add_NavigationCompleted(&complete, &mut completed) } {
                witness.borrow_mut().destroy();
                let _ = unsafe { core.remove_NavigationStarting(starting) };
                return Err(error);
            }
            Ok(Self {
                core: core.clone(),
                witness,
                events,
                starting,
                completed,
            })
        }
        fn finished(&self, id: u64) -> bool {
            self.witness.borrow().is_finished(id)
        }
        fn target_ids(&self) -> Vec<u64> {
            self.events
                .borrow()
                .iter()
                .filter_map(|event| match *event {
                    Event::Start { id, target: true } => Some(id),
                    _ => None,
                })
                .collect()
        }
        fn assert_live(&self) {
            assert!(
                !self.witness.borrow().retired,
                "Native callback status retired."
            );
        }
    }
    impl Drop for Observer {
        fn drop(&mut self) {
            // Invalidate first, even if COM removal reports a failure.
            self.witness.borrow_mut().destroy();
            let _ = unsafe { self.core.remove_NavigationCompleted(self.completed) };
            let _ = unsafe { self.core.remove_NavigationStarting(self.starting) };
        }
    }

    #[cfg(any(test, feature = "tauri-observe-only"))]
    pub(super) mod real_windows {
        use super::*;
        use std::{
            io::{Read, Write},
            net::{TcpListener, TcpStream},
            sync::{
                atomic::{AtomicBool, AtomicUsize, Ordering},
                mpsc, Arc,
            },
            thread,
            time::{Duration, Instant},
        };
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            CreateCoreWebView2EnvironmentWithOptions, ICoreWebView2Controller,
            ICoreWebView2Environment7, ICoreWebView2EnvironmentOptions,
        };
        use webview2_com::{
            CreateCoreWebView2ControllerCompletedHandler,
            CreateCoreWebView2EnvironmentCompletedHandler,
        };
        use windows::{
            core::{w, Interface, PCWSTR},
            Win32::{
                Foundation::{E_POINTER, HWND},
                System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
                UI::WindowsAndMessaging::*,
            },
        };

        struct LocalServer {
            url: String,
            gets: Arc<AtomicUsize>,
            release: Arc<AtomicBool>,
            held: Arc<AtomicBool>,
            expired: Arc<AtomicBool>,
            released: Arc<AtomicBool>,
            stop: Arc<AtomicBool>,
            worker: Option<thread::JoinHandle<()>>,
        }
        impl LocalServer {
            fn new() -> Self {
                let listener = TcpListener::bind("127.0.0.1:0").unwrap();
                listener.set_nonblocking(true).unwrap();
                let url = format!(
                    "http://127.0.0.1:{}/dkds-nav-fixture",
                    listener.local_addr().unwrap().port()
                );
                let gets = Arc::new(AtomicUsize::new(0));
                let release = Arc::new(AtomicBool::new(false));
                let stop = Arc::new(AtomicBool::new(false));
                let held = Arc::new(AtomicBool::new(false));
                let expired = Arc::new(AtomicBool::new(false));
                let released = Arc::new(AtomicBool::new(false));
                let (g, r, s, h, e, d) = (
                    gets.clone(),
                    release.clone(),
                    stop.clone(),
                    held.clone(),
                    expired.clone(),
                    released.clone(),
                );
                let worker = thread::spawn(move || {
                    let mut connections = Vec::new();
                    while !s.load(Ordering::SeqCst) {
                        match listener.accept() {
                            Ok((socket, _)) if connections.len() < 32 => {
                                let (g, r, s, h, e, d) = (
                                    g.clone(),
                                    r.clone(),
                                    s.clone(),
                                    h.clone(),
                                    e.clone(),
                                    d.clone(),
                                );
                                connections.push(thread::spawn(move || {
                                    serve(socket, &g, &r, &s, &h, &e, &d)
                                }));
                            }
                            Ok(_) => break,
                            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                                thread::sleep(Duration::from_millis(10))
                            }
                            Err(_) => break,
                        }
                    }
                    for c in connections {
                        let _ = c.join();
                    }
                });
                Self {
                    url,
                    gets,
                    release,
                    held,
                    expired,
                    released,
                    stop,
                    worker: Some(worker),
                }
            }
            fn count(&self) -> usize {
                self.gets.load(Ordering::SeqCst)
            }
        }
        impl Drop for LocalServer {
            fn drop(&mut self) {
                self.stop.store(true, Ordering::SeqCst);
                self.release.store(true, Ordering::SeqCst);
                if let Some(w) = self.worker.take() {
                    let _ = w.join();
                }
            }
        }
        fn serve(
            mut socket: TcpStream,
            gets: &AtomicUsize,
            release: &AtomicBool,
            stop: &AtomicBool,
            held: &AtomicBool,
            expired: &AtomicBool,
            released: &AtomicBool,
        ) {
            let _ = socket.set_read_timeout(Some(Duration::from_secs(2)));
            let _ = socket.set_write_timeout(Some(Duration::from_secs(2)));
            let mut request = Vec::new();
            let mut byte = [0u8; 1];
            while request.len() < 8192 && !request.ends_with(b"\r\n\r\n") {
                if socket.read_exact(&mut byte).is_err() {
                    return;
                }
                request.push(byte[0]);
            }
            if !request.ends_with(b"\r\n\r\n") {
                return;
            }
            if !request.starts_with(b"GET /dkds-nav-fixture HTTP/") {
                let _ = socket.write_all(
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                );
                return;
            }
            let ordinal = gets.fetch_add(1, Ordering::SeqCst) + 1;
            if ordinal == 3 {
                held.store(true, Ordering::SeqCst);
                let deadline = Instant::now() + Duration::from_secs(60);
                while !release.load(Ordering::SeqCst)
                    && !stop.load(Ordering::SeqCst)
                    && Instant::now() < deadline
                {
                    thread::sleep(Duration::from_millis(10));
                }
                if !release.load(Ordering::SeqCst) {
                    expired.store(true, Ordering::SeqCst);
                    return;
                }
                released.store(true, Ordering::SeqCst);
            }
            let body=format!("<!doctype html><title>Fixture {ordinal}</title><p>Owned loopback fixture only.</p>");
            let header=format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len());
            let _ = socket.write_all(header.as_bytes());
            let _ = socket.write_all(body.as_bytes());
        }
        fn pump_until(mut predicate: impl FnMut() -> bool, label: &str) {
            let deadline = Instant::now() + Duration::from_secs(15);
            loop {
                let mut msg = MSG::default();
                unsafe {
                    while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                        assert_ne!(msg.message, WM_QUIT, "STA quit prematurely");
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
                if predicate() {
                    return;
                }
                assert!(Instant::now() < deadline, "Timed out: {label}");
                thread::sleep(Duration::from_millis(10));
            }
        }
        struct Sta;
        impl Drop for Sta {
            fn drop(&mut self) {
                unsafe {
                    CoUninitialize();
                }
            }
        }
        struct Window(HWND);
        impl Drop for Window {
            fn drop(&mut self) {
                let _ = unsafe { DestroyWindow(self.0) };
            }
        }
        struct Controller(ICoreWebView2Controller);
        impl Drop for Controller {
            fn drop(&mut self) {
                let _ = unsafe { self.0.Close() };
            }
        }
        fn reserve_profile() -> String {
            assert_eq!(std::env::var("DKDS_NATIVE_NAV_PROOF").as_deref(), Ok("1"));
            assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
            assert_eq!(
                std::env::var("RUNNER_ENVIRONMENT").as_deref(),
                Ok("github-hosted")
            );
            let profile = std::env::var("DKDS_NAV_PROFILE").expect("fresh disposable profile path");
            let temp = std::env::var("RUNNER_TEMP").expect("hosted runner temp");
            let profile_path = std::path::Path::new(&profile);
            let temp_path = std::path::Path::new(&temp);
            assert_eq!(profile_path.parent(), Some(temp_path));
            assert!(profile_path
                .file_name()
                .and_then(|x| x.to_str())
                .is_some_and(|s| s.starts_with("dkds-nav-")
                    && s.len() == 41
                    && s[9..].bytes().all(|b| b.is_ascii_hexdigit())));
            use std::os::windows::fs::MetadataExt;
            assert_eq!(
                std::fs::symlink_metadata(temp_path)
                    .unwrap()
                    .file_attributes()
                    & 0x400,
                0,
                "no reparse-point temp parent"
            );
            for key in [
                "WEBVIEW2_USER_DATA_FOLDER",
                "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
                "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            ] {
                assert!(
                    std::env::var_os(key).is_none(),
                    "unexpected WebView2 environment override: {key}"
                );
            }
            assert!(
                !std::path::Path::new(&profile).exists(),
                "profile must not preexist"
            );
            // Environment creation may not materialize the profile until its first
            // controller. Reserve a fresh directory so both paths can be canonicalized
            // before creating the controller, without trusting a pre-existing profile.
            std::fs::create_dir(profile_path).expect("reserve disposable profile directory");
            profile
        }
        #[test]
        #[ignore = "requires disposable Windows hosted runner with WebView2"]
        fn real_navigation_ids_and_reload() {
            let profile = reserve_profile();
            let requested_profile = profile.clone();
            unsafe {
                CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
            }
            let _sta = Sta;
            let window = Window(unsafe {
                CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    w!("STATIC"),
                    w!("DKDS isolated proof"),
                    WS_OVERLAPPEDWINDOW,
                    0,
                    0,
                    640,
                    480,
                    None,
                    None,
                    None,
                    None,
                )
                .unwrap()
            });
            let server = LocalServer::new();
            let (tx, rx) = mpsc::channel();
            CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
                Box::new(move |handler| unsafe {
                    let dir = CoTaskMemPWSTR::from(profile.as_str());
                    CreateCoreWebView2EnvironmentWithOptions(
                        PCWSTR::null(),
                        *dir.as_ref().as_pcwstr(),
                        None::<&ICoreWebView2EnvironmentOptions>,
                        &handler,
                    )
                    .map_err(webview2_com::Error::WindowsError)
                }),
                Box::new(move |error, env| {
                    error?;
                    tx.send(env.ok_or_else(|| windows::core::Error::from(E_POINTER)))
                        .unwrap();
                    Ok(())
                }),
            )
            .unwrap();
            let env = rx.recv().unwrap().unwrap();
            let mut actual = PWSTR::null();
            unsafe {
                env.cast::<ICoreWebView2Environment7>()
                    .unwrap()
                    .UserDataFolder(&mut actual)
                    .unwrap();
            }
            let actual = CoTaskMemPWSTR::from(actual).to_string();
            assert_eq!(
                std::fs::canonicalize(actual).unwrap(),
                std::fs::canonicalize(requested_profile).unwrap(),
                "actual native profile must equal disposable profile"
            );
            let (tx, rx) = mpsc::channel();
            let hwnd = window.0;
            CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
                Box::new(move |handler| unsafe {
                    env.CreateCoreWebView2Controller(hwnd, &handler)
                        .map_err(webview2_com::Error::WindowsError)
                }),
                Box::new(move |error, controller| {
                    error?;
                    tx.send(controller.ok_or_else(|| windows::core::Error::from(E_POINTER)))
                        .unwrap();
                    Ok(())
                }),
            )
            .unwrap();
            let controller = Controller(rx.recv().unwrap().unwrap());
            let core = unsafe { controller.0.CoreWebView2().unwrap() };
            exercise(&core, &server);
        }
        fn exercise(core: &ICoreWebView2, server: &LocalServer) {
            assert_eq!(
                server.count(),
                0,
                "fixture navigation must not precede observer mount"
            );
            let observer = Observer::register(core, server.url.clone()).unwrap();
            let navigate = || unsafe {
                let url = CoTaskMemPWSTR::from(server.url.as_str());
                core.Navigate(*url.as_ref().as_pcwstr()).unwrap();
            };
            navigate();
            pump_until(
                || {
                    let ids = observer.target_ids();
                    server.count() == 1 && ids.len() == 1 && observer.finished(ids[0])
                },
                "first native completion",
            );
            let first = observer.target_ids()[0];
            unsafe {
                core.Reload().unwrap();
            }
            pump_until(|| observer.target_ids().len() >= 2, "native reload start");
            assert!(!observer.finished(first));
            pump_until(
                || {
                    let ids = observer.target_ids();
                    server.count() == 2 && ids.len() == 2 && observer.finished(ids[1])
                },
                "reload completion",
            );
            navigate();
            pump_until(
                || {
                    server.count() == 3
                        && observer.target_ids().len() == 3
                        && server.held.load(Ordering::SeqCst)
                },
                "held first overlap request",
            );
            let old = observer.target_ids()[2];
            assert!(!observer.finished(old));
            assert!(!server.release.load(Ordering::SeqCst));
            navigate();
            pump_until(
                || {
                    let ids = observer.target_ids();
                    server.count() == 4 && ids.len() == 4 && observer.finished(ids[3])
                },
                "winning overlap completion",
            );
            let ids = observer.target_ids();
            let unique = ids.iter().collect::<std::collections::BTreeSet<_>>();
            assert_eq!(
                unique.len(),
                4,
                "identical URL must produce distinct NavigationIds"
            );
            assert!(!observer.finished(old));
            observer.assert_live();
            assert!(!server.expired.load(Ordering::SeqCst));
            assert!(!server.released.load(Ordering::SeqCst));
            server.release.store(true, Ordering::SeqCst);
            pump_until(
                || server.released.load(Ordering::SeqCst),
                "held HTTP handler observed explicit release",
            );
            assert!(!server.expired.load(Ordering::SeqCst));
            let until = Instant::now() + Duration::from_millis(500);
            pump_until(|| Instant::now() >= until, "drain events after release");
            let events = observer.events.borrow();
            let stale = events
                .iter()
                .filter_map(|x| match *x {
                    Event::Complete {
                        id,
                        success,
                        accepted,
                    } if id == old => Some((success, accepted)),
                    _ => None,
                })
                .collect::<Vec<_>>();
            assert!(stale.iter().all(|(_, accepted)| !*accepted));
            let accepted = events
                .iter()
                .filter_map(|event| match *event {
                    Event::Complete {
                        id, accepted: true, ..
                    } => Some(id),
                    _ => None,
                })
                .collect::<Vec<_>>();
            assert_eq!(
                accepted,
                vec![ids[0], ids[1], ids[3]],
                "only expected current navigations may be accepted"
            );
            assert!(observer.finished(ids[3]));
            observer.assert_live();
            println!("PASS real WebView2 identical-URL reload and overlap: distinct ids={ids:?}, four loopback GETs, old completions={stale:?}");
            if stale.is_empty() {
                println!("Native canceled/dropped old navigation without completion; stale-completion rejection is covered only by pure state tests.");
            }
            drop(events);
            let state = observer.witness.clone();
            drop(observer);
            assert!(!state.borrow().is_finished(ids[3]));
            println!("PASS observer teardown revoked captured native witness.");
        }
        #[cfg(feature = "tauri-observe-only")]
        pub(crate) fn tauri_observe_only() {
            use tauri::{WebviewUrl, WebviewWindowBuilder};
            use windows::Win32::System::Com::{
                CoGetApartmentType, APTTYPE, APTTYPEQUALIFIER, APTTYPE_MAINSTA, APTTYPE_STA,
            };
            let profile = reserve_profile();
            let server = LocalServer::new();
            let app = tauri::Builder::<tauri::Wry>::default()
                .setup(move |app| {
                    let exact_url = server.url.clone();
                    let window = WebviewWindowBuilder::new(app, "observe-only", WebviewUrl::External("about:blank".parse()?))
                        .visible(false)
                        .on_navigation(move |url| matches!(url.as_str(), "about:blank") || url.as_str()==exact_url)
                        .data_directory(profile.clone().into())
                        .build()?;
                    let exit = app.handle().clone();
                    window.with_webview(move |platform| {
                        // This callback runs on the WebView2 STA. The native
                        // fixture barrier occurs before the first loopback Navigate.
                        let result=std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            let (mut apt, mut qualifier) = (APTTYPE::default(), APTTYPEQUALIFIER::default());
                            unsafe { CoGetApartmentType(&mut apt, &mut qualifier).unwrap(); }
                            assert!(matches!(apt, APTTYPE_STA | APTTYPE_MAINSTA));
                            let core = unsafe { platform.controller().CoreWebView2().unwrap() };
                            let native_env = platform.environment();
                            let mut actual = PWSTR::null();
                            unsafe { native_env.cast::<ICoreWebView2Environment7>().unwrap().UserDataFolder(&mut actual).unwrap(); }
                            assert_eq!(std::fs::canonicalize(CoTaskMemPWSTR::from(actual).to_string()).unwrap(),
                                std::fs::canonicalize(&profile).unwrap());
                            exercise(&core, &server);
                            println!("PASS Tauri with_webview STA mount, native observations and teardown");
                        }));
                        exit.exit(if result.is_ok(){0}else{1});
                    })?;
                    Ok(())
                })
                .build(tauri::test::mock_context(tauri::test::noop_assets()))
                .expect("build isolated native Tauri fixture");
            app.run(|_, _| {});
        }
    }
}

#[cfg(all(windows, feature = "tauri-observe-only"))]
pub fn run_tauri_observe_only() {
    native::real_windows::tauri_observe_only();
}
