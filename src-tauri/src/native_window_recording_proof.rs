//! Hosted disposable fixture only: creates its own paint-only HWNDs. No
//! enumeration, desktop source, arbitrary handles, user files or IPC.
use super::*;
use std::{env,fs,path::PathBuf,thread,time::{Duration,Instant}};
use windows::{core::w,Win32::{Foundation::{COLORREF,HINSTANCE,LPARAM,LRESULT,RECT,WPARAM,POINT,SIZE},
    Graphics::Gdi::{BeginPaint,CreateSolidBrush,DeleteObject,EndPaint,FillRect,HGDIOBJ,InvalidateRect,PAINTSTRUCT,UpdateWindow,
        CreateCompatibleDC,CreateDIBSection,DeleteDC,SelectObject,HDC,HBITMAP,BITMAPINFO,BITMAPINFOHEADER,BI_RGB,DIB_RGB_COLORS,GdiFlush},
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
            // HD uses a whole-window layered presentation from an already
            // completed bitmap. Do not also draw a partial frame in WM_PAINT.
            if (GetWindowLongPtrW(hwnd,GWL_EXSTYLE) as u32)&WS_EX_LAYERED.0==0{
                let mut rect=RECT::default();let _=GetClientRect(hwnd,&mut rect);
                let gray=(GetWindowLongPtrW(hwnd,GWLP_USERDATA) as u32)&0xff;
                let brush=CreateSolidBrush(COLORREF(gray|(gray<<8)|(gray<<16)));
                let _=FillRect(dc,&rect,brush);
                let _=DeleteObject(HGDIOBJ(brush.0));
            }
            let _=EndPaint(hwnd,&paint);
            LRESULT(0)
        }
        _=>DefWindowProcW(hwnd,message,wparam,lparam),
    }
}
// HD and odd geometry: produce a complete opaque 32-bit surface privately, then present
// it through one whole-window UpdateLayeredWindow call. The API explicitly
// updates the entire window; no direct GDI tiles are exposed mid-fill.
// A normal WGC grab must still prove actual pixels, dimensions and timing.
struct CompletedSurface{
    dc:HDC,bitmap:HBITMAP,original:HGDIOBJ,pixels:*mut u32,width:i32,height:i32,
}
impl CompletedSurface{
    fn new(width:i32,height:i32)->R<Self>{
        if !matches!((width,height),(1280,720)|(994,697)|(995,697)|(1920,1080)){return Err("invalid complete fixture surface".into());}
        unsafe{
            let dc=CreateCompatibleDC(None);
            if dc.0.is_null(){return Err("HD fixture memory DC failed".into());}
            let info=BITMAPINFO{bmiHeader:BITMAPINFOHEADER{
                biSize:std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth:width,biHeight:-height,biPlanes:1,biBitCount:32,
                biCompression:BI_RGB.0,..Default::default()
            },..Default::default()};
            let mut bits=std::ptr::null_mut();
            let bitmap=match CreateDIBSection(None,&info,DIB_RGB_COLORS,&mut bits,None,0){
                Ok(value)=>value,Err(error)=>{let _=DeleteDC(dc);return Err(err(error));}
            };
            if bits.is_null()||(bits as usize)%std::mem::align_of::<u32>()!=0{
                let _=DeleteObject(HGDIOBJ(bitmap.0));let _=DeleteDC(dc);return Err("HD fixture DIB pixels unavailable".into());
            }
            let original=SelectObject(dc,HGDIOBJ(bitmap.0));
            if original.0.is_null()||original.0 as isize == -1{
                let _=DeleteObject(HGDIOBJ(bitmap.0));let _=DeleteDC(dc);return Err("HD fixture DIB selection failed".into());
            }
            Ok(Self{dc,bitmap,original,pixels:bits.cast(),width,height})
        }
    }
    fn present(&self,hwnd:HWND,gray:u32)->R<()>{
        if gray>255{return Err("invalid HD fixture paint value".into());}
        unsafe{
            // No previous GDI operation may still be using this memory.
            if !GdiFlush().as_bool(){return Err("HD fixture GDI flush failed".into());}
            // 32-bit DIB has exact DWORD stride. Complete every pixel before
            // presenting, including opaque alpha; no capture data is used.
            let value=0xff00_0000|(gray<<16)|(gray<<8)|gray;
            std::slice::from_raw_parts_mut(self.pixels,(self.width*self.height) as usize).fill(value);
            let size=SIZE{cx:self.width,cy:self.height};let src=POINT{x:0,y:0};
            UpdateLayeredWindow(hwnd,None,None,Some(&size),Some(self.dc),Some(&src),
                COLORREF(0),None,ULW_OPAQUE).map_err(err)?;
        }
        Ok(())
    }
    fn present_odd_edges(&self,hwnd:HWND,gray:u32)->R<()>{
        if !matches!((self.width,self.height),(994,697)|(995,697))||gray>255{return Err("invalid odd fixture geometry/paint".into());}
        unsafe{
            if !GdiFlush().as_bool(){return Err("odd fixture GDI flush failed".into());}
            let pixel=|v:u32|0xff00_0000|(v<<16)|(v<<8)|v;
            let w=self.width as usize;let h=self.height as usize;
            let image=std::slice::from_raw_parts_mut(self.pixels,w*h);
            image.fill(pixel(gray));
            // Wide stable edge bands and a distinct *last* physical row/
            // column. The prior row/column differs, so a crop+duplicate
            // cannot masquerade as correct edge-replication.
            for y in h-12..h-1{image[y*w..(y+1)*w].fill(pixel(96));}
            image[(h-1)*w..h*w].fill(pixel(160));
            for y in 0..h{
                image[y*w+w-12..y*w+w-1].fill(pixel(112));
                image[y*w+w-1]=pixel(176);
            }
            image[w*h-1]=pixel(224);
            let size=SIZE{cx:self.width,cy:self.height};let src=POINT{x:0,y:0};
            UpdateLayeredWindow(hwnd,None,None,Some(&size),Some(self.dc),Some(&src),COLORREF(0),None,ULW_OPAQUE).map_err(err)?;
        }
        Ok(())
    }
}
impl Drop for CompletedSurface{
    fn drop(&mut self){unsafe{
        let _=SelectObject(self.dc,self.original);
        let _=DeleteObject(HGDIOBJ(self.bitmap.0));
        let _=DeleteDC(self.dc);
    }}
}
struct FixtureWindow{hwnd:HWND,surface:Option<CompletedSurface>}
impl FixtureWindow{
    fn create(instance:HINSTANCE,title:&windows::core::PCWSTR,x:i32,y:i32,w:i32,h:i32)->R<Self>{
        let surface=if matches!((w,h),(1280,720)|(994,697)|(995,697)|(1920,1080)){Some(CompletedSurface::new(w,h)?)}else{None};
        let style=if surface.is_some(){WS_EX_LAYERED}else{WINDOW_EX_STYLE(0)};
        let hwnd=unsafe{CreateWindowExW(style,w!("DKDS.NativeRecording.Proof"),*title,
            WS_POPUP|WS_VISIBLE,x,y,w,h,None,None,Some(instance),None)}.map_err(err)?;
        Ok(Self{hwnd,surface})
    }
    fn paint(&self,gray:u32){
        if let Some(surface)=self.surface.as_ref(){surface.present(self.hwnd,gray).unwrap();return;}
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
fn actual_owned_hwnd_wgc_to_native_mp4(){ run_owned_hwnd_wgc_to_native_mp4(15,None); }
#[test]
fn actual_owned_hwnd_wgc_to_native_mp4_30fps(){ run_owned_hwnd_wgc_to_native_mp4(30,None); }
#[test]
fn actual_owned_hwnd_wgc_to_native_mp4_hd_30fps(){
    run_owned_hwnd_wgc_to_native_mp4_size(30,None,1280,720,false);
}
#[test]
fn actual_owned_hwnd_wgc_repeated_same_thread(){
    let pid=std::process::id();
    let tid=unsafe{windows::Win32::System::Threading::GetCurrentThreadId()};
    // WinRT apartment and MF platform live for the dedicated worker's
    // complete lifetime; both captures have fresh per-session resources.
    let apartment=Apartment::start().unwrap();
    let mf=encoder::Mf::start().unwrap();
    println!("WGC REPEATED OWN HWND: pid={pid} tid={tid} phase=first-session");
    run_owned_hwnd_wgc_to_native_mp4(15,Some((&apartment,&mf)));
    assert_eq!(unsafe{windows::Win32::System::Threading::GetCurrentThreadId()},tid);
    println!("WGC REPEATED OWN HWND: pid={pid} tid={tid} phase=second-session");
    run_owned_hwnd_wgc_to_native_mp4(30,Some((&apartment,&mf)));
    assert_eq!(unsafe{windows::Win32::System::Threading::GetCurrentThreadId()},tid);
    drop(mf);
    println!("WGC REPEATED OWN HWND: pid={pid} tid={tid} phase=after-worker-mf-shutdown");
    drop(apartment);
    println!("WGC REPEATED OWN HWND: pid={pid} tid={tid} phase=after-worker-apartment-uninitialize");
    println!("WINDOWS OWN HWND WGC REPEATED SESSION PROOF PASS: pid={pid} tid={tid} sessions=2");
}
fn run_owned_hwnd_wgc_to_native_mp4(fps:u32,worker:Option<(&Apartment,&encoder::Mf)>){
    run_owned_hwnd_wgc_to_native_mp4_size(fps,worker,640,360,false);
}
#[test]
fn actual_owned_hwnd_wgc_handle_destination(){
    run_owned_hwnd_wgc_to_native_mp4_size(15,None,640,360,true);
}
fn run_owned_hwnd_wgc_to_native_mp4_size(fps:u32,worker:Option<(&Apartment,&encoder::Mf)>,width:i32,height:i32,handle_backed:bool){
    assert!((width,height)==(640,360)||((width,height)==(1280,720)&&fps==30));
    let hd=(width,height)==(1280,720);
    let tid=unsafe{windows::Win32::System::Threading::GetCurrentThreadId()};
    let phase_log=|name:&str|println!("WGC OWN HWND LIFECYCLE: requestedFps={fps} pid={} tid={tid} phase={name}",std::process::id());
    phase_log("entry");
    let root=require_hosted_fixture();
    let output=tempfile::tempdir_in(root).unwrap();
    let _apartment=if worker.is_none(){phase_log("before-apartment");Some(Apartment::start().unwrap())}else{None};
    let _mf=if worker.is_none(){phase_log("before-mf-start");Some(encoder::Mf::start().unwrap())}else{None};
    if worker.is_some(){phase_log("borrowed-worker-runtime");}
    phase_log("before-window-class");
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    // This process-owned Win32 fixture class outlives individual HWNDs.
    // Both sessions still create/destroy their own windows, captures,
    // encoders, and disposable files. Never reuse a live HWND.
    static REGISTER:std::sync::Once=std::sync::Once::new();
    REGISTER.call_once(||assert_ne!(unsafe{RegisterClassW(&class)},0));
    phase_log("before-window-create");
    let (x,y)=if hd{(0,0)}else{(40,40)};
    let main=FixtureWindow::create(instance,&w!("DKDS synthetic recording target"),x,y,width,height).unwrap();
    // A differently painted companion remains visible (may be partially
    // occluded); never give its handle to the capture interface.
    // The HD target presents a complete private bitmap each paint; the
    // unchanged normal-window decoy overlaps only its outer corner.
    let (decoy_x,decoy_y)=if hd{(0,0)}else{(680,40)};
    let decoy=FixtureWindow::create(instance,&w!("DKDS synthetic non-target"),decoy_x,decoy_y,160,120).unwrap();
    main.paint(32);decoy.paint(128);FixtureWindow::pump();thread::sleep(Duration::from_millis(200));
    phase_log("before-wgc-start");
    let capture=Capture::start(OwnedTarget{hwnd:main.hwnd}).unwrap();
    phase_log("after-wgc-start");
    let w=capture.size.Width as usize;let h=capture.size.Height as usize;
    assert_eq!((w,h),(width as usize,height as usize),"native WGC did not provide the exact requested fixture size");
    let mut clock=frames::FrameClock::new(fps).unwrap();
    let create=if handle_backed{encoder::Encoder::new_handle}else{encoder::Encoder::new};
    let mut writer=create(output.path(),w,h,fps,clock.period()).unwrap();
    phase_log("before-frame-loop");
    let began=Instant::now();let mut last_paint=999u64;let mut accepted=0u32;
    let mut low=false;let mut high=false;
    let(mut poll_time,mut read_time,mut encode_time)=(Duration::ZERO,Duration::ZERO,Duration::ZERO);
    let(mut polls,mut reads)=(0u32,0u32);
    let(mut first_offer,mut last_offer)=(None::<i64>,None::<i64>);
    let mut last_accepted=0i64;
    // 15fps keeps the proven existing fixture cadence. Give 30fps capture
    // enough genuine compositor changes rather than synthesize missing samples.
    let paint_ms=if fps==30{16}else{33};
    while began.elapsed()<Duration::from_secs(5){
        let slot=(began.elapsed().as_millis()/paint_ms) as u64;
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
                if accepted>0{
                    // Capture may observe a paint/compositor transition, or
                    // unrelated pixels. Until the values are known, neither
                    // case is accepted. Log only this synthetic fixture's
                    // three luma samples, never image data.
                    let painted_gray=if (last_paint/8)%2==0 {32+last_paint%8} else {216+last_paint%8};
                    eprintln!("WGC FIXTURE LUMA MISMATCH: dimensions={w}x{h} elapsedMs={} requestedFps={fps} paintSlot={last_paint} paintGray={painted_gray} accepted={accepted} reads={reads} qpc={stamp} centerQuarterThreeQuarter={points:?}",began.elapsed().as_millis());
                    panic!("non-fixture pixels detected; abort without output");
                }
                thread::sleep(Duration::from_millis(5));continue;
            }
            first_offer.get_or_insert(stamp);last_offer=Some(stamp);
            if let Some(time)=clock.offer(stamp).unwrap(){
                last_accepted=time;
                low|=is_low;high|=is_high;
                let phase=Instant::now();
                writer.push(time,data).unwrap();encode_time+=phase.elapsed();accepted+=1;
            }
        }
        thread::sleep(Duration::from_millis(5));
    }
    let elapsed=began.elapsed();
    let software=capture.software_device;
    phase_log("before-wgc-drop");drop(capture);phase_log("after-wgc-drop");
    assert!(accepted>=10&&low&&high,"insufficient real animated WGC frames: {accepted}");
    phase_log("before-encoder-finish");
    let (file,written)=writer.finish().unwrap();
    phase_log("after-encoder-finish");
    assert_eq!(written,accepted);
    let actual=fs::read(&file).unwrap();assert!(actual.len()>1024 && actual.get(4..8)==Some(b"ftyp".as_slice()));
    phase_log("before-native-decode");
    let (decoded,min,max,last)=encoder::decode_luma(&file,w,h).unwrap();
    phase_log("after-native-decode");
    assert_eq!(decoded,written);assert!(min<65&&max>180&&last>20_000_000);
    let offers=u64::from(accepted)+clock.dropped;
    let source_span=last_offer.unwrap()-first_offer.unwrap();
    assert!(source_span>=40_000_000&&last_accepted>=40_000_000);
    // Independent real rates from authentic accepted QPC timestamps and
    // decoded MP4 timestamps. N frames contain N-1 inter-frame intervals.
    let captured_millifps=(i64::from(accepted)-1)*frames::TICKS_PER_SECOND*1000/last_accepted;
    let decoded_millifps=(i64::from(decoded)-1)*frames::TICKS_PER_SECOND*1000/last;
    if fps==30{
        assert!(accepted>=130&&captured_millifps>=27_000&&decoded_millifps>=27_000,
            "30fps proof insufficient: offers={offers} sourceSpan={source_span} captured={accepted} captureMilliFps={captured_millifps} decodedMilliFps={decoded_millifps}");
    }
    // Native encoder collision must leave an already committed recording alone.
    phase_log("before-collision-proof");
    let mut duplicate=create(output.path(),w,h,fps,clock.period()).unwrap();
    let mut blank=vec![128;frames::frame_bytes(w,h).unwrap()];blank[..w*h].fill(64);
    duplicate.push(0,blank.clone()).unwrap();duplicate.push(clock.period(),blank).unwrap();
    if handle_backed {
        let (suffix,duplicate_frames)=duplicate.finish().unwrap();
        assert_eq!(suffix.file_name().unwrap(),"synthetic-own-window-2.mp4");
        assert_eq!(duplicate_frames,2);
        assert_eq!(encoder::decode_luma(&suffix,w,h).unwrap().0,2);
        // Cancel a real initialized native sink with a pending sample.
        let mut cancel=create(output.path(),w,h,fps,clock.period()).unwrap();
        cancel.push(0,vec![128;frames::frame_bytes(w,h).unwrap()]).unwrap();
        drop(cancel);
        assert_eq!(fs::read_dir(output.path()).unwrap().count(),2);
        println!("WGC HANDLE DESTINATION PROOF PASS: pathless sink, decoded collision suffix, cancelled file removed");
    }else{
        assert!(duplicate.finish().is_err());
    }
    assert_eq!(fs::read(&file).unwrap(),actual);
    phase_log("after-collision-proof");
    drop(decoy);drop(main);phase_log("after-window-destroy");
    if worker.is_none(){
        drop(_mf);phase_log("after-mf-shutdown");
        drop(_apartment);phase_log("after-apartment-uninitialize");
    }else{phase_log("session-released-worker-runtime-retained");}
    println!("WGC OWN HWND PHASE TIMING: wallMs={} polls={polls} pollUs={} reads={reads} readConvertUs={} accepted={accepted} encoderPushUs={} requestedFps={fps}",elapsed.as_millis(),poll_time.as_micros(),read_time.as_micros(),encode_time.as_micros());
    println!("WGC OWN HWND QPC COVERAGE: requestedFps={fps} sourceOffers={offers} sourceSpan100ns={source_span} acceptedSpan100ns={last_accepted} captureMilliFps={captured_millifps} decodedMilliFps={decoded_millifps}");
    if hd{
        println!("WINDOWS OWN HWND WGC NATIVE MP4 HD 30FPS PROOF PASS: captured={accepted} decoded={decoded} dropped={} actualQpcDuration100ns={last} dimensions={}x{} softwareD3D={software} noAudio=true noOverwrite=true",clock.dropped,w,h);
    }else if fps==15{
        println!("WINDOWS OWN HWND WGC NATIVE MP4 PROOF PASS: captured={accepted} decoded={decoded} dropped={} actualQpcDuration100ns={last} dimensions={}x{} softwareD3D={software} noAudio=true noOverwrite=true",clock.dropped,w,h);
    }else{
        println!("WINDOWS OWN HWND WGC NATIVE MP4 30FPS PROOF PASS: captured={accepted} decoded={decoded} dropped={} actualQpcDuration100ns={last} dimensions={}x{} softwareD3D={software} noAudio=true noOverwrite=true",clock.dropped,w,h);
    }
}

