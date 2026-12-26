use crate::{
    local_main,
    smb_files::{Entry, RemoteFile, Share},
};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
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
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="preview-updater"))))]
    pub(crate) fn hot_zero_operations(&self)->u32{self.0.busy.load(Ordering::Acquire) as u32}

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

// A user-entered suggestion is only a native dialog starting location.
// It never grants a Share and is never opened by the application itself.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SmbFolderHint {
    server: String,
    share: String,
    #[serde(default)]
    folder: String,
}

fn typed_hint_path(hint:&SmbFolderHint)->Result<PathBuf>{
    let server=hint.server.as_str();
    let valid_label=|label:&str| !label.is_empty()&&label.len()<=63
        &&label.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        &&label.as_bytes().last().is_some_and(u8::is_ascii_alphanumeric)
        &&label.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-');
    let numeric_ipv4=server.contains('.')&&server.bytes().all(|b|b.is_ascii_digit()||b==b'.');
    if server.len()>253||!server.split('.').all(valid_label)
        ||(numeric_ipv4&&server.parse::<std::net::Ipv4Addr>().is_err()){
        return Err("请输入有效的 SMB 服务器名称或 IPv4 地址。".into());
    }
    fn ordinary_part(value:&str)->bool{
        if !crate::smb_files::valid_part(value)||value.trim()!=value{return false;}
        // Device aliases and IPC namespaces are not file-share hints.
        let key=value.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
        !matches!(key.as_str(),"CON"|"PRN"|"AUX"|"NUL"|"CONIN$"|"CONOUT$"|"CLOCK$"|"IPC$"|"PIPE"|"MAILSLOT")
            && !((key.starts_with("COM")||key.starts_with("LPT"))&&key.get(3..).is_some_and(|tail|matches!(tail,"1"|"2"|"3"|"4"|"5"|"6"|"7"|"8"|"9"|"¹"|"²"|"³")))
    }
    // A validated server name alone is an initial Shell location. The
    // normal native result must still resolve to a concrete SMB share.
    if hint.share.is_empty() && hint.folder.is_empty(){
        return Ok(PathBuf::from(format!(r"\\{}",server)));
    }
    if !ordinary_part(&hint.share)||hint.folder.len()>2048{
        return Err("SMB 共享或目录名称无效。".into());
    }
    let mut path=format!(r"\\{}\{}",server,hint.share);
    if !hint.folder.is_empty(){
        let parts=hint.folder.split('/').collect::<Vec<_>>();
        if parts.len()>64||parts.iter().any(|part|!ordinary_part(part)){
            return Err("SMB 收藏目录包含无效路径部分。".into());
        }
        for part in parts{path.push('\\');path.push_str(part);}
    }
    Ok(PathBuf::from(path))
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
    if !crate::smb_files::valid_part(&server)
        || server.contains('@')
        || !crate::smb_files::valid_part(&share)
    {
        return Err("所选位置不是可识别的 SMB 共享。".into());
    }
    if !matches!(parts.next(), Some(Component::RootDir)) {
        return Err("请选择完整的 SMB 目录路径。".into());
    }
    let mut folders = Vec::new();
    for part in parts {
        match part {
            Component::Normal(name) => folders.push(
                name.to_str()
                    .filter(|v| crate::smb_files::valid_part(v))
                    .ok_or("SMB 目录包含无效路径部分。")?,
            ),
            _ => return Err("SMB 路径不能离开所选目录。".into()),
        }
    }
    let folder = folders.join("/");
    Ok(Chosen {
        server,
        share,
        folder,
    })
}
#[cfg(windows)]
fn normalize_picked_path(
    path: &Path,
    resolve_remote: impl FnOnce(&Path, u8) -> Result<PathBuf>,
) -> Result<(PathBuf, Chosen)> {
    use std::path::{Component, Prefix};
    let mut parts = path.components();
    let Some(Component::Prefix(prefix)) = parts.next() else {
        return Err("请选择 Windows 上的 SMB 网络目录。".into());
    };
    if matches!(prefix.kind(), Prefix::UNC(..) | Prefix::VerbatimUNC(..)) {
        return Ok((path.to_owned(), unc(path)?));
    }
    let drive = match prefix.kind() {
        Prefix::Disk(drive) | Prefix::VerbatimDisk(drive) if drive.is_ascii_alphabetic() => {
            drive.to_ascii_uppercase()
        }
        _ => return Err("请选择 SMB 共享或映射的网络驱动器。".into()),
    };
    if !matches!(parts.next(), Some(Component::RootDir)) {
        return Err("请选择映射的网络驱动器中的完整目录。".into());
    }
    // WNet expects an ordinary absolute drive path. Rebuild only from the
    // trusted native pick, preserving exact relative parts, no ADS/dot escape.
    let mut local = PathBuf::from(format!("{}:\\", drive as char));
    let mut tail = Vec::new();
    for part in parts {
        let Component::Normal(name) = part else {
            return Err("映射的网络目录包含无效路径。".into());
        };
        let name = name
            .to_str()
            .filter(|v| crate::smb_files::valid_part(v))
            .ok_or("映射目录包含无效路径部分。")?;
        local.push(name);
        tail.push(name);
    }
    let target = resolve_remote(&local, drive)?;
    let chosen = unc(&target)?;
    // WNet may map a drive to a nested share directory. It must nonetheless
    // retain every suffix component that the user actually selected.
    let remote = chosen
        .folder
        .split('/')
        .filter(|name| !name.is_empty())
        .collect::<Vec<_>>();
    if remote.len() < tail.len()
        || !remote[remote.len() - tail.len()..]
            .iter()
            .zip(tail)
            .all(|(a, b)| *a == b)
    {
        return Err("网络驱动器和所选目录不一致，请用 UNC 路径重新选取。".into());
    }
    Ok((target, chosen))
}

