//! Native H.264 MP4 writer. Proof uses NV12 memory input to avoid assuming a
//! hardware MFT exists. GPU conversion/zero-copy can replace this seam later.
use super::frames::frame_bytes;
use std::{os::windows::ffi::OsStrExt,path::{Path,PathBuf},ptr};
#[cfg(test)]
use tempfile::TempPath;
#[path="native_recording_handle_stream.rs"] mod handle_stream;
pub(super) use handle_stream::{HandleOutput,unique_output_name};
use windows::{core::PCWSTR,Win32::Media::MediaFoundation::*};
type R<T>=Result<T,String>;
fn err(e:windows::core::Error)->String{format!("Media Foundation: {e}")}
fn wide(p:&Path)->Vec<u16>{p.as_os_str().encode_wide().chain([0]).collect()}
pub(super) struct Mf;
impl Mf{pub(super) fn start()->R<Self>{unsafe{MFStartup(MF_VERSION,MFSTARTUP_FULL)}.map_err(err)?;Ok(Self)}}
impl Drop for Mf{fn drop(&mut self){let _=unsafe{MFShutdown()};}}
unsafe fn video_type(width:usize,height:usize,fps:u32,subtype:&windows::core::GUID)->R<IMFMediaType>{
    let media=MFCreateMediaType().map_err(err)?;
    media.SetGUID(&MF_MT_MAJOR_TYPE,&MFMediaType_Video).map_err(err)?;
    media.SetGUID(&MF_MT_SUBTYPE,subtype).map_err(err)?;
    media.SetUINT64(&MF_MT_FRAME_SIZE,((width as u64)<<32)|(height as u64)).map_err(err)?;
    media.SetUINT64(&MF_MT_FRAME_RATE,(u64::from(fps)<<32)|1).map_err(err)?;
    media.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO,(1u64<<32)|1).map_err(err)?;
    media.SetUINT32(&MF_MT_INTERLACE_MODE,MFVideoInterlace_Progressive.0 as u32).map_err(err)?;
    Ok(media)
}
enum Output{#[cfg(test)] Legacy{private:TempPath,root:PathBuf},Handle(HandleOutput)}
impl Output{
    fn sink(&self)->R<IMFSinkWriter>{match self{
        #[cfg(test)] Self::Legacy{private,..}=>{let name=wide(private.as_ref());unsafe{MFCreateSinkWriterFromURL(PCWSTR(name.as_ptr()),None::<&IMFByteStream>,None::<&IMFAttributes>)}.map_err(err)}
        Self::Handle(file)=>file.sink(),
    }}
    #[cfg(test)]
    fn finish(self)->R<PathBuf>{match self{
        Self::Legacy{private,root}=>{
            let output=root.join("synthetic-own-window.mp4");
            std::fs::OpenOptions::new().write(true).open(&private).and_then(|f|f.sync_all()).map_err(|e|e.to_string())?;
            private.persist_noclobber(&output).map_err(|e|e.to_string())?;
            Ok(output)
        }
        Self::Handle(file)=>file.finish(),
    }}
}
pub(super) struct Encoder{
    writer:Option<IMFSinkWriter>,stream:u32,private:Option<Output>,
    length:usize,period:i64,pending:Option<(i64,Vec<u8>)>,written:u32,
}
impl Encoder{
    // No caller-specified output filename. The proof supplies its exclusively
    // owned directory and the native writer receives an unshared temp file.
    #[cfg(test)]
    pub(super) fn new(root:&Path,width:usize,height:usize,fps:u32,period:i64)->R<Self>{
        let private=tempfile::Builder::new().prefix(".dkds-wgc-").suffix(".mp4")
            .tempfile_in(root).map_err(|e|e.to_string())?.into_temp_path();
        Self::open(Output::Legacy{private,root:root.to_owned()},width,height,fps,period)
    }
    #[cfg(test)]
    pub(super) fn new_handle(root:&Path,width:usize,height:usize,fps:u32,period:i64)->R<Self>{
        Self::open(Output::Handle(HandleOutput::create(root)?),width,height,fps,period)
    }
    pub(super) fn new_product(output:HandleOutput,width:usize,height:usize,fps:u32,period:i64)->R<Self>{
        Self::open(Output::Handle(output),width,height,fps,period)
    }
    fn open(private:Output,width:usize,height:usize,fps:u32,period:i64)->R<Self>{
        let length=frame_bytes(width,height)?;
        let (writer,stream)=unsafe{
            let writer=private.sink()?;
            let out=video_type(width,height,fps,&MFVideoFormat_H264)?;
            out.SetUINT32(&MF_MT_AVG_BITRATE,2_000_000).map_err(err)?;
            let stream=writer.AddStream(&out).map_err(err)?;
            let input=video_type(width,height,fps,&MFVideoFormat_NV12)?;
            writer.SetInputMediaType(stream,&input,None::<&IMFAttributes>).map_err(err)?;
            writer.BeginWriting().map_err(err)?;
            (writer,stream)
        };
        Ok(Self{writer:Some(writer),stream,private:Some(private),length,period,pending:None,written:0})
    }
    fn write(&mut self,time:i64,duration:i64,bytes:&[u8])->R<()>{
        if duration<=0||bytes.len()!=self.length{return Err("invalid video sample".into());}
        let length=u32::try_from(bytes.len()).map_err(|_|"sample too large")?;
        unsafe{
            let buffer=MFCreateMemoryBuffer(length).map_err(err)?;
            let mut to=ptr::null_mut();let mut max=0;
            buffer.Lock(&mut to,Some(&mut max),None).map_err(err)?;
            if to.is_null()||max<length{let _=buffer.Unlock();return Err("invalid encoder memory buffer".into());}
            ptr::copy_nonoverlapping(bytes.as_ptr(),to,bytes.len());
            buffer.Unlock().map_err(err)?;
            buffer.SetCurrentLength(length).map_err(err)?;
            let sample=MFCreateSample().map_err(err)?;
            sample.AddBuffer(&buffer).map_err(err)?;
            sample.SetSampleTime(time).map_err(err)?;
            sample.SetSampleDuration(duration).map_err(err)?;
            self.writer.as_ref().ok_or("encoder closed")?.WriteSample(self.stream,&sample).map_err(err)?;
        }
        self.written=self.written.checked_add(1).ok_or("sample count overflow")?;
        Ok(())
    }
    pub(super) fn push(&mut self,time:i64,bytes:Vec<u8>)->R<()>{
        if bytes.len()!=self.length||time<0{return Err("invalid recording frame".into());}
        if let Some((previous,frame))=self.pending.take(){
            let duration=time.checked_sub(previous).filter(|n|*n>0).ok_or("non-increasing sample time")?;
            self.write(previous,duration,&frame)?;
        }
        self.pending=Some((time,bytes));Ok(())
    }
    fn finalize_samples(&mut self)->R<Output>{
        let (time,bytes)=self.pending.take().ok_or("no recording frame")?;
        self.write(time,self.period,&bytes).map_err(|e|format!("encoder final sample: {e}"))?;
        let writer=self.writer.take().ok_or("encoder closed")?;
        unsafe{writer.Finalize()}.map_err(|e|format!("MF sink Finalize: {e}"))?;drop(writer);
        self.private.take().ok_or("missing native output".into())
    }
    #[cfg(test)]
    pub(super) fn finish(mut self)->R<(PathBuf,u32)>{
        let output=self.finalize_samples()?.finish().map_err(|e|format!("encoder destination publication: {e}"))?;
        Ok((output,self.written))
    }
    // Product finalization is entirely private and fallible. The returned
    // file is still subject to cancellation and exact publication gate.
    pub(super) fn finish_private(mut self)->R<PrivateEncoded>{
        let output=self.finalize_samples()?;
        let file=match output{
            Output::Handle(file)=>file,
            #[cfg(test)] Output::Legacy{..}=>return Err("not a leased native output".into()),
        };
        Ok(PrivateEncoded{output:file.prepare_private()?,written:self.written})
    }
}
pub(super) struct PrivateEncoded{output:HandleOutput,pub(super) written:u32}
impl PrivateEncoded{
    pub(super) fn publish_once(&mut self,directory:&std::fs::File,name:&str)->R<()>{
        self.output.publish_once(directory,name)
    }
    pub(super) fn published_path(&self)->Option<PathBuf>{self.output.published_path()}
}
impl Drop for Encoder{fn drop(&mut self){self.writer.take();self.private.take();}}
#[cfg(test)]
pub(super) fn decode_luma(path:&Path,width:usize,height:usize)->R<(u32,u8,u8,i64)>{
    decode_luma_clock(path,width,height).map(|(count,min,max,last,_)|(count,min,max,last))
}
#[cfg(test)]
pub(super) fn decode_luma_clock(path:&Path,width:usize,height:usize)->R<(u32,u8,u8,i64,Option<i64>)>{
    let (local_path,_identity_witness)=handle_stream::decoder_local_path(path)?;
    let name=wide(&local_path);unsafe{
        let reader=MFCreateSourceReaderFromURL(PCWSTR(name.as_ptr()),None::<&IMFAttributes>).map_err(err)?;
        let stream=MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
        if reader.GetNativeMediaType(MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32,0).is_ok(){return Err("unexpected audio track".into());}
        let native=reader.GetNativeMediaType(stream,0).map_err(err)?;
        if native.GetGUID(&MF_MT_SUBTYPE).map_err(err)?!=MFVideoFormat_H264{return Err("not H264".into());}
        let decoded=MFCreateMediaType().map_err(err)?;
        decoded.SetGUID(&MF_MT_MAJOR_TYPE,&MFMediaType_Video).map_err(err)?;
        decoded.SetGUID(&MF_MT_SUBTYPE,&MFVideoFormat_NV12).map_err(err)?;
        reader.SetCurrentMediaType(stream,None,&decoded).map_err(err)?;
        let current=reader.GetCurrentMediaType(stream).map_err(err)?;
        let size=current.GetUINT64(&MF_MT_FRAME_SIZE).map_err(err)?;
        if size!=(((width as u64)<<32)|(height as u64)){return Err("decoded size differs".into());}
        let(mut count,mut minimum,mut maximum,mut last,mut end)=(0u32,255u8,0u8,-1i64,None);
        for _ in 0..600 {
            let(mut flags,mut stamp,mut sample)=(0u32,0i64,None);
            reader.ReadSample(stream,0,None,Some(&mut flags),Some(&mut stamp),Some(&mut sample)).map_err(err)?;
            if flags&(MF_SOURCE_READERF_ENDOFSTREAM.0 as u32)!=0{return Ok((count,minimum,maximum,last,end));}
            if let Some(sample)=sample{
                if stamp<=last{return Err("decoded timestamps not increasing".into());}
                last=stamp;
                end=sample.GetSampleDuration().ok().filter(|d|*d>0).and_then(|d|stamp.checked_add(d));
                let buffer=sample.ConvertToContiguousBuffer().map_err(err)?;
                let(mut data,mut length)=(ptr::null_mut(),0u32);
                buffer.Lock(&mut data,None,Some(&mut length)).map_err(err)?;
                let center=(height/2)*width+width/2;
                if data.is_null()||length as usize<=center {let _=buffer.Unlock();return Err("invalid decoded buffer".into());}
                let luminance=*data.add(center);
                buffer.Unlock().map_err(err)?;
                minimum=minimum.min(luminance);maximum=maximum.max(luminance);count+=1;
            }
        }
        Err("decoder frame bound reached before EOF".into())
    }
}

// Test-only physical pixel samples for non-macroblock-aligned MP4 output.
// SourceReader's decoded surface may have a different stride from the
// visible frame size. Never index aligned storage as if the stride were
// the width. Every sampled pointer is bounded against the read-only lock.
#[cfg(test)]
pub(super) fn decode_luma_samples(path:&Path,width:usize,height:usize,points:&[(usize,usize)])->R<(u32,Vec<(u8,u8)>,i64)>{
    decode_luma_samples_observed(path,width,height,points,|_|{})
}
#[cfg(test)]
pub(super) fn decode_luma_samples_observed(path:&Path,width:usize,height:usize,points:&[(usize,usize)],mut on_pts:impl FnMut(i64))->R<(u32,Vec<(u8,u8)>,i64)>{
    use windows::core::Interface;
    let packed=frame_bytes(width,height)?;
    if points.is_empty()||points.len()>16||points.iter().any(|&(x,y)|x>=width||y>=height){return Err("invalid proof sample points".into());}
    let (local_path,_identity_witness)=handle_stream::decoder_local_path(path)?;
    let name=wide(&local_path);unsafe{
        let reader=MFCreateSourceReaderFromURL(PCWSTR(name.as_ptr()),None::<&IMFAttributes>).map_err(err)?;
        let stream=MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
        if reader.GetNativeMediaType(MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32,0).is_ok(){return Err("unexpected audio track".into());}
        let native=reader.GetNativeMediaType(stream,0).map_err(err)?;
        if native.GetGUID(&MF_MT_SUBTYPE).map_err(err)?!=MFVideoFormat_H264{return Err("not H264".into());}
        let decoded=MFCreateMediaType().map_err(err)?;
        decoded.SetGUID(&MF_MT_MAJOR_TYPE,&MFMediaType_Video).map_err(err)?;
        decoded.SetGUID(&MF_MT_SUBTYPE,&MFVideoFormat_NV12).map_err(err)?;
        reader.SetCurrentMediaType(stream,None,&decoded).map_err(err)?;
        let current=reader.GetCurrentMediaType(stream).map_err(err)?;
        if current.GetUINT64(&MF_MT_FRAME_SIZE).map_err(err)?!=(((width as u64)<<32)|(height as u64)){return Err("decoded size differs".into());}
        let stride=current.GetUINT32(&MF_MT_DEFAULT_STRIDE).ok().map(|n|n as i32);
        let(mut count,mut last)=(0u32,-1i64);
        let mut extrema=vec![(255u8,0u8);points.len()];
        for _ in 0..600 {
            let(mut flags,mut stamp,mut sample)=(0u32,0i64,None);
            reader.ReadSample(stream,0,None,Some(&mut flags),Some(&mut stamp),Some(&mut sample)).map_err(err)?;
            if flags&(MF_SOURCE_READERF_ENDOFSTREAM.0 as u32)!=0{return Ok((count,extrema,last));}
            if let Some(sample)=sample{
                if stamp<=last{return Err("decoded timestamps not increasing".into());}
                last=stamp;on_pts(stamp);
                let buffer=sample.ConvertToContiguousBuffer().map_err(err)?;
                let read=|base:*mut u8,first:*mut u8,pitch:i64,length:usize|->R<Vec<u8>>{
                    if base.is_null()||first.is_null()||pitch.unsigned_abs()<(width as u64){return Err("invalid decoded stride".into());}
                    let start=first as usize as i128-base as usize as i128;
                    let end=base as usize as i128+length as i128;
                    if end>usize::MAX as i128{return Err("decoded buffer address overflow".into());}
                    points.iter().map(|&(x,y)|{
                        let offset=start+(y as i128)*(pitch as i128)+x as i128;
                        if offset<0||offset>=length as i128{return Err("decoded sample outside read lock".into());}
                        Ok(*base.add(offset as usize))
                    }).collect()
                };
                let pixels=if let Ok(surface)=buffer.cast::<IMF2DBuffer2>(){
                    let(mut first,mut pitch,mut base,mut length)=(ptr::null_mut(),0i32,ptr::null_mut(),0u32);
                    surface.Lock2DSize(MF2DBuffer_LockFlags_Read,&mut first,&mut pitch,&mut base,&mut length).map_err(err)?;
                    let result=read(base,first,i64::from(pitch),length as usize);
                    surface.Unlock2D().map_err(err)?;
                    result?
                }else{
                    // IMFMediaBuffer::Lock returns linear storage. The
                    // exact packed NV12 length attests width stride; if
                    // padded, require the decoded type's explicit stride.
                    let(mut data,mut length)=(ptr::null_mut(),0u32);
                    buffer.Lock(&mut data,None,Some(&mut length)).map_err(err)?;
                    let result=if length as usize==packed{read(data,data,width as i64,length as usize)}
                        else if let Some(s)=stride.filter(|s|*s>0&&(*s as usize)>=width){read(data,data,i64::from(s),length as usize)}
                        else{Err("unattested decoded linear stride".into())};
                    buffer.Unlock().map_err(err)?;
                    result?
                };
                for (limits,value) in extrema.iter_mut().zip(pixels){limits.0=limits.0.min(value);limits.1=limits.1.max(value);}
                count+=1;
            }
        }
        Err("decoder frame bound reached before EOF".into())
    }
}
