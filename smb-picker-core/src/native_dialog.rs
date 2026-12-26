//! Independent Windows folder chooser. No incoming filesystem path, shell
//! command or credential fields. The selected IShellItem is the ONLY root input.
use std::path::PathBuf;
use windows::{
    core::{w, HRESULT},
    Win32::{
        Foundation::HWND,
        System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
        UI::Shell::{FileOpenDialog, IFileOpenDialog, FOS_PICKFOLDERS, FOS_FORCEFILESYSTEM,
            FOS_PATHMUSTEXIST, FOS_NOCHANGEDIR, FOS_DONTADDTORECENT, FOS_NODEREFERENCELINKS,
            SIGDN_FILESYSPATH},
    },
};
type Result<T> = std::result::Result<T, String>;
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) { unsafe { CoUninitialize(); } }
}
pub(super) fn pick(owner: HWND) -> Result<Option<PathBuf>> {
    if owner.0.is_null() { return Err("Missing native picker owner.".into()); }
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) }
        .ok().map_err(|_| "Cannot initialize Windows folder picker.".to_owned())?;
    let _apartment = Apartment;
    let dialog: IFileOpenDialog = unsafe { CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER) }
        .map_err(|_| "Cannot create Windows folder picker.".to_owned())?;
    // No saved or caller-supplied starting path. Windows supplies the namespace
    // UI and any OS-managed existing network credentials.
    unsafe {
        dialog.SetOptions(FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST
            | FOS_NOCHANGEDIR | FOS_DONTADDTORECENT | FOS_NODEREFERENCELINKS)
            .map_err(|_| "Cannot configure Windows folder picker.".to_owned())?;
        dialog.SetTitle(w!("DKDS scoped SMB folder picker"))
            .map_err(|_| "Cannot configure Windows folder picker.".to_owned())?;
        dialog.SetOkButtonLabel(w!("Select scoped folder"))
            .map_err(|_| "Cannot configure Windows folder picker.".to_owned())?;
        match dialog.Show(Some(owner)) {
            Ok(()) => {},
            Err(error) if error.code() == HRESULT(0x800704c7u32 as i32) => return Ok(None),
            Err(_) => return Err("Windows folder picker failed.".into()),
        }
        let item = dialog.GetResult().map_err(|_| "Missing native selection.".to_owned())?;
        let raw = item.GetDisplayName(SIGDN_FILESYSPATH)
            .map_err(|_| "Select an ordinary Windows filesystem directory.".to_owned())?;
        // This OS-allocated string is released before releasing the shell item.
        let value = raw.to_string();
        CoTaskMemFree(Some(raw.0.cast()));
        let value = value.map_err(|_| "Invalid native folder selection.".to_owned())?;
        if value.is_empty() || value.encode_utf16().count() > 32766 {
            return Err("Invalid native folder selection.".into());
        }
        Ok(Some(PathBuf::from(value)))
    }
}
