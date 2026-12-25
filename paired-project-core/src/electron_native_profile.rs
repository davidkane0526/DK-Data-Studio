//! Fixed native-account profile for the standalone Electron paired project host.
//! No renderer/env path, migration, auto-initialization or unrelated file access.
#[cfg(windows)]
mod windows_profile {
    use std::{fs,io,os::windows::{ffi::OsStringExt,fs::{MetadataExt,OpenOptionsExt}},path::{Path,PathBuf}};
    use windows_sys::Win32::{System::Com::CoTaskMemFree,UI::Shell::{FOLDERID_LocalAppData,SHGetKnownFolderPath}};

    const FAMILY:&str="DKDS-Paired-Project";
    use crate::electron_package_family::ProductFamily;
    const FILES:[&str;3]=["mcp-device-key.dpapi","mcp-peer-trust.dpapi","peer-owner.lock"];
    const REPARSE:u32=0x0400;
    const BACKUP_SEMANTICS:u32=0x02000000;
    fn denied()->io::Error{io::Error::new(io::ErrorKind::PermissionDenied,"Invalid fixed paired project profile")}
    fn ordinary(meta:&fs::Metadata)->bool{!meta.file_type().is_symlink()&&meta.file_attributes()&REPARSE==0}
    fn directory(path:&Path)->io::Result<PathBuf>{
        let meta=fs::symlink_metadata(path)?;
        if !ordinary(&meta)||!meta.is_dir(){return Err(denied())}
        fs::canonicalize(path)
    }
    fn hold_dir(path:&Path)->io::Result<fs::File>{
        // The account book may create/replace its own exact files; it may
        // not be silently redirected through a renamed/junction directory.
        let file=fs::OpenOptions::new().read(true).share_mode(3).custom_flags(BACKUP_SEMANTICS).open(path)?;
        crate::mcp_peer_account_file::checked_directory_handle(path,&file)?;
        Ok(file)
    }
    fn known_local_app_data()->io::Result<PathBuf>{
        let mut raw=std::ptr::null_mut();
        let result=unsafe{SHGetKnownFolderPath(&FOLDERID_LocalAppData,0,std::ptr::null_mut(),&mut raw)};
        if result<0||raw.is_null(){if !raw.is_null(){unsafe{CoTaskMemFree(raw.cast());}}return Err(denied())}
        let read=(||{
            let mut len=0usize;
            while len<32768&&unsafe{*raw.add(len)}!=0{len+=1}
            if len==0||len==32768{return Err(denied())}
            let os=std::ffi::OsString::from_wide(unsafe{std::slice::from_raw_parts(raw,len)});
            let path=PathBuf::from(os);
            if !path.is_absolute(){return Err(denied())}
            directory(&path)
        })();
        unsafe{CoTaskMemFree(raw.cast());}read
    }
    fn child(parent:&Path,name:&str,create:bool)->io::Result<Option<PathBuf>>{
        let raw=parent.join(name);
        match fs::symlink_metadata(&raw){
            Ok(_)=>{},
            Err(e) if e.kind()==io::ErrorKind::NotFound=>{
                if !create{return Ok(None)}
                match fs::create_dir(&raw){Ok(())=>{},Err(e)if e.kind()==io::ErrorKind::AlreadyExists=>{},Err(e)=>return Err(e)}
            }
            Err(e)=>return Err(e),
        }
        let path=directory(&raw)?;
        if path.parent()!=Some(parent)||path.file_name().and_then(|x|x.to_str())!=Some(name){return Err(denied())}
        Ok(Some(path))
    }
    pub(crate) struct NativeProfile{
        root:PathBuf,
        _base:fs::File,
        _family:fs::File,
        _profile:fs::File,
    }
    impl NativeProfile{
        pub(crate) fn resolve(create:bool)->io::Result<Option<Self>>{
            Self::under(&known_local_app_data()?,ProductFamily::embedded().ok_or_else(denied)?,create)
        }
        #[cfg(test)]
        pub(crate) fn synthetic(base:&Path,create:bool)->io::Result<Option<Self>>{Self::under(base,ProductFamily::Dkds,create)}
        fn under(base:&Path,family:ProductFamily,create:bool)->io::Result<Option<Self>>{
            let profile_name=family.profile();
            let base=directory(base)?;
            let base_hold=hold_dir(&base)?;
            let Some(family)=child(&base,FAMILY,create)? else{return Ok(None)};
            let family_hold=hold_dir(&family)?;
            let Some(root)=child(&family,profile_name,create)? else{return Ok(None)};
            let profile_hold=hold_dir(&root)?;
            let profile=Self{root,_base:base_hold,_family:family_hold,_profile:profile_hold};
            profile.checked_root()?;
            Ok(Some(profile))
        }
        pub(crate) fn checked_root(&self)->io::Result<&Path>{
            // These are the only existing account-book files that shared
            // authority is allowed to open in this dedicated namespace.
            if directory(&self.root)?!=self.root{return Err(denied())}
            for name in FILES{
                let path=self.root.join(name);
                match fs::symlink_metadata(&path){
                    Ok(meta)=>{
                        if !ordinary(&meta)||!meta.is_file()||fs::canonicalize(&path)?.parent()!=Some(self.root.as_path()){return Err(denied())}
                    }
                    Err(e)if e.kind()==io::ErrorKind::NotFound=>{},
                    Err(e)=>return Err(e),
                }
            }
            Ok(&self.root)
        }
    }
    #[cfg(test)]
    mod tests{
        use super::*;
        #[test]
        fn profile_status_does_not_create_and_init_only_uses_exact_namespace(){
            let base=tempfile::tempdir().unwrap();
            assert!(NativeProfile::under(base.path(),ProductFamily::Dkds,false).unwrap().is_none());
            assert!(!base.path().join(FAMILY).exists());
            let profile=NativeProfile::under(base.path(),ProductFamily::Dkds,true).unwrap().unwrap();
            let root=profile.checked_root().unwrap();
            assert_eq!(root,fs::canonicalize(base.path().join(FAMILY).join(ProductFamily::Dkds.profile())).unwrap());
            assert!(fs::read_dir(root).unwrap().next().is_none());
            assert!(fs::rename(root,root.with_file_name("moved")).is_err(),"held profile directory was redirected");
            drop(profile);
            let reopened=NativeProfile::under(base.path(),ProductFamily::Dkds,false).unwrap().unwrap();
            assert_eq!(reopened.checked_root().unwrap(),fs::canonicalize(base.path().join(FAMILY).join(ProductFamily::Dkds.profile())).unwrap());
        }
        #[test]
        fn two_product_families_have_disjoint_native_account_directories(){
            let base=tempfile::tempdir().unwrap();
            let a=NativeProfile::under(base.path(),ProductFamily::Dkds,true).unwrap().unwrap();
            let root=a.checked_root().unwrap().to_owned();
            fs::write(root.join(FILES[0]),b"synthetic DKDS identity").unwrap();
            assert!(NativeProfile::under(base.path(),ProductFamily::Dkts,false).unwrap().is_none());
            let b=NativeProfile::under(base.path(),ProductFamily::Dkts,true).unwrap().unwrap();
            assert_ne!(a.checked_root().unwrap(),b.checked_root().unwrap());
            assert!(!b.checked_root().unwrap().join(FILES[0]).exists());
            assert_eq!(fs::read(root.join(FILES[0])).unwrap(),b"synthetic DKDS identity");
        }
        #[test]
        fn profile_rejects_wrong_directory_and_wrong_account_file_without_repair(){
            let base=tempfile::tempdir().unwrap();let family=base.path().join(FAMILY);
            fs::write(&family,b"existing synthetic file").unwrap();
            assert!(NativeProfile::under(base.path(),ProductFamily::Dkds,true).is_err());
            assert_eq!(fs::read(&family).unwrap(),b"existing synthetic file");
            fs::remove_file(&family).unwrap();
            let profile=NativeProfile::under(base.path(),ProductFamily::Dkds,true).unwrap().unwrap();
            let root=profile.checked_root().unwrap().to_owned();
            fs::create_dir(root.join("mcp-device-key.dpapi")).unwrap();
            assert!(profile.checked_root().is_err());
            assert!(root.join("mcp-device-key.dpapi").is_dir());
            assert!(!root.join("mcp-peer-trust.dpapi").exists());
        }
    }
}
#[cfg(windows)]
pub(crate) use windows_profile::NativeProfile;
