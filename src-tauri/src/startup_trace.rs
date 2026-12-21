// Opt-in local startup timing, independent of the WebView2 test fixture.
// The trace contains only fixed stage names and clocks, never paths or data.
use std::{
    fs::{File, OpenOptions},
    io::{self, Write},
    path::Path,
    sync::{Mutex, OnceLock},
    time::{Instant, SystemTime, UNIX_EPOCH},
};

struct Trace {
    entry: Instant,
    entry_unix_ms: u128,
    file: Mutex<File>,
}

static TRACE: OnceLock<Trace> = OnceLock::new();

fn open(path: &Path) -> io::Result<File> {
    OpenOptions::new().write(true).create_new(true).open(path)
}

pub fn start(entry: Instant) {
    let entry_unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    if !std::env::args_os().any(|arg| arg == "--diagnose-startup") {
        return;
    }
    let path = std::env::temp_dir().join(format!("dkds-startup-{}.tsv", std::process::id()));
    if let Ok(file) = open(&path) {
        let _ = TRACE.set(Trace { entry, entry_unix_ms, file: Mutex::new(file) });
        mark("rust-entry");
    }
}

pub fn mark(stage: &'static str) {
    let Some(trace) = TRACE.get() else { return; };
    let elapsed_ms = trace.entry.elapsed().as_millis();
    if let Ok(mut file) = trace.file.lock() {
        let _ = writeln!(file, "{stage}\t{elapsed_ms}\t{}", trace.entry_unix_ms);
    }
}

// Renderer timestamps use performance.now() (document-relative), not Rust's
// process-relative clock. Fixed labels and bounded numeric values only.
const WEB_PHASES: [&str; 13] = [
    "web-js-entry", "web-builtin-start", "web-builtin-end",
    "web-external-start", "web-external-end", "web-critical-activation-end",
    "web-super-selection-end", "web-activation-end",
    "web-snapshot-end", "web-project-mounted", "web-first-render-start",
    "web-first-render-end", "web-workspace-ready",
];

pub fn mark_web_phases(timings: [Option<u64>; 13]) {
    let Some(trace) = TRACE.get() else { return; };
    if let Ok(mut file) = trace.file.lock() {
        let mut previous = 0;
        for (stage, timing) in WEB_PHASES.iter().zip(timings) {
            let Some(ms) = timing else { continue; };
            if ms < previous || ms > 120_000 { continue; }
            previous = ms;
            let _ = writeln!(file, "{stage}\t{ms}\t{}", trace.entry_unix_ms);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_existing_trace_path() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("startup.tsv");
        let mut file = open(&path).unwrap();
        file.write_all(b"original").unwrap();
        assert_eq!(open(&path).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read(path).unwrap(), b"original");
    }
}
