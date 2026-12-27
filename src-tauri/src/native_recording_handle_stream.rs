//! Proof-only handle-owned MP4 destination. No native sink pathname is
//! passed to Media Foundation. Existing product recording remains unchanged.
//! Selected-root grant plumbing is deliberately not part of this fixture.
use std::{ffi::{c_void,OsString},fs::{File,OpenOptions},io::{Read,Seek,SeekFrom,Write},
    os::windows::{ffi::{OsStrExt,OsStringExt},fs::{MetadataExt,OpenOptionsExt},io::{AsRawHandle,FromRawHandle}},
    path::{Path,PathBuf},sync::{Arc,Mutex},time::{Duration,Instant}};
use windows::core::{implement,Error,HRESULT,Ref,Result as WinResult,PCWSTR,PWSTR};
use windows::Win32::{
    Foundation::{HANDLE as WinHandle,UNICODE_STRING,OBJECT_ATTRIBUTE_FLAGS},
    Storage::FileSystem::{FILE_ACCESS_RIGHTS,FILE_FLAGS_AND_ATTRIBUTES,FILE_SHARE_MODE},
    System::IO::IO_STATUS_BLOCK,
    System::Com::{ISequentialStream_Impl,IStream,IStream_Impl,LOCKTYPE,STATFLAG,STATSTG,STGC,
        STGM_READWRITE,STREAM_SEEK,STREAM_SEEK_SET,STREAM_SEEK_CUR,STREAM_SEEK_END,STGTY_STREAM},
    Media::MediaFoundation::{IMFSinkWriter,IMFAttributes,MFCreateMFByteStreamOnStream,
        MFCreateAttributes,MFCreateSinkWriterFromURL,MF_TRANSCODE_CONTAINERTYPE,MFTranscodeContainerType_MPEG4},
};
use windows::Wdk::{Foundation::OBJECT_ATTRIBUTES,Storage::FileSystem::{
    NtCreateFile,NtSetInformationFile,FileRenameInformation,NTCREATEFILE_CREATE_DISPOSITION,NTCREATEFILE_CREATE_OPTIONS,
}};
use windows_sys::Win32::{Foundation::HANDLE,
    Storage::FileSystem::{SetFileInformationByHandle,GetFinalPathNameByHandleW,GetFileInformationByHandle,BY_HANDLE_FILE_INFORMATION,
        FileDispositionInfo,FILE_DISPOSITION_INFO,
        FILE_ATTRIBUTE_REPARSE_POINT,FILE_FLAG_BACKUP_SEMANTICS,FILE_FLAG_OPEN_REPARSE_POINT,
        FILE_SHARE_READ,FILE_SHARE_WRITE}};
type R<T>=Result<T,String>;
const CAP:u64=256*1024*1024;
const AGE:Duration=Duration::from_secs(5*60);
const STREAM_DRAIN_LIMIT:Duration=Duration::from_secs(2);
const OK:HRESULT=HRESULT(0);
const END:HRESULT=HRESULT(1);
const FAIL:HRESULT=HRESULT(0x80004005u32 as i32);
const NOTIMPL:HRESULT=HRESULT(0x80004001u32 as i32);
const INVALID:HRESULT=HRESULT(0x80070057u32 as i32);
const FULL:HRESULT=HRESULT(0x80030070u32 as i32);
fn failure(code:HRESULT)->Error{Error::from_hresult(code)}

struct Inner { file:File, started:Instant }
impl Inner { fn live(&self)->bool{self.started.elapsed()<AGE} }

