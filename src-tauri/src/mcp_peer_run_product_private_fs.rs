//! Profile-private directory/file primitives for independent synthetic proof.
//! Trusted caller supplies native app-data directory, NEVER renderer/env path.
//! Windows ACL implementation requires native CI before production approval.
use std::{fs::{self,File,OpenOptions,Metadata},io,path::{Path,PathBuf}};
pub(super) const MANAGER:&str="paired-run-control-v1";
fn bad(s:&'static str)->io::Error{io::Error::new(io::ErrorKind::PermissionDenied,s)}
fn link(m:&Metadata)->bool{
    if m.file_type().is_symlink(){return true}
    #[cfg(windows)]{use std::os::windows::fs::MetadataExt;if m.file_attributes()&0x400!=0{return true}}
    false
}
pub(super) fn valid_scope_name(s:&str)->bool{
    let Some(id)=s.strip_prefix("scope-")else{return false};
    id.len()==32&&id.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))&&id.bytes().any(|b|b!=b'0')
}
fn ordinary_dir(path:&Path)->io::Result<PathBuf>{
    let m=fs::symlink_metadata(path)?;
    if !m.is_dir()||link(&m){return Err(bad("unsafe directory/reparse"))}
    fs::canonicalize(path)
}
fn open_directory(path:&Path)->io::Result<File>{
    let mut o=OpenOptions::new();o.read(true);
    #[cfg(unix)]{use std::os::unix::fs::OpenOptionsExt;o.custom_flags(libc::O_NOFOLLOW|libc::O_DIRECTORY);}
    #[cfg(windows)]{use std::os::windows::fs::OpenOptionsExt;
        // BACKUP_SEMANTICS | OPEN_REPARSE_POINT; allow read/write sharing,
        // not DELETE, while the directory identity is held.
        o.custom_flags(0x0200_0000|0x0020_0000).share_mode(3);
    }
    let f=o.open(path)?;let m=f.metadata()?;
    if !m.is_dir()||link(&m){return Err(bad("unsafe directory handle"))}Ok(f)
}
#[cfg(unix)]
fn private_owner(m:&Metadata,private:bool)->io::Result<()>{
    use std::os::unix::fs::MetadataExt;
    // SAFETY: geteuid is a no-argument OS credential query, no pointers.
    if m.uid()!=unsafe{libc::geteuid()}||private&&m.mode()&0o077!=0{return Err(bad("not private current-user storage"))}
    Ok(())
}
pub(super) struct HeldDir{path:PathBuf,file:File,private:bool}
impl HeldDir{
    /// Profile root is an OS-selected native directory, containing the fixed
    /// private subtree. Do not rewrite its existing permissions.
    pub(super) fn profile(path:&Path)->io::Result<Self>{Self::open(path,false)}
    pub(super) fn private(path:&Path)->io::Result<Self>{Self::open(path,true)}
    fn open(path:&Path,private:bool)->io::Result<Self>{
        let path=ordinary_dir(path)?;let file=open_directory(&path)?;
        let out=Self{path,file,private};out.check()?;Ok(out)
    }
    pub(super) fn path(&self)->&Path{&self.path}
    pub(super) fn check(&self)->io::Result<()>{
        if ordinary_dir(&self.path)?!=self.path{return Err(bad("directory path changed"))}
        #[cfg(unix)]{
            use std::os::unix::fs::MetadataExt;
            let live=fs::symlink_metadata(&self.path)?;let held=self.file.metadata()?;
            if live.dev()!=held.dev()||live.ino()!=held.ino(){return Err(bad("directory identity changed"))}
            private_owner(&held,self.private)?;
        }
        #[cfg(windows)]{
            windows_acl::verify_handle(&self.file,&self.path,true,self.private)?;
            // Current path identity must still resolve to the held directory.
            let live=open_directory(&self.path)?;
            if windows_acl::file_identity(&live)?!=windows_acl::file_identity(&self.file)?{return Err(bad("directory identity changed"))}
        }
        #[cfg(not(any(unix,windows)))]return Err(bad("private directory verification unsupported"));
        Ok(())
    }
    pub(super) fn create_private_child(&self,name:&str)->io::Result<Self>{
        self.check()?;if name!=MANAGER&&!valid_scope_name(name){return Err(bad("invalid fixed directory name"))}
        let path=self.path.join(name);
        #[cfg(unix)]{use std::os::unix::fs::DirBuilderExt;fs::DirBuilder::new().mode(0o700).create(&path)?;}
        #[cfg(windows)]windows_acl::create_private_dir(&path)?;
        #[cfg(not(any(unix,windows)))]return Err(bad("private creation unsupported"));
        let out=Self::private(&path)?;
        if out.path.parent()!=Some(self.path()){return Err(bad("private child escaped parent"))}
        self.check()?;Ok(out)
    }
    pub(super) fn open_private_child(&self,name:&str)->io::Result<Self>{
        self.check()?;if name!=MANAGER&&!valid_scope_name(name){return Err(bad("invalid fixed directory name"))}
        let out=Self::private(&self.path.join(name))?;
        if out.path.parent()!=Some(self.path()){return Err(bad("private child escaped parent"))}
        self.check()?;Ok(out)
    }
}
fn allowed_file(name:&str)->bool{matches!(name,"manager.lock"|"scope.meta"|"paired-run-control-v1.lock"|"paired-run-control-v1.log"|"paired-run-control-v1.anchor")}
pub(super) fn open_private_file(dir:&HeldDir,name:&str,create:bool,append:bool)->io::Result<File>{
    dir.check()?;if !dir.private||!allowed_file(name){return Err(bad("invalid fixed private file"))}
    let path=dir.path().join(name);
    if !create{
        let m=fs::symlink_metadata(&path)?;
        if !m.is_file()||link(&m){return Err(bad("not ordinary private file"))}
    }
    let mut o=OpenOptions::new();o.read(true).write(true).create_new(create);if append{o.append(true);}
    #[cfg(unix)]{use std::os::unix::fs::OpenOptionsExt;o.custom_flags(libc::O_NOFOLLOW).mode(0o600);}
    #[cfg(windows)]{use std::os::windows::fs::OpenOptionsExt;o.share_mode(0).custom_flags(0x0020_0000);}
    #[cfg(windows)]let f=if create{windows_acl::create_private_file(&path)?}else{o.open(&path)?};
    #[cfg(not(windows))]let f=o.open(&path)?;
    let m=f.metadata()?;
    if !m.is_file()||link(&m){return Err(bad("unsafe private file handle"))}
    #[cfg(unix)]{use std::os::unix::fs::MetadataExt;private_owner(&m,true)?;
        let p=fs::symlink_metadata(&path)?;
        if m.nlink()!=1||p.dev()!=m.dev()||p.ino()!=m.ino(){return Err(bad("hard-linked/private file identity changed"))}
    }
    #[cfg(windows)]windows_acl::verify_handle(&f,&path,false,true)?;
    dir.check()?;Ok(f)
}
pub(super) fn check_private_file(dir:&HeldDir,name:&str,f:&File)->io::Result<()>{
    dir.check()?;if !dir.private||!allowed_file(name){return Err(bad("invalid fixed private file"))}
    let path=dir.path().join(name);let m=f.metadata()?;
    if !m.is_file()||link(&m){return Err(bad("unsafe held private file"))}
    #[cfg(unix)]{
        use std::os::unix::fs::MetadataExt;private_owner(&m,true)?;
        let p=fs::symlink_metadata(&path)?;
        if m.nlink()!=1||p.dev()!=m.dev()||p.ino()!=m.ino(){return Err(bad("held private file identity changed"))}
    }
    #[cfg(windows)]windows_acl::verify_handle(f,&path,false,true)?;
    Ok(())
}
fn scope_directory(root:&Path)->io::Result<HeldDir>{
    let scope_name=root.file_name().and_then(|x|x.to_str()).filter(|s|valid_scope_name(s)).ok_or_else(||bad("invalid native scope name"))?;
    let manager=root.parent().ok_or_else(||bad("missing manager"))?;
    if manager.file_name().and_then(|x|x.to_str())!=Some(MANAGER){return Err(bad("invalid private manager parent"))}
    let profile=HeldDir::profile(manager.parent().ok_or_else(||bad("missing app profile"))?)?;
    let manager=profile.open_private_child(MANAGER)?;
    manager.open_private_child(scope_name)
}
pub(super) fn check_scope_file(root:&Path,name:&str,file:&File)->io::Result<()>{
    let dir=scope_directory(root)?;check_private_file(&dir,name,file)
}
pub(super) fn open_scope_file(root:&Path,name:&str,create:bool,append:bool)->io::Result<File>{
    let dir=scope_directory(root)?;open_private_file(&dir,name,create,append)
}
#[cfg(unix)]
pub(super) fn sync_dir(dir:&HeldDir)->io::Result<()>{dir.check()?;dir.file.sync_all()}
#[cfg(not(unix))]
pub(super) fn sync_dir(dir:&HeldDir)->io::Result<()>{dir.check()} // Windows directory power-loss guarantee not claimed.

