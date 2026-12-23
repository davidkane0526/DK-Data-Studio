#[cfg(windows)]
pub(crate) fn open_directory(directory: &std::path::Path) -> Result<(),String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::{w, PCWSTR},
        Win32::{
            System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
            UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        },
    };
    // Use a folder verb, not a shell command line. Initialize the apartment
    // on the worker thread for shell extensions and release it on that same thread.
    let path:Vec<u16>=directory.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let apartment=unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
    apartment.ok().map_err(|_| "无法初始化 Windows 文件资源管理器。".to_owned())?;
    let result=unsafe {
        let opened=ShellExecuteW(None,w!("explore"),PCWSTR(path.as_ptr()),PCWSTR::null(),PCWSTR::null(),SW_SHOWNORMAL);
        CoUninitialize();
        opened.0 as isize
    };
    if result <= 32 { return Err("Windows 文件资源管理器未打开目录。".into()); }
    Ok(())
}