// Actual actor proof: hosted UI fixture stays on this thread while the
// persistent native recording worker owns all WGC/MF resources.
#[test]
fn actual_persistent_native_recording_worker(){
    use super::worker::{Worker,Command,Reply,FixtureGrant,Phase,Stats};
    use std::sync::{Arc,atomic::{AtomicBool,Ordering},mpsc::{Receiver,TryRecvError}};
    fn wait(reply:Receiver<R<Reply>>)->R<Reply>{
        let deadline=Instant::now()+Duration::from_secs(20);
        loop{
            FixtureWindow::pump();
            match reply.try_recv(){
                Ok(result)=>return result,
                Err(TryRecvError::Disconnected)=>return Err("native actor disconnected".into()),
                Err(TryRecvError::Empty)=>{}
            }
            if Instant::now()>=deadline{return Err("native actor reply deadline".into());}
            thread::sleep(Duration::from_millis(5));
        }
    }
    fn paint_for(window:&FixtureWindow,duration:Duration){
        let began=Instant::now();let mut prior=u128::MAX;
        while began.elapsed()<duration{
            let slot=began.elapsed().as_millis()/16;
            if slot!=prior{prior=slot;let gray=if (slot/8)%2==0 {32+slot%8}else{216+slot%8};window.paint(gray as u32);}
            FixtureWindow::pump();thread::sleep(Duration::from_millis(5));
        }
    }
    let root=require_hosted_fixture();
    let output=tempfile::tempdir_in(root).unwrap();
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    assert_ne!(unsafe{RegisterClassW(&class)},0);
    let target=FixtureWindow::create(instance,&w!("DKDS actor fixture"),40,40,640,360).unwrap();
    let decoy=FixtureWindow::create(instance,&w!("DKDS actor decoy"),680,40,160,120).unwrap();
    target.paint(32);decoy.paint(128);FixtureWindow::pump();thread::sleep(Duration::from_millis(200));
    let grant=Arc::new(AtomicBool::new(true));
    let worker=Worker::spawn().unwrap();
    let begin=|fps|Command::Start{grant:FixtureGrant::native_fixture(target.hwnd,grant.clone()).unwrap(),root:output.path().to_owned(),fps};
    let ask=|command|wait(worker.request(command).unwrap());
    let started=|reply|match reply{Reply::Started(stats)=>stats,_=>panic!("expected native start")};
    let finished=|reply|match reply{Reply::Finished(stats,path,frames)=>(stats,path,frames),_=>panic!("expected native finish")};
    let first=started(ask(begin(15)).unwrap());
    assert_eq!((first.width,first.height),(640,360));
    assert!(ask(begin(15)).is_err()); // no second active capture
    paint_for(&target,Duration::from_secs(5));
    let (first_stats,first_path,first_frames)=finished(ask(Command::Stop(first.id)).unwrap());
    assert_eq!(first_stats.accepted,first_frames);assert!(first_frames>=60);
    let first_bytes=fs::read(&first_path).unwrap();
    let second=started(ask(begin(30)).unwrap());
    assert_ne!(first.id,second.id);assert_eq!(first.thread,second.thread);
    assert!(ask(Command::Cancel(first.id)).is_err()); // stale action never affects successor
    paint_for(&target,Duration::from_millis(5200));
    let (second_stats,second_path,second_frames)=finished(ask(Command::Stop(second.id)).unwrap());
    assert_eq!(second_stats.accepted,second_frames);assert!(second_frames>=130);
    assert_eq!(first_bytes,fs::read(&first_path).unwrap());
    assert_ne!(first_path,second_path);assert_eq!(fs::read_dir(output.path()).unwrap().count(),2);
    // Exercise pause/resume and cancel on genuine samples without publishing.
    let third=started(ask(begin(15)).unwrap());
    paint_for(&target,Duration::from_secs(1));
    let paused=match ask(Command::Pause(third.id)).unwrap(){Reply::Active(s)=>s,_=>panic!("expected pause ack")};
    assert_eq!(paused.phase,Phase::Paused);assert!(paused.accepted>=5);
    paint_for(&target,Duration::from_millis(600));
    let still=match ask(Command::Status).unwrap(){Reply::Active(s)=>s,_=>panic!("expected paused status")};
    assert_eq!(paused,still); // no frame acquisition/readback while paused
    let resumed=match ask(Command::Resume(third.id)).unwrap(){Reply::Active(s)=>s,_=>panic!("expected resume")};
    assert_eq!(resumed.phase,Phase::Recording);
    paint_for(&target,Duration::from_secs(1));
    let after=match ask(Command::Status).unwrap(){Reply::Active(s)=>s,_=>panic!("expected recording status")};
    assert!(after.accepted>paused.accepted);
    assert!(matches!(ask(Command::Cancel(third.id)).unwrap(),Reply::Cancelled(id) if id==third.id));
    assert_eq!(fs::read_dir(output.path()).unwrap().count(),2);
    // Revocation while recording aborts the active private output, preserves both commits.
    let fourth=started(ask(begin(15)).unwrap());
    paint_for(&target,Duration::from_millis(600));
    grant.store(false,Ordering::Release);paint_for(&target,Duration::from_millis(100));
    match ask(Command::Status).unwrap(){Reply::Failed(id,reason)=>{assert_eq!(id,fourth.id);assert!(reason.contains("revoked"));},_=>panic!("expected revocation failure")}
    assert_eq!(fs::read_dir(output.path()).unwrap().count(),2);
    assert!(matches!(ask(Command::Shutdown).unwrap(),Reply::Shutdown));
    worker.join_after_shutdown().unwrap();
    // Decode in a separate apartment after the recording worker has exited.
    let _apartment=Apartment::start().unwrap();let _mf=encoder::Mf::start().unwrap();
    fn verify(stats:&Stats,path:&std::path::Path,written:u32,floor:i64)->(i64,i64){
        let (decoded,min,max,last)=encoder::decode_luma(path,stats.width,stats.height).unwrap();
        assert_eq!(decoded,written);assert!(min<65&&max>180&&last>20_000_000);
        let actual=(i64::from(written)-1)*frames::TICKS_PER_SECOND*1000/stats.last_qpc;
        let decoded_rate=(i64::from(decoded)-1)*frames::TICKS_PER_SECOND*1000/last;
        assert!(actual>=floor&&decoded_rate>=floor,"insufficient actor real frames: {actual}/{decoded_rate}");
        (actual,decoded_rate)
    }
    let (a,ad)=verify(&first_stats,&first_path,first_frames,12_000);
    let (b,bd)=verify(&second_stats,&second_path,second_frames,27_000);
    assert_eq!(first_bytes,fs::read(&first_path).unwrap());
    println!("WINDOWS OWN HWND WGC PERSISTENT WORKER PROOF PASS: thread={} first={first_frames} firstCaptureMilliFps={a} firstDecodeMilliFps={ad} second={second_frames} secondCaptureMilliFps={b} secondDecodeMilliFps={bd} pause=true cancel=true revoke=true noAudio=true noOverwrite=true",first_stats.thread);
}