#[implement(IStream)]
struct FileStream { inner:Arc<Mutex<Inner>>,cursor:Mutex<u64> }
impl ISequentialStream_Impl for FileStream_Impl {
    fn Read(&self,pv:*mut c_void,cb:u32,read:*mut u32)->HRESULT{
        unsafe{if !read.is_null(){*read=0;}}
        if cb==0{return OK;} if pv.is_null()||u64::from(cb)>CAP{return INVALID;}
        let Ok(mut cursor)=self.cursor.lock() else{return FAIL;};
        let Ok(mut data)=self.inner.lock() else{return FAIL;};
        if !data.live(){return FAIL;}
        if data.file.seek(SeekFrom::Start(*cursor)).is_err(){return FAIL;}
        let bytes=unsafe{std::slice::from_raw_parts_mut(pv.cast::<u8>(),cb as usize)};
        match data.file.read(bytes){
            Ok(n)=>{*cursor+=n as u64;unsafe{if !read.is_null(){*read=n as u32;}}if n==bytes.len(){OK}else{END}},
            Err(_)=>FAIL,
        }
    }
    fn Write(&self,pv:*const c_void,cb:u32,written:*mut u32)->HRESULT{
        unsafe{if !written.is_null(){*written=0;}}
        if cb==0{return OK;} if pv.is_null(){return INVALID;}
        let Ok(mut cursor)=self.cursor.lock() else{return FAIL;};
        let Some(end)=cursor.checked_add(u64::from(cb)).filter(|n|*n<=CAP) else{return FULL;};
        let Ok(mut data)=self.inner.lock() else{return FAIL;};
        if !data.live(){return FAIL;}
        if data.file.seek(SeekFrom::Start(*cursor)).is_err(){return FAIL;}
        let bytes=unsafe{std::slice::from_raw_parts(pv.cast::<u8>(),cb as usize)};
        if data.file.write_all(bytes).is_err(){return FAIL;}
        *cursor=end;unsafe{if !written.is_null(){*written=cb;}} OK
    }
}
impl IStream_Impl for FileStream_Impl {
    fn Seek(&self,offset:i64,origin:STREAM_SEEK,newpos:*mut u64)->WinResult<()>{
        let mut cursor=self.cursor.lock().map_err(|_|failure(FAIL))?;
        let data=self.inner.lock().map_err(|_|failure(FAIL))?;
        if !data.live(){return Err(failure(FAIL));}
        let base=match origin{
            STREAM_SEEK_SET=>0, STREAM_SEEK_CUR=>*cursor, STREAM_SEEK_END=>data.file.metadata().map_err(|_|failure(FAIL))?.len(),
            _=>return Err(failure(INVALID)),
        };
        let value=i128::from(base)+i128::from(offset);
        if !(0..=i128::from(CAP)).contains(&value){return Err(failure(INVALID));}
        *cursor=value as u64;unsafe{if !newpos.is_null(){*newpos=*cursor;}}Ok(())
    }
    fn SetSize(&self,len:u64)->WinResult<()>{
        if len>CAP{return Err(failure(FULL));}
        let data=self.inner.lock().map_err(|_|failure(FAIL))?;
        if !data.live(){return Err(failure(FAIL));}
        data.file.set_len(len).map_err(|_|failure(FAIL))
    }
    // No caller-side copying, rollback or advisory byte-region locks is
    // required by our writer. A request for an unsupported method fails.
    fn CopyTo(&self,_dst:Ref<'_,IStream>,_bytes:u64,read:*mut u64,written:*mut u64)->WinResult<()>{
        unsafe{if !read.is_null(){*read=0;}if !written.is_null(){*written=0;}}
        Err(failure(NOTIMPL))
    }
    fn Commit(&self,_flags:&STGC)->WinResult<()>{
        self.inner.lock().map_err(|_|failure(FAIL))?.file.sync_all().map_err(|_|failure(FAIL))
    }
    fn Revert(&self)->WinResult<()>{Err(failure(NOTIMPL))}
    fn LockRegion(&self,_offset:u64,_bytes:u64,_kind:&LOCKTYPE)->WinResult<()>{Err(failure(NOTIMPL))}
    fn UnlockRegion(&self,_offset:u64,_bytes:u64,_kind:u32)->WinResult<()>{Err(failure(NOTIMPL))}
    fn Stat(&self,out:*mut STATSTG,_flags:&STATFLAG)->WinResult<()>{
        if out.is_null(){return Err(failure(INVALID));}
        let data=self.inner.lock().map_err(|_|failure(FAIL))?;
        let len=data.file.metadata().map_err(|_|failure(FAIL))?.len();
        unsafe{out.write(STATSTG{r#type:STGTY_STREAM.0 as u32,cbSize:len,grfMode:STGM_READWRITE,..Default::default()});}
        Ok(())
    }
    fn Clone(&self)->WinResult<IStream>{
        let pos=*self.cursor.lock().map_err(|_|failure(FAIL))?;
        Ok(FileStream{inner:self.inner.clone(),cursor:Mutex::new(pos)}.into())
    }
}

// Native sink receives only IStream backed by our already-opened handle.
fn stream(inner:Arc<Mutex<Inner>>)->IStream{FileStream{inner,cursor:Mutex::new(0)}.into()}
fn handle(file:&File)->HANDLE{file.as_raw_handle().cast()}
fn final_path(file:&File)->R<PathBuf>{
    let mut data=vec![0u16;32768];
    let len=unsafe{GetFinalPathNameByHandleW(handle(file),data.as_mut_ptr(),data.len() as u32,0)};
    if len==0||len as usize>=data.len(){return Err(std::io::Error::last_os_error().to_string());}
    Ok(PathBuf::from(OsString::from_wide(&data[..len as usize])))
}
// The actual selected directory is represented by an owned handle. No
// path may be used to create or open the child file after the grant.
fn directory_handle(root:&Path,share_delete:bool)->R<File>{
    let share=FILE_SHARE_READ|FILE_SHARE_WRITE|if share_delete{4}else{0};
    let directory=OpenOptions::new().read(true).write(true).share_mode(share)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT)
        .open(root).map_err(|e|e.to_string())?;
    let meta=directory.metadata().map_err(|e|e.to_string())?;
    if !meta.is_dir() || meta.file_attributes()&FILE_ATTRIBUTE_REPARSE_POINT!=0{
        return Err("invalid fixture directory".into());
    }
    Ok(directory)
}
// Decode proof output only. Media Foundation URL handling rejects the Win32
// verbatim local path returned by GetFinalPathNameByHandleW. Keep an actual
// read-only witness open, permit only a canonical local drive prefix, and
// independently prove that the conventional spelling reaches the same file.
#[cfg(test)]
pub(super) fn decoder_local_path(path:&Path)->R<(PathBuf,File)>{
    let open=|p:&Path| OpenOptions::new().read(true)
        .share_mode(FILE_SHARE_READ).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(p).map_err(|e|format!("decoder fixture open: {e}"));
    let witness=open(path)?;
    let meta=witness.metadata().map_err(|e|e.to_string())?;
    if !meta.is_file()||meta.file_attributes()&FILE_ATTRIBUTE_REPARSE_POINT!=0{
        return Err("decoder fixture must be a regular local file".into());
    }
    let canonical=final_path(&witness)?;
    let wide:Vec<u16>=canonical.as_os_str().encode_wide().collect();
    let prefix:Vec<u16>=r"\\?\".encode_utf16().collect();
    if !wide.starts_with(&prefix)||wide.len()<8||wide[5]!=58||wide[6]!=92
        ||!(65..=90).contains(&wide[4])&&!(97..=122).contains(&wide[4]){
        return Err("decoder fixture is not an extended local drive path".into());
    }
    let ordinary=PathBuf::from(OsString::from_wide(&wide[4..]));
    let check=open(&ordinary)?;
    if identity(&witness)?!=identity(&check)?{
        return Err("decoder conventional path differs from published file identity".into());
    }
    Ok((ordinary,witness))
}
fn identity(file:&File)->R<(u32,u32,u32)>{
    let mut info:BY_HANDLE_FILE_INFORMATION=unsafe{std::mem::zeroed()};
    if unsafe{GetFileInformationByHandle(handle(file),&mut info)}==0{
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok((info.dwVolumeSerialNumber,info.nFileIndexHigh,info.nFileIndexLow))
}
fn relative_create(root:&File,name:&str)->R<File>{
    // Exactly one random basename. No path separators, drive roots, stream
    // names, aliases or user-provided components can reach NtCreateFile.
    let nonce=name.strip_prefix(".dkds-handle-").and_then(|s|s.strip_suffix(".mp4"))
        .filter(|s|s.len()==32&&s.bytes().all(|b|b.is_ascii_hexdigit())).ok_or("invalid recording basename")?;
    assert_eq!(nonce.len(),32);
    let root_meta=root.metadata().map_err(|e|e.to_string())?;
    if !root_meta.is_dir()||root_meta.file_attributes()&FILE_ATTRIBUTE_REPARSE_POINT!=0{
        return Err("directory grant is no longer a regular directory".into());
    }
    let root_id=identity(root)?;
    let mut wide:Vec<u16>=name.encode_utf16().collect();
    let len=u16::try_from(wide.len()*2).map_err(|_|"invalid basename length")?;
    let object_name=UNICODE_STRING{Length:len,MaximumLength:len,Buffer:PWSTR(wide.as_mut_ptr())};
    let attributes=OBJECT_ATTRIBUTES{
        Length:std::mem::size_of::<OBJECT_ATTRIBUTES>() as u32,
        RootDirectory:WinHandle(handle(root)),
        ObjectName:&object_name,
        Attributes:OBJECT_ATTRIBUTE_FLAGS(0x40), // OBJ_CASE_INSENSITIVE (documented user-mode flag)
        SecurityDescriptor:std::ptr::null(),SecurityQualityOfService:std::ptr::null(),
    };
    let(mut raw,mut io)=(WinHandle::default(),IO_STATUS_BLOCK::default());
    // GENERIC_READ|GENERIC_WRITE|DELETE|SYNCHRONIZE; no share; FILE_CREATE
    // exclusively; regular file, synchronous, open-not-follow reparse point.
    let status=unsafe{NtCreateFile(&mut raw,FILE_ACCESS_RIGHTS(0xC011_0000),
        &attributes,&mut io,None,FILE_FLAGS_AND_ATTRIBUTES(0x80),FILE_SHARE_MODE(0),
        NTCREATEFILE_CREATE_DISPOSITION(2),NTCREATEFILE_CREATE_OPTIONS(0x0020_0060),None,0)};
    if status.0<0||raw.0.is_null(){
        return Err(format!("exclusive directory-relative creation refused: NTSTATUS {:#010x}",status.0 as u32));
    }
    let file=unsafe{File::from_raw_handle(raw.0)};
    // FILE_CREATED=2. Never delete an unexpected existing object even if a
    // platform reports anomalous success: close it without using the handle.
    if io.Information!=2{return Err("native creation did not report FILE_CREATED".into());}
    let checked=(||->R<()>{
        let meta=file.metadata().map_err(|e|e.to_string())?;
        if !meta.is_file()||meta.file_attributes()&FILE_ATTRIBUTE_REPARSE_POINT!=0
            ||meta.len()!=0||identity(root)?!=root_id||identity(&file)?.0!=root_id.0{
            return Err("created object is not a new regular file on the granted volume".into());
        }
        // Supplemental handle-based path witness, not a path used to create.
        let observed=final_path(&file)?;
        let root_observed=final_path(root)?;
        if observed.parent()!=Some(root_observed.as_path())||observed.file_name().and_then(|n|n.to_str())!=Some(name){
            return Err("created object does not match the granted directory".into());
        }
        Ok(())
    })();
    if let Err(e)=checked{discard(&file);return Err(e);}
    Ok(file)
}


fn valid_basename(name:&str)->bool{
    let Some(stem)=name.strip_suffix(".mp4") else{return false};
    !stem.is_empty() && stem.encode_utf16().count()<=200
        && stem.chars().next().is_some_and(char::is_alphanumeric)
        && !stem.ends_with('.') && !stem.ends_with(' ')
        && stem.chars().all(|c|c.is_alphanumeric()||matches!(c,' '|'.'|'_'|'-'))
}
pub(in crate::screenshot_ipc::native_recording_engine) fn unique_output_name(requested:&str)->R<String>{
    if !valid_basename(requested)||requested.chars().count()>84{return Err("原生录屏文件名无效。".into());}
    let stem=requested.strip_suffix(".mp4").ok_or("录屏格式无效。")?;
    let mut random=[0u8;16];getrandom::fill(&mut random).map_err(|_|"无法生成录屏名称。")?;
    let suffix=random.iter().map(|b|format!("{b:02x}")).collect::<String>();
    let name=format!("{stem}-{suffix}.mp4");
    if !valid_basename(&name){return Err("原生录屏文件名过长。".into());}
    Ok(name)
}
#[repr(C)]
struct RenameHeader { flags:u32,root:HANDLE,length:u32,name:[u16;1] }
#[derive(Debug,PartialEq,Eq)]
enum RenameOutcome{Published,Collision}
fn rename(file:&File,root:&File,name:&str)->R<RenameOutcome>{
    // FILE_RENAME_INFORMATION documents a simple filename with NULL
    // RootDirectory as a rename inside the file's existing parent.
    // Source was created relative to the authorized directory handle and
    // held open exclusively: never reconstruct/open a target pathname.
    if !valid_basename(name){return Err("invalid output basename".into());}
    let root_path=final_path(root).map_err(|e|format!("rename root identity: {e}"))?;
    let source_path=final_path(file).map_err(|e|format!("rename source identity: {e}"))?;
    let source_id=identity(file).map_err(|e|format!("rename source file ID: {e}"))?;
    if source_path.parent()!=Some(root_path.as_path())||source_id.0!=identity(root)?.0{
        return Err("rename source is outside granted directory".into());
    }
    let utf16:Vec<u16>=name.encode_utf16().collect();
    let offset=std::mem::offset_of!(RenameHeader,name);
    // WDK contract: buffer >= sizeof(FILE_RENAME_INFORMATION) plus
    // FileName byte length. Provide zeroed terminator and alignment.
    let size=std::mem::size_of::<RenameHeader>()+(utf16.len()+1)*2;
    let mut aligned=vec![0u64;size.div_ceil(8)];
    let p=aligned.as_mut_ptr().cast::<RenameHeader>();
    let mut io=IO_STATUS_BLOCK::default();
    let status=unsafe{
        (*p).flags=0; // ReplaceIfExists=false
        (*p).root=std::ptr::null_mut();
        (*p).length=(utf16.len()*2) as u32;
        std::ptr::copy_nonoverlapping(utf16.as_ptr(),aligned.as_mut_ptr().cast::<u8>().add(offset).cast(),utf16.len());
        NtSetInformationFile(WinHandle(handle(file)),&mut io,p.cast(),size as u32,FileRenameInformation)
    };
    match status.0 as u32{
        0=>Ok(RenameOutcome::Published),
        // STATUS_OBJECT_NAME_COLLISION, not a guessed Win32 error.
        0xC0000035=>Ok(RenameOutcome::Collision),
        value=>Err(format!("same-directory handle rename refused: NTSTATUS {value:#010x}")),
    }
}
fn discard(file:&File){
    let disposition=FILE_DISPOSITION_INFO{DeleteFile:true};
    // Only an owned handle, never pathname-based deletion.
    unsafe{SetFileInformationByHandle(handle(file),FileDispositionInfo,
        (&disposition as *const FILE_DISPOSITION_INFO).cast(),std::mem::size_of::<FILE_DISPOSITION_INFO>() as u32);}
}
pub(in crate::screenshot_ipc::native_recording_engine) struct HandleOutput { root:File,inner:Arc<Mutex<Inner>>,published:bool }
impl HandleOutput {
    // Fixture root only. Production must open and retain directory handle at
    // the actual authorization boundary; path-based creation is not exposed.
    #[cfg(test)]
    pub(super) fn create(root:&Path)->R<Self>{
        let directory=directory_handle(root,false)?;
        Self::from_directory(&directory)
    }
    // Production worker calls this only inside NativeDirectoryLease's
    // short with_live closure. Duplicate the exact authorized handle,
    // then reserve a newly created relative file, never a pathname.
    pub(in crate::screenshot_ipc::native_recording_engine) fn from_directory(directory:&File)->R<Self>{
        let owned=directory.try_clone().map_err(|e|e.to_string())?;
        let mut nonce=[0u8;16];getrandom::fill(&mut nonce).map_err(|e|e.to_string())?;
        let stem=nonce.iter().map(|b|format!("{b:02x}")).collect::<String>();
        let file=relative_create(&owned,&format!(".dkds-handle-{stem}.mp4"))?;
        Ok(Self{root:owned,inner:Arc::new(Mutex::new(Inner{file,started:Instant::now()})),published:false})
    }
    pub(super) fn sink(&self)->R<IMFSinkWriter>{
        let source=stream(self.inner.clone());
        unsafe{
            let bytes=MFCreateMFByteStreamOnStream(&source).map_err(|e|e.to_string())?;
            let mut attrs:Option<IMFAttributes>=None;
            MFCreateAttributes(&mut attrs,1).map_err(|e|e.to_string())?;
            let attrs=attrs.ok_or("missing container attributes")?;
            attrs.SetGUID(&MF_TRANSCODE_CONTAINERTYPE,&MFTranscodeContainerType_MPEG4).map_err(|e|e.to_string())?;
            MFCreateSinkWriterFromURL(PCWSTR::null(),&bytes,&attrs).map_err(|e|e.to_string())
        }
    }
    pub(super) fn prepare_private(self)->R<Self>{
        // Finalize and drop of the MF writer precede this call. COM may
        // release its last custom stream reference asynchronously. Allow a
        // small bounded drain, but never flush/publish while a stream owner
        // remains. Once the strong count is one there are no other holders
        // capable of cloning it; the regular age/size and lease checks still
        // apply below and at atomic publication.
        let began=Instant::now();
        #[cfg(test)]
        let delayed=Arc::strong_count(&self.inner)!=1;
        while Arc::strong_count(&self.inner)!=1{
            if began.elapsed()>=STREAM_DRAIN_LIMIT{return Err("native byte stream still running after bounded drain".into());}
            std::thread::sleep(Duration::from_millis(5));
        }
        #[cfg(test)]
        if delayed{println!("NATIVE MF STREAM DRAINED: waitMs={}",began.elapsed().as_millis());}
        let mut data=self.inner.lock().map_err(|_|"file lock")?;
        if !data.live()||data.file.metadata().map_err(|e|format!("publication size query: {e}"))?.len()>CAP{return Err("recording limit exceeded".into());}
        let mut header=[0u8;12];
        data.file.seek(SeekFrom::Start(0)).and_then(|_|data.file.read_exact(&mut header)).map_err(|e|format!("publication MP4 header: {e}"))?;
        if &header[4..8]!=b"ftyp"{return Err("not an MP4".into());}
        data.file.sync_all().map_err(|e|format!("publication file flush: {e}"))?;
        drop(data);
        Ok(self)
    }
    // Short irreversible operation. Caller owns lifecycle publication gate
    // and exact live directory lease. Native encoding/flush already ended.
    pub(super) fn publish_once(&mut self,directory:&File,name:&str)->R<()>{
        if identity(directory)?!=identity(&self.root)?{return Err("原生录屏目录授权已失效。".into());}
        let data=self.inner.lock().map_err(|_|"file lock")?;
        match rename(&data.file,directory,name)?{
            RenameOutcome::Collision=>Err("录屏目标已存在，未覆盖。".into()),
            RenameOutcome::Published=>{
                self.published=true;
                // No fallible display work after irreversible rename while
                // inside the lifecycle gate. Success always means committed.
                Ok(())
            }
        }
    }
    pub(super) fn published_path(&self)->Option<PathBuf>{
        if !self.published{return None;}
        let data=self.inner.lock().ok()?;
        final_path(&data.file).ok()
    }
    #[cfg(test)]
    pub(super) fn finish(self)->R<PathBuf>{
        let mut self_prepared=self.prepare_private()?;
        let mut data=self_prepared.inner.lock().map_err(|_|"file lock")?;
        for i in 1..=200{
            let name=if i==1{"synthetic-own-window.mp4".into()}else{format!("synthetic-own-window-{i}.mp4")};
            match rename(&data.file,&self_prepared.root,&name){
                Ok(RenameOutcome::Published)=>{
                    // Publication succeeded; never delete the committed
                    // recording if the subsequent display witness fails.
                    self_prepared.published=true;
                    let result=final_path(&data.file).map_err(|e|format!("published file display path: {e}"))?;
                    let parent=final_path(&self_prepared.root).map_err(|e|format!("published root display path: {e}"))?;
                    if result.parent()!=Some(parent.as_path())||result.file_name().and_then(|n|n.to_str())!=Some(name.as_str()){
                        return Err("published file identity/path witness changed".into());
                    }
                    return Ok(result);
                }
                Ok(RenameOutcome::Collision)=>continue,
                Err(e)=>return Err(format!("publication rename: {e}")),
            }
        }
        Err("too many recording collisions".into())
    }
}
impl Drop for HandleOutput{fn drop(&mut self){if !self.published{if let Ok(data)=self.inner.lock(){discard(&data.file);}}}}

#[cfg(test)]
mod tests{
    use super::*;
    use windows::Win32::System::Com::{STATFLAG_NONAME,STGC_DEFAULT};

    #[test]
    fn selected_directory_relative_create_rejects_collision_and_resists_replacement(){
        let sandbox=tempfile::tempdir_in(std::env::var_os("RUNNER_TEMP").expect("hosted temp")).unwrap();
        let selected=sandbox.path().join("selected");
        let moved=sandbox.path().join("selected-moved");
        std::fs::create_dir(&selected).unwrap();
        std::fs::write(selected.join("sentinel.txt"),b"authorized").unwrap();
        // Production lease uses no FILE_SHARE_DELETE: verify rename refusal.
        {
            let retained=directory_handle(&selected,false).unwrap();
            assert!(std::fs::rename(&selected,&moved).is_err(),"selected lease allowed directory rename");
            assert!(!moved.exists());
            assert_eq!(std::fs::read(selected.join("sentinel.txt")).unwrap(),b"authorized");
            assert!(relative_create(&retained,"../escape.mp4").is_err());
        }
        // Synthetic adversarial namespace exercise: deliberately grant delete
        // sharing here only, to make a replacement possible on this FS.
        let retained=directory_handle(&selected,true).unwrap();
        let approved_identity=identity(&retained).unwrap();
        let replaced=std::fs::rename(&selected,&moved).is_ok();
        let approved=if replaced{
            std::fs::create_dir(&selected).unwrap();
            std::fs::write(selected.join("sentinel.txt"),b"unapproved").unwrap();
            &moved
        }else{
            assert!(!moved.exists());
            &selected
        };
        let name=".dkds-handle-0123456789abcdef0123456789abcdef.mp4";
        std::fs::write(approved.join(name),b"existing").unwrap();
        assert!(relative_create(&retained,name).is_err(),"FILE_CREATE replaced an existing name");
        assert_eq!(std::fs::read(approved.join(name)).unwrap(),b"existing");
        let fresh=".dkds-handle-fedcba9876543210fedcba9876543210.mp4";
        let mut opened=relative_create(&retained,fresh).unwrap();
        assert_eq!(identity(&retained).unwrap(),approved_identity);
        opened.write_all(b"new-only").unwrap();
        opened.sync_all().unwrap();
        assert_eq!(final_path(&opened).unwrap().parent(),Some(final_path(&retained).unwrap().as_path()));
        if replaced{
            assert!(!selected.join(fresh).exists());
            assert_eq!(std::fs::read(selected.join("sentinel.txt")).unwrap(),b"unapproved");
        }
        let opened_identity=identity(&opened).unwrap();
        let old_output=approved.join("synthetic-own-window.mp4");
        std::fs::write(&old_output,b"existing output").unwrap();
        assert_eq!(rename(&opened,&retained,"synthetic-own-window.mp4").unwrap(),RenameOutcome::Collision);
        assert_eq!(std::fs::read(&old_output).unwrap(),b"existing output");
        assert_eq!(rename(&opened,&retained,"synthetic-own-window-2.mp4").unwrap(),RenameOutcome::Published);
        assert_eq!(identity(&opened).unwrap(),opened_identity);
        let committed=final_path(&opened).unwrap();
        assert_eq!(committed.parent(),Some(final_path(&retained).unwrap().as_path()));
        assert_eq!(committed.file_name().unwrap(),"synthetic-own-window-2.mp4");
        if replaced{assert!(!selected.join("synthetic-own-window-2.mp4").exists());}
        // This is a synthetic fixture; discard the renamed owned file.
        discard(&opened);drop(opened);
        assert!(!approved.join(fresh).exists());
        assert!(!approved.join("synthetic-own-window-2.mp4").exists());
        assert_eq!(std::fs::read(approved.join(name)).unwrap(),b"existing");
        drop(retained);
        println!("WGC DIRECTORY RELATIVE PROOF PASS: replacement={} noOverwrite=true noEscape=true",replaced);
    }

    #[test]
    fn same_directory_handle_publication_collision_and_invalid_cancel(){
        let directory=tempfile::tempdir_in(std::env::var_os("RUNNER_TEMP").expect("hosted temp")).unwrap();
        let original=directory.path().join("synthetic-own-window.mp4");
        std::fs::write(&original,b"old recording").unwrap();
        let output=HandleOutput::create(directory.path()).unwrap();
        let mut bytes=vec![0u8;32];bytes[..4].copy_from_slice(&16u32.to_be_bytes());bytes[4..8].copy_from_slice(b"ftyp");
        // Publication fixture only; actual WGC/MF decode is separate.
        let source_id={
            let mut data=output.inner.lock().unwrap();
            data.file.write_all(&bytes).unwrap();
            identity(&data.file).unwrap()
        };
        let published=output.finish().unwrap();
        assert_eq!(published.file_name().unwrap(),"synthetic-own-window-2.mp4");
        assert_eq!(std::fs::read(&published).unwrap(),bytes);
        assert_eq!(identity(&File::open(&published).unwrap()).unwrap(),source_id);
        assert_eq!(std::fs::read(&original).unwrap(),b"old recording");
        // Invalid/aborted output may never leave a visible or partial file.
        let failed=HandleOutput::create(directory.path()).unwrap();
        assert!(failed.finish().is_err());
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(),2);
        println!("WGC HANDLE PUBLICATION PROOF PASS: sameIdentity=true noOverwrite=true noPartial=true");
    }

    #[test]
    fn delayed_stream_release_is_bounded_without_publishing_partial_files(){
        let directory=tempfile::tempdir().unwrap();
        let sentinel=directory.path().join("existing.mp4");
        std::fs::write(&sentinel,b"original clip").unwrap();
        let setup=||{
            let output=HandleOutput::create(directory.path()).unwrap();
            let mut header=vec![0u8;32];header[..4].copy_from_slice(&16u32.to_be_bytes());header[4..8].copy_from_slice(b"ftyp");
            output.inner.lock().unwrap().file.write_all(&header).unwrap();
            output
        };
        let output=setup();let held=output.inner.clone();
        let began=Instant::now();
        let release=std::thread::spawn(move||{std::thread::sleep(Duration::from_millis(80));drop(held);});
        let prepared=output.prepare_private().unwrap();
        release.join().unwrap();
        assert!(began.elapsed()>=Duration::from_millis(50));
        assert_eq!(Arc::strong_count(&prepared.inner),1);
        assert_eq!(std::fs::read(&sentinel).unwrap(),b"original clip");
        // prepare_private is still private; it does not itself publish.
        assert!(!directory.path().join("synthetic-own-window.mp4").exists());
        drop(prepared);
        let output=setup();let held=output.inner.clone();
        let began=Instant::now();
        let result=output.prepare_private();
        assert!(matches!(result,Err(error) if error.contains("bounded drain")));
        assert!(began.elapsed()>=STREAM_DRAIN_LIMIT);
        drop(held); // permit deletion of only the uncommitted owned handle
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(),1);
        assert_eq!(std::fs::read(&sentinel).unwrap(),b"original clip");
        println!("NATIVE STREAM DRAIN PASS: delayedRelease=true boundedTimeout=true noPartial=true noOverwrite=true");
    }

    #[test]
    fn private_native_file_remains_unpublished_until_exact_lifecycle_gate(){
        use super::super::super::super::native_recording_lifecycle::{Lifecycle,Scope};
        let directory=tempfile::tempdir().unwrap();
        let root=directory_handle(directory.path(),true).unwrap();
        let gate=Lifecycle::default();
        let token=gate.reserve(Scope{page:1,folder_id:"a".repeat(32)}).unwrap();
        let name=unique_output_name("录屏.mp4").unwrap();
        assert_ne!(name,unique_output_name("录屏.mp4").unwrap());
        assert!(unique_output_name("../escape.mp4").is_err());
        let prepare=||{
            let output=HandleOutput::from_directory(&root).unwrap();
            let mut bytes=vec![0u8;32];bytes[..4].copy_from_slice(&16u32.to_be_bytes());bytes[4..8].copy_from_slice(b"ftyp");
            output.inner.lock().unwrap().file.write_all(&bytes).unwrap();
            output.prepare_private().unwrap()
        };
        gate.started(&token).unwrap();
        gate.begin_stop(&token).unwrap();
        let mut private=prepare();
        assert!(!directory.path().join(&name).exists());
        gate.invalidate();
        assert!(gate.publish(&token,||private.publish_once(&root,&name)).is_err());
        drop(private);
        gate.worker_done(&token).unwrap();
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(),0);
        let token=gate.reserve(Scope{page:2,folder_id:"b".repeat(32)}).unwrap();
        gate.started(&token).unwrap();gate.begin_stop(&token).unwrap();
        let mut private=prepare();
        gate.publish(&token,||private.publish_once(&root,&name)).unwrap();
        let display=private.published_path().unwrap();
        assert_eq!(display.file_name().and_then(|n|n.to_str()),Some(name.as_str()));
        gate.invalidate(); // after commit must not remove the file
        drop(private);
        gate.worker_done(&token).unwrap();
        assert!(directory.path().join(&name).exists());
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(),1);
    }
    #[test]
    fn bounded_owned_file_stream_cursor_clone_stat_flush_and_cancel(){
        let _apartment=super::super::super::Apartment::start().unwrap();
        let directory=tempfile::tempdir_in(std::env::var_os("RUNNER_TEMP").expect("hosted temp")).unwrap();
        let output=HandleOutput::create(directory.path()).unwrap();
        let source=stream(output.inner.clone());
        unsafe{
            assert!(source.SetSize(CAP+1).is_err());
            assert!(source.Seek(-1,STREAM_SEEK_SET,None).is_err());
            let bytes=b"abcdef";
            let mut written=0;
            source.Write(bytes.as_ptr().cast(),6,Some(&mut written)).ok().unwrap();
            assert_eq!(written,6);
            source.Seek(2,STREAM_SEEK_SET,None).unwrap();
            let clone=source.Clone().unwrap();
            let mut got=0;let mut data=[0u8;2];
            clone.Read(data.as_mut_ptr().cast(),2,Some(&mut got)).ok().unwrap();
            assert_eq!(got,2);assert_eq!(&data,b"cd");
            source.Read(data.as_mut_ptr().cast(),2,Some(&mut got)).ok().unwrap();
            assert_eq!(&data,b"cd"); // clone cursor independent
            source.Seek(CAP as i64,STREAM_SEEK_SET,None).unwrap();
            assert!(source.Write(bytes.as_ptr().cast(),1,Some(&mut written)).is_err());
            source.SetSize(4).unwrap();
            let mut stat=STATSTG::default();
            source.Stat(&mut stat,STATFLAG_NONAME).unwrap();
            assert_eq!(stat.cbSize,4);
            source.Commit(STGC_DEFAULT).unwrap();
        }
        drop(source);
        drop(output);
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(),0);
    }
}