#[cfg(windows)]
fn resolve_mapped_network_path(local: &Path, drive: u8) -> Result<PathBuf> {
    use std::{
        ffi::OsString,
        mem::size_of,
        os::windows::ffi::{OsStrExt, OsStringExt},
    };
    use windows_sys::Win32::{
        Foundation::NO_ERROR,
        NetworkManagement::WNet::{
            WNetGetUniversalNameW, UNIVERSAL_NAME_INFOW, UNIVERSAL_NAME_INFO_LEVEL,
        },
        Storage::FileSystem::GetDriveTypeW,
        System::WindowsProgramming::DRIVE_REMOTE,
    };
    let root = [drive as u16, b':' as u16, b'\\' as u16, 0];
    if unsafe { GetDriveTypeW(root.as_ptr()) } != DRIVE_REMOTE {
        return Err("请选择已连接的映射网络驱动器；不允许本地磁盘。".into());
    }
    let input = local
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect::<Vec<_>>();
    if input.len() > 32767 || input[..input.len() - 1].contains(&0) {
        return Err("映射的网络目录路径无效或过长。".into());
    }
    // Align for the returned pointer, and bound the entire provider reply.
    const CAP: usize = 65_552;
    let mut buf = vec![0usize; CAP / size_of::<usize>()];
    let mut bytes = CAP as u32;
    let status = unsafe {
        WNetGetUniversalNameW(
            input.as_ptr(),
            UNIVERSAL_NAME_INFO_LEVEL,
            buf.as_mut_ptr().cast(),
            &mut bytes,
        )
    };
    if status != NO_ERROR
        || bytes as usize > CAP
        || (bytes as usize) < size_of::<UNIVERSAL_NAME_INFOW>()
    {
        return Err("无法解析此网络驱动器。请确认它已连接，或使用 UNC 路径选取。".into());
    }
    // Trust no provider pointer outside the initialized, bounded reply buffer.
    let address =
        unsafe { (*buf.as_ptr().cast::<UNIVERSAL_NAME_INFOW>()).lpUniversalName as usize };
    let offset = address
        .checked_sub(buf.as_ptr() as usize)
        .filter(|offset| {
            *offset >= size_of::<UNIVERSAL_NAME_INFOW>()
                && *offset % 2 == 0
                && *offset < (bytes as usize)
        })
        .ok_or("Windows 返回了无效的映射网络路径。")?;
    let raw = unsafe {
        std::slice::from_raw_parts(
            buf.as_ptr().cast::<u8>().add(offset).cast::<u16>(),
            ((bytes as usize) - offset) / 2,
        )
    };
    let end = raw
        .iter()
        .position(|&unit| unit == 0)
        .filter(|&length| length > 0)
        .ok_or("Windows 返回了无效的映射网络路径。")?;
    Ok(PathBuf::from(OsString::from_wide(&raw[..end])))
}