#[test]
fn actual_product_native_recording_controller(){
    use super::super::{CaptureState,FolderGrant,AttestedMainWindow,NativeTarget,NativeAction,native_recording_controller::Controller,native_recording_directory::NativeDirectoryLease};
    use super::HostCommand;
    use std::sync::Arc;
    fn paint_for(window:&FixtureWindow,duration:Duration){
        let began=Instant::now();let mut prior=u128::MAX;
        while began.elapsed()<duration{
            let slot=began.elapsed().as_millis()/16;
            if slot!=prior{prior=slot;let gray=if (slot/8)%2==0{32+slot%8}else{216+slot%8};window.paint(gray as u32);}
            FixtureWindow::pump();thread::sleep(Duration::from_millis(5));
        }
    }
    let root=require_hosted_fixture();
    let output=tempfile::tempdir_in(root).unwrap();
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    assert_ne!(unsafe{RegisterClassW(&class)},0);
    let target=FixtureWindow::create(instance,&w!("DKDS product controller fixture"),40,40,640,360).unwrap();
    target.paint(32);FixtureWindow::pump();thread::sleep(Duration::from_millis(200));
    let capture=CaptureState::default();
    let folder="d".repeat(32); // exact synthetic native grant ID (32 hex)
    let install=|page|capture.install_folder(FolderGrant{id:folder.clone(),path:output.path().to_owned(),page,
        native:Some(Arc::new(NativeDirectoryLease::open(output.path(),page).unwrap()))}).unwrap();
    install(0);
    let mut controller=Controller::default();
    // Test-only fixture authority. Product IPC cannot supply this HWND;
    // real product start obtains reservation after native menu selection.
    let begin=|controller:&mut Controller,page| {
        let reservation=capture.reserve_selected_native(page,&folder,NativeTarget::OwnMain(AttestedMainWindow::observe(target.hwnd.0 as usize).unwrap())).unwrap();
        let id=reservation.session_id();
        let command=HostCommand::start(reservation,"synthetic-controller.mp4".into(),15);
        assert_eq!(controller.begin(command,id,page).unwrap().state,"starting");id
    };
    let wait=|controller:&mut Controller,page,id,expected:&str|{
        let deadline=Instant::now()+Duration::from_secs(20);
        loop{
            let reply=controller.control(page,id,NativeAction::Status).unwrap();
            if reply.state==expected{return reply;}
            assert_ne!(reply.state,"failed","controller failed: {:?}",reply);
            assert!(Instant::now()<deadline,"controller timed out: {:?}",reply);
            paint_for(&target,Duration::from_millis(20));
        }
    };
    let first=begin(&mut controller,0);
    wait(&mut controller,0,first,"recording");
    paint_for(&target,Duration::from_secs(3));
    controller.control(0,first,NativeAction::Stop).unwrap();
    let saved=wait(&mut controller,0,first,"saved");
    assert_eq!(controller.control(0,first,NativeAction::Status).unwrap().state,"saved");
    let path=PathBuf::from(saved.path.unwrap());let first_bytes=fs::read(&path).unwrap();
    assert_eq!(fs::read_dir(output.path()).unwrap().count(),1);
    assert!(saved.accepted.unwrap()>=30);
    assert!(capture.native.idle());
    let second=begin(&mut controller,0);assert_ne!(first,second);
    assert!(controller.control(0,first,NativeAction::Cancel).is_err());
    wait(&mut controller,0,second,"recording");
    paint_for(&target,Duration::from_secs(1));
    controller.control(0,second,NativeAction::Pause).unwrap();
    let paused=wait(&mut controller,0,second,"paused");
    paint_for(&target,Duration::from_millis(400));
    assert_eq!(wait(&mut controller,0,second,"paused").accepted,paused.accepted);
    controller.control(0,second,NativeAction::Resume).unwrap();
    wait(&mut controller,0,second,"recording");
    paint_for(&target,Duration::from_millis(300));
    controller.control(0,second,NativeAction::Cancel).unwrap();
    wait(&mut controller,0,second,"cancelled");
    assert!(capture.native.idle());assert_eq!(fs::read_dir(output.path()).unwrap().count(),1);
    let third=begin(&mut controller,0);wait(&mut controller,0,third,"recording");
    paint_for(&target,Duration::from_millis(300));
    capture.reset();
    assert!(controller.control(1,third,NativeAction::Status).is_err());
    let deadline=Instant::now()+Duration::from_secs(20);
    while !capture.native.idle(){paint_for(&target,Duration::from_millis(20));assert!(Instant::now()<deadline);}
    assert_eq!(fs::read_dir(output.path()).unwrap().count(),1);assert_eq!(fs::read(&path).unwrap(),first_bytes);
    controller.shutdown().unwrap();
    let _apartment=Apartment::start().unwrap();let _mf=encoder::Mf::start().unwrap();
    let (decoded,min,max,last)=encoder::decode_luma(&path,saved.width.unwrap(),saved.height.unwrap()).unwrap();
    assert_eq!(decoded,saved.accepted.unwrap());assert!(min<65&&max>180&&last>20_000_000);
    println!("PRODUCT NATIVE CONTROLLER PROOF PASS: decoded={decoded} pause=true cancel=true reset-revoke=true exact-id=true no-overwrite=true");
}


