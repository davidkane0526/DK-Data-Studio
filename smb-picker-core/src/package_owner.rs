//! Independent production SMB picker packaged-parent identity. No startup,
//! listener, credential access, renderer control or fixture admission.
//! A signed helper is built only after Electron's unpacked app bytes exist.
use serde::{Deserialize,Serialize};
use sha2::{Digest,Sha256};
use std::{fs,io::Read,path::{Path,PathBuf}};
use crate::package_family::ProductFamily;
const HELPER_EXE:&str="dkds-smb-picker-host.exe";
const MAX_BINARY:u64=512*1024*1024;
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct PackageSeal{
    family:ProductFamily,version:String,parent_sha256:[u8;32],asar_sha256:[u8;32],
}
fn hex32(value:&str)->Option<[u8;32]>{
    if value.len()!=64||!value.bytes().all(|b|b.is_ascii_hexdigit()&&!b.is_ascii_uppercase()){return None}
    let mut out=[0;32];for(i,x)in out.iter_mut().enumerate(){*x=u8::from_str_radix(&value[i*2..i*2+2],16).ok()?;}
    (out!=[0;32]).then_some(out)
}
fn version(value:&str)->bool{
    value.len()<=32&&value.split('.').count()==3&&value.split('.').all(|part|!part.is_empty()&&(part.len()==1||!part.starts_with('0'))&&part.bytes().all(|b|b.is_ascii_digit())&&part.parse::<u32>().is_ok())
}
impl PackageSeal{
    pub(crate) fn checked(family:ProductFamily,version_text:&str,parent_sha256:&str,asar_sha256:&str)->Option<Self>{
        if !version(version_text){return None}
        Some(Self{family,version:version_text.into(),parent_sha256:hex32(parent_sha256)?,asar_sha256:hex32(asar_sha256)?})
    }
    pub(crate) fn embedded()->Option<Self>{
        Self::checked(ProductFamily::embedded()?,option_env!("DKDS_ELECTRON_PACKAGE_VERSION")?,option_env!("DKDS_ELECTRON_PARENT_SHA256")?,option_env!("DKDS_ELECTRON_ASAR_SHA256")?)
    }
    pub(crate) fn version(&self)->&str{&self.version}
    pub(crate) fn verify(&self,paths:&PackagePaths)->bool{
        self.open_verified(paths).is_some()
    }
    // Keep both exact opened file identities alive for the native owner
    // lifetime. On Windows their read-only share mode denies write/delete;
    // an updater can proceed once the actual owner/session has closed.
    fn open_verified(&self,paths:&PackagePaths)->Option<SealedFiles>{
        if paths.family!=self.family{return None}
        let parent=SealedFile::open(&paths.parent)?;
        let asar=SealedFile::open(&paths.asar)?;
        if parent.sha256!=self.parent_sha256||asar.sha256!=self.asar_sha256{return None}
        Some(SealedFiles{_parent:parent,_asar:asar})
    }
}
pub(crate) fn verified_installed_seal()->Option<String>{
    let seal=PackageSeal::embedded()?;
    let paths=PackagePaths::from_helper(seal.family,&std::env::current_exe().ok()?)?;
    if !seal.verify(&paths){return None}
    let hex=|bytes:[u8;32]|bytes.iter().map(|b|format!("{b:02x}")).collect::<String>();
    serde_json::to_string(&serde_json::json!({"schema":1,"role":"smb-picker-host-v1","productFamily":seal.family.name(),"appId":seal.family.app_id(),"productVersion":seal.version(),"parentSha256":hex(seal.parent_sha256),"asarSha256":hex(seal.asar_sha256)})).ok()
}
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct PackagePaths{
    family:ProductFamily,helper:PathBuf,parent:PathBuf,asar:PathBuf,
}
fn no_reparse(metadata:&fs::Metadata)->bool{
    if metadata.file_type().is_symlink(){return false}
    #[cfg(windows)]{
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_REPARSE_POINT: deny junctions and symlink indirection.
        if metadata.file_attributes()&0x0400!=0{return false}
    }
    true
}
fn canonical_file(path:&Path)->Option<PathBuf>{
    let meta=fs::symlink_metadata(path).ok()?;
    if !no_reparse(&meta)||!meta.is_file()||meta.len()==0||meta.len()>MAX_BINARY{return None}
    fs::canonicalize(path).ok()
}
fn canonical_dir(path:&Path)->Option<PathBuf>{
    let meta=fs::symlink_metadata(path).ok()?;
    if !no_reparse(&meta)||!meta.is_dir(){return None}
    fs::canonicalize(path).ok()
}
fn child_file(parent:&Path,name:&str)->Option<PathBuf>{
    let file=canonical_file(&parent.join(name))?;
    (file.parent()==Some(parent)).then_some(file)
}
impl PackagePaths{
    pub(crate) fn from_helper(family:ProductFamily,path:&Path)->Option<Self>{
        let raw_native=path.parent()?;let raw_resources=raw_native.parent()?;let raw_install=raw_resources.parent()?;
        // Check each fixed package directory before resolving it, so a
        // resources/native junction cannot silently redirect the helper.
        let native_dir=canonical_dir(raw_native)?;let resources=canonical_dir(raw_resources)?;let install=canonical_dir(raw_install)?;
        let helper=canonical_file(path)?;
        if helper.parent()!=Some(native_dir.as_path())||native_dir.file_name()?.to_str()? != "dkds-native"||
           child_file(&native_dir,HELPER_EXE)?!=helper{return None}
        if native_dir.parent()!=Some(resources.as_path())||resources.file_name()?.to_str()? != "resources"||
           resources.parent()!=Some(install.as_path()){return None}
        let parent=child_file(&install,family.parent_exe())?;
        let asar=child_file(&resources,"app.asar")?;
        Some(Self{family,helper,parent,asar})
    }
    pub(crate) fn parent(&self)->&Path{&self.parent}
    pub(crate) fn helper(&self)->&Path{&self.helper}
}
struct SealedFile{_file:fs::File,sha256:[u8;32]}
struct SealedFiles{_parent:SealedFile,_asar:SealedFile}
#[cfg(windows)]
fn opened_path(file:&fs::File)->Option<PathBuf>{
    use std::os::windows::{ffi::OsStringExt,io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
    let mut buffer=[0u16;32768];
    let count=unsafe{GetFinalPathNameByHandleW(file.as_raw_handle() as _,buffer.as_mut_ptr(),buffer.len() as u32,0)};
    if count==0||count as usize>=buffer.len(){return None}
    Some(PathBuf::from(std::ffi::OsString::from_wide(&buffer[..count as usize])))
}
impl SealedFile{
    fn open(path:&Path)->Option<Self>{
        let expected=canonical_file(path)?;
        if expected!=path{return None}
        let mut options=fs::OpenOptions::new();options.read(true);
        #[cfg(windows)]{
            use std::os::windows::fs::OpenOptionsExt;
            // Deny writes/deletion for the full held owner's lifetime.
            options.share_mode(1);
        }
        let mut file=options.open(path).ok()?;
        #[cfg(windows)]
        if opened_path(&file).as_deref()!=Some(expected.as_path()){return None}
        let meta=file.metadata().ok()?;
        if !no_reparse(&meta)||!meta.is_file()||meta.len()==0||meta.len()>MAX_BINARY{return None}
        let mut hash=Sha256::new();let mut total=0u64;let mut bytes=[0u8;64*1024];
        loop{let n=file.read(&mut bytes).ok()?;if n==0{break}total+=n as u64;if total>meta.len(){return None}hash.update(&bytes[..n]);}
        if total!=meta.len()||file.metadata().ok()?.len()!=total{return None}
        Some(Self{_file:file,sha256:hash.finalize().into()})
    }
}
#[cfg(test)]
fn digest(path:&Path)->Option<[u8;32]>{Some(SealedFile::open(path)?.sha256)}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct OwnerWitness{
    pub(crate) nonce:[u8;32],pub(crate) parent_pid:u32,pub(crate) parent_created:String,pub(crate) helper_pid:u32,
}
impl OwnerWitness{
    fn checked(nonce:[u8;32],parent_pid:u32,parent_created:u64,helper_pid:u32)->Option<Self>{
        if nonce==[0;32]||parent_pid==0||helper_pid==0||parent_pid==helper_pid{return None}
        Some(Self{nonce,parent_pid,parent_created:format!("{parent_created:016x}"),helper_pid})
    }
    pub(crate) fn nonce(&self)->&[u8;32]{&self.nonce}
    pub(crate) fn matches_echo(&self,echo:&Self)->bool{self==echo}
}
#[cfg(windows)]
mod native{
    use super::*;
    use std::{os::windows::ffi::OsStringExt,sync::{Arc,atomic::{AtomicBool,Ordering}}};
    use windows_sys::Win32::{
        Foundation::{CloseHandle,FILETIME,HANDLE,INVALID_HANDLE_VALUE},
        Storage::FileSystem::{GetFileType,FILE_TYPE_PIPE},
        System::{
            Console::{GetStdHandle,STD_INPUT_HANDLE,STD_OUTPUT_HANDLE},
            Diagnostics::ToolHelp::{CreateToolhelp32Snapshot,Process32FirstW,Process32NextW,PROCESSENTRY32W,TH32CS_SNAPPROCESS},
            Pipes::{GetNamedPipeClientProcessId,GetNamedPipeServerProcessId},
            Threading::{GetCurrentProcessId,GetProcessTimes,OpenProcess,QueryFullProcessImageNameW,WaitForSingleObject,PROCESS_QUERY_LIMITED_INFORMATION},
        },
    };
    const SYNCHRONIZE_RIGHT:u32=0x00100000;
    const WAIT_TIMEOUT_VALUE:u32=258;
    fn creation(handle:HANDLE)->Option<u64>{
        let mut created:FILETIME=unsafe{std::mem::zeroed()};
        let mut exit:FILETIME=unsafe{std::mem::zeroed()};let mut kernel:FILETIME=unsafe{std::mem::zeroed()};let mut user:FILETIME=unsafe{std::mem::zeroed()};
        if unsafe{GetProcessTimes(handle,&mut created,&mut exit,&mut kernel,&mut user)}==0{return None}
        Some((u64::from(created.dwHighDateTime)<<32)|u64::from(created.dwLowDateTime))
    }
    fn parent_pid()->Option<u32>{
        let snapshot=unsafe{CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0)};
        if snapshot==INVALID_HANDLE_VALUE{return None}
        let mut entry:PROCESSENTRY32W=unsafe{std::mem::zeroed()};
        entry.dwSize=std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let own=unsafe{GetCurrentProcessId()};let mut result=None;
        if unsafe{Process32FirstW(snapshot,&mut entry)}!=0{
            loop{if entry.th32ProcessID==own{result=(entry.th32ParentProcessID!=0).then_some(entry.th32ParentProcessID);break}
                if unsafe{Process32NextW(snapshot,&mut entry)}==0{break}}
        }
        unsafe{CloseHandle(snapshot);}result
    }
    fn image(handle:HANDLE)->Option<PathBuf>{
        let mut buf=[0u16;32768];let mut n=buf.len() as u32;
        if unsafe{QueryFullProcessImageNameW(handle,0,buf.as_mut_ptr(),&mut n)}==0||n==0||n as usize>buf.len(){return None}
        canonical_file(&PathBuf::from(std::ffi::OsString::from_wide(&buf[..n as usize])))
    }
    fn owned_pipe(handle:HANDLE,pid:u32)->bool{
        if handle.is_null()||handle==INVALID_HANDLE_VALUE||(unsafe{GetFileType(handle)})!=FILE_TYPE_PIPE{return false}
        let mut server=0u32;let mut client=0u32;
        let s=unsafe{GetNamedPipeServerProcessId(handle,&mut server)}!=0;
        let c=unsafe{GetNamedPipeClientProcessId(handle,&mut client)}!=0;
        (s&&server==pid)||(c&&client==pid)
    }
    pub(crate) fn exact_pipes(pid:u32)->bool{
        let input=unsafe{GetStdHandle(STD_INPUT_HANDLE)};let output=unsafe{GetStdHandle(STD_OUTPUT_HANDLE)};
        input!=output&&owned_pipe(input,pid)&&owned_pipe(output,pid)
    }
    // This is an exact launched packaged-parent witness, not a renderer
    // authorization or a substitute for a distinct private-project consent.
    struct ProcessLife{handle:isize,open:AtomicBool}
    impl Drop for ProcessLife{fn drop(&mut self){unsafe{CloseHandle(self.handle as HANDLE);}}}
    #[derive(Clone)]
    pub(crate) struct NativeOwnerLife(Arc<ProcessLife>);
    impl NativeOwnerLife{
        pub(crate) fn current(&self)->bool{self.0.open.load(Ordering::Acquire)&&(unsafe{WaitForSingleObject(self.0.handle as HANDLE,0)})==WAIT_TIMEOUT_VALUE}
    }
    pub(crate) struct PackagedOwner{life:NativeOwnerLife,witness:OwnerWitness,_files:SealedFiles}
    impl PackagedOwner{
        pub(crate) fn capture(seal:&PackageSeal)->Option<Self>{
            let paths=PackagePaths::from_helper(seal.family,&std::env::current_exe().ok()?)?;
            let pid=parent_pid()?;
            let handle=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE_RIGHT,0,pid)};
            if handle.is_null(){return None}
            let result=(||{
                if image(handle).as_deref()!=Some(paths.parent())||!exact_pipes(pid)||parent_pid()!=Some(pid)||
                   (unsafe{WaitForSingleObject(handle,0)})!=WAIT_TIMEOUT_VALUE{return None}
                let files=seal.open_verified(&paths)?;
                if (unsafe{WaitForSingleObject(handle,0)})!=WAIT_TIMEOUT_VALUE||parent_pid()!=Some(pid)||!exact_pipes(pid){return None}
                let created=creation(handle)?;let mut nonce=[0;32];getrandom::fill(&mut nonce).ok()?;
                Some((OwnerWitness::checked(nonce,pid,created,unsafe{GetCurrentProcessId()})?,files))
            })();
            match result{
                Some((witness,files))=>Some(Self{life:NativeOwnerLife(Arc::new(ProcessLife{handle:handle as isize,open:AtomicBool::new(true)})),witness,_files:files}),
                None=>{unsafe{CloseHandle(handle);}None}
            }
        }
        pub(crate) fn current(&self)->bool{self.life.current()}
        pub(crate) fn life(&self)->NativeOwnerLife{self.life.clone()}
        pub(crate) fn retire(&self){self.life.0.open.store(false,Ordering::Release)}
        pub(crate) fn witness(&self)->&OwnerWitness{&self.witness}
        pub(crate) fn accept_echo(&self,echo:&OwnerWitness)->bool{self.current()&&self.witness.matches_echo(echo)}
    }
    impl Drop for PackagedOwner{fn drop(&mut self){self.retire();}}
}
#[cfg(windows)]
pub(crate) use native::{PackagedOwner,NativeOwnerLife,exact_pipes};

