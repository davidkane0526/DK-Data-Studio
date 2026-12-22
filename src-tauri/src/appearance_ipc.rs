use serde::{Deserialize, Serialize};
use std::{fs, io::{ErrorKind, Read, Write}, path::{Path, PathBuf}, sync::Mutex};
use tauri::{AppHandle, Manager, Theme, WebviewWindow, WebviewWindowBuilder, Wry, window::Color};

const EVENT: &str = "dkds:tauri-native-appearance";
const MAX_BYTES: u64 = 96;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Appearance { Light, Dark }

impl Appearance {
    fn theme(self) -> Theme {
        match self { Self::Light => Theme::Light, Self::Dark => Theme::Dark }
    }
    fn color(self) -> Color {
        match self {
            Self::Light => Color(0xf5,0xf7,0xfb,255),
            Self::Dark => Color(0x15,0x19,0x22,255),
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Profile { theme: Appearance }

#[derive(Clone, Copy, Default, Serialize)]
pub struct Snapshot { theme: Option<Appearance>, revision: u32 }

#[derive(Default)]
pub struct NativeAppearance { state: Mutex<Snapshot>, writes: tokio::sync::Mutex<()> }

fn simple(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() { return false; }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 { return false; }
    }
    true
}
fn leaf_file(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && simple(&m) && m.len() <= MAX_BYTES)
}
fn profile_path(app: &AppHandle) -> Result<PathBuf,String> {
    Ok(app.path().app_local_data_dir().map_err(|_| "Native appearance profile unavailable")?.join("native-appearance.json"))
}
fn read(path: &Path) -> Option<Appearance> {
    let parent=fs::symlink_metadata(path.parent()?).ok()?;
    if !parent.is_dir() || !simple(&parent) || !leaf_file(path) { return None; }
    let mut bytes=Vec::with_capacity(MAX_BYTES as usize);
    fs::File::open(path).ok()?.take(MAX_BYTES+1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > MAX_BYTES { return None; }
    serde_json::from_slice::<Profile>(&bytes).ok().map(|row| row.theme)
}
fn write(path: &Path, theme: Appearance) -> Result<(),String> {
    let unavailable=||"Could not save native appearance.".to_owned();
    let parent=path.parent().ok_or_else(unavailable)?;
    fs::create_dir_all(parent).map_err(|_| unavailable())?;
    let dir=fs::symlink_metadata(parent).map_err(|_| unavailable())?;
    if !dir.is_dir() || !simple(&dir) { return Err(unavailable()); }
    match fs::symlink_metadata(path) {
        Ok(row) if row.is_file() && simple(&row) => (),
        Err(e) if e.kind() == ErrorKind::NotFound => (),
        _ => return Err(unavailable()),
    }
    let mut draft=tempfile::NamedTempFile::new_in(parent).map_err(|_| unavailable())?;
    serde_json::to_writer(draft.as_file_mut(), &Profile{theme}).map_err(|_| unavailable())?;
    draft.write_all(b"\n").map_err(|_| unavailable())?;
    draft.as_file().sync_all().map_err(|_| unavailable())?;
    draft.persist(path).map_err(|_| unavailable())?;
    Ok(())
}
fn snapshot(app: &AppHandle) -> Result<Snapshot,String> {
    app.state::<NativeAppearance>().state.lock().map(|state| *state)
        .map_err(|_| "Native appearance state unavailable.".into())
}
fn native_paint(window: &WebviewWindow, saved: Option<Appearance>) {
    let effective=saved.unwrap_or_else(||{
        if matches!(window.theme(),Ok(Theme::Dark)) { Appearance::Dark } else { Appearance::Light }
    });
    let _=window.set_background_color(Some(effective.color()));
    if let Some(theme)=saved { let _=window.set_theme(Some(theme.theme())); }
}
pub fn initialize(app: &AppHandle) {
    let saved=profile_path(app).ok().as_deref().and_then(read);
    if let Ok(mut state)=app.state::<NativeAppearance>().state.lock() { state.theme=saved; }
    if let Some(window)=app.get_webview_window("main") { native_paint(&window,saved); }
}
pub fn configure_child<'a>(app: &AppHandle, builder: WebviewWindowBuilder<'a,Wry,AppHandle>)
    -> (WebviewWindowBuilder<'a,Wry,AppHandle>,u32) {
    let row=snapshot(app).unwrap_or_default();
    let system=if app.get_webview_window("main").is_some_and(|window|matches!(window.theme(),Ok(Theme::Dark))) {
        Appearance::Dark
    } else { Appearance::Light };
    (builder.theme(row.theme.map(Appearance::theme)).background_color(row.theme.unwrap_or(system).color()),row.revision)
}
pub fn reconcile_child(window: &WebviewWindow, configured_revision: u32) {
    let child=window.clone();
    let _=window.run_on_main_thread(move || {
        if let Ok(row)=snapshot(child.app_handle()) {
            if row.revision!=configured_revision { native_paint(&child,row.theme); }
        }
    });
}
fn expected_url(main: bool, url: &tauri::Url) -> bool {
    let origin=matches!((url.scheme(),url.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost")));
    origin && url.port().is_none() && url.username().is_empty() && url.password().is_none() && url.fragment().is_none()
        && if main { url.path()=="/src/index.html" && matches!(url.query(),None|Some("dkdsNativeOwner=1")) }
        else { url.path()=="/src/plugin-window/index.html" && url.query().is_none() }
}
fn authorized(window: &WebviewWindow) -> bool {
    let main=window.label()=="main";
    window.url().is_ok_and(|url|expected_url(main,&url))
        && if main {crate::local_main(window).is_ok()} else {crate::activity_windows::validate_owned_child(window).is_ok()}
}
fn publish(window: &WebviewWindow, row: Snapshot) {
    if !authorized(window) { return; }
    native_paint(window,row.theme);
    // This event only wakes the renderer. Its input is never trusted for state;
    // an independently authorized appearance_get returns the typed revision.
    let _=window.eval(format!("window.dispatchEvent(new Event('{EVENT}'))"));
}
#[tauri::command]
pub fn appearance_get(window: WebviewWindow) -> Result<Snapshot,String> {
    if !authorized(&window) { return Err("Native appearance is limited to owned local windows.".into()); }
    snapshot(window.app_handle())
}
#[tauri::command]
pub async fn appearance_set(window: WebviewWindow, theme: Appearance) -> Result<Snapshot,String> {
    if window.label()!="main" || !authorized(&window) { return Err("Only the local main window can set native appearance.".into()); }
    // The detached serial task keeps write order even if the command caller is
    // dropped during blocking file I/O. It never holds the snapshot lock across I/O.
    tauri::async_runtime::spawn(async move {
        let app=window.app_handle().clone();
        let guard=app.state::<NativeAppearance>();
        let _serial=guard.writes.lock().await;
        if window.label()!="main" || !authorized(&window) { return Err("Main appearance owner is no longer active.".into()); }
        let mut row=snapshot(&app)?;
        if row.theme!=Some(theme) {
            let revision=row.revision.checked_add(1).ok_or("Appearance revision limit")?;
            let path=profile_path(&app)?;
            tauri::async_runtime::spawn_blocking(move || write(&path,theme)).await
                .map_err(|_| "Native appearance save task failed.")??;
            row=Snapshot { theme:Some(theme),revision };
            *guard.state.lock().map_err(|_| "Native appearance state unavailable.")?=row;
        }
        let (reply,result)=tokio::sync::oneshot::channel();
        let painter=app.clone();
        app.run_on_main_thread(move || {
            if snapshot(&painter).is_ok_and(|current|current.revision==row.revision) {
                for window in painter.webview_windows().into_values() { publish(&window,row); }
            }
            let _=reply.send(row);
        }).map_err(|_| "Could not schedule native appearance.")?;
        result.await.map_err(|_| "Native appearance window closed.".into())
    }).await.map_err(|_| "Native appearance transaction failed.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_exact_bundled_main_and_top_documents() {
        let allowed=|main,text:&str| expected_url(main,&text.parse().unwrap());
        assert!(allowed(true,"http://tauri.localhost/src/index.html"));
        assert!(allowed(true,"http://tauri.localhost/src/index.html?dkdsNativeOwner=1"));
        assert!(allowed(false,"tauri://localhost/src/plugin-window/index.html"));
        assert!(!allowed(true,"http://tauri.localhost:8080/src/index.html"));
        assert!(!allowed(true,"http://tauri.localhost/src/index.html?dkdsNativeOwner=2"));
        assert!(!allowed(true,"http://tauri.localhost/src/index.html#other"));
        assert!(!allowed(true,"https://example.com/src/index.html"));
        assert!(!allowed(false,"http://tauri.localhost/src/index.html"));
        assert!(!allowed(false,"http://tauri.localhost/src/plugin-window/index.html?other=1"));
    }
    #[test]
    fn profile_only_accepts_explicit_modes_and_replaces_atomically() {
        let root=tempfile::tempdir().unwrap();
        let path=root.path().join("native-appearance.json");
        assert_eq!(read(&path),None);
        write(&path,Appearance::Dark).unwrap();
        assert_eq!(read(&path),Some(Appearance::Dark));
        write(&path,Appearance::Light).unwrap();
        assert_eq!(read(&path),Some(Appearance::Light));
        for bytes in [&b"{\"theme\":\"system\"}"[..],&b"{\"theme\":\"light\",\"extra\":1}"[..],&[b' ';97][..]] {
            fs::write(&path,bytes).unwrap();
            assert_eq!(read(&path),None);
        }
    }
    #[cfg(unix)]
    #[test]
    fn linked_profile_is_never_read_or_replaced() {
        let root=tempfile::tempdir().unwrap();
        let outside=root.path().join("original");
        fs::write(&outside,b"{\"theme\":\"dark\"}").unwrap();
        let path=root.path().join("native-appearance.json");
        std::os::unix::fs::symlink(&outside,&path).unwrap();
        assert_eq!(read(&path),None);
        assert!(write(&path,Appearance::Light).is_err());
        assert_eq!(fs::read(outside).unwrap(),b"{\"theme\":\"dark\"}");
    }
}