// An A/B captures the same runner-owned animation, same source geometry,
// same frame rates, same product worker and MF decode. Only the order of
// the worker's time selection vs the actual readback is varied by CI.
#[test]
fn actual_product_readback_ab(){
    use super::super::{CaptureState,FolderGrant,AttestedMainWindow,NativeTarget,native_recording_directory::NativeDirectoryLease};
    use std::{sync::Arc,sync::mpsc::{Receiver,TryRecvError}};
    let mode=env::var("DKDS_PROOF_READBACK_ORDER").expect("proof mode");
    assert!(matches!(mode.as_str(),"readback-first"|"sample-first"));
    let output=tempfile::tempdir_in(require_hosted_fixture()).unwrap();
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    assert_ne!(unsafe{RegisterClassW(&class)},0);
    let capture=CaptureState::default();let folder="d".repeat(32);
    capture.install_folder(FolderGrant{id:folder.clone(),path:output.path().to_owned(),page:0,
        native:Some(Arc::new(NativeDirectoryLease::open(output.path(),0).unwrap()))}).unwrap();
    let worker=HostWorker::spawn().unwrap();
    fn paint_for(window:&FixtureWindow,d:Duration){
        let t=Instant::now();let mut prior=u128::MAX;
        while t.elapsed()<d{
            let slot=t.elapsed().as_millis()/16;
            if slot!=prior{
                prior=slot;
                let gray=if slot/8%2==0{30+slot%8}else{216+slot%8};
                if let Some(surface)=window.surface.as_ref(){surface.present_odd_edges(window.hwnd,gray as u32).unwrap();}
                else{window.paint(gray as u32);}
            }
            FixtureWindow::pump();thread::sleep(Duration::from_millis(5));
        }
    }
    fn await_reply(window:&FixtureWindow,rx:Receiver<R<HostReply>>)->HostReply{
        let until=Instant::now()+Duration::from_secs(20);
        loop{
            match rx.try_recv(){
                Ok(r)=>return r.unwrap(),
                Err(TryRecvError::Disconnected)=>panic!("worker disconnected"),
                Err(TryRecvError::Empty)=>{}
            }
            assert!(Instant::now()<until,"worker timed out");
            paint_for(window,Duration::from_millis(20));
        }
    }
    let mut saved=Vec::new();
    for (fps,(sw,sh)) in [(15,(995,697)),(30,(640,360)),(15,(995,697)),(30,(640,360))]{
        let target=FixtureWindow::create(instance,&w!("DKDS genuine readback A/B fixture"),0,0,sw,sh).unwrap();
        paint_for(&target,Duration::from_millis(200));
        READBACKS.store(0,Ordering::Relaxed);READBACK_NS.store(0,Ordering::Relaxed);
        let r=capture.reserve_selected_native(0,&folder,NativeTarget::OwnMain(AttestedMainWindow::observe(target.hwnd.0 as usize).unwrap())).unwrap();
        let id=r.session_id();
        assert!(matches!(await_reply(&target,worker.request(HostCommand::start(r,"synthetic-readback-ab.mp4".into(),fps)).unwrap()),HostReply::Started(s) if s.id==id));
        paint_for(&target,Duration::from_secs(5));
        let reply=await_reply(&target,worker.request(HostCommand::Stop(id)).unwrap());
        let HostReply::Finished(stats,receipt,written)=reply else{panic!("unexpected terminal {reply:?}")};
        assert_eq!(stats.accepted,written);assert_eq!((stats.source_width,stats.source_height),(sw as usize,sh as usize));
        let reads=READBACKS.load(Ordering::Relaxed);let nanos=READBACK_NS.load(Ordering::Relaxed);
        if mode=="sample-first"{assert_eq!(reads,u64::from(written));}
        else{assert_eq!(reads,u64::from(written)+stats.dropped);}
        assert!(stats.dropped>0&&nanos>0);
        assert!(capture.native.idle()&&receipt.cleanup_error.is_none()&&!receipt.window_resized);
        let path=receipt.path.unwrap();
        for (previous,bytes) in &saved{assert_eq!(&fs::read(previous).unwrap(),bytes);}
        saved.push((path.clone(),fs::read(&path).unwrap()));
        let _apartment=Apartment::start().unwrap();let _mf=encoder::Mf::start().unwrap();
        let(n,ranges,last)=encoder::decode_luma_samples(&path,stats.width,stats.height,&[(sw as usize/2,sh as usize/2)]).unwrap();
        assert_eq!(n,written);assert!(ranges[0].0<65&&ranges[0].1>180&&last>40_000_000);
        let rate=(i64::from(n)-1)*frames::TICKS_PER_SECOND*1000/last;
        // Keep every authentic valid measurement, including slow baseline
        // samples. The paired comparison and existing 30 FPS product proof
        // enforce quality on the candidate without censoring old timings.
        assert!(rate>0,"invalid decoded frame rate {rate}");
        assert!(rate<=i64::from(fps)*1000+700);
        println!("PRODUCT NATIVE READBACK AB: order={mode} fps={fps} source={sw}x{sh} readbacks={reads} decoded={n} dropped={} decodeMilliFps={rate} readbackNs={nanos} media100ns={last}",stats.dropped);
    }
    worker.join_after_shutdown().unwrap();
}

