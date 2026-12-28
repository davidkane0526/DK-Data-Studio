//! Internal native recording engine, feature-gated and not an invoke API.
//! The host worker accepts only a trusted CaptureState reservation. The
//! disposable proof worker and pixel-specific fixture remain cfg(test).
#[path="native_recording_frames.rs"] mod frames;
#[path="native_recording_encoder.rs"] mod encoder;
use frames::{bgra_to_nv12,frame_bytes,encoded_dimensions};
use std::{sync::mpsc::{sync_channel,Receiver},slice};
#[cfg(test)]
use std::{sync::atomic::{AtomicU64,Ordering},time::Instant};
#[cfg(test)]
static READBACKS:AtomicU64=AtomicU64::new(0);
#[cfg(test)]
static READBACK_NS:AtomicU64=AtomicU64::new(0);
#[cfg(test)]
static PROBE_WARP:AtomicU64=AtomicU64::new(0);
#[cfg(test)]
static PROBE_EVENTS:AtomicU64=AtomicU64::new(0);
#[cfg(test)]
static PROBE_DRAINED:AtomicU64=AtomicU64::new(0);
#[cfg(test)]
static PROBE_REPLACED:AtomicU64=AtomicU64::new(0);

use windows::{
    core::{HSTRING,IInspectable,Interface},
    Foundation::TypedEventHandler,
    Graphics::{Capture::{Direct3D11CaptureFrame,Direct3D11CaptureFramePool,GraphicsCaptureItem,GraphicsCaptureSession},
        DirectX::{DirectXPixelFormat,Direct3D11::IDirect3DDevice},SizeInt32},
    Win32::{Foundation::{HWND,HMODULE,S_OK},Graphics::{
        Direct3D::{D3D_DRIVER_TYPE_HARDWARE,D3D_DRIVER_TYPE_WARP},
        Direct3D11::{D3D11CreateDevice,ID3D11Device,ID3D11DeviceContext,ID3D11Texture2D,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,D3D11_CPU_ACCESS_READ,D3D11_MAP_READ,D3D11_MAPPED_SUBRESOURCE,
            D3D11_SDK_VERSION,D3D11_TEXTURE2D_DESC,D3D11_USAGE_STAGING},
        Dxgi::{IDXGIAdapter,IDXGIDevice,Common::DXGI_FORMAT_B8G8R8A8_UNORM}},
        System::{Threading::GetCurrentProcessId,WinRT::{RoInitialize,RoUninitialize,RoGetActivationFactory,RO_INIT_MULTITHREADED,
            Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice,IDirect3DDxgiInterfaceAccess},
            Graphics::Capture::IGraphicsCaptureItemInterop}},
        UI::WindowsAndMessaging::{GetWindowThreadProcessId,IsIconic,IsWindow,IsWindowVisible}}
};
type R<T>=Result<T,String>;
fn err(e:windows::core::Error)->String{format!("Windows Graphics Capture: {e}")}
struct Apartment;
impl Apartment{fn start()->R<Self>{unsafe{RoInitialize(RO_INIT_MULTITHREADED)}.map_err(err)?;Ok(Self)}}
impl Drop for Apartment{fn drop(&mut self){unsafe{RoUninitialize()};}}
// Private target from this module's synthetic proof window constructor only.
// Production adapter must construct an exact local-main native grant; no
// arbitrary raw HWND or remote inputs may reach this type.
struct OwnedTarget{hwnd:HWND}
impl OwnedTarget{
    fn check(&self)->R<()>{
        let mut pid=0;
        unsafe{
            let thread=GetWindowThreadProcessId(self.hwnd,Some(&mut pid));
            if thread==0||pid!=GetCurrentProcessId()||!IsWindow(Some(self.hwnd)).as_bool()||
                !IsWindowVisible(self.hwnd).as_bool()||IsIconic(self.hwnd).as_bool(){
                return Err("capture target is not the live visible owned window".into());
            }
        }
        Ok(())
    }
}
// An exact own-window item and its physical WGC dimensions. No D3D
// resources, frame pool, capture session or recording output is created here.
fn capture_item(target:&OwnedTarget)->R<(GraphicsCaptureItem,SizeInt32)>{
        println!("WGC START NATIVE PHASE: target-check");
        target.check()?;
        println!("WGC START NATIVE PHASE: winrt-is-supported");
        if !GraphicsCaptureSession::IsSupported().map_err(err)?{return Err("WGC unavailable".into());}
        println!("WGC START NATIVE PHASE: winrt-ro-get-activation-factory");
        let factory:IGraphicsCaptureItemInterop=unsafe{RoGetActivationFactory(&HSTRING::from("Windows.Graphics.Capture.GraphicsCaptureItem"))}.map_err(err)?;
        println!("WGC START NATIVE PHASE: winrt-create-for-window");
        let item:GraphicsCaptureItem=unsafe{factory.CreateForWindow(target.hwnd)}.map_err(err)?;
        println!("WGC START NATIVE PHASE: winrt-item-size");
        let size=item.Size().map_err(err)?;
        target.check()?;
    Ok((item,size))
}
fn target_preflight(target:&OwnedTarget)->R<(usize,usize,bool)>{
    let (_item,size)=capture_item(target)?;
    let width=usize::try_from(size.Width).map_err(|_|"invalid width")?;
    let height=usize::try_from(size.Height).map_err(|_|"invalid height")?;
    Ok((width,height,encoded_dimensions(width,height).is_ok()))
}
struct Capture{
    target:OwnedTarget,session:GraphicsCaptureSession,pool:Direct3D11CaptureFramePool,
    _device:ID3D11Device,context:ID3D11DeviceContext,staging:ID3D11Texture2D,
    ready:Receiver<()>,token:i64,size:SizeInt32,encoded_size:(usize,usize),software_device:bool,
}
impl Capture{
    fn start(target:OwnedTarget)->R<Self>{
        let (item,size)=capture_item(&target)?;
        let w=usize::try_from(size.Width).map_err(|_|"invalid width")?;
        let h=usize::try_from(size.Height).map_err(|_|"invalid height")?;
        let encoded_size=encoded_dimensions(w,h)?;
        println!("WGC START NATIVE PHASE: d3d-create-device");
        let mut device=None;let mut context=None;
        let mut software_device=false;
        unsafe{
            if D3D11CreateDevice(None::<&IDXGIAdapter>,D3D_DRIVER_TYPE_HARDWARE,HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,None,D3D11_SDK_VERSION,Some(&mut device),None,Some(&mut context)).is_err(){
                software_device=true;device=None;context=None;
                D3D11CreateDevice(None::<&IDXGIAdapter>,D3D_DRIVER_TYPE_WARP,HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,None,D3D11_SDK_VERSION,Some(&mut device),None,Some(&mut context)).map_err(err)?;
            }
        }
        #[cfg(test)]
        PROBE_WARP.store(software_device as u64,Ordering::Relaxed);
        let device=device.ok_or("missing D3D device")?;let context=context.ok_or("missing D3D context")?;
        println!("WGC START NATIVE PHASE: d3d-cast-dxgi-device");
        let dxgi:IDXGIDevice=device.cast().map_err(err)?;
        println!("WGC START NATIVE PHASE: winrt-create-d3d-device");
        let winrt:IDirect3DDevice=unsafe{CreateDirect3D11DeviceFromDXGIDevice(&dxgi)}.map_err(err)?.cast().map_err(err)?;
        println!("WGC START NATIVE PHASE: winrt-create-free-threaded-pool");
        let pool=Direct3D11CaptureFramePool::CreateFreeThreaded(&winrt,DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size).map_err(err)?;
        println!("WGC START NATIVE PHASE: winrt-create-capture-session");
        let session=pool.CreateCaptureSession(&item).map_err(err)?;
        // Cursor disabled; never request border removal, secondary windows,
        // display/monitor capture, or audio.
        println!("WGC START NATIVE PHASE: winrt-disable-cursor");
        session.SetIsCursorCaptureEnabled(false).map_err(err)?;
        let (tx,ready)=sync_channel(1);
        let handler=TypedEventHandler::<Direct3D11CaptureFramePool,IInspectable>::new(move|_,_|{#[cfg(test)]
            PROBE_EVENTS.fetch_add(1,Ordering::Relaxed);
            let _=tx.try_send(());Ok(())});
        println!("WGC START NATIVE PHASE: winrt-register-frame-event");
        let token=pool.FrameArrived(&handler).map_err(err)?;
        let mut desc=D3D11_TEXTURE2D_DESC::default();
        desc.Width=w as u32;desc.Height=h as u32;desc.MipLevels=1;desc.ArraySize=1;
        desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;desc.SampleDesc.Count=1;
        desc.Usage=D3D11_USAGE_STAGING;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ.0 as u32;
        println!("WGC START NATIVE PHASE: d3d-create-staging-texture");
        let mut staging=None;unsafe{device.CreateTexture2D(&desc,None,Some(&mut staging))}.map_err(err)?;
        let capture=Self{target,session,pool,_device:device,context,staging:staging.ok_or("missing D3D staging texture")?,ready,token,size,encoded_size,software_device};
        println!("WGC START NATIVE PHASE: winrt-start-capture");
        capture.session.StartCapture().map_err(err)?;Ok(capture)
    }
    fn frame(&self)->R<Option<Direct3D11CaptureFrame>>{
        self.target.check()?;
        if self.ready.try_recv().is_err(){return Ok(None)}
        let mut latest=None;
        // Frame pool bounded at two; only keep latest available surface.
        for _ in 0..2 {
            match self.pool.TryGetNextFrame(){
                Ok(frame)=>{
                    #[cfg(test)]
                    PROBE_DRAINED.fetch_add(1,Ordering::Relaxed);
                    if let Some(previous)=latest.replace(frame){
                        #[cfg(test)]
                        PROBE_REPLACED.fetch_add(1,Ordering::Relaxed);
                        let _:windows::core::Result<()>=Direct3D11CaptureFrame::Close(&previous);}},
                // TryGetNextFrame legitimately returns a null result when empty.
                // windows-rs maps the successful null ABI to Err with S_OK.
                // Do not swallow real failing HRESULTs.
                Err(error) if error.code()==S_OK=>break,
                Err(error)=>return Err(err(error)),
            }
        }
        Ok(latest)
    }
    #[cfg(test)]
    fn read_nv12(&self,frame:&Direct3D11CaptureFrame)->R<Vec<u8>>{
        self.read_current_nv12(frame)?.ok_or("capture resized".into())
    }
    fn frame_geometry_matches(&self,frame:&Direct3D11CaptureFrame)->R<bool>{
        let size=frame.ContentSize().map_err(err)?;
        Ok(size.Width==self.size.Width&&size.Height==self.size.Height)
    }
    // A same-window geometry change isn't a capture/ownership error. The
    // product may commit earlier frames, but never read/crop the new shape
    // into the fixed-size staging texture or the initial MP4 track.
    fn read_current_nv12(&self,frame:&Direct3D11CaptureFrame)->R<Option<Vec<u8>>>{
        #[cfg(test)]
        let began=Instant::now();
        if !self.frame_geometry_matches(frame)?{return Ok(None);}
        let w=self.size.Width as usize;let h=self.size.Height as usize;
        let surface=frame.Surface().map_err(err)?;
        let access:IDirect3DDxgiInterfaceAccess=surface.cast().map_err(err)?;
        let texture:ID3D11Texture2D=unsafe{access.GetInterface()}.map_err(err)?;
        let mut desc=D3D11_TEXTURE2D_DESC::default();unsafe{texture.GetDesc(&mut desc);}
        if desc.Width!=w as u32||desc.Height!=h as u32||desc.Format!=DXGI_FORMAT_B8G8R8A8_UNORM{
            return Err("unexpected D3D frame format".into());
        }
        let mut out=vec![0;frame_bytes(self.encoded_size.0,self.encoded_size.1)?];
        unsafe{
            self.context.CopyResource(&self.staging,&texture);
            let mut map=D3D11_MAPPED_SUBRESOURCE::default();
            self.context.Map(&self.staging,0,D3D11_MAP_READ,0,Some(&mut map)).map_err(err)?;
            let pitch=map.RowPitch as usize;
            let converted=(||->R<()>{
                let bytes=pitch.checked_mul(h-1).and_then(|n|n.checked_add(w*4)).ok_or("invalid readback pitch")?;
                if pitch<w*4||pitch>16384||map.pData.is_null(){return Err("invalid D3D mapping".into());}
                let source=slice::from_raw_parts(map.pData.cast::<u8>(),bytes);
                bgra_to_nv12(source,pitch,w,h,&mut out)
            })();
            self.context.Unmap(&self.staging,0);
            converted?;
        }
        #[cfg(test)]
        {
            READBACK_NS.fetch_add(began.elapsed().as_nanos() as u64,Ordering::Relaxed);
            READBACKS.fetch_add(1,Ordering::Relaxed);
        }
        Ok(Some(out))
    }
}
impl Drop for Capture{
    fn drop(&mut self){let _=self.pool.RemoveFrameArrived(self.token);let _=self.session.Close();let _=self.pool.Close();}
}
#[cfg(test)]
#[path="native_recording_worker.rs"] mod worker;
#[cfg(test)]
#[path="native_window_recording_proof.rs"] mod proof;

#[path="native_recording_host_worker.rs"] mod host_worker;
pub(super) use host_worker::{HostWorker,HostCommand,HostReply,Stats,PublishedPath,Phase};
