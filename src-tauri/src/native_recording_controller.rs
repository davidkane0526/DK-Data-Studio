//! Local native capture controller. Renderer can open a real Windows menu;
//! only its native selection may reserve a start. Worker COM never runs on UI.
use super::{CaptureState,NativeTarget,local_main,CaptureDestination,default_root};
use super::native_recording_engine::{HostWorker,HostCommand,HostReply,Stats,Phase};
use std::sync::{atomic::Ordering,mpsc::{Receiver,TryRecvError}};
use tauri::{AppHandle,Manager,WebviewWindow};
type R<T>=Result<T,String>;

use super::{NativeReply,NativeAction,NativeRequest};
impl NativeReply{
    fn stats(state:&'static str,s:&Stats)->Self{
        let mut reply=Self::state(state,Some(s.id));
        reply.accepted=Some(s.accepted);reply.dropped=Some(s.dropped);reply.width=Some(s.width);reply.height=Some(s.height);
        reply.source_width=Some(s.source_width);reply.source_height=Some(s.source_height);reply
    }
}
struct Session{
    page:u64,id:u64,reply:NativeReply,pending:Option<Receiver<R<HostReply>>>,
}
impl Session{
    fn terminal(&self)->bool{matches!(self.reply.state,"saved"|"cancelled"|"failed")}
    fn apply(&mut self,result:R<HostReply>){
        self.reply=match result{
            Ok(HostReply::Started(s)|HostReply::Active(s)) if s.id==self.id =>
                NativeReply::stats(if s.phase==Phase::Paused{"paused"}else{"recording"},&s),
            Ok(HostReply::Finished(s,p,written)) if s.id==self.id&&s.accepted==written=>{
                let mut r=NativeReply::stats("saved",&s);r.path=p.path.map(|p|p.to_string_lossy().into_owned());r.name=Some(p.name);r.cleanup_error=p.cleanup_error;
                if p.window_resized{r.stop_reason=Some("window-resized");}r
            }
            Ok(HostReply::Cancelled(id)) if id==self.id=>NativeReply::state("cancelled",Some(id)),
            Ok(HostReply::Failed(id,e)) if id==self.id=>NativeReply::failed(id,e),
            Ok(HostReply::Idle)=>NativeReply::failed(self.id,"录屏已结束。".into()),
            Ok(_)=>NativeReply::failed(self.id,"原生录屏会话响应不匹配。".into()),
            Err(error)=>NativeReply::failed(self.id,error),
        };
    }
    fn poll(&mut self)->bool{
        let result=match self.pending.as_ref().map(Receiver::try_recv){
            Some(Ok(result))=>Some(result),
            Some(Err(TryRecvError::Disconnected))=>Some(Err("原生录屏工作线程已关闭。".into())),
            _=>None,
        };
        if let Some(result)=result{self.pending.take();self.apply(result);true}else{false}
    }
}
#[derive(Default)]
pub(super) struct Controller{worker:Option<HostWorker>,current:Option<Session>}
impl Controller{
    // Metadata-only probe of the exact owned native target. Runs on the
    // persistent native worker and never starts capture or creates output.
    pub(super) fn preflight(&mut self,target:NativeTarget)->R<(usize,usize,bool)>{
        if self.worker.is_none(){self.worker=Some(HostWorker::spawn()?);}
        let reply=self.worker.as_ref().unwrap().request(HostCommand::Preflight(target))?
            .recv_timeout(std::time::Duration::from_secs(5)).map_err(|_|"原生录屏尺寸检测未完成。")??;
        match reply{HostReply::Preflight{width,height,supported}=>Ok((width,height,supported)),_=>Err("原生录屏尺寸检测响应无效。".into())}
    }
    // Only called on blocking executor after the trusted native selection.
    pub(super) fn begin(&mut self,command:HostCommand,id:u64,page:u64)->R<NativeReply>{
        // Start ticket ACKs any early failure.
        if self.worker.is_none(){self.worker=Some(HostWorker::spawn()?);}
        let pending=match self.worker.as_ref().unwrap().request(command){Ok(rx)=>rx,Err(e)=>{self.worker.take();return Err(e);}};
        let reply=NativeReply::state("starting",Some(id));
        self.current=Some(Session{page,id,reply:reply.clone(),pending:Some(pending)});
        Ok(reply)
    }
    pub(super) fn current(&self,page:u64)->Option<NativeReply>{self.current.as_ref().filter(|s|s.page==page&&!s.terminal()).map(|s|s.reply.clone())}
    pub(super) fn control(&mut self,page:u64,id:u64,action:NativeAction)->R<NativeReply>{
        let worker=self.worker.as_ref().ok_or("没有原生录屏会话。")?;
        let s=self.current.as_mut().filter(|s|s.page==page&&s.id==id).ok_or("原生录屏会话已失效。")?;
        let refreshed=s.poll();
        if s.terminal(){return Ok(s.reply.clone());}
        if matches!(action,NativeAction::Status)&&refreshed{return Ok(s.reply.clone());}
        // A status read may already be queued as a real click arrives.
        // Wait briefly only on this blocking executor (never UI); do not
        // silently drop the requested state change.
        if s.pending.is_some()&&!matches!(action,NativeAction::Status){
            if !matches!(s.reply.state,"recording"|"paused"){return Err("录屏正在切换状态。".into());}
            match s.pending.as_ref().unwrap().recv_timeout(std::time::Duration::from_millis(200)){
                Ok(result)=>{s.pending.take();s.apply(result);},
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected)=>{s.pending.take();s.apply(Err("原生录屏工作线程已关闭。".into()));},
                Err(std::sync::mpsc::RecvTimeoutError::Timeout)=>return Err("录屏状态正在刷新，请重试。".into()),
            }
        }
        if s.terminal()||s.pending.is_some(){return Ok(s.reply.clone());}
        let (command,state)=match action{
            NativeAction::Status=>(HostCommand::Status,s.reply.state),
            NativeAction::Pause if s.reply.state=="recording"=>(HostCommand::Pause(id),"pausing"),
            NativeAction::Resume if s.reply.state=="paused"=>(HostCommand::Resume(id),"resuming"),
            NativeAction::Stop if matches!(s.reply.state,"recording"|"paused")=>(HostCommand::Stop(id),"stopping"),
            NativeAction::Cancel=>(HostCommand::Cancel(id),"cancelling"),
            _=>return Err("当前录屏状态不支持此操作。".into()),
        };
        s.pending=Some(worker.request(command)?);
        s.reply.state=state;
        Ok(s.reply.clone())
    }
    #[cfg(test)]
    pub(super) fn shutdown(mut self)->R<()>{
        if let Some(worker)=self.worker.take(){worker.join_after_shutdown()?;}Ok(())
    }
}

