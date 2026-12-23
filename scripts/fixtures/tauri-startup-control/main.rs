#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::time::Instant;
mod startup_trace;
mod control_page;

fn main() {
    startup_trace::start(Instant::now());
    let app_builder = tauri::Builder::default()
        .setup(|_| {
            startup_trace::mark("host-setup");
            Ok(())
        })
        .on_page_load(|webview, event| {
            if webview.label() != "main" {
                return;
            }
            let expected = control_page::is_expected_local_page(event.url().as_str());
            match (expected, event.event()) {
                (true, tauri::webview::PageLoadEvent::Started) => startup_trace::mark("control-page-started"),
                (true, tauri::webview::PageLoadEvent::Finished) => startup_trace::mark("control-page-ready"),
                (false, tauri::webview::PageLoadEvent::Started) => startup_trace::mark("control-other-page-started"),
                (false, tauri::webview::PageLoadEvent::Finished) => startup_trace::mark("control-other-page-finished"),
            }
        });
    let context = tauri::generate_context!();
    startup_trace::mark("before-tauri-run");
    let app = app_builder.build(context).expect("build startup control");
    startup_trace::mark("tauri-builder-returned");
    app.run(|_, event| {
        if matches!(event, tauri::RunEvent::Ready) {
            startup_trace::mark("control-event-loop-ready");
        }
    });
}
