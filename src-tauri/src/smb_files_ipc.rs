use crate::{
    local_main,
    smb_files::{Entry, RemoteFile, Share},
};
use serde::Serialize;
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

type Result<T> = std::result::Result<T, String>;
#[derive(Default, Clone)]
pub struct SmbFiles(Arc<Inner>);
#[derive(Default)]
struct Inner {
    selected: Mutex<Option<Share>>,
    generation: AtomicU64,
    busy: AtomicBool,
}
impl SmbFiles {
    pub fn reset(&self) {
        if let Ok(mut chosen) = self.0.selected.lock() {
            self.0.generation.fetch_add(1, Ordering::AcqRel);
            *chosen = None;
        }
    }
    fn current(&self) -> Result<Share> {
        self.0
            .selected
            .lock()
            .ok()
            .and_then(|selected| selected.clone())
            .ok_or_else(|| "请先选取 SMB 共享目录。".into())
    }
    fn start(&self) -> Result<Busy> {
        if self.0.busy.swap(true, Ordering::AcqRel) {
            return Err("SMB 正在处理另一项操作。".into());
        }
        Ok(Busy(self.clone()))
    }
}
struct Busy(SmbFiles);
impl Drop for Busy {
    fn drop(&mut self) {
        self.0 .0.busy.store(false, Ordering::Release);
    }
}
#[derive(Serialize)]
pub struct Chosen {
    server: String,
    share: String,
    folder: String,
}

#[cfg(windows)]
fn unc(path: &Path) -> Result<Chosen> {
    use std::path::{Component, Prefix};
    let mut parts = path.components();
    let prefix = match parts.next() {
        Some(Component::Prefix(item)) => item.kind(),
        _ => return Err("请选择 Windows 网络位置中的 SMB 共享目录。".into()),
    };
    let (server, share) = match prefix {
        Prefix::UNC(server, share) | Prefix::VerbatimUNC(server, share) => (server, share),
        _ => return Err("请选择 Windows 网络位置中的 SMB 共享目录，例如 \\\\NAS\\Data。".into()),
    };
    let server = server
        .to_str()
        .filter(|v| !v.is_empty())
        .ok_or("无效的 SMB 服务器名称。")?
        .to_owned();
    let share = share
        .to_str()
        .filter(|v| !v.is_empty())
        .ok_or("无效的 SMB 共享名称。")?
        .to_owned();
    let folder = parts
        .filter_map(|part| match part {
            Component::Normal(name) => Some(name.to_string_lossy()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/");
    Ok(Chosen {
        server,
        share,
        folder,
    })
}
#[cfg(not(windows))]
fn unc(_: &Path) -> Result<Chosen> {
    Err("系统 SMB 文件选择仅支持 Windows。".into())
}

#[tauri::command]
pub async fn smb_pick_folder(
    app: AppHandle,
    window: WebviewWindow,
    smb: State<'_, SmbFiles>,
) -> Result<Option<Chosen>> {
    local_main(&window)?;
    if !cfg!(windows) {
        return Err("系统 SMB 文件选择仅支持 Windows。".into());
    }
    let guard = smb.start()?;
    let page = smb.0.generation.load(Ordering::Acquire);
    let Some(picked) = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("选取 SMB 网络共享目录")
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| "无效的 SMB 共享位置。")?;
    let identity = unc(&path)?;
    let (selection, _guard) = timed(move || Ok((Share::open(&path)?, guard))).await?;
    local_main(&window)?;
    let mut selected = smb.0.selected.lock().map_err(|_| "SMB 目录许可不可用。")?;
    check_generation(&smb, page)?;
    *selected = Some(selection);
    Ok(Some(identity))
}
#[tauri::command]
pub async fn smb_list_folder(
    window: WebviewWindow,
    smb: State<'_, SmbFiles>,
    path: String,
) -> Result<Vec<Entry>> {
    local_main(&window)?;
    let guard = smb.start()?;
    let page = smb.0.generation.load(Ordering::Acquire);
    let chosen = smb.current()?;
    let data = timed(move || {
        let _guard = guard;
        chosen.list(&path)
    })
    .await?;
    local_main(&window)?;
    check_generation(&smb, page)?;
    Ok(data)
}
#[tauri::command]
pub async fn smb_read_files(
    window: WebviewWindow,
    smb: State<'_, SmbFiles>,
    paths: Vec<String>,
) -> Result<Vec<RemoteFile>> {
    local_main(&window)?;
    let guard = smb.start()?;
    let page = smb.0.generation.load(Ordering::Acquire);
    let chosen = smb.current()?;
    let data = timed(move || {
        let _guard = guard;
        chosen.read(paths)
    })
    .await?;
    local_main(&window)?;
    check_generation(&smb, page)?;
    Ok(data)
}

fn check_generation(smb: &SmbFiles, generation: u64) -> Result<()> {
    if smb.0.generation.load(Ordering::Acquire) != generation {
        return Err("窗口已切换，请重新选取 SMB 共享目录。".into());
    }
    Ok(())
}

async fn timed<T: Send + 'static>(
    action: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    // A stalled Windows SMB client can take time to return. Keep the native
    // worker's single permit until it does; never start an unbounded queue.
    tokio::time::timeout(
        std::time::Duration::from_secs(15),
        tauri::async_runtime::spawn_blocking(action),
    )
    .await
    .map_err(|_| "SMB 操作超时，请检查共享是否在线。")?
    .map_err(|_| "SMB 操作未完成。")?
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn picker_requires_unc_and_retains_nested_name() {
        assert!(unc(Path::new(r"C:\local\folder")).is_err());
        let chosen = unc(Path::new(r"\\研究室\实验数据\最新测量")).unwrap();
        assert_eq!(chosen.server, "研究室");
        assert_eq!(chosen.share, "实验数据");
        assert_eq!(chosen.folder, "最新测量");
    }
}
