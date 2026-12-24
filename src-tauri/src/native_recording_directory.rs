//! Internal Windows recording directory lease. It is not an invoke
//! command or a recording implementation. Legacy capture still uses its
//! existing path grant; native recording will use only this owned handle.
use std::{
    fs::{File,OpenOptions},
    os::windows::{fs::{MetadataExt,OpenOptionsExt},io::AsRawHandle,ffi::OsStringExt},
    path::{Path,PathBuf,Component,Prefix},
    ffi::OsString,
    sync::Mutex,
};
use windows_sys::Win32::Storage::FileSystem::{
    GetFileInformationByHandle,BY_HANDLE_FILE_INFORMATION,GetFinalPathNameByHandleW,
    GetDriveTypeW,FILE_ATTRIBUTE_REPARSE_POINT,FILE_FLAG_BACKUP_SEMANTICS,
    FILE_FLAG_OPEN_REPARSE_POINT,FILE_SHARE_READ,FILE_SHARE_WRITE,FILE_SHARE_DELETE,
};

type Identity=(u32,u32,u32);
fn identity(file:&File)->Result<Identity,String>{
    let mut info:BY_HANDLE_FILE_INFORMATION=unsafe{std::mem::zeroed()};
    if unsafe{GetFileInformationByHandle(file.as_raw_handle().cast(),&mut info)}==0{
        return Err("无法确认录屏文件夹身份。".into());
    }
    Ok((info.dwVolumeSerialNumber,info.nFileIndexHigh,info.nFileIndexLow))
}
fn handle_path(file:&File)->Result<PathBuf,String>{
    let mut name=vec![0u16;32768];
    let n=unsafe{GetFinalPathNameByHandleW(file.as_raw_handle().cast(),name.as_mut_ptr(),name.len() as u32,0)};
    if n==0||n as usize>=name.len(){return Err("无法确认本地录屏文件夹。".into());}
    Ok(PathBuf::from(OsString::from_wide(&name[..n as usize])))
}
fn validate_directory(file:&File)->Result<Identity,String>{
    let meta=file.metadata().map_err(|_|"无法确认录屏文件夹。")?;
    if !meta.is_dir()||meta.file_attributes()&FILE_ATTRIBUTE_REPARSE_POINT!=0{
        return Err("原生录屏要求非重解析点文件夹。".into());
    }
    let path=handle_path(file)?;
    let drive=match path.components().next(){
        Some(Component::Prefix(prefix))=>match prefix.kind(){
            Prefix::Disk(d)|Prefix::VerbatimDisk(d)=>d,
            _=>return Err("原生录屏仅支持本地磁盘文件夹。".into()),
        },
        _=>return Err("无法确认本地录屏文件夹。".into()),
    };
    let drive_root=[u16::from(drive),u16::from(b':'),u16::from(b'\\'),0];
    // DRIVE_REMOVABLE=2, DRIVE_FIXED=3. Reject UNC/mapped network,
    // unknown, optical, RAM disk and volume GUID paths; legacy remains.
    if !matches!(unsafe{GetDriveTypeW(drive_root.as_ptr())},2|3){
        return Err("原生录屏仅支持本地可写磁盘。".into());
    }
    identity(file)
}

pub(crate) struct NativeDirectoryLease {
    page:u64,
    identity:Identity,
    retained:Mutex<Option<File>>,
}
impl NativeDirectoryLease {
    // Only the trusted native picker may supply this path. Opening the final
    // component as-is rejects symlinks/junctions instead of following them.
    // Delete sharing is intentional: merely selecting a legacy capture folder
    // must not block Explorer rename. Native file creation later uses only
    // the authorized directory handle, never the original pathname.
    pub(crate) fn open(selected:&Path,page:u64)->Result<Self,String>{
        let file=OpenOptions::new().read(true).write(true)
            .share_mode(FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT)
            .open(selected).map_err(|_|"无法为原生录屏保留文件夹。")?;
        let identity=validate_directory(&file)?;
        Ok(Self{page,identity,retained:Mutex::new(Some(file))})
    }

    // Callback must perform only the bounded native handle operation, must
    // not call into CaptureState or re-enter this lease, and cannot retain a
    // borrowed handle. Revocation serializes with this exact operation.
    // The recording controller must separately revalidate page/session
    // before publication after any longer-running native work.
    pub(crate) fn with_live<T>(&self,page:u64,f:impl FnOnce(&File)->Result<T,String>)->Result<T,String>{
        if page!=self.page{return Err("原生录屏文件夹授权已失效。".into());}
        let retained=self.retained.lock().map_err(|_|"原生录屏文件夹授权不可用。")?;
        let file=retained.as_ref().ok_or("原生录屏文件夹授权已失效。")?;
        if validate_directory(file)?!=self.identity{
            return Err("原生录屏文件夹身份已改变。".into());
        }
        f(file)
    }
    // Verify the native picker handle still refers to the path that the
    // existing legacy UI will display. This is only a consistency witness;
    // new recorders must never reopen this path.
    pub(crate) fn matches_display_path(&self,page:u64,path:&Path)->bool{
        self.with_live(page,|file|Ok(handle_path(file)?.as_path()==path)).unwrap_or(false)
    }
    pub(crate) fn revoke(&self){
        // Drop the owned handle even if a poisoned mutex was encountered.
        match self.retained.lock(){
            Ok(mut retained)=>{retained.take();}
            Err(poisoned)=>{poisoned.into_inner().take();}
        }
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn native_directory_lease_preserves_identity_and_revokes_all_holders(){
        let sandbox=tempfile::tempdir().unwrap();
        let selected=sandbox.path().join("selected");
        let moved=sandbox.path().join("moved");
        std::fs::create_dir(&selected).unwrap();
        let lease=std::sync::Arc::new(NativeDirectoryLease::open(&selected,7).unwrap());
        let clone=lease.clone();
        let original=lease.with_live(7,identity).unwrap();
        assert!(lease.with_live(8,|_|Ok(())).is_err());
        // A folder selection alone must not prevent ordinary rename. On a
        // supported local filesystem, the old handle follows the original
        // identity, never an unrelated directory at the old pathname.
        std::fs::rename(&selected,&moved).unwrap();
        std::fs::create_dir(&selected).unwrap();
        assert_eq!(clone.with_live(7,identity).unwrap(),original);
        let replacement=NativeDirectoryLease::open(&selected,7).unwrap();
        assert_ne!(replacement.with_live(7,identity).unwrap(),original);
        lease.revoke();
        assert!(clone.with_live(7,|_|Ok(())).is_err());
        assert!(replacement.with_live(7,|_|Ok(())).is_ok());
        replacement.revoke();
    }
    #[test]
    fn native_directory_lease_rejects_regular_file_and_final_reparse_if_available(){
        let sandbox=tempfile::tempdir().unwrap();
        let file=sandbox.path().join("not-a-directory");
        std::fs::write(&file,b"original").unwrap();
        assert!(NativeDirectoryLease::open(&file,1).is_err());
        let actual=sandbox.path().join("actual");
        let link=sandbox.path().join("link");
        std::fs::create_dir(&actual).unwrap();
        // Windows developer mode/privileges vary; if fixture symlink creation
        // is supported, an actual final reparse point must be refused.
        if std::os::windows::fs::symlink_dir(&actual,&link).is_ok(){
            assert!(NativeDirectoryLease::open(&link,1).is_err());
        }
        assert_eq!(std::fs::read(&file).unwrap(),b"original");
    }
}