// Diagnostic control against a real resized Windows fixture; no user HWND,
// existing file, desktop enumeration or external instrument is ever touched.
#[test]
fn actual_product_native_recording_resize(){
    use super::super::{CaptureState,FolderGrant,AttestedMainWindow,NativeTarget,NativeAction,native_recording_controller::Controller,native_recording_directory::NativeDirectoryLease};
    use super::HostCommand;
    use std::sync::Arc;
    fn paint_for(window:&FixtureWindow,d:Duration){
        let t=Instant::now();let mut prev=u128::MAX;
        while t.elapsed()<d{
            let slot=t.elapsed().as_millis()/16;
            if prev!=slot{prev=slot;window.paint(if slot/8%2==0{30+slot as u32%8}else{216+slot as u32%8});}
            FixtureWindow::pump();thread::sleep(Duration::from_millis(5));
        }
    }
    let output=tempfile::tempdir_in(require_hosted_fixture()).unwrap();
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    assert_ne!(unsafe{RegisterClassW(&class)},0);
    let target=FixtureWindow::create(instance,&w!("DKDS resize fixture"),40,40,640,360).unwrap();
    paint_for(&target,Duration::from_millis(200));
    let capture=CaptureState::default();let folder="d".repeat(32);
    capture.install_folder(FolderGrant{id:folder.clone(),path:output.path().to_owned(),page:0,
        native:Some(Arc::new(NativeDirectoryLease::open(output.path(),0).unwrap()))}).unwrap();
    let mut c=Controller::default();
    let begin=|c:&mut Controller|{
        let r=capture.reserve_selected_native(0,&folder,NativeTarget::OwnMain(AttestedMainWindow::observe(target.hwnd.0 as usize).unwrap())).unwrap();
        let id=r.session_id();c.begin(HostCommand::start(r,"synthetic-resize.mp4".into(),15),id,0).unwrap();id
    };
    let wait=|c:&mut Controller,id:u64,state:&str|{
        let until=Instant::now()+Duration::from_secs(20);
        loop{
            let r=c.control(0,id,NativeAction::Status).unwrap();
            if r.state==state{return r;}
            assert!(r.state!="failed"&&Instant::now()<until,"expected {state}, got {r:?}");
            paint_for(&target,Duration::from_millis(15));
        }
    };
    let resize=|w:i32,h:i32|{
        unsafe{SetWindowPos(target.hwnd,None,0,0,w,h,SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE)}.unwrap();
        let mut rect=RECT::default();unsafe{GetClientRect(target.hwnd,&mut rect)}.unwrap();
        assert_eq!((rect.right-rect.left,rect.bottom-rect.top),(w,h));
    };
    let mut files=Vec::new();
    for (paused,(old_w,old_h),(w,h)) in [(false,(640,360),(799,451)),(true,(799,451),(720,480))]{
        let id=begin(&mut c);wait(&mut c,id,"recording");paint_for(&target,Duration::from_millis(1700));
        let until=Instant::now()+Duration::from_secs(10);
        let before=loop{let r=c.control(0,id,NativeAction::Status).unwrap();
            if r.accepted.unwrap_or(0)>=15{break r.accepted.unwrap();}
            assert!(Instant::now()<until);paint_for(&target,Duration::from_millis(20));
        };
        if paused{c.control(0,id,NativeAction::Pause).unwrap();wait(&mut c,id,"paused");}
        resize(w,h);paint_for(&target,Duration::from_millis(300));
        if paused{c.control(0,id,NativeAction::Resume).unwrap();}
        let saved=wait(&mut c,id,"saved");
        assert_eq!(saved.stop_reason,Some("window-resized"));assert!(saved.cleanup_error.is_none());
        assert!(capture.native.idle());assert!(saved.accepted.unwrap()>=before);
        assert_eq!((saved.source_width.unwrap(),saved.source_height.unwrap()),(old_w,old_h));
        assert_eq!((saved.width.unwrap(),saved.height.unwrap()),frames::encoded_dimensions(old_w,old_h).unwrap());
        assert_eq!(c.control(0,id,NativeAction::Cancel).unwrap().state,"saved");
        let path=PathBuf::from(saved.path.unwrap());let bytes=fs::read(&path).unwrap();
        for (previous,contents) in &files{assert_eq!(&fs::read(previous).unwrap(),contents);}
        files.push((path.clone(),bytes));
        assert_eq!(fs::read_dir(output.path()).unwrap().count(),files.len());
        let _apartment=Apartment::start().unwrap();let _mf=encoder::Mf::start().unwrap();
        let(n,min,max,_last,end)=encoder::decode_luma_clock(&path,saved.width.unwrap(),saved.height.unwrap()).unwrap();
        let duration=end.unwrap();assert_eq!(n,saved.accepted.unwrap());
        assert!(min<65&&max>180&&duration>10_000_000);
        println!("PRODUCT NATIVE RESIZE SAVED: paused={paused} {old_w}x{old_h}->{w}x{h} before={before} decoded={n} duration100ns={duration} previousUnchanged=true reason=window-resized");
    }
    c.shutdown().unwrap();

}

// Run the real 270-second product clock, with no test override. Use only a
// runner-owned moving fixture and a temporary exact folder grant. The long
// final pause also exercises automatic commit when no new frame arrives.
#[test]
fn actual_product_recording_deadline_and_paused_media(){
    use super::super::{CaptureState,FolderGrant,AttestedMainWindow,NativeTarget,NativeAction,native_recording_controller::Controller,native_recording_directory::NativeDirectoryLease};
    use super::HostCommand;
    use std::sync::Arc;
    fn paint_for(window:&FixtureWindow,duration:Duration){
        let start=Instant::now();let mut prior=u128::MAX;
        while start.elapsed()<duration{
            let slot=start.elapsed().as_millis()/16;
            if prior!=slot{prior=slot;window.paint(if (slot/8)%2==0{30+(slot%8) as u32}else{216+(slot%8) as u32});}
            FixtureWindow::pump();thread::sleep(Duration::from_millis(5));
        }
    }
    let output=tempfile::tempdir_in(require_hosted_fixture()).unwrap();
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    assert_ne!(unsafe{RegisterClassW(&class)},0);
    let target=FixtureWindow::create(instance,&w!("DKDS deadline fixture"),40,40,640,360).unwrap();
    paint_for(&target,Duration::from_millis(200));
    let capture=CaptureState::default();let folder="d".repeat(32);
    capture.install_folder(FolderGrant{id:folder.clone(),path:output.path().to_owned(),page:0,
        native:Some(Arc::new(NativeDirectoryLease::open(output.path(),0).unwrap()))}).unwrap();
    let reservation=capture.reserve_selected_native(0,&folder,NativeTarget::OwnMain(AttestedMainWindow::observe(target.hwnd.0 as usize).unwrap())).unwrap();
    let id=reservation.session_id();let mut controller=Controller::default();
    let await_state=|c:&mut Controller,wanted:&str|{
        let until=Instant::now()+Duration::from_secs(20);
        loop{
            let r=c.control(0,id,NativeAction::Status).unwrap();
            if r.state==wanted{return r;}
            assert!(r.state!="failed"&&Instant::now()<until,"expected {wanted}, got {r:?}");
            paint_for(&target,Duration::from_millis(15));
        }
    };
    assert_eq!(controller.begin(HostCommand::start(reservation,"synthetic-deadline.mp4".into(),15),id,0).unwrap().state,"starting");
    await_state(&mut controller,"recording");
    let began=Instant::now();
    paint_for(&target,Duration::from_millis(1500));
    controller.control(0,id,NativeAction::Pause).unwrap();let first=await_state(&mut controller,"paused");
    paint_for(&target,Duration::from_secs(8));
    assert_eq!(await_state(&mut controller,"paused").accepted,first.accepted);
    controller.control(0,id,NativeAction::Resume).unwrap();await_state(&mut controller,"recording");
    paint_for(&target,Duration::from_millis(1500));
    controller.control(0,id,NativeAction::Pause).unwrap();let paused=await_state(&mut controller,"paused");
    assert!(paused.accepted.unwrap()>first.accepted.unwrap());
    // No control request drives expiry. The worker must finalize by itself.
    while !capture.native.idle(){
        FixtureWindow::pump();thread::sleep(Duration::from_millis(40));
        assert!(began.elapsed()<Duration::from_secs(292),"deadline did not commit and relinquish the writer");
    }
    let wall=began.elapsed();
    assert!(wall>=Duration::from_secs(269),"recording stopped before its rated limit: {wall:?}");
    assert!(controller.control(1,id,NativeAction::Status).is_err());
    assert!(controller.control(0,id+1,NativeAction::Cancel).is_err());
    // A click queued after the actual commit but before the next status poll
    // must see the committed receipt, not cancel or misreport that file.
    controller.control(0,id,NativeAction::Stop).unwrap();
    let saved=await_state(&mut controller,"saved");
    assert_eq!(controller.control(0,id,NativeAction::Cancel).unwrap().state,"saved");
    assert_eq!(saved.accepted,paused.accepted);
    assert_eq!(fs::read_dir(output.path()).unwrap().count(),1);
    assert!(saved.cleanup_error.is_none());
    let path=PathBuf::from(saved.path.unwrap());
    controller.shutdown().unwrap();
    let _apartment=Apartment::start().unwrap();let _mf=encoder::Mf::start().unwrap();
    let(decoded,min,max,last,end)=encoder::decode_luma_clock(&path,saved.width.unwrap(),saved.height.unwrap()).unwrap();
    let end=end.expect("last decoded sample duration must be present");
    assert_eq!(decoded,saved.accepted.unwrap());assert!(min<65&&max>180);
    assert!((22_000_000..=55_000_000).contains(&end)&&end>last,"decoded media includes a pause or lost active time: {end}");
    let rate=(i64::from(decoded)-1)*frames::TICKS_PER_SECOND*1000/last;
    assert!((12_000..=15_600).contains(&rate),"unexpected decoded frame rate {rate}");
    println!("PRODUCT NATIVE DEADLINE PASS: wallMs={} decoded={decoded} duration100ns={end} lastMedia100ns={last} decodedMilliFps={rate} autoCommitted=true pauseExcluded=true exactSession=true",wall.as_millis());
}


