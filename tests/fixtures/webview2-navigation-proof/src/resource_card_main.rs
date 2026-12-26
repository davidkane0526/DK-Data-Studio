// Isolated actual native Tauri/WebView2 resource-card renderer proof. The
// read-only resource-status response is synthetic; no production command,
// shell, plugin install, filesystem project or instrument is exposed.
#[cfg(windows)]
fn main() {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::mpsc;
    use std::time::{Duration, Instant};
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    eprintln!("START actual Tauri resource-card fixture main entered");
    assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
    assert_eq!(std::env::var("RUNNER_ENVIRONMENT").as_deref(), Ok("github-hosted"));
    let temp = std::path::PathBuf::from(std::env::var_os("RUNNER_TEMP").expect("hosted runner"));
    let profile = temp.join(format!("dkds-resource-card-native-{}", std::process::id()));
    std::fs::create_dir(&profile).expect("fresh disposable webview profile");
    let page_path = std::path::PathBuf::from(std::env::var_os("DKDS_RESOURCE_CARD_PROOF_HTML").expect("exact generated page"));
    let page = std::fs::read(page_path).expect("exact page");
    assert!(page.len() > 20000 && page.len() < 8 * 1024 * 1024);
    let listener = TcpListener::bind(("127.0.0.1", 0)).expect("isolated loopback listener");
    listener.set_nonblocking(true).unwrap();
    let url = format!("http://127.0.0.1:{}/proof", listener.local_addr().unwrap().port());
    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    fn send(mut stream: TcpStream, status: &str, kind: &str, bytes: &[u8]) -> std::io::Result<()> {
        write!(stream, "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n", bytes.len())?;
        stream.write_all(bytes)?;
        stream.flush()
    }
    fn receive(stream: TcpStream, page: &[u8]) -> std::io::Result<Option<String>> {
        stream.set_nonblocking(false)?;
        stream.set_read_timeout(Some(Duration::from_secs(5)))?;
        stream.set_write_timeout(Some(Duration::from_secs(5)))?;
        let mut input = BufReader::new(stream);
        let mut request = String::new();
        input.read_line(&mut request)?;
        let mut total = request.len();
        let mut bytes = None;
        loop {
            let mut line = String::new();
            if input.read_line(&mut line)? == 0 { return Ok(None); }
            total += line.len();
            if total > 16 * 1024 { return Ok(None); }
            if line.trim().is_empty() { break; }
            if let Some((name, value)) = line.split_once(':') {
                if name.eq_ignore_ascii_case("Content-Length") {
                    bytes = value.trim().parse::<usize>().ok();
                }
            }
        }
        if request.starts_with("GET /proof ") {
            send(input.into_inner(), "200 OK", "text/html; charset=utf-8", page)?;
            return Ok(None);
        }
        if !request.starts_with("POST /result ") {
            send(input.into_inner(), "404 Not Found", "text/plain", b"not found")?;
            return Ok(None);
        }
        let size = bytes.filter(|n| *n > 0 && *n < 16 * 1024).ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidData, "bounded proof result required"))?;
        let mut raw = vec![0; size];
        input.read_exact(&mut raw)?;
        send(input.into_inner(), "200 OK", "text/plain", b"ok")?;
        Ok(Some(String::from_utf8(raw).map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?))
    }
    std::thread::spawn(move || {
        let end = Instant::now() + Duration::from_secs(75);
        while Instant::now() < end {
            match listener.accept() {
                Ok((stream, peer)) if peer.ip().is_loopback() => {
                    match receive(stream, &page) {
                        Ok(Some(value)) => { let _ = tx.send(Ok(value)); return; },
                        Ok(None) => (),
                        Err(err) => { eprintln!("Transient local connection: {err}"); },
                    }
                }
                Ok(_) => (),
                Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(20)),
                Err(err) => { let _ = tx.send(Err(err.to_string())); return; }
            }
        }
        let _ = tx.send(Err("bounded native WebView2 result timeout".to_owned()));
    });
    eprintln!("START isolated loopback proof page served; building native Tauri window");
    let app = tauri::Builder::<tauri::Wry>::default()
        .setup(move |app| {
            eprintln!("START native Tauri application setup");
            let exact = url.clone();
            let window = WebviewWindowBuilder::new(app, "resource-card-proof", WebviewUrl::External(url.parse()?))
                .title("Disposable resource-card renderer proof")
                .visible(true)
                .inner_size(1080.0, 800.0)
                .data_directory(profile.clone())
                .on_navigation(move |candidate| candidate.as_str() == "about:blank" || candidate.as_str() == exact)
                .build()?;
            window.with_webview(|platform| {
                unsafe { platform.controller().CoreWebView2().expect("Actual WebView2 core") };
                println!("PASS actual Tauri native window and WebView2 controller");
            })?;
            let exit = app.handle().clone();
            std::thread::spawn(move || {
                let result = rx.recv_timeout(Duration::from_secs(80));
                let expected = r#"{"host":"tauri","first":[{"label":"资源已就绪","state":"success","identity":"chip"}],"other":[{"label":"资源等待空闲","state":"warning","identity":"chip"}],"unrelated":[],"requests":6,"stale":true,"hidden":true,"existingWarning":true}"#;
                match result {
                    Ok(Ok(value)) if value == expected => { println!("PASS ACTUAL TAURI WEBVIEW2 RESOURCE CARDS {}", value); exit.exit(0); }
                    other => { eprintln!("Failed exact native renderer result: {:?}", other); exit.exit(1); }
                }
            });
            Ok(())
        })
        .build(tauri::test::mock_context(tauri::test::noop_assets())).expect("isolated actual Tauri runtime");
    app.run(|_, _| {});
}
#[cfg(not(windows))]
fn main() { panic!("Actual Windows Tauri WebView2 required") }
