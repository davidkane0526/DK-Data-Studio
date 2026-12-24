//! Hosted disposable fixture only: creates its own paint-only HWNDs. No
//! enumeration, desktop source, arbitrary handles, user files or IPC.
use super::*;
use std::{env,fs,path::PathBuf,thread,time::{Duration,Instant}};
use windows::{core::w,Win32::{Foundation::{COLORREF,HINSTANCE,LPARAM,LRESULT,RECT,WPARAM},
    Graphics::Gdi::{BeginPaint,CreateSolidBrush,DeleteObject,EndPaint,FillRect,HGDIOBJ,InvalidateRect,PAINTSTRUCT,UpdateWindow},
    System::LibraryLoader::GetModuleHandleW,UI::WindowsAndMessaging::*}};
fn require_hosted_fixture()->PathBuf{
    assert_eq!(env::var("GITHUB_ACTIONS").ok().as_deref(),Some("true"));
    assert_eq!(env::var("RUNNER_ENVIRONMENT").ok().as_deref(),Some("github-hosted"));
    assert_eq!(env::var("DKDS_NATIVE_CAPTURE_PROOF").ok().as_deref(),Some("1"));
    let root=PathBuf::from(env::var_os("RUNNER_TEMP").expect("hosted temp missing"));
    assert!(root.is_dir());root
}
unsafe extern "system" fn fixture_proc(hwnd:HWND,message:u32,wparam:WPARAM,lparam:LPARAM)->LRESULT{
    match message{
        WM_ERASEBKGND=>LRESULT(1),
        WM_PAINT=>{
            let mut paint=PAINTSTRUCT::default();let dc=BeginPaint(hwnd,&mut paint);
            let mut rect=RECT::default();let _=GetClientRect(hwnd,&mut rect);
            let gray=(GetWindowLongPtrW(hwnd,GWLP_USERDATA) as u32)&0xff;
            let brush=CreateSolidBrush(COLORREF(gray|(gray<<8)|(gray<<16)));
            let _=FillRect(dc,&rect,brush);
            let _=DeleteObject(HGDIOBJ(brush.0));let _=EndPaint(hwnd,&paint);
            LRESULT(0)
        }
        _=>DefWindowProcW(hwnd,message,wparam,lparam),
    }
}
struct FixtureWindow{hwnd:HWND}
impl FixtureWindow{
    fn create(instance:HINSTANCE,title:&windows::core::PCWSTR,x:i32,y:i32,w:i32,h:i32)->R<Self>{
        let hwnd=unsafe{CreateWindowExW(WINDOW_EX_STYLE(0),w!("DKDS.NativeRecording.Proof"),*title,
            WS_POPUP|WS_VISIBLE,x,y,w,h,None,None,Some(instance),None)}.map_err(err)?;
        Ok(Self{hwnd})
    }
    fn paint(&self,gray:u32){
        unsafe{
            SetWindowLongPtrW(self.hwnd,GWLP_USERDATA,gray as isize);
            let _=InvalidateRect(Some(self.hwnd),None,false);let _=UpdateWindow(self.hwnd);
        }
    }
    fn pump(){
        let mut message=MSG::default();unsafe{
            while PeekMessageW(&mut message,None,0,0,PM_REMOVE).as_bool(){
                let _=TranslateMessage(&message);DispatchMessageW(&message);
            }
        }
    }
}
impl Drop for FixtureWindow{fn drop(&mut self){let _=unsafe{DestroyWindow(self.hwnd)};}}
#[test]
fn actual_owned_hwnd_wgc_to_native_mp4(){
    let root=require_hosted_fixture();
    let output=tempfile::tempdir_in(root).unwrap();
    let _apartment=Apartment::start().unwrap();
    let _mf=encoder::Mf::start().unwrap();
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    assert_ne!(unsafe{RegisterClassW(&class)},0);
    let main=FixtureWindow::create(instance,&w!("DKDS synthetic recording target"),40,40,640,360).unwrap();
    // A differently painted companion remains visible (may be partially
    // occluded); never give its handle to the capture interface.
    let decoy=FixtureWindow::create(instance,&w!("DKDS synthetic non-target"),680,40,160,120).unwrap();
    main.paint(32);decoy.paint(128);FixtureWindow::pump();thread::sleep(Duration::from_millis(200));
    let capture=Capture::start(OwnedTarget{hwnd:main.hwnd}).unwrap();
    let w=capture.size.Width as usize;let h=capture.size.Height as usize;
    let mut clock=frames::FrameClock::new(15).unwrap();
    let mut writer=encoder::Encoder::new(output.path(),w,h,15,clock.period()).unwrap();
    let began=Instant::now();let mut last_paint=999u64;let mut accepted=0u32;
    let mut low=false;let mut high=false;
    let(mut poll_time,mut read_time,mut encode_time)=(Duration::ZERO,Duration::ZERO,Duration::ZERO);
    let(mut polls,mut reads)=(0u32,0u32);
    while began.elapsed()<Duration::from_secs(5){
        let slot=(began.elapsed().as_millis()/33) as u64;
        if slot!=last_paint{
            last_paint=slot;
            let gray=if (slot/8)%2==0 {32+slot%8} else {216+slot%8};
            main.paint(gray as u32);
        }
        FixtureWindow::pump();
        let phase=Instant::now();
        let frame=capture.frame().unwrap();poll_time+=phase.elapsed();polls+=1;
        if let Some(frame)=frame{
            let stamp=frame.SystemRelativeTime().unwrap().Duration;
            let phase=Instant::now();
            let data=capture.read_nv12(&frame).unwrap();frame.Close().unwrap();
            read_time+=phase.elapsed();reads+=1;
            // Uniform known-source light/dark pattern. Mid-gray decoy, blank
            // compositor startup, and unrelated pixels are never encoded.
            let points=[data[(h/2)*w+w/2],data[(h/4)*w+w/4],data[(3*h/4)*w+3*w/4]];
            let is_low=points.iter().all(|v|(35..=60).contains(v));
            let is_high=points.iter().all(|v|(185..=220).contains(v));
            if !is_low&&!is_high{
                if accepted>0{panic!("non-fixture pixels detected; abort without output");}
                thread::sleep(Duration::from_millis(5));continue;
            }
            if let Some(time)=clock.offer(stamp).unwrap(){
                low|=is_low;high|=is_high;
                let phase=Instant::now();
                writer.push(time,data).unwrap();encode_time+=phase.elapsed();accepted+=1;
            }
        }
        thread::sleep(Duration::from_millis(5));
    }
    let elapsed=began.elapsed();
    let software=capture.software_device;drop(capture);
    assert!(accepted>=10&&low&&high,"insufficient real animated WGC frames: {accepted}");
    let (file,written)=writer.finish().unwrap();
    assert_eq!(written,accepted);
    let actual=fs::read(&file).unwrap();assert!(actual.len()>1024 && actual.get(4..8)==Some(b"ftyp".as_slice()));
    let (decoded,min,max,last)=encoder::decode_luma(&file,w,h).unwrap();
    assert_eq!(decoded,written);assert!(min<65&&max>180&&last>20_000_000);
    // Native encoder collision must leave an already committed recording alone.
    let mut duplicate=encoder::Encoder::new(output.path(),w,h,15,clock.period()).unwrap();
    let mut blank=vec![128;frames::frame_bytes(w,h).unwrap()];blank[..w*h].fill(64);
    duplicate.push(0,blank.clone()).unwrap();duplicate.push(clock.period(),blank).unwrap();
    assert!(duplicate.finish().is_err());assert_eq!(fs::read(&file).unwrap(),actual);
    drop(decoy);drop(main);
    println!("WGC OWN HWND PHASE TIMING: wallMs={} polls={polls} pollUs={} reads={reads} readConvertUs={} accepted={accepted} encoderPushUs={}",elapsed.as_millis(),poll_time.as_micros(),read_time.as_micros(),encode_time.as_micros());
    println!("WINDOWS OWN HWND WGC NATIVE MP4 PROOF PASS: captured={accepted} decoded={decoded} dropped={} actualQpcDuration100ns={last} dimensions={}x{} softwareD3D={software} noAudio=true noOverwrite=true",clock.dropped,w,h);
}