#[cfg(windows)]
fn same_identity(a: &Chosen, b: &Chosen) -> bool {
    a.server.eq_ignore_ascii_case(&b.server)
        && a.share.eq_ignore_ascii_case(&b.share)
        && a.folder == b.folder
}

#[cfg(windows)]
fn open_picked(path: &Path) -> Result<(Share, Chosen)> {
    let (resolved, identity) = normalize_picked_path(path, resolve_mapped_network_path)?;
    let selected = Share::open(&resolved)?;
    // Canonicalization may resolve a parent junction or redirect. Preserve the
    // native picker identity exactly, never transfer the grant to another path.
    let actual = unc(selected.root())?;
    if !same_identity(&identity, &actual) {
        return Err("所选网络目录已重定向。请直接选择实际目录。".into());
    }
    Ok((selected.require_smb()?, actual))
}
#[cfg(not(windows))]
fn open_picked(_: &Path) -> Result<(Share, Chosen)> {
    Err("系统 SMB 文件选择仅支持 Windows。".into())
}

#[tauri::command]
pub async fn smb_pick_folder(
    app: AppHandle,
    window: WebviewWindow,
    smb: State<'_, SmbFiles>,
    hint: Option<SmbFolderHint>,
) -> Result<Option<Chosen>> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Smb)?;
    local_main(&window)?;
    if !cfg!(windows) {
        return Err("系统 SMB 文件选择仅支持 Windows。".into());
    }
    let suggested=hint.as_ref().map(typed_hint_path).transpose()?;
    let guard = smb.start()?;
    let page = smb.0.generation.load(Ordering::Acquire);
    let dialog=app.dialog().file().set_parent(&window).set_title("选取 SMB 共享或映射网络目录");
    let dialog=match suggested{Some(path)=>dialog.set_directory(path),None=>dialog};
    let Some(picked) = dialog.blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| "无效的 SMB 共享位置。")?;
    let ((selection, identity), _guard) = timed(move || Ok((open_picked(&path)?, guard))).await?;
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
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Smb)?;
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
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Smb)?;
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
    #[test]
    fn mapped_picker_resolves_drive_once_and_keeps_the_user_selected_suffix() {
        for local in [
            r"z:\实验记录\器件",
            r"Z:\实验记录\器件",
            r"\\?\z:\实验记录\器件",
        ] {
            let (path, chosen) = normalize_picked_path(Path::new(local), |drive_path, drive| {
                assert_eq!(drive, b'Z');
                assert_eq!(drive_path, Path::new(r"Z:\实验记录\器件"));
                Ok(PathBuf::from(r"\\NAS\测量\授权目录\实验记录\器件"))
            })
            .unwrap();
            assert_eq!(path, Path::new(r"\\NAS\测量\授权目录\实验记录\器件"));
            assert_eq!(chosen.server, "NAS");
            assert_eq!(chosen.share, "测量");
            assert_eq!(chosen.folder, "授权目录/实验记录/器件");
        }
        let (_, root) =
            normalize_picked_path(Path::new(r"Z:\"), |_, _| Ok(PathBuf::from(r"\\NAS\Data")))
                .unwrap();
        assert_eq!(root.folder, "");
        let (_, direct) = normalize_picked_path(Path::new(r"\\NAS\Data"), |_, _| {
            panic!("direct UNC must not consult WNet")
        })
        .unwrap();
        assert_eq!(direct.share, "Data");
    }
    #[test]
    fn canonicalized_folder_cannot_change_server_share_or_selected_root() {
        let chosen = unc(Path::new(r"\\NAS\Data\Scope")).unwrap();
        assert!(same_identity(
            &chosen,
            &unc(Path::new(r"\\?\UNC\nas\data\Scope")).unwrap()
        ));
        for target in [
            r"\\NAS\OTHER\Scope",
            r"\\OTHER\Data\Scope",
            r"\\NAS\Data\Scope-sibling",
            r"\\NAS\Data\scope",
            r"\\NAS\Data",
        ] {
            assert!(!same_identity(&chosen, &unc(Path::new(target)).unwrap()));
        }
    }

    #[test]
    fn case_normalization_never_uses_the_unresolved_drive_or_different_suffix() {
        for path in [
            r"z:relative",
            r"C:\ordinary\..\parent",
            r"\\.\C:\device",
            r"relative",
        ] {
            assert!(normalize_picked_path(Path::new(path), |_, _| panic!(
                "must reject before lookup"
            ))
            .is_err());
        }
        for path in [r"C:\local", r"Z:\disconnected"] {
            assert!(
                normalize_picked_path(Path::new(path), |_, _| Err("not remote".into())).is_err()
            );
        }
        for result in [
            r"C:\local",
            r"\\server@SSL\DavWWWRoot\folder",
            r"\\NAS\data\not-folder",
            r"\\NAS\data\Folder",
            r"\\NAS\data\..\folder",
        ] {
            assert!(
                normalize_picked_path(Path::new(r"Z:\folder"), |_, _| Ok(PathBuf::from(result)))
                    .is_err()
            );
        }
    }
    // Test the actual Windows Shell APIs used by rfd 0.18's SetFolder.
    // The one explicit loopback server is furnished by the guarded caller.
    fn hosted_shell_server_hint(server:&Path,expected:&Chosen){
        use std::os::windows::ffi::OsStrExt;
        use windows::{core::{IUnknown,PCWSTR},
            Win32::{System::Com::{CoInitializeEx,CoUninitialize,CoCreateInstance,CoTaskMemFree,
                COINIT_APARTMENTTHREADED,COINIT_DISABLE_OLE1DDE,CLSCTX_INPROC_SERVER,IBindCtx},
                UI::Shell::{SHCreateItemFromParsingName,FileOpenDialog,IFileDialog,IShellItem,
                IEnumShellItems,BHID_EnumItems,FOS_PICKFOLDERS,SIGDN_DESKTOPABSOLUTEPARSING}}};
        assert_eq!(expected.server,"127.0.0.1");
        let wide=server.as_os_str().encode_wide().chain(Some(0)).collect::<Vec<_>>();
        struct Apartment;
        impl Drop for Apartment{fn drop(&mut self){unsafe{CoUninitialize()}}}
        unsafe{
            CoInitializeEx(None,COINIT_APARTMENTTHREADED|COINIT_DISABLE_OLE1DDE).ok().expect("isolated Shell STA");
            let _apartment=Apartment;
            let folder:IShellItem=SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()),None::<&IBindCtx>).expect("Windows Shell resolves only explicit loopback server");
            let dialog:IFileDialog=CoCreateInstance(&FileOpenDialog,None::<&IUnknown>,CLSCTX_INPROC_SERVER).expect("native folder chooser");
            dialog.SetFolder(&folder).expect("rfd's native SetFolder accepts server-only namespace");
            dialog.SetOptions(FOS_PICKFOLDERS).expect("normal folder options");
            // Enumerate Shell children of exactly that server, not the LAN,
            // using its existing authenticated Windows identity.
            let entries:IEnumShellItems=folder.BindToHandler(None::<&IBindCtx>,&BHID_EnumItems).expect("explicit server shell enumerator");
            let want=format!(r"\\{}\{}",expected.server,expected.share);
            let mut matched=false;
            for _ in 0..2048{
                let mut child=[None];let mut fetched=0u32;
                entries.Next(&mut child,Some(&mut fetched)).expect("enumerate exact server Shell directory");
                if fetched==0{break;}
                let Some(item)=child[0].take()else{panic!("Shell returned empty item")};
                if let Ok(display)=item.GetDisplayName(SIGDN_DESKTOPABSOLUTEPARSING){
                    let name=display.to_string().ok();CoTaskMemFree(Some(display.0.cast()));
                    if name.as_deref().is_some_and(|v|v.trim_end_matches('\\').eq_ignore_ascii_case(&want)){matched=true;break;}
                }
            }
            assert!(matched,"actual native Shell server browse must expose disposable read-only share");
            // No dialog selection or native grant was made by constructing
            // or enumerating this location. The normal picker must return
            // an actual share before any import path is usable.
        }
        println!("PASS actual Windows Shell SetFolder and explicit server-only read-only fixture share enumeration; no grant.");
    }
    #[test]
    #[ignore = "requires an explicitly disposable Windows hosted loopback SMB fixture"]
    fn hosted_loopback_mapped_smb_proof() {
        if std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")
            || std::env::var("DKDS_SMB_PROOF_RUNNER").as_deref()!=Ok("github-hosted"){
            panic!("This proof requires the disposable Windows runner.");
        }
        let drive=std::env::var("DKDS_SMB_PROOF_DRIVE").expect("fixed fixture drive");
        let remote=std::env::var("DKDS_SMB_PROOF_UNC").expect("fixed fixture UNC");
        assert!(drive.len()==2 && drive.as_bytes()[0].is_ascii_uppercase() && drive.as_bytes()[1]==b':');
        let expected=unc(Path::new(&remote)).expect("fixed loopback UNC");
        assert_eq!(expected.server,"127.0.0.1");
        assert!(expected.share.starts_with("dkds-smb-proof-")&&expected.share.len()==47
            &&expected.share[15..].bytes().all(|b|b.is_ascii_hexdigit()));
        assert!(expected.folder.is_empty());
        let picked=PathBuf::from(format!("{drive}\\OrdinalSample"));
        for path in [picked.clone(),PathBuf::from(format!("{}\\OrdinalSample",drive.to_ascii_lowercase()))]{
            let (share,chosen)=open_picked(&path).expect("Windows reports mapped picker as SMB/LanMan");
            assert_eq!(chosen.server,expected.server);
            assert_eq!(chosen.share,expected.share);
            assert_eq!(chosen.folder,"OrdinalSample");
            assert!(share.list("").unwrap().iter().any(|e|e.name=="sample.csv"&&!e.directory));
            let files=share.read(vec!["sample.csv".into()]).unwrap();
            assert_eq!(files[0].base64,"eCx5CjEsMgo=");
            assert!(share.read(vec!["../not-selected.csv".into()]).is_err());
        }
        // Synthetic positive picker selection of the exact typed hint: use
        // the actual SMB handle and same scoped read path. Construction alone grants nothing.
        let fresh=SmbFiles::default();
        let server_hint=typed_hint_path(&SmbFolderHint{server:expected.server.clone(),share:String::new(),folder:String::new()}).unwrap();
        assert!(fresh.current().is_err()&&unc(&server_hint).is_err());
        hosted_shell_server_hint(&server_hint,&expected);
        assert!(fresh.current().is_err(),"Native server browsing did not select or grant any share");
        let typed=typed_hint_path(&SmbFolderHint{server:expected.server.clone(),share:expected.share.clone(),folder:"OrdinalSample".into()}).unwrap();
        assert!(fresh.current().is_err());
        let (scoped,chosen)=open_picked(&typed).expect("Windows SMB/LanMan typed UNC selection");
        assert_eq!(chosen.server,expected.server);
        assert_eq!(chosen.share,expected.share);
        assert_eq!(chosen.folder,"OrdinalSample");
        assert!(scoped.list("").unwrap().iter().any(|e|e.name=="sample.csv"&&!e.directory));
        assert_eq!(scoped.read(vec!["sample.csv".into()]).unwrap()[0].base64,"eCx5CjEsMgo=");
        assert!(scoped.list("..").is_err());
        assert!(scoped.read(vec!["../not-selected.csv".into()]).is_err());
        println!("PASS SMB typed UNC loopback: explicit chosen path, verified SMB/LanMan read and no parent access.");
        // NTFS does not need a case policy change. Replay the real Windows
        // provider path with one ordinal change: this is not the chosen suffix.
        let canonical=resolve_mapped_network_path(&picked,drive.as_bytes()[0]).expect("native provider identity");
        let different=canonical.parent().unwrap().join("ordinalsample");
        assert!(normalize_picked_path(&picked,|_,_|Ok(different)).is_err());
        println!("PASS SMB loopback: Windows reported SMB/LanMan, mapped uppercase/lowercase import and ordinal folder isolation.");
    }

}

