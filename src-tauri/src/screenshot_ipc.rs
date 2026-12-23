use crate::{local_main, screenshot_file};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct CaptureState {
    folder: Mutex<Option<(String, PathBuf)>>,
    busy: AtomicBool,
    page: AtomicU64,
    recording: Mutex<Option<RecordingOwner>>,
}
impl CaptureState {
    #[cfg(all(windows, target_arch="x86_64", feature="preview-updater"))]
    pub fn with_update_idle<T>(&self, f: impl FnOnce()->Result<T,String>) -> Result<T,String> {
        if self.busy.swap(true,Ordering::AcqRel) { return Err("截图正在保存。".into()); }
        let _busy = Capturing(&self.busy);
        let _recording = self.recording.try_lock().map_err(|_|"录屏正在处理。".to_owned())?;
        if _recording.is_some() { return Err("请先完成录屏。".into()); }
        f()
    }

    pub fn reset(&self) {
        if let Ok(mut recording) = self.recording.lock() {
            self.page.fetch_add(1, Ordering::AcqRel);
            recording.take();
            if let Ok(mut folder) = self.folder.lock() {
                *folder = None;
            }
        }
    }
}
struct Capturing<'a>(&'a AtomicBool);
impl Drop for Capturing<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}
#[derive(Serialize)]
pub struct Folder {
    id: String,
    name: String,
}
#[derive(Serialize)]
pub struct Shot {
    path: String,
}

#[tauri::command]
pub async fn capture_pick_directory(
    app: AppHandle,
    window: WebviewWindow,
    capture: State<'_, CaptureState>,
) -> Result<Option<Folder>, String> {
    local_main(&window)?;
    if !cfg!(windows) {
        return Err("此预览仅支持 Windows 窗口截屏。".into());
    }
    let page = capture.page.load(Ordering::Acquire);
    let Some(folder) = app
        .dialog()
        .file()
        .set_parent(&window)
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let folder = folder
        .into_path()
        .map_err(|e| e.to_string())?
        .canonicalize()
        .map_err(|_| "无法读取所选文件夹。")?;
    if capture.page.load(Ordering::Acquire) != page {
        return Err("窗口已切换，请重新选择截屏文件夹。".into());
    }
    if !folder.is_dir() {
        return Err("所选位置不是文件夹。".into());
    }
    let mut seed = [0u8; 16];
    getrandom::fill(&mut seed).map_err(|_| "无法生成文件夹授权。")?;
    let id: String = seed.iter().map(|b| format!("{b:02x}")).collect();
    let name = folder.to_string_lossy().into_owned();
    *capture.folder.lock().map_err(|_| "文件夹授权不可用。")? = Some((id.clone(), folder));
    Ok(Some(Folder { id, name }))
}

#[derive(Clone, Copy)]
enum CaptureDestination {
    Screenshot,
    Recording,
}

fn default_root(app: &AppHandle, destination: CaptureDestination) -> Result<PathBuf, String> {
    let product = screenshot_file::capture_product_folder(&app.config().identifier)?;
    #[cfg(feature = "top-ci")]
    if let Some(path) = std::env::var_os("DKDS_TOP_QA_DIR") {
        let folder = match destination {
            CaptureDestination::Screenshot => "screenshots",
            CaptureDestination::Recording => "recordings",
        };
        return Ok(PathBuf::from(path).join(folder));
    }
    let (directory, error) = match destination {
        CaptureDestination::Screenshot => (app.path().picture_dir(), "无法读取系统图片目录。"),
        CaptureDestination::Recording => (app.path().video_dir(), "无法读取系统视频目录。"),
    };
    directory
        .map(|path| path.join(product))
        .map_err(|_| error.into())
}

#[tauri::command]
pub async fn capture_screenshot(
    app: AppHandle,
    window: WebviewWindow,
    capture: State<'_, CaptureState>,
    name: String,
    directory_id: Option<String>,
) -> Result<Shot, String> {
    local_main(&window)?;
    let root = capture_root(&app, &capture, directory_id, CaptureDestination::Screenshot)?;
    let bytes = capture_frame(window, &capture).await?;
    tauri::async_runtime::spawn_blocking(move || {
        screenshot_file::save_png(&root, &name, &bytes).map(|path| Shot {
            path: path.to_string_lossy().into_owned(),
        })
    })
    .await
    .map_err(|_| "截屏保存任务未完成。")?
}