#[cfg(windows)]
mod windows_acl{
    use super::*;
    use std::{ffi::{c_void,OsString},mem::{size_of,MaybeUninit},os::windows::{ffi::{OsStrExt,OsStringExt},io::{AsRawHandle,FromRawHandle}},ptr};
    use windows_sys::Win32::{
        Foundation::{CloseHandle,LocalFree,HANDLE,INVALID_HANDLE_VALUE},
        Security::{GetTokenInformation,TokenUser,TOKEN_QUERY,TOKEN_USER,GetAce,GetSecurityDescriptorControl,IsValidSid,GetLengthSid,
            ACCESS_ALLOWED_ACE,ACE_HEADER,ACL,OWNER_SECURITY_INFORMATION,DACL_SECURITY_INFORMATION,
            PSECURITY_DESCRIPTOR,PSID,SECURITY_ATTRIBUTES},
        Security::Authorization::{ConvertSidToStringSidW,ConvertStringSecurityDescriptorToSecurityDescriptorW,GetSecurityInfo,SE_FILE_OBJECT},
        System::Threading::{GetCurrentProcess,OpenProcessToken},
        Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION,GetFileInformationByHandle,GetFinalPathNameByHandleW,CreateDirectoryW,CreateFileW,CREATE_NEW}
    };
    // All FFI is local file/security metadata or fixed directory creation.
    // No privilege changes, external command, credentials, or user profile
    // changes outside the newly created fixed secure subtree.
    struct OwnedHandle(HANDLE);
    impl Drop for OwnedHandle{fn drop(&mut self){unsafe{CloseHandle(self.0);}}}
    struct LocalMem(*mut c_void);
    impl Drop for LocalMem{fn drop(&mut self){if !self.0.is_null(){unsafe{LocalFree(self.0);}}}}
    fn sid_string(sid:PSID)->io::Result<String>{
        if sid.is_null()||unsafe{IsValidSid(sid)}==0{return Err(bad("invalid SID"))}
        let mut out=ptr::null_mut();if unsafe{ConvertSidToStringSidW(sid,&mut out)}==0{return Err(io::Error::last_os_error())}
        let _guard=LocalMem(out.cast());
        let mut n=0;unsafe{while n<256&&*out.add(n)!=0{n+=1}}
        if n==0||n==256{return Err(bad("invalid SID length"))}
        String::from_utf16(unsafe{std::slice::from_raw_parts(out,n)}).map_err(|_|bad("invalid SID string"))
    }
    fn user_sid()->io::Result<String>{
        let mut token:HANDLE=ptr::null_mut();
        if unsafe{OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&mut token)}==0{return Err(io::Error::last_os_error())}
        let _token=OwnedHandle(token);let mut bytes=0;
        unsafe{GetTokenInformation(token,TokenUser,ptr::null_mut(),0,&mut bytes);}
        if bytes<size_of::<TOKEN_USER>() as u32||bytes>65536{return Err(bad("invalid token metadata size"))}
        let mut buf=vec![0usize;(bytes as usize).div_ceil(size_of::<usize>())];
        if unsafe{GetTokenInformation(token,TokenUser,buf.as_mut_ptr().cast(),bytes,&mut bytes)}==0{return Err(io::Error::last_os_error())}
        let user=unsafe{&*(buf.as_ptr().cast::<TOKEN_USER>())};sid_string(user.User.Sid)
    }
    fn wide(path:&Path)->Vec<u16>{path.as_os_str().encode_wide().chain(Some(0)).collect()}
    pub(super) fn create_private_dir(path:&Path)->io::Result<()>{
        let sid=user_sid()?;
        // Protected DACL fixed to the native current-user SID + LocalSystem,
        // inheritable to ordinary future children, no admin/group/everyone ACE.
        let sddl=format!("O:{sid}D:P(A;OICI;FA;;;{sid})(A;OICI;FA;;;SY)");
        let w=sddl.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
        let mut sd:PSECURITY_DESCRIPTOR=ptr::null_mut();
        if unsafe{ConvertStringSecurityDescriptorToSecurityDescriptorW(w.as_ptr(),1,&mut sd,ptr::null_mut())}==0{return Err(io::Error::last_os_error())}
        let _sd=LocalMem(sd);
        let attrs=SECURITY_ATTRIBUTES{nLength:size_of::<SECURITY_ATTRIBUTES>()as u32,lpSecurityDescriptor:sd,bInheritHandle:0};
        let path=wide(path);
        if unsafe{CreateDirectoryW(path.as_ptr(),&attrs)}==0{return Err(io::Error::last_os_error())}Ok(())
    }
    pub(super) fn create_private_file(path:&Path)->io::Result<File>{
        let sid=user_sid()?;
        // Explicit file OWNER + protected DACL as well; do not rely on
        // the process's default owner or default inherited file ACL.
        let sddl=format!("O:{sid}D:P(A;;FA;;;{sid})(A;;FA;;;SY)");
        let w=sddl.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
        let mut sd:PSECURITY_DESCRIPTOR=ptr::null_mut();
        if unsafe{ConvertStringSecurityDescriptorToSecurityDescriptorW(w.as_ptr(),1,&mut sd,ptr::null_mut())}==0{return Err(io::Error::last_os_error())}
        let _sd=LocalMem(sd);
        let attrs=SECURITY_ATTRIBUTES{nLength:size_of::<SECURITY_ATTRIBUTES>()as u32,lpSecurityDescriptor:sd,bInheritHandle:0};
        let path=wide(path);
        // CREATE_NEW, exclusive read/write, OPEN_REPARSE_POINT; journal
        // explicitly seeks to end under its exclusive writer before append.
        let h=unsafe{CreateFileW(path.as_ptr(),0x8000_0000|0x4000_0000,0,&attrs,CREATE_NEW,0x80|0x0020_0000,ptr::null_mut())};
        if h==INVALID_HANDLE_VALUE{return Err(io::Error::last_os_error())}
        Ok(unsafe{File::from_raw_handle(h.cast())})
    }
    fn info(file:&File)->io::Result<BY_HANDLE_FILE_INFORMATION>{
        let mut i=MaybeUninit::uninit();
        if unsafe{GetFileInformationByHandle(file.as_raw_handle().cast(),i.as_mut_ptr())}==0{return Err(io::Error::last_os_error())}
        Ok(unsafe{i.assume_init()})
    }
    pub(super) fn file_identity(file:&File)->io::Result<(u32,u64)>{
        let i=info(file)?;let id=(u64::from(i.nFileIndexHigh)<<32)|u64::from(i.nFileIndexLow);
        if id==0{return Err(bad("missing file identity"))}Ok((i.dwVolumeSerialNumber,id))
    }
    fn final_path(file:&File)->io::Result<PathBuf>{
        let mut buf=vec![0u16;32768];
        let n=unsafe{GetFinalPathNameByHandleW(file.as_raw_handle().cast(),buf.as_mut_ptr(),buf.len() as u32,0)};
        if n==0||n as usize>=buf.len(){return Err(bad("missing final file path"))}
        Ok(PathBuf::from(OsString::from_wide(&buf[..n as usize])))
    }
    pub(super) fn verify_handle(file:&File,path:&Path,dir:bool,private:bool)->io::Result<()>{
        let i=info(file)?;
        if i.dwFileAttributes&0x400!=0||!dir&&i.nNumberOfLinks!=1||final_path(file)?!=path{
            return Err(bad("file handle escaped/reparse/hardlink"))
        }
        let user=user_sid()?;
        let mut owner:PSID=ptr::null_mut();let mut acl:*mut ACL=ptr::null_mut();let mut sd:PSECURITY_DESCRIPTOR=ptr::null_mut();
        let result=unsafe{GetSecurityInfo(file.as_raw_handle().cast(),SE_FILE_OBJECT,OWNER_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION,&mut owner,ptr::null_mut(),&mut acl,ptr::null_mut(),&mut sd)};
        let _sd=LocalMem(sd);
        if result!=0{return Err(io::Error::from_raw_os_error(result as i32))}
        if sid_string(owner)?!=user{return Err(bad("file not current-user owned"))}
        if !private{return Ok(())}
        if acl.is_null(){return Err(bad("null DACL"))}
        let mut control=0u16;let mut rev=0;
        if unsafe{GetSecurityDescriptorControl(sd,&mut control,&mut rev)}==0{return Err(io::Error::last_os_error())}
        if control&0x1000==0{return Err(bad("private ACL not protected"))}
        let count=unsafe{(*acl).AceCount};
        if count==0||count>16{return Err(bad("unexpected private ACL shape"))}
        let(mut seen_user,mut seen_system)=(false,false);
        for idx in 0..u32::from(count){
            let mut ace:*mut c_void=ptr::null_mut();
            if unsafe{GetAce(acl,idx,&mut ace)}==0||ace.is_null(){return Err(bad("missing ACL entry"))}
            let h=unsafe{&*ace.cast::<ACE_HEADER>()};
            if h.AceType!=0||(h.AceSize as usize)<16||h.AceFlags&0x08!=0{return Err(bad("unexpected private ACL entry"))}
            if dir&&h.AceFlags&3!=3{return Err(bad("private ACL not inheritable"))}
            let a=unsafe{&*ace.cast::<ACCESS_ALLOWED_ACE>()};
            let sid=ptr::addr_of!(a.SidStart).cast_mut().cast();
            let sid_len=unsafe{GetLengthSid(sid)}as usize;
            if sid_len==0||sid_len+8>h.AceSize as usize||a.Mask&0x001f01ff!=0x001f01ff{return Err(bad("invalid private ACL rights"))}
            let who=sid_string(sid)?;
            if who==user{seen_user=true}else if who=="S-1-5-18"{seen_system=true}else{return Err(bad("unexpected private ACL trustee"))}
        }
        if !seen_user||!seen_system{return Err(bad("missing expected private ACL trustee"))}
        Ok(())
    }
}