#[cfg(test)]
mod typed_hint_tests{
    use super::*;
    fn hint(server:&str,share:&str,folder:&str)->SmbFolderHint{
        SmbFolderHint{server:server.into(),share:share.into(),folder:folder.into()}
    }
    #[test]
    fn typed_unc_hint_is_pure_and_allows_host_ipv4_unicode_folder(){
        assert_eq!(typed_hint_path(&hint("nas-01.local","Data","")).unwrap().to_string_lossy(),r"\\nas-01.local\Data");
        assert_eq!(typed_hint_path(&hint("127.0.0.1","实验 数据","2026/扫描")).unwrap().to_string_lossy(),r"\\127.0.0.1\实验 数据\2026\扫描");
        assert!(typed_hint_path(&hint("100-1-2-3.ipv6-literal.net","C$","folder")).is_ok());
        let server=typed_hint_path(&hint("127.0.0.1","","")).unwrap();
        assert_eq!(server.to_string_lossy(),r"\\127.0.0.1");
        #[cfg(windows)]
        assert!(unc(&server).is_err(),"Server browsing must never grant a share");
        assert!(typed_hint_path(&hint("nas-01.local","","folder")).is_err());
    }
    #[test]
    fn typed_hint_rejects_raw_unc_url_credentials_ads_device_names_traversal(){
        for bad in ["",r"\\server",r"\\?\UNC", "http://nas", "user@nas", "nas:445", "nas/other", ".", "-nas", "nas.", "a..b","999.0.0.1","nas\0"]{
            assert!(typed_hint_path(&hint(bad,"Data","")).is_err(),"{bad:?}");
        }
        for bad in [".", "..", r"a\b", "a/b", "a:stream","a?","IPC$","pipe","mailslot","NUL","COM1","share."," share","share ","a\0"]{
            assert!(typed_hint_path(&hint("nas",bad,"")).is_err(),"{bad:?}");
        }
        for bad in ["/root","root/","a//b","../x","a/../b","a/./b",r"a\b","a:stream","a/NUL","a/COM1","a/COM¹","NUL .txt","a\0"]{
            assert!(typed_hint_path(&hint("nas","Data",bad)).is_err(),"{bad:?}");
        }
        assert!(serde_json::from_str::<SmbFolderHint>(r#"{"server":"nas","share":"Data","password":"secret"}"#).is_err());
        assert!(serde_json::from_str::<SmbFolderHint>(r#"{"server":"nas","share":"Data"}"#).is_ok());
    }
}
