//! Exact bounded Windows reads for the two native paired account files and
//! the existing exclusive owner lock. No DPAPI format or mutation authority.
#![cfg(windows)]
use std::{fs,io::{self,Read},os::windows::{ffi::OsStringExt,fs::{MetadataExt,OpenOptionsExt},io::AsRawHandle},path::{Path,PathBuf}};
use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
const REPARSE:u32=0x0400;
pub(crate) const OPEN_REPARSE_POINT:u32=0x00200000;
fn denied()->io::Error{io::Error::new(io::ErrorKind::PermissionDenied,"Invalid exact paired account file")}
fn ordinary(meta:&fs::Metadata)->bool{!meta.file_type().is_symlink()&&meta.file_attributes()&REPARSE==0}
fn canonical_directory(path:&Path)->io::Result<PathBuf>{
    let meta=fs::symlink_metadata(path)?;
    if !ordinary(&meta)||!meta.is_dir(){return Err(denied())}
    fs::canonicalize(path)
}
fn opened_path(file:&fs::File)->io::Result<PathBuf>{
    let mut buffer=[0u16;32768];
    let count=unsafe{GetFinalPathNameByHandleW(file.as_raw_handle() as _,buffer.as_mut_ptr(),buffer.len() as u32,0)};
    if count==0||count as usize>=buffer.len(){return Err(denied())}
    Ok(PathBuf::from(std::ffi::OsString::from_wide(&buffer[..count as usize])))
}
pub(crate) fn checked_directory_handle(path:&Path,file:&fs::File)->io::Result<()>{
    let expected=canonical_directory(path)?;
    let meta=file.metadata()?;
    if !ordinary(&meta)||!meta.is_dir()||opened_path(file)?!=expected{return Err(denied())}
    Ok(())
}
fn checked_child(root:&Path,name:&str,file:&fs::File)->io::Result<fs::Metadata>{
    if !matches!(name,"mcp-device-key.dpapi"|"mcp-peer-trust.dpapi"|"peer-owner.lock"){return Err(denied())}
    let parent=canonical_directory(root)?;
    let actual=opened_path(file)?;
    let expected=parent.join(name);
    let meta=file.metadata()?;
    if actual!=expected||!ordinary(&meta)||!meta.is_file(){return Err(denied())}
    Ok(meta)
}
pub(crate) fn checked_lock(root:&Path,file:&fs::File)->io::Result<()>{
    checked_child(root,"peer-owner.lock",file).map(|_|())
}
pub(crate) fn read_optional(root:&Path,name:&str)->io::Result<Option<Vec<u8>>>{
    let maximum=match name{"mcp-device-key.dpapi"=>4096,"mcp-peer-trust.dpapi"=>32*1024,_=>return Err(denied())};
    let path=root.join(name);
    let prior=match fs::symlink_metadata(&path){
        Ok(meta)=>meta,
        Err(e)if e.kind()==io::ErrorKind::NotFound=>return Ok(None),
        Err(e)=>return Err(e),
    };
    if !ordinary(&prior)||!prior.is_file()||prior.len()>maximum as u64{return Err(denied())}
    let file=fs::OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT).open(&path)?;
    let meta=checked_child(root,name,&file)?;
    if meta.len()>maximum as u64{return Err(denied())}
    let mut bytes=Vec::with_capacity(meta.len() as usize);
    file.take(maximum as u64+1).read_to_end(&mut bytes)?;
    if bytes.len()>maximum||bytes.len() as u64!=meta.len(){return Err(denied())}
    Ok(Some(bytes))
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn exact_account_read_is_bounded_and_does_not_create_or_modify(){
        let dir=tempfile::tempdir().unwrap();let root=dir.path();
        assert!(read_optional(root,"mcp-device-key.dpapi").unwrap().is_none());
        let key=root.join("mcp-device-key.dpapi");let trust=root.join("mcp-peer-trust.dpapi");
        fs::write(&key,b"synthetic sealed bytes").unwrap();
        assert_eq!(read_optional(root,"mcp-device-key.dpapi").unwrap().unwrap(),b"synthetic sealed bytes");
        let wrong=fs::File::open(&key).unwrap();assert!(checked_child(root,"mcp-peer-trust.dpapi",&wrong).is_err());
        assert!(read_optional(root,"other").is_err());drop(wrong);
        fs::write(&key,vec![1;4097]).unwrap();fs::write(&trust,vec![2;32769]).unwrap();
        assert!(read_optional(root,"mcp-device-key.dpapi").is_err());assert!(read_optional(root,"mcp-peer-trust.dpapi").is_err());
        assert_eq!(fs::metadata(&key).unwrap().len(),4097);assert_eq!(fs::metadata(&trust).unwrap().len(),32769);
    }
    #[test]
    fn direct_reparse_account_child_denied_and_target_preserved(){
        let dir=tempfile::tempdir().unwrap();let root=dir.path();let outside=root.join("outside");
        fs::write(&outside,b"outside synthetic bytes").unwrap();
        let key=root.join("mcp-device-key.dpapi");
        std::os::windows::fs::symlink_file(&outside,&key).expect("native Windows reparse fixture");
        assert!(read_optional(root,"mcp-device-key.dpapi").is_err());
        assert_eq!(fs::read(&outside).unwrap(),b"outside synthetic bytes");
        assert!(fs::symlink_metadata(&key).unwrap().file_type().is_symlink());
    }
}
