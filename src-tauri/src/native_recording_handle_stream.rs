//! Proof-only handle-owned MP4 destination. No native sink pathname is
//! passed to Media Foundation. Existing product recording remains unchanged.
//! Selected-root grant plumbing is deliberately not part of this fixture.
use std::{ffi::{c_void,OsString},fs::{File,OpenOptions},io::{Read,Seek,SeekFrom,Write},
    os::windows::{ffi::{OsStrExt,OsStringExt},fs::{MetadataExt,OpenOptionsExt},io::AsRawHandle},
    path::{Path,PathBuf},sync::{Arc,Mutex},time::{Duration,Instant}};
use windows::core::{implement,Error,HRESULT,Ref,Result as WinResult,PCWSTR};
use windows::Win32::{
    System::Com::{ISequentialStream_Impl,IStream,IStream_Impl,LOCKTYPE,STATFLAG,STATSTG,STGC,
        STGM_READWRITE,STREAM_SEEK,STREAM_SEEK_SET,STREAM_SEEK_CUR,STREAM_SEEK_END,STGTY_STREAM},
    Media::MediaFoundation::{IMFSinkWriter,IMFAttributes,MFCreateMFByteStreamOnStream,
        MFCreateAttributes,MFCreateSinkWriterFromURL,MF_TRANSCODE_CONTAINERTYPE,MFTranscodeContainerType_MPEG4},
};
use windows_sys::Win32::{Foundation::{ERROR_ALREADY_EXISTS,ERROR_FILE_EXISTS,HANDLE},
    Storage::FileSystem::{SetFileInformationByHandle,GetFinalPathNameByHandleW,
        FileRenameInfo,FileDispositionInfo,FILE_DISPOSITION_INFO,
        FILE_ATTRIBUTE_REPARSE_POINT,FILE_FLAG_BACKUP_SEMANTICS,FILE_FLAG_OPEN_REPARSE_POINT,
        FILE_SHARE_READ,FILE_SHARE_WRITE}};
type R<T>=Result<T,String>;
const CAP:u64=256*1024*1024;
const AGE:Duration=Duration::from_secs(5*60);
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
#[repr(C)]
struct RenameHeader { flags:u32,root:HANDLE,length:u32,name:[u16;1] }
fn rename(file:&File,root:&File,name:&str)->std::io::Result<()>{
    // Fixture only: fixed trusted basename and generated suffix; never a path.
    if !name.starts_with("synthetic-own-window")||!name.ends_with(".mp4")
        ||name.chars().any(|c|matches!(c,'\\'|'/'|':')){return Err(std::io::ErrorKind::InvalidInput.into());}
    let utf16:Vec<u16>=name.encode_utf16().collect();
    let offset=std::mem::offset_of!(RenameHeader,name);
    let size=(offset+(utf16.len()+1)*2).max(std::mem::size_of::<RenameHeader>());
    let mut aligned=vec![0u64;size.div_ceil(8)];
    let p=aligned.as_mut_ptr().cast::<RenameHeader>();
    unsafe{
        (*p).flags=0; // ReplaceIfExists=false
        (*p).root=handle(root);(*p).length=(utf16.len()*2) as u32;
        std::ptr::copy_nonoverlapping(utf16.as_ptr(),aligned.as_mut_ptr().cast::<u8>().add(offset).cast(),utf16.len());
        if SetFileInformationByHandle(handle(file),FileRenameInfo,p.cast(),size as u32)!=0{return Ok(());}
    }
    Err(std::io::Error::last_os_error())
}
fn discard(file:&File){
    let disposition=FILE_DISPOSITION_INFO{DeleteFile:1};
    // Only an owned handle, never pathname-based deletion.
    unsafe{SetFileInformationByHandle(handle(file),FileDispositionInfo,
        (&disposition as *const FILE_DISPOSITION_INFO).cast(),std::mem::size_of::<FILE_DISPOSITION_INFO>() as u32);}
}
pub(super) struct HandleOutput { root:File,inner:Arc<Mutex<Inner>>,published:bool }
impl HandleOutput {
    // Fixture root only. Production must open and retain directory handle at
    // the actual authorization boundary; path-based creation is not exposed.
    pub(super) fn create(root:&Path)->R<Self>{
        let directory=OpenOptions::new().read(true).write(true).share_mode(FILE_SHARE_READ|FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT)
            .open(root).map_err(|e|e.to_string())?;
        let meta=directory.metadata().map_err(|e|e.to_string())?;
        if !meta.is_dir() || meta.file_attributes()&FILE_ATTRIBUTE_REPARSE_POINT!=0{return Err("invalid fixture directory".into());}
        let root_path=final_path(&directory)?;
        let mut nonce=[0u8;16];getrandom::fill(&mut nonce).map_err(|e|e.to_string())?;
        let stem=nonce.iter().map(|b|format!("{b:02x}")).collect::<String>();
        let path=root_path.join(format!(".dkds-handle-{stem}.mp4"));
        let file=OpenOptions::new().read(true).write(true).create_new(true)
            // GENERIC_READ | GENERIC_WRITE | DELETE (for handle rename/abort).
            .access_mode(0xC001_0000).share_mode(0).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(&path).map_err(|e|e.to_string())?;
        let result=Self{root:directory,inner:Arc::new(Mutex::new(Inner{file,started:Instant::now()})),published:false};
        {
            let data=result.inner.lock().map_err(|_|"file lock")?;
            if final_path(&data.file)?.parent()!=Some(root_path.as_path()){
                return Err("fixture directory changed".into());
            }
        }
        Ok(result)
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
    pub(super) fn finish(mut self)->R<PathBuf>{
        // Encoder and byte-stream object must be released before publication.
        if Arc::strong_count(&self.inner)!=1{return Err("native byte stream still running".into());}
        let mut data=self.inner.lock().map_err(|_|"file lock")?;
        if !data.live()||data.file.metadata().map_err(|e|e.to_string())?.len()>CAP{return Err("recording limit exceeded".into());}
        let mut header=[0u8;12];
        data.file.seek(SeekFrom::Start(0)).and_then(|_|data.file.read_exact(&mut header)).map_err(|e|e.to_string())?;
        if &header[4..8]!=b"ftyp"{return Err("not an MP4".into());}
        data.file.sync_all().map_err(|e|e.to_string())?;
        for i in 1..=200{
            let name=if i==1{"synthetic-own-window.mp4".into()}else{format!("synthetic-own-window-{i}.mp4")};
            match rename(&data.file,&self.root,&name){
                Ok(())=>{
                    // Mark committed before asking for a display path.
                    self.published=true;
                    return final_path(&data.file);
                }
                Err(e) if e.raw_os_error()==Some(ERROR_ALREADY_EXISTS as i32)||e.raw_os_error()==Some(ERROR_FILE_EXISTS as i32)=>continue,
                Err(e)=>return Err(e.to_string()),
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