#[derive(Clone,Copy,PartialEq)]
enum Choice{Native(u32),Fallback,Dismissed}
fn native_menu(window:&WebviewWindow,geometry:Option<(usize,usize,bool)>)->R<Choice>{
    use windows::{core::w,Win32::{Foundation::{POINT,HWND},UI::WindowsAndMessaging::*}};
    local_main(window)?;
    let hwnd=HWND(window.hwnd().map_err(|e|e.to_string())?.0 as *mut _);
    if unsafe{GetForegroundWindow()}!=hwnd{return Err("请先激活主窗口。".into());}
    struct Menu(HMENU);
    impl Drop for Menu{fn drop(&mut self){let _=unsafe{DestroyMenu(self.0)};}}
    let menu=Menu(unsafe{CreatePopupMenu()}.map_err(|e|e.to_string())?);
    unsafe{
        if geometry.is_some_and(|(_,_,supported)|supported){
            AppendMenuW(menu.0,MF_STRING,30,w!("MP4 · 30 FPS")).map_err(|e|e.to_string())?;
            AppendMenuW(menu.0,MF_STRING,15,w!("MP4 · 15 FPS")).map_err(|e|e.to_string())?;
        }else{
            let label=if let Some((width,height,_))=geometry{format!("MP4 · 暂不支持 {width}×{height}")}else{"MP4 · 当前不可用".into()};
            let label:Vec<u16>=label.encode_utf16().chain([0]).collect();
            AppendMenuW(menu.0,MF_STRING|MF_GRAYED,0,windows::core::PCWSTR(label.as_ptr())).map_err(|e|e.to_string())?;
        }
        AppendMenuW(menu.0,MF_STRING,1,w!("WebM · 兼容模式")).map_err(|e|e.to_string())?;
    }
    let mut pos=POINT::default();unsafe{GetCursorPos(&mut pos)}.map_err(|e|e.to_string())?;
    // RETURNCMD is a real native menu selection, not a renderer callback.
    // NONOTIFY prevents posted WM_COMMAND from selecting an entry.
    let selected=unsafe{TrackPopupMenuEx(menu.0,(TPM_RETURNCMD|TPM_NONOTIFY).0,pos.x,pos.y,hwnd,None)}.0;
    local_main(window)?;
    if unsafe{GetForegroundWindow()}!=hwnd{return Ok(Choice::Dismissed);}
    Ok(match selected{15|30 if geometry.is_some_and(|(_,_,supported)|supported)=>Choice::Native(selected as u32),1=>Choice::Fallback,_=>Choice::Dismissed})
}

// Check the actual physical WGC size without blocking the UI thread.
async fn preflight(app:AppHandle,target:NativeTarget,page:u64)->R<(usize,usize,bool)>{
    tauri::async_runtime::spawn_blocking(move||{
        let state=app.state::<CaptureState>();
        if state.page.load(Ordering::Acquire)!=page{return Err("窗口已切换。".into());}
        let mut controller=state.native_controller.lock().map_err(|_|"原生录屏控制器不可用。".to_owned())?;
        controller.preflight(target)
    }).await.map_err(|_|"原生录屏尺寸检测未完成。")?
}

