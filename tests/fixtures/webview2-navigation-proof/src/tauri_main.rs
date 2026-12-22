#[cfg(windows)]
fn main() {
    dkds_webview_nav_proof::run_tauri_observe_only();
}
#[cfg(not(windows))]
fn main() {
    panic!("Windows WebView2 is required");
}