// Actual product worker, not the separate capture/encoder comparison actor.
// Exercise the new start order with real native owner, handle destination,
// exact odd/even geometry, genuine 30 FPS QPC and decoded MP4.
#[test]
fn actual_product_native_recording_30fps_startup_order(){
    use super::super::{CaptureState,FolderGrant,AttestedMainWindow,NativeTarget,native_recording_directory::NativeDirectoryLease};
    use super::{HostCommand,HostReply,HostWorker};
    use std::sync::{Arc,mpsc::{Receiver,TryRecvError}};
    fn paint(window:&FixtureWindow,gray:u32){
        if let Some(surface)=window.surface.as_ref(){surface.present_odd_edges(window.hwnd,gray).unwrap();}
        else{window.paint(gray);}
        FixtureWindow::pump();
    }
    fn paint_for(window:&FixtureWindow,duration:Duration){
        let began=Instant::now();let mut prior=u128::MAX;
        while began.elapsed()<duration{
            let slot=began.elapsed().as_millis()/16;
            if slot!=prior{prior=slot;let gray=if (slot/8)%2==0{32+slot%8}else{216+slot%8};paint(window,gray as u32);}
            thread::sleep(Duration::from_millis(5));
        }
    }
    fn wait(window:&FixtureWindow,rx:Receiver<R<HostReply>>)->R<HostReply>{
        let deadline=Instant::now()+Duration::from_secs(20);
        loop{match rx.try_recv(){
            Ok(result)=>return result,
            Err(TryRecvError::Disconnected)=>panic!("product worker disconnected"),
            Err(TryRecvError::Empty)=>{}
        }
        assert!(Instant::now()<deadline,"product worker timed out");
        paint_for(window,Duration::from_millis(20));}
    }
    let root=require_hosted_fixture();let output=tempfile::tempdir_in(root).unwrap();
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    assert_ne!(unsafe{RegisterClassW(&class)},0);
    let capture=CaptureState::default();let folder="d".repeat(32);
    capture.install_folder(FolderGrant{id:folder.clone(),path:output.path().to_owned(),page:0,
        native:Some(Arc::new(NativeDirectoryLease::open(output.path(),0).unwrap()))}).unwrap();
    let worker=HostWorker::spawn().unwrap();let mut committed:Vec<(PathBuf,Vec<u8>)>=Vec::new();
    let observe=|target:&FixtureWindow|NativeTarget::OwnMain(AttestedMainWindow::observe(target.hwnd.0 as usize).unwrap());
    for (sw,sh,ew,eh,name) in [(640usize,360usize,640usize,360usize,"synthetic-even.mp4"),(995,697,996,698,"synthetic-odd.mp4")]{
        let target=FixtureWindow::create(instance,&w!("DKDS product startup fixture"),0,0,sw as i32,sh as i32).unwrap();
        paint(&target,32);thread::sleep(Duration::from_millis(200));
        // Same worker's real metadata-only preflight as the menu route.
        match wait(&target,worker.request(HostCommand::Preflight(observe(&target))).unwrap()).unwrap(){
            HostReply::Preflight{width,height,supported}=>{assert_eq!((width,height,supported),(sw,sh,true));},
            other=>panic!("unexpected product preflight: {other:?}")
        }
        let reservation=capture.reserve_selected_native(0,&folder,observe(&target)).unwrap();let id=reservation.session_id();
        let started=wait(&target,worker.request(HostCommand::start(reservation,name.into(),30)).unwrap()).unwrap();
        let HostReply::Started(stats)=started else{panic!("product recording did not start")};
        assert_eq!((stats.id,stats.source_width,stats.source_height,stats.width,stats.height),(id,sw,sh,ew,eh));
        // Animate actual source only while recording. No synthetic encoded
        // slots or QPC changes.
        paint_for(&target,Duration::from_secs(5));
        let finished=wait(&target,worker.request(HostCommand::Stop(id)).unwrap()).unwrap();
        let HostReply::Finished(stats,published,written)=finished else{panic!("product recording did not finish")};
        assert_eq!(stats.id,id);assert_eq!(stats.accepted,written);
        assert_eq!((stats.source_width,stats.source_height,stats.width,stats.height),(sw,sh,ew,eh));
        assert!(published.cleanup_error.is_none());let path=published.path.unwrap();
        assert!(capture.native.idle());assert!(stats.accepted>=130&&stats.last_qpc>=40_000_000);
        let bytes=fs::read(&path).unwrap();assert!(bytes.len()>1024&&bytes.get(4..8)==Some(b"ftyp".as_slice()));
        for (file,original) in &committed{assert_eq!(fs::read(file).unwrap(),*original);assert_ne!(file,&path);}
        committed.push((path.clone(),bytes));assert_eq!(fs::read_dir(output.path()).unwrap().count(),committed.len());
        // Decode actual saved samples with exact stride-aware dimensions.
        let apartment=Apartment::start().unwrap();let mf=encoder::Mf::start().unwrap();
        let points=if sw%2==0{vec![(sw/2,sh/2)]}
            else{vec![(sw/2,sh/2),(sw/2,sh-1),(sw/2,eh-1),(sw-1,sh/2),(ew-1,sh/2)]};
        let(decoded,ranges,last)=encoder::decode_luma_samples(&path,ew,eh,&points).unwrap();
        drop(mf);drop(apartment);
        assert_eq!(decoded,written);assert!(ranges[0].0<65&&ranges[0].1>180&&last>=40_000_000);
        if sw%2!=0{for range in &ranges[1..3]{assert!(range.0>105&&range.1<205);}
            for range in &ranges[3..]{assert!(range.0>115&&range.1<220);}}
        let capture_rate=(i64::from(written)-1)*frames::TICKS_PER_SECOND*1000/stats.last_qpc;
        let decoded_rate=(i64::from(decoded)-1)*frames::TICKS_PER_SECOND*1000/last;
        assert!(capture_rate>=27_000&&decoded_rate>=27_000,"product authentic 30 FPS below established threshold: {capture_rate}/{decoded_rate}");
        println!("PRODUCT NATIVE START ORDER 30FPS PASS: id={id} source={sw}x{sh} encoded={ew}x{eh} captured={written} decoded={decoded} captureMilliFps={capture_rate} decodedMilliFps={decoded_rate} actualQpcDuration100ns={} noAudio=true noOverwrite=true",stats.last_qpc);
        // Cancel a second real private writer without touching either saved file.
        let reservation=capture.reserve_selected_native(0,&folder,observe(&target)).unwrap();let cancel=reservation.session_id();
        assert!(matches!(wait(&target,worker.request(HostCommand::start(reservation,"synthetic-cancel.mp4".into(),30)).unwrap()).unwrap(),HostReply::Started(_)));
        paint_for(&target,Duration::from_millis(300));
        assert!(matches!(wait(&target,worker.request(HostCommand::Cancel(cancel)).unwrap()).unwrap(),HostReply::Cancelled(id) if id==cancel));
        assert!(capture.native.idle());assert_eq!(fs::read_dir(output.path()).unwrap().count(),committed.len());
        for (file,original) in &committed{assert_eq!(fs::read(file).unwrap(),*original);}
        // Reset an exact reservation during startup. The worker either
        // rejects the start or observes revoked authority and cleans up.
        if sw%2!=0{
            let reservation=capture.reserve_selected_native(0,&folder,observe(&target)).unwrap();
            let pending=worker.request(HostCommand::start(reservation,"synthetic-revoked.mp4".into(),30)).unwrap();
            capture.reset();
            let _=wait(&target,pending);
            let deadline=Instant::now()+Duration::from_secs(20);
            while !capture.native.idle(){assert!(Instant::now()<deadline);paint_for(&target,Duration::from_millis(20));}
            assert_eq!(fs::read_dir(output.path()).unwrap().count(),committed.len());
            for (file,original) in &committed{assert_eq!(fs::read(file).unwrap(),*original);}
        }
    }
    assert!(matches!(worker.request(HostCommand::Shutdown).unwrap().recv_timeout(Duration::from_secs(20)).unwrap().unwrap(),HostReply::Shutdown));
    worker.join_after_shutdown().unwrap();
    println!("PRODUCT NATIVE START ORDER LIFECYCLE PASS: even=true odd=true cancel=true reset-during-start=true noOverwrite=true");
}

// Decode exactly the actual UI smoke's completed MP4. The runner supplies
// only a validated scratch-root basename and returned video filename, not
// an arbitrary absolute output path. Existing coverage remains independent.
#[cfg(feature="native-window-recording-internal")]
#[test]
fn actual_product_ui_saved_mp4_decode(){
    use std::os::windows::fs::MetadataExt;
    let runner=require_hosted_fixture().canonicalize().unwrap();
    let name=env::var("DKDS_CAPTURE_UI_ROOT").expect("UI proof root basename");
    let prefix="dkds-native-recording-ui-";
    let suffix=name.strip_prefix(prefix).expect("UI proof root prefix");
    assert_eq!(suffix.len(),32);assert!(suffix.bytes().all(|b|b.is_ascii_hexdigit()));
    let directory=runner.join(&name).join("native-zip-fixture").join("recordings");
    let mut current=runner.clone();
    for part in [&name[..],"native-zip-fixture","recordings"]{
        current.push(part);
        let info=fs::symlink_metadata(&current).unwrap();
        assert!(info.is_dir()&&info.file_attributes()&0x400==0,"UI proof directory reparse point");
    }
    assert_eq!(directory.canonicalize().unwrap(),directory);
    let basename=env::var("DKDS_CAPTURE_UI_FILE").expect("UI proof file basename");
    let path_part=std::path::Path::new(&basename);
    assert!(basename.len()<220&&basename.ends_with(".mp4")&&path_part.components().count()==1&&
        path_part.file_name().and_then(|p|p.to_str())==Some(basename.as_str()));
    let path=directory.join(path_part);
    let info=fs::symlink_metadata(&path).unwrap();
    assert!(info.is_file()&&info.file_attributes()&0x400==0&&info.len()>512&&info.len()<64*1024*1024);
    assert_eq!(path.canonicalize().unwrap(),path);
    let w=env::var("DKDS_CAPTURE_UI_WIDTH").unwrap().parse::<usize>().unwrap();
    let h=env::var("DKDS_CAPTURE_UI_HEIGHT").unwrap().parse::<usize>().unwrap();
    let sw=env::var("DKDS_CAPTURE_UI_SOURCE_WIDTH").unwrap().parse::<usize>().unwrap();
    let sh=env::var("DKDS_CAPTURE_UI_SOURCE_HEIGHT").unwrap().parse::<usize>().unwrap();
    let accepted=env::var("DKDS_CAPTURE_UI_ACCEPTED").unwrap().parse::<u32>().unwrap();
    assert!(sw%2!=0||sh%2!=0,"actual WebView2 source was not naturally odd");
    assert_eq!(frames::encoded_dimensions(sw,sh).unwrap(),(w,h));
    frames::frame_bytes(w,h).unwrap();assert!((25..600).contains(&accepted));
    let _apartment=Apartment::start().unwrap();let _mf=encoder::Mf::start().unwrap();
    let (decoded,ranges,last)=encoder::decode_luma_samples(&path,w,h,&[(sw/2,sh/2)]).unwrap();
    let (min,max)=ranges[0];
    assert_eq!(decoded,accepted);
    assert!(min<65&&max>180&&last>20_000_000,"UI proof did not decode genuine changing center marker: {min}/{max}, duration {last}");
    println!("PRODUCT NATIVE UI MP4 DECODE PASS: decoded={decoded} dimensions={w}x{h} source={sw}x{sh} noAudio=true changingMarker=true duration100ns={last}");
}

