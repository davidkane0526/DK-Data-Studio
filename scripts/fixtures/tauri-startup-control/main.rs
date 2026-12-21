#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::time::Instant;
mod startup_trace;

fn main() {
    startup_trace::start(Instant::now());
    let app_builder = tauri::Builder::default()
        .setup(|_| {
            startup_trace::mark("host-setup");
            Ok(())
        })
        .on_page_load(|webview, event| {
            if webview.label() != "main" || event.url().path() != "/index.html"
                || !matches!((event.url().scheme(), event.url().host_str()),
                    ("http" | "https", Some("tauri.localhost")) | ("tauri", Some("localhost"))) {
                return;
            }
            match event.event() {
                tauri::webview::PageLoadEvent::Started => startup_trace::mark("control-page-started"),
                tauri::webview::PageLoadEvent::Finished => startup_trace::mark("control-page-ready"),
            }
        });
    let context = tauri::generate_context!();
    startup_trace::mark("before-tauri-run");
    let app = app_builder.build(context).expect("build startup control");
    startup_trace::mark("tauri-builder-returned");
    app.run(|_, _| {});
}