pub(super) async fn choose(app:AppHandle,window:WebviewWindow,name:String,directory_id:Option<String>)->R<NativeReply>{
    local_main(&window)?;
    let state=app.state::<CaptureState>();
    let page=state.page.load(Ordering::Acquire);
    struct ChoiceGuard(std::sync::Arc<std::sync::atomic::AtomicBool>);
    impl Drop for ChoiceGuard{fn drop(&mut self){self.0.store(false,Ordering::Release);}}
    let flag=state.native_chooser_busy.clone();
    if flag.swap(true,Ordering::AcqRel){return Err("录屏菜单已打开。".into());}
    let chooser=ChoiceGuard(flag);
    if !state.native.idle(){
        if let Ok(controller)=state.native_controller.try_lock(){if let Some(reply)=controller.current(page){return Ok(reply);}}
        return Err("已有原生录屏会话。".into());
    }
    // Validate exact existing chooser grant before menu, or default native
    // directory only if it already exists. Legacy remains available.
    let default_snapshot=if directory_id.is_none(){
        state.folder.lock().map_err(|_|"文件夹授权不可用。")?.as_ref().map(|grant|grant.id.clone())
    }else{None};
    let folder=if let Some(ref id)=directory_id{
        if state.native_recording_grant(id,page).is_err(){let mut r=NativeReply::state("unsupported",None);r.error=Some("所选目录不支持原生 MP4 录屏。".into());return Ok(r);}
        None
    }else{
        let root=default_root(&app,CaptureDestination::Recording)?;
        match super::native_recording_directory::NativeDirectoryLease::open(&root,page){
            Ok(lease)=>Some(std::sync::Arc::new(lease)),
            Err(_)=>{let mut r=NativeReply::state("unsupported",None);r.error=Some("请选择本机录屏文件夹，或使用 WebM 兼容模式。".into());return Ok(r);},
        }
    };
    let target=state.native_main_target(&window)?;
    let geometry=preflight(app.clone(),target,page).await.ok();
    if state.page.load(Ordering::Acquire)!=page{return Err("窗口已切换。".into());}
    let (send,recv)=tokio::sync::oneshot::channel();
    let menu_window=window.clone();
    window.run_on_main_thread(move||{let _=send.send((native_menu(&menu_window,geometry),chooser));}).map_err(|e|e.to_string())?;
    let (choice,_chooser)=recv.await.map_err(|_|"录屏菜单未完成。")?;
    let choice=choice?;
    if state.page.load(Ordering::Acquire)!=page{return Err("窗口已切换。".into());}
    match choice{
        Choice::Fallback=>Ok(NativeReply::state("fallback",None)),
        Choice::Dismissed=>Ok(NativeReply::state("dismissed",None)),
        Choice::Native(fps)=>{
            // A resize while the native menu was visible cannot start an
            // out-of-bound capture. Check exact WGC metadata again before
            // reservation. The encoder's own start repeats the same bound.
            let target=state.native_main_target(&window)?;
            match preflight(app.clone(),target,page).await{
                Ok((_,_,true))=>{},
                Ok((width,height,false))=>{let mut r=NativeReply::state("unsupported",None);r.error=Some(format!("当前窗口 {width}×{height} 暂不支持原生 MP4，请使用 WebM 兼容模式。"));return Ok(r);},
                Err(error)=>{let mut r=NativeReply::state("unsupported",None);r.error=Some(error);return Ok(r);}
            }
            if state.page.load(Ordering::Acquire)!=page{return Err("窗口已切换。".into());}
            // Preserve native menu start authority across dispatch: no call
            // to this branch accepts renderer FPS or raw HWND.
            let reservation=if let Some(id)=directory_id{
                state.reserve_native(&window,page,&id)?
            }else{
                state.reserve_default_native(&window,page,default_snapshot.as_deref(),folder.ok_or("默认录屏文件夹不可用。")?)?
            };
            let id=reservation.session_id();
            let command=HostCommand::start(reservation,name,fps);
            let app=app.clone();
            let reply=tauri::async_runtime::spawn_blocking(move||{
                let state=app.state::<CaptureState>();
                let mut controller=state.native_controller.lock().map_err(|_|"原生录屏控制器不可用。".to_owned())?;
                controller.begin(command,id,page)
            }).await.map_err(|_|"原生录屏启动未完成。")??;
            if state.page.load(Ordering::Acquire)!=page{return Err("窗口已切换。".into());}
            Ok(reply)
        }
    }
}
pub(super) async fn control(app:AppHandle,window:WebviewWindow,request:NativeRequest)->R<NativeReply>{
    local_main(&window)?;
    let page=app.state::<CaptureState>().page.load(Ordering::Acquire);
    let id=request.id.parse::<u64>().map_err(|_|"原生录屏会话无效。")?;
    if id.to_string()!=request.id{return Err("原生录屏会话无效。".into());}
    tauri::async_runtime::spawn_blocking(move||{
        let state=app.state::<CaptureState>();
        if page!=state.page.load(Ordering::Acquire){return Err("窗口已切换。".into());}
        let reply=state.native_controller.lock().map_err(|_|"原生录屏控制器不可用。".to_owned())?.control(page,id,request.action)?;
        if page!=state.page.load(Ordering::Acquire){return Err("窗口已切换。".into());}
        Ok(reply)
    }).await.map_err(|_|"原生录屏控制未完成。")?
}