fn capture_root(
    app: &AppHandle,
    capture: &CaptureState,
    directory_id: Option<String>,
    destination: CaptureDestination,
) -> Result<PathBuf, String> {
    if let Some(id) = directory_id {
        capture
            .folder
            .lock()
            .map_err(|_| "文件夹授权不可用。")?
            .as_ref()
            .filter(|(known, _)| *known == id)
            .map(|(_, path)| path.clone())
            .ok_or_else(|| "请重新选择采集保存文件夹。".into())
    } else {
        default_root(app, destination)
    }
}

async fn capture_frame(window: WebviewWindow, capture: &CaptureState) -> Result<Vec<u8>, String> {
    local_main(&window)?;
    if !window.is_visible().map_err(|e| e.to_string())?
        || window.is_minimized().map_err(|e| e.to_string())?
    {
        return Err("请先还原 DKDS 主窗口。".into());
    }
    let size = window.inner_size().map_err(|e| e.to_string())?;
    if size.width == 0
        || size.height == 0
        || size.width as u64 * size.height as u64 > screenshot_file::MAX_PIXELS
    {
        return Err("窗口分辨率超出截屏限制。".into());
    }
    if capture.busy.swap(true, Ordering::AcqRel) {
        return Err("正在截取窗口。".into());
    }
    let _busy = Capturing(&capture.busy);
    let page = capture.page.load(Ordering::Acquire);
    let bytes = own_webview_png(window.clone()).await?;
    local_main(&window)?;
    if capture.page.load(Ordering::Acquire) != page {
        return Err("窗口已切换，未采集画面。".into());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn capture_recording_frame(
    window: WebviewWindow,
    capture: State<'_, CaptureState>,
) -> Result<tauri::ipc::Response, String> {
    capture_frame(window, &capture)
        .await
        .map(tauri::ipc::Response::new)
}

struct RecordingOwner {
    id: String,
    page: u64,
    file: screenshot_file::RecordingFile,
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum RecordingRequest {
    Begin {
        name: String,
        directory_id: Option<String>,
    },
    Append {
        id: String,
        sequence: u32,
        base64: String,
    },
    Finish {
        id: String,
        count: u32,
    },
    Abort {
        id: String,
    },
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum RecordingReply {
    Begun { id: String },
    Saved(Shot),
    Acknowledged(bool),
}

#[tauri::command]
pub async fn capture_recording_session(
    app: AppHandle,
    window: WebviewWindow,
    request: RecordingRequest,
) -> Result<RecordingReply, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    local_main(&window)?;
    if !cfg!(windows) {
        return Err("此预览仅支持 Windows 窗口录屏。".into());
    }
    let page = app.state::<CaptureState>().page.load(Ordering::Acquire);
    tauri::async_runtime::spawn_blocking(move || {
        let capture = app.state::<CaptureState>();
        let mut slot = capture.recording.lock().map_err(|_| "录屏会话不可用。")?;
        if capture.page.load(Ordering::Acquire) != page {
            return Err("窗口已切换，录屏会话已结束。".into());
        }
        if slot.as_ref().is_some_and(|owner| owner.file.expired()) {
            slot.take();
        }
        let id = match request {
            RecordingRequest::Begin { name, directory_id } => {
                if slot.is_some() {
                    return Err("已有窗口录屏会话。".into());
                }
                let root =
                    capture_root(&app, &capture, directory_id, CaptureDestination::Recording)?;
                let mut nonce = [0u8; 16];
                getrandom::fill(&mut nonce).map_err(|_| "无法创建录屏会话。")?;
                let id: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
                let file = screenshot_file::RecordingFile::start(root, name)?;
                *slot = Some(RecordingOwner {
                    id: id.clone(),
                    page,
                    file,
                });
                let expiry_id = id.clone();
                let expiry_app = app.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(screenshot_file::RECORDING_MAX_AGE).await;
                    let capture = expiry_app.state::<CaptureState>();
                    if let Ok(mut slot) = capture.recording.lock() {
                        if slot
                            .as_ref()
                            .is_some_and(|r| r.id == expiry_id && r.page == page)
                        {
                            slot.take();
                        }
                    };
                });
                return Ok(RecordingReply::Begun { id });
            }
            RecordingRequest::Append { ref id, .. }
            | RecordingRequest::Finish { ref id, .. }
            | RecordingRequest::Abort { ref id } => id,
        };
        if id.len() != 32 || !slot.as_ref().is_some_and(|r| r.id == *id && r.page == page) {
            return Err("录屏会话无效或已结束。".into());
        }
        match request {
            RecordingRequest::Append {
                sequence, base64, ..
            } => {
                if base64.len() > screenshot_file::RECORDING_MAX_CHUNK.div_ceil(3) * 4 {
                    return Err("单个录屏分段超过限制。".into());
                }
                let bytes = STANDARD.decode(base64).map_err(|_| "录屏分段格式无效。")?;
                slot.as_mut().unwrap().file.append(sequence, &bytes)?;
                Ok(RecordingReply::Acknowledged(true))
            }
            RecordingRequest::Finish { count, .. } => {
                slot.take().unwrap().file.finish(count).map(|path| {
                    RecordingReply::Saved(Shot {
                        path: path.to_string_lossy().into_owned(),
                    })
                })
            }
            RecordingRequest::Abort { .. } => {
                slot.take();
                Ok(RecordingReply::Acknowledged(true))
            }
            RecordingRequest::Begin { .. } => unreachable!(),
        }
    })
    .await
    .map_err(|_| "录屏存储任务未完成。")?
}

#[cfg(windows)]
async fn own_webview_png(window: WebviewWindow) -> Result<Vec<u8>, String> {
    use tokio::sync::oneshot;
    use webview2_com::{
        CapturePreviewCompletedHandler,
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
    };
    use windows::Win32::{
        Foundation::HGLOBAL,
        System::Com::{
            StructuredStorage::CreateStreamOnHGlobal, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET,
        },
    };
    let (complete, wait) = oneshot::channel();
    window
        .with_webview(move |webview| {
            // Use only this window's WebView2 instance: no screen, other process,
            // device-picker or remote target. COM objects stay on its UI thread.
            let begin = || -> windows::core::Result<()> {
                let core = unsafe { webview.controller().CoreWebView2()? };
                let stream = unsafe { CreateStreamOnHGlobal(HGLOBAL::default(), true)? };
                let copy = stream.clone();
                let handler = CapturePreviewCompletedHandler::create(Box::new(move |result| {
                    let pixels = (|| -> Result<Vec<u8>, String> {
                        result.map_err(|_| "WebView2 截屏未完成。")?;
                        unsafe {
                            let mut stat = STATSTG::default();
                            copy.Stat(&mut stat, STATFLAG_NONAME)
                                .map_err(|_| "无法读取截屏大小。")?;
                            let count =
                                usize::try_from(stat.cbSize).map_err(|_| "截屏数据超过限制。")?;
                            if count == 0 || count > screenshot_file::MAX_PNG {
                                return Err("截屏无内容或超过大小限制。".into());
                            }
                            copy.Seek(0, STREAM_SEEK_SET, None)
                                .map_err(|_| "无法读取截屏。")?;
                            let mut bytes = vec![0u8; count];
                            let mut got = 0u32;
                            copy.Read(bytes.as_mut_ptr().cast(), count as u32, Some(&mut got))
                                .ok()
                                .map_err(|_| "无法读取截屏。")?;
                            if got as usize != count {
                                return Err("截屏数据不完整。".into());
                            }
                            Ok(bytes)
                        }
                    })();
                    let _ = complete.send(pixels);
                    Ok(())
                }));
                unsafe {
                    core.CapturePreview(
                        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                        &stream,
                        &handler,
                    )?;
                }
                Ok(())
            };
            if let Err(error) = begin() {
                eprintln!("[DKDS capture] {error}");
            }
        })
        .map_err(|_| "无法访问当前窗口。")?;
    tokio::time::timeout(std::time::Duration::from_secs(8), wait)
        .await
        .map_err(|_| "WebView2 截屏超时。")?
        .map_err(|_| "WebView2 截屏未启动。")?
}
#[cfg(not(windows))]
async fn own_webview_png(_window: WebviewWindow) -> Result<Vec<u8>, String> {
    Err("此预览仅支持 Windows 窗口截屏。".into())
}