#[test]
fn actual_product_native_recording_geometry_preflight(){
    use super::super::{AttestedMainWindow,NativeTarget,native_recording_controller::Controller};
    let root=require_hosted_fixture();
    let output=tempfile::tempdir_in(root).unwrap();
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    assert_ne!(unsafe{RegisterClassW(&class)},0);
    let ordinary=FixtureWindow::create(instance,&w!("DKDS native preflight fixture"),40,40,640,360).unwrap();
    let oversized=FixtureWindow::create(instance,&w!("DKDS native oversized preflight fixture"),0,0,1922,1080).unwrap();
    ordinary.paint(32);oversized.paint(200);FixtureWindow::pump();
    let mut controller=Controller::default();
    let observe=|window:&FixtureWindow|NativeTarget::OwnMain(AttestedMainWindow::observe(window.hwnd.0 as usize).unwrap());
    let small=controller.preflight(observe(&ordinary)).unwrap();
    let large=controller.preflight(observe(&oversized)).unwrap();
    assert_eq!(small,(640,360,true));
    // This remains above either confirmed 720p or prospective 1080p bound.
    assert_eq!(large,(1922,1080,false));
    assert!(controller.current(0).is_none());
    assert_eq!(fs::read_dir(output.path()).unwrap().count(),0);
    controller.shutdown().unwrap();
    println!("PRODUCT NATIVE GEOMETRY PREFLIGHT PASS: supported=640x360 rejected=1922x1080 noCapture=true noFile=true");
}


// Two independently created odd-sized own HWNDs, one odd row and then both
// axes odd. These are genuine WGC pixels; inspect the actual conversion's
// whole replicated final row/column and distinct physical edge witnesses
// before encoding, then decode the two real MP4 files with native MF.
#[test]
fn actual_owned_odd_hwnd_wgc_padded_mp4(){
    let root=require_hosted_fixture();
    let output=tempfile::tempdir_in(root).unwrap();
    let _apartment=Apartment::start().unwrap();let _mf=encoder::Mf::start().unwrap();
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    assert_ne!(unsafe{RegisterClassW(&class)},0);
    let mut first:Option<(PathBuf,Vec<u8>)>=None;
    for (sw,sh,ew,eh) in [(994usize,697usize,994usize,698usize),(995,697,996,698)]{
        let target=FixtureWindow::create(instance,&w!("DKDS synthetic odd recording target"),0,0,sw as i32,sh as i32).unwrap();
        let decoy=FixtureWindow::create(instance,&w!("DKDS synthetic odd decoy"),0,0,160,120).unwrap();
        let surface=target.surface.as_ref().expect("complete odd fixture surface");
        surface.present_odd_edges(target.hwnd,32).unwrap();decoy.paint(128);
        FixtureWindow::pump();thread::sleep(Duration::from_millis(200));
        let capture=Capture::start(OwnedTarget{hwnd:target.hwnd}).unwrap();
        assert_eq!((capture.size.Width as usize,capture.size.Height as usize),(sw,sh));
        assert_eq!(capture.encoded_size,(ew,eh));
        let mut clock=frames::FrameClock::new(30).unwrap();
        let mut writer=encoder::Encoder::new_handle(output.path(),ew,eh,30,clock.period()).unwrap();
        let began=Instant::now();let mut last_paint=u128::MAX;
        let(mut count,mut last_accepted,mut low,mut high)=(0u32,0i64,false,false);
        let(mut first_offer,mut last_offer)=(None::<i64>,None::<i64>);
        while began.elapsed()<Duration::from_secs(5){
            let slot=began.elapsed().as_millis()/16;
            if slot!=last_paint{
                last_paint=slot;
                let gray=if (slot/8)%2==0{32+slot%8}else{216+slot%8};
                surface.present_odd_edges(target.hwnd,gray as u32).unwrap();
            }
            FixtureWindow::pump();
            if let Some(frame)=capture.frame().unwrap(){
                let stamp=frame.SystemRelativeTime().unwrap().Duration;
                let data=capture.read_nv12(&frame).unwrap();frame.Close().unwrap();
                assert_eq!(data.len(),frames::frame_bytes(ew,eh).unwrap());
                let at=|x:usize,y:usize|data[y*ew+x];
                let points=[at(sw/2,sh/2),at(sw/4,sh/4),at(3*sw/4,3*sh/4)];
                let is_low=points.iter().all(|v|(35..=60).contains(v));
                let is_high=points.iter().all(|v|(185..=220).contains(v));
                let ends=[at(sw/2,sh-2),at(sw/2,sh-1),at(sw-2,sh/2),at(sw-1,sh/2),at(sw-1,sh-1)];
                let expected=[99u8,154,112,167,209];
                let exact_edges=ends.iter().zip(expected).all(|(actual,expected)|actual.abs_diff(expected)<=4);
                if (!is_low&&!is_high)||!exact_edges{
                    if count>0{
                        eprintln!("ODD WGC FIXTURE MISMATCH source={sw}x{sh} encoded={ew}x{eh} accepted={count} center={points:?} actualEdges={ends:?}");
                        panic!("non-fixture or cropped physical source edge; abort without output");
                    }
                    thread::sleep(Duration::from_millis(5));continue;
                }
                // Exact full physical edge replication in the actual
                // WGC conversion, not merely a synthetic model buffer.
                assert_eq!(&data[(sh-1)*ew..sh*ew],&data[sh*ew..(sh+1)*ew],"physical last row was not replicated");
                if sw%2!=0{
                    for y in 0..eh{assert_eq!(at(sw-1,y),at(sw,y),"physical last column lost at row {y}");}
                }
                first_offer.get_or_insert(stamp);last_offer=Some(stamp);
                if let Some(time)=clock.offer(stamp).unwrap(){
                    last_accepted=time;low|=is_low;high|=is_high;
                    writer.push(time,data).unwrap();count+=1;
                }
            }
            thread::sleep(Duration::from_millis(5));
        }
        drop(capture);
        assert!(count>=130&&low&&high&&last_accepted>=40_000_000);
        assert!(last_offer.unwrap()-first_offer.unwrap()>=40_000_000);
        let (file,written)=writer.finish().unwrap();assert_eq!(written,count);
        let bytes=fs::read(&file).unwrap();assert!(bytes.len()>1024&&bytes.get(4..8)==Some(b"ftyp".as_slice()));
        let samples=[(sw/2,sh/2),(sw/2,sh-1),(sw/2,eh-1),(sw-1,sh/2),(ew-1,sh/2)];
        let (decoded,ranges,last)=encoder::decode_luma_samples(&file,ew,eh,&samples).unwrap();
        assert_eq!(decoded,count);assert!(ranges[0].0<65&&ranges[0].1>180&&last>=40_000_000);
        // H264 is lossy; decoded edge samples must remain within their
        // physical bright edge bands, while the pre-encoder equality above
        // is the exact no-crop/replication proof.
        for range in &ranges[1..3]{assert!(range.0>105&&range.1<205,"decoded last-row edge not preserved: {ranges:?}");}
        for range in &ranges[3..]{assert!(range.0>115&&range.1<220,"decoded last-column edge not preserved: {ranges:?}");}
        let capture_rate=(i64::from(count)-1)*frames::TICKS_PER_SECOND*1000/last_accepted;
        let decoded_rate=(i64::from(decoded)-1)*frames::TICKS_PER_SECOND*1000/last;
        assert!(capture_rate>=27_000&&decoded_rate>=27_000,"actual odd 30fps proof insufficient: {capture_rate}/{decoded_rate}");
        if let Some((prior,original))=&first{
            assert_ne!(&file,prior);assert_eq!(fs::read(prior).unwrap(),*original);
            assert_eq!(fs::read_dir(output.path()).unwrap().count(),2);
        }else{assert_eq!(fs::read_dir(output.path()).unwrap().count(),1);first=Some((file,bytes));}
        println!("PRODUCT ODD OWN HWND MP4 PASS: source={sw}x{sh} encoded={ew}x{eh} captured={count} decoded={decoded} captureMilliFps={capture_rate} decodedMilliFps={decoded_rate} exactEdges=true noAudio=true noOverwrite=true");
        drop(decoy);drop(target);
    }
}