#[cfg(test)]
mod tests{
    use super::*;
    fn text(bytes:[u8;32])->String{bytes.iter().map(|b|format!("{b:02x}")).collect()}
    #[test]
    fn package_seal_is_exact_canonical_hex_and_version(){
        let a="01".repeat(32);let b="02".repeat(32);
        assert!(PackageSeal::checked(ProductFamily::Dkds,"3.72.101",&a,&b).is_some());
        for bad in ["0","1.2","1.2.3.4","x.2.3","1.2.3-rc"]{assert!(PackageSeal::checked(ProductFamily::Dkds,bad,&a,&b).is_none());}
        assert!(PackageSeal::checked(ProductFamily::Dkds,"3.72.101",&"A1".repeat(32),&b).is_none());
        assert!(PackageSeal::checked(ProductFamily::Dkds,"3.72.101",&"00".repeat(32),&b).is_none());
    }
    #[test]
    fn exact_package_layout_and_bytes_deny_sibling_or_changed_archive(){
        let temp=tempfile::tempdir().unwrap();let install=temp.path().join("install");let resources=install.join("resources");let native=resources.join("dkds-native");
        fs::create_dir_all(&native).unwrap();
        let parent=install.join(ProductFamily::Dkds.parent_exe());let asar=resources.join("app.asar");let helper=native.join(HELPER_EXE);
        fs::write(&parent,b"synthetic packaged parent").unwrap();fs::write(&asar,b"synthetic archive").unwrap();fs::write(&helper,b"synthetic helper").unwrap();
        let paths=PackagePaths::from_helper(ProductFamily::Dkds,&helper).unwrap();
        let seal=PackageSeal::checked(ProductFamily::Dkds,"3.72.101",&text(digest(paths.parent()).unwrap()),&text(digest(&paths.asar).unwrap())).unwrap();
        assert!(seal.verify(&paths));assert_eq!(paths.helper(),fs::canonicalize(&helper).unwrap());
        let wrong=resources.join(HELPER_EXE);fs::write(&wrong,b"synthetic helper").unwrap();assert!(PackagePaths::from_helper(ProductFamily::Dkds,&wrong).is_none());
        let old_paired=native.join("dkds-paired-project-host.exe");fs::write(&old_paired,b"synthetic paired role").unwrap();assert!(PackagePaths::from_helper(ProductFamily::Dkds,&old_paired).is_none());
        fs::write(&asar,b"changed synthetic archive").unwrap();assert!(!seal.verify(&paths));
    }
    #[cfg(windows)]
    #[test]
    fn exact_open_package_bytes_deny_write_and_delete_until_lease_drop(){
        let temp=tempfile::tempdir().unwrap();let install=temp.path().join("install");let resources=install.join("resources");let native=resources.join("dkds-native");
        fs::create_dir_all(&native).unwrap();
        let parent=install.join(ProductFamily::Dkds.parent_exe());let asar=resources.join("app.asar");let helper=native.join(HELPER_EXE);
        fs::write(&parent,b"synthetic parent").unwrap();fs::write(&asar,b"synthetic archive").unwrap();fs::write(&helper,b"synthetic helper").unwrap();
        let paths=PackagePaths::from_helper(ProductFamily::Dkds,&helper).unwrap();
        let seal=PackageSeal::checked(ProductFamily::Dkds,"3.72.101",&text(digest(paths.parent()).unwrap()),&text(digest(&paths.asar).unwrap())).unwrap();
        let lease=seal.open_verified(&paths).unwrap();
        for path in [&parent,&asar]{
            assert!(fs::OpenOptions::new().write(true).open(path).is_err());
            assert!(fs::remove_file(path).is_err());
        }
        drop(lease);
        fs::write(&asar,b"changed after owner exit").unwrap();
        assert!(!seal.verify(&paths));
    }
    #[test]
    fn brand_seal_denies_wrong_parent_and_same_bytes_other_family(){
        let temp=tempfile::tempdir().unwrap();let install=temp.path().join("install");let resources=install.join("resources");let native=resources.join("dkds-native");
        fs::create_dir_all(&native).unwrap();
        let dkts=install.join(ProductFamily::Dkts.parent_exe());let dkds=install.join(ProductFamily::Dkds.parent_exe());let asar=resources.join("app.asar");let helper=native.join(HELPER_EXE);
        fs::write(&dkts,b"synthetic test parent").unwrap();fs::write(&asar,b"synthetic archive").unwrap();fs::write(&helper,b"synthetic helper").unwrap();
        assert!(PackagePaths::from_helper(ProductFamily::Dkds,&helper).is_none());
        let a=PackagePaths::from_helper(ProductFamily::Dkts,&helper).unwrap();
        let seal=PackageSeal::checked(ProductFamily::Dkts,"0.3.139",&text(digest(a.parent()).unwrap()),&text(digest(&a.asar).unwrap())).unwrap();
        assert!(seal.verify(&a));
        fs::write(&dkds,b"synthetic test parent").unwrap();
        let b=PackagePaths::from_helper(ProductFamily::Dkds,&helper).unwrap();
        assert!(!seal.verify(&b),"same bytes under wrong brand must not satisfy seal");
    }
    #[test]
    fn owner_echo_rejects_modified_identity_nonce_and_extra_approval(){
        let witness=OwnerWitness::checked([7;32],12,0x123456789abcdef0,13).unwrap();
        assert_eq!(witness.parent_created,"123456789abcdef0");
        assert!(witness.matches_echo(&witness));
        let mut other=witness.clone();other.nonce=[8;32];assert!(!witness.matches_echo(&other));
        let mut value=serde_json::to_value(&witness).unwrap();value["approved"]=serde_json::json!(true);
        assert!(serde_json::from_value::<OwnerWitness>(value).is_err());
    }
    #[cfg(windows)]
    #[test]
    fn unsealed_or_nonpackage_test_process_cannot_capture_native_owner(){
        let seal=PackageSeal::checked(ProductFamily::Dkds,"3.72.101",&"01".repeat(32),&"02".repeat(32)).unwrap();
        assert!(PackagedOwner::capture(&seal).is_none());
    }
}
