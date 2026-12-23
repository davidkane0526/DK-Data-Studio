#[cfg(windows)]
fn main() {
    eprintln!("START Tauri fixture main entered");
    dkds_webview_nav_proof::run_tauri_observe_only();
}
#[cfg(not(windows))]
fn main() {
    panic!("Windows WebView2 is required");
}