// Test-only capability evidence, not a product frame-rate advertisement.
#[test]
fn actual_owned_window_capture_capability_matrix(){
    use super::super::{CaptureState,FolderGrant,AttestedMainWindow,NativeTarget,native_recording_directory::NativeDirectoryLease};
    use sha2::{Digest,Sha256};
    use std::{sync::Arc,sync::mpsc::{Receiver,TryRecvError}};
    use windows_sys::Win32::{
        Foundation::{HANDLE,FILETIME,CloseHandle,WAIT_OBJECT_0},
        System::Threading::{CreateWaitableTimerExW,SetWaitableTimer,WaitForSingleObject,
            OpenThread,GetCurrentProcess,GetProcessTimes,GetThreadTimes,THREAD_QUERY_LIMITED_INFORMATION},
    };
    struct LocalHandle(HANDLE);
    impl Drop for LocalHandle{fn drop(&mut self){unsafe{CloseHandle(self.0)};}}
    fn cpu_ticks(handle:HANDLE,is_thread:bool)->u64{
        let (mut created,mut exiting,mut kernel,mut user):(FILETIME,FILETIME,FILETIME,FILETIME)=unsafe{std::mem::zeroed()};
        let ok=unsafe{if is_thread{GetThreadTimes(handle,&mut created,&mut exiting,&mut kernel,&mut user)}
            else{GetProcessTimes(handle,&mut created,&mut exiting,&mut kernel,&mut user)}};
        assert_ne!(ok,0,"Could not read owned fixture CPU counters");
        let value=|t:FILETIME|(u64::from(t.dwHighDateTime)<<32)|u64::from(t.dwLowDateTime);
        value(kernel)+value(user)
    }
    fn animate(window:&FixtureWindow,timer:&LocalHandle,duration:Duration)->(u64,Duration){
        // A high resolution *waitable timer on this fixture thread* paces a 100Hz
        // source. Do not set system timer resolution or change production worker polling.
        let t=Instant::now();let mut previous=u128::MAX;let mut presents=0;
        while t.elapsed()<duration{
            let slot=t.elapsed().as_micros()/10_000;
            if slot!=previous{
                previous=slot;let gray=if slot/8%2==0{30+(slot%8) as u32}else{216+(slot%8) as u32};
                if window.surface.as_ref().is_some_and(|surface|surface.width==995){
                    window.surface.as_ref().unwrap().present_odd_edges(window.hwnd,gray).unwrap();
                }else{window.paint(gray);}
                presents+=1;
            }
            FixtureWindow::pump();
            let next=(slot+1)*100_000;let now=t.elapsed().as_nanos()/100;
            if now<next{
                let due=-i64::try_from(next-now).unwrap();
                assert_ne!(unsafe{SetWaitableTimer(timer.0,&due,0,None,std::ptr::null(),0)},0);
                assert_eq!(unsafe{WaitForSingleObject(timer.0,1000)},WAIT_OBJECT_0);
            }
        }(presents,t.elapsed())
    }
    fn await_reply(window:&FixtureWindow,timer:&LocalHandle,rx:Receiver<R<HostReply>>)->HostReply{
        let limit=Instant::now()+Duration::from_secs(30);
        loop{match rx.try_recv(){Ok(r)=>return r.unwrap(),Err(TryRecvError::Disconnected)=>panic!("worker disconnected"),
            Err(TryRecvError::Empty)=>{}}
            assert!(Instant::now()<limit,"worker timed out");animate(window,timer,Duration::from_millis(10));
        }
    }
    let output=tempfile::tempdir_in(require_hosted_fixture()).unwrap();
    assert_eq!(env::var("DKDS_PROBE_60HZ").ok().as_deref(),Some("1"));
    let instance=HINSTANCE(unsafe{GetModuleHandleW(windows::core::PCWSTR::null())}.unwrap().0);
    let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DKDS.NativeRecording.Proof"),..Default::default()};
    assert_ne!(unsafe{RegisterClassW(&class)},0);
    let timer=LocalHandle(unsafe{CreateWaitableTimerExW(std::ptr::null(),std::ptr::null(),2,0x00100002)});
    assert!(!timer.0.is_null(),"High resolution fixture timer unavailable");
    let capture=CaptureState::default();let folder="e".repeat(32);
    capture.install_folder(FolderGrant{id:folder.clone(),path:output.path().to_owned(),page:0,
        native:Some(Arc::new(NativeDirectoryLease::open(output.path(),0).unwrap()))}).unwrap();
    let worker=HostWorker::spawn().unwrap();let mut saved:Vec<(PathBuf,Vec<u8>)>=Vec::new();
    const SIZES:[(i32,i32);4]=[(640,360),(995,697),(1280,720),(1920,1080)];
    for pass in 0..2{
        for si in 0..SIZES.len(){
            let (sw,sh)=SIZES[if pass==0{si}else{SIZES.len()-1-si}];
            for requested in if pass==0{[15u32,30,60]}else{[60u32,30,15]}{
                let target=FixtureWindow::create(instance,&w!("DKDS private synthetic recording capability"),0,0,sw,sh).unwrap();
                animate(&target,&timer,Duration::from_millis(220));
                let reservation=capture.reserve_selected_native(0,&folder,NativeTarget::OwnMain(
                    AttestedMainWindow::observe(target.hwnd.0 as usize).unwrap())).unwrap();
                let id=reservation.session_id();
                READBACKS.store(0,Ordering::Relaxed);READBACK_NS.store(0,Ordering::Relaxed);
                PROBE_EVENTS.store(0,Ordering::Relaxed);PROBE_DRAINED.store(0,Ordering::Relaxed);PROBE_REPLACED.store(0,Ordering::Relaxed);
                let HostReply::Started(st)=await_reply(&target,&timer,worker.request(HostCommand::start(reservation,
                    "capability-fixture.mp4".into(),requested)).unwrap()) else{panic!("not started")};
                assert_eq!(st.id,id);
                let worker_handle=LocalHandle(unsafe{OpenThread(THREAD_QUERY_LIMITED_INFORMATION,0,st.thread)});
                assert!(!worker_handle.0.is_null());
                let process=unsafe{GetCurrentProcess()};
                let pc0=cpu_ticks(process,false);let tc0=cpu_ticks(worker_handle.0,true);
                let(presents,elapsed)=animate(&target,&timer,Duration::from_secs(6));
                let tc1=cpu_ticks(worker_handle.0,true);let pc1=cpu_ticks(process,false);
                let reply=await_reply(&target,&timer,worker.request(HostCommand::Stop(id)).unwrap());
                let HostReply::Finished(stats,receipt,written)=reply else{panic!("terminal failure: {reply:?}")};
                assert!(capture.native.idle() && receipt.cleanup_error.is_none() && !receipt.window_resized);
                assert_eq!(stats.accepted,written);
                assert_eq!((stats.source_width,stats.source_height),(sw as usize,sh as usize));
                assert_eq!((stats.width,stats.height),((sw as usize+1)&!1,(sh as usize+1)&!1));
                let reads=READBACKS.load(Ordering::Relaxed);let read_ns=READBACK_NS.load(Ordering::Relaxed);
                assert_eq!(reads,u64::from(written));assert!(read_ns>0);
                let path=receipt.path.unwrap();
                // Published handle display path is verbatim Unicode on Windows;
                // compare canonical direct parent and exact receipt basename.
                let canonical=path.canonicalize().unwrap();let root=output.path().canonicalize().unwrap();
                assert_eq!(canonical.parent(),Some(root.as_path()));
                assert_eq!(canonical.file_name().and_then(|n|n.to_str()),Some(receipt.name.as_str()));
                let bytes=fs::read(&path).unwrap();let size=bytes.len();assert!(size>32);
                assert!(saved.iter().all(|(p,_)|p!=&path));
                saved.push((path.clone(),Sha256::digest(&bytes).to_vec()));drop(bytes);
                let _ap=Apartment::start().unwrap();let _mf=encoder::Mf::start().unwrap();
                let mut pts=vec![(sw as usize/2,sh as usize/2)];
                if sw==995{pts.extend([(994,348),(995,348),(497,696),(497,697)]);}
                let mut timestamps=Vec::with_capacity(400);
                let(n,ranges,last)=encoder::decode_luma_samples_observed(&path,stats.width,stats.height,&pts,|ts|timestamps.push(ts)).unwrap();
                assert_eq!(timestamps.len(),n as usize);assert!(timestamps.len()>=2);
                let mut gaps:Vec<i64>=timestamps.windows(2).map(|v|v[1]-v[0]).collect();
                assert!(gaps.iter().all(|d|*d>0));gaps.sort_unstable();
                let gap_ms=|pct:usize|gaps[(gaps.len()*pct).div_ceil(100).saturating_sub(1)] as f64/10_000.;
                let gaps_2x=gaps.iter().filter(|d|**d>(2*frames::TICKS_PER_SECOND/i64::from(requested))).count();
                assert_eq!(n,written);assert!(n>=2&&last>55_000_000&&last<70_000_000);
                assert!(ranges[0].0<65&&ranges[0].1>180,"center source did not animate: {ranges:?}");
                if sw==995{
                    // The final physical bands survive padding without reading neighboring content.
                    for &(a,b) in &[(1,2),(3,4)]{let (lo,hi)=ranges[a];let (plo,phi)=ranges[b];
                        assert!(lo.abs_diff(plo)<=14&&hi.abs_diff(phi)<=14);}
                }
                let rate=(i64::from(n)-1)*frames::TICKS_PER_SECOND*1000/last;
                assert!(rate>0&&rate<=i64::from(requested)*1000+800);
                let ticks=elapsed.as_secs_f64()*10_000_000.;
                let thread_cores=(tc1-tc0) as f64/ticks;let process_cores=(pc1-pc0) as f64/ticks;
                let result=serde_json::json!({"pass":pass+1,"width":sw,"height":sh,"requested":requested,
                    "actual_fps":rate as f64/1000.,"source_present_fps":presents as f64/elapsed.as_secs_f64(),
                    "observed_wgc_offers_per_second":(written as u64+stats.dropped) as f64/(last as f64/10_000_000.),
                    "wgc_dropped":stats.dropped,"encoded_frames":written,"decoded_frames":n,
                    "wgc_events":PROBE_EVENTS.load(Ordering::Relaxed),"surface_dequeues":PROBE_DRAINED.load(Ordering::Relaxed),
                    "pre_clock_superseded":PROBE_REPLACED.load(Ordering::Relaxed),
                    "decoded_interval_median_ms":gap_ms(50),"decoded_interval_p95_ms":gap_ms(95),"decoded_interval_max_ms":gap_ms(100),
                    "decoded_intervals_gt_twice_period":gaps_2x,
                    "encoded_width":stats.width,"encoded_height":stats.height,"media_seconds":last as f64/10_000_000.,
                    "worker_cpu_cores":thread_cores,"process_cpu_cores_including_synthetic_source":process_cores,
                    "readback_ms":read_ns as f64/1e6,"bytes":size,"warp":PROBE_WARP.load(Ordering::Relaxed)!=0});
                println!("CAP60 ROW: {result}");
            }
        }
    }
    worker.join_after_shutdown().unwrap();
    assert_eq!(saved.len(),24);
    for (p,hash) in saved{assert_eq!(Sha256::digest(&fs::read(p).unwrap()).as_slice(),hash.as_slice());}
    println!("CAP60 FIXTURE: all24=true noOverwrite=true h264=true actualPixels=true noAudio=true allDecoded=true");
}
