use crate::{
    local_main,
    smb_files::{Entry, RemoteFile, Share},
    smb_selection::{Chosen, SmbFolderHint, open_picked, typed_hint_path},
};
use std::{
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
    use crate::smb_selection::{unc, normalize_picked_path, resolve_mapped_network_path, same_identity};
    use std::path::{Path, PathBuf};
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
    #[cfg(windows)] use crate::smb_selection::unc;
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
