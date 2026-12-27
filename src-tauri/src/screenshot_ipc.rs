use crate::{local_main, screenshot_file};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[cfg(windows)]
#[path="native_recording_directory.rs"]
pub(crate) mod native_recording_directory;

#[path="native_recording_lifecycle.rs"]
mod native_recording_lifecycle;

#[cfg(all(windows,feature="native-window-recording-internal"))]
#[path="native_recording_engine.rs"]
mod native_recording_engine;
#[cfg(all(windows,feature="native-window-recording-internal"))]
#[path="native_recording_controller.rs"]
mod native_recording_controller;

// Never accepted from renderer/IPC. A real target is constructed only
// from the current, trusted bundled main WebviewWindow and checked by
// Windows again on the native worker. HWND is represented as an integer
// exclusively to cross threads; no pointer is dereferenced.
#[cfg(windows)]
#[derive(Clone,Copy)]
struct AttestedMainWindow { hwnd:usize, thread:u32 }
#[cfg(windows)]
impl AttestedMainWindow {
    fn observe(hwnd:usize)->Result<Self,String>{
        use windows::Win32::{Foundation::HWND,UI::WindowsAndMessaging::{
            GetAncestor,GetWindowThreadProcessId,IsWindow,IsWindowVisible,IsIconic,GA_ROOT,
        }};
        let h=HWND(hwnd as *mut std::ffi::c_void);
        let mut pid=0u32;
        let (thread,root,live,visible,minimized)=unsafe{
            (GetWindowThreadProcessId(h,Some(&mut pid)),GetAncestor(h,GA_ROOT).0 as usize,
             IsWindow(Some(h)).as_bool(),IsWindowVisible(h).as_bool(),IsIconic(h).as_bool())
        };
        Self::verify(hwnd,thread,root,pid,std::process::id(),live,visible,minimized)
            .ok_or_else(||"原生录屏要求当前可见且未最小化的主窗口。".into())
    }
    fn verify(hwnd:usize,thread:u32,root:usize,pid:u32,own:u32,live:bool,visible:bool,minimized:bool)->Option<Self>{
        (hwnd!=0&&thread!=0&&hwnd==root&&pid!=0&&pid==own&&live&&visible&&!minimized)
            .then_some(Self{hwnd,thread})
    }
    fn check(self)->Result<usize,String>{
        let observed=Self::observe(self.hwnd)?;
        if observed.thread!=self.thread{return Err("原生录屏窗口身份已变化。".into());}
        Ok(self.hwnd)
    }
}
#[cfg(windows)]
#[derive(Clone,Copy)]
enum NativeTarget {
    OwnMain(AttestedMainWindow),
    #[cfg(test)] DummyStateOnly,
}
#[cfg(windows)]
impl NativeTarget {
    fn check(self)->Result<(),String>{
        match self {
            Self::OwnMain(target)=>target.check().map(|_|()),
            #[cfg(test)] Self::DummyStateOnly=>Ok(()),
        }
    }
    fn hwnd(self)->Result<usize,String>{
        match self {
            Self::OwnMain(target)=>target.check(),
            #[cfg(test)] Self::DummyStateOnly=>Err("Unit-test model has no HWND.".into()),
        }
    }
}

// Worker-owned exact capability. Its methods are not commands; all
// callbacks use the same gate pointer and token, never look up whichever
// recording happens to be active when a delayed callback arrives.
#[cfg(windows)]
#[allow(dead_code)]
struct NativeReservation {
    token: native_recording_lifecycle::Token,
    lease: std::sync::Arc<native_recording_directory::NativeDirectoryLease>,
    gate: std::sync::Arc<native_recording_lifecycle::Lifecycle>,
    target: NativeTarget,
    page: u64,
}
#[cfg(windows)]
#[allow(dead_code)]
impl NativeReservation {
    fn session_id(&self)->u64{self.token.serial()}
    fn target_hwnd(&self)->Result<usize,String>{
        if self.revoked(){return Err("原生录屏窗口授权已失效。".into());}
        let result=self.target.hwnd();
        if result.is_err(){let _=self.gate.cancel(&self.token);}
        result
    }
    // Called by worker before WGC, between reads and before finalization.
    // Minimize/hidden/destroy never resumes an old recording on visibility
    // recovery. Also checks the exact page/folder token (reset/replacement).
    fn revoked(&self)->bool{
        if self.token.revoked(){return true;}
        if self.target.check().is_err(){
            let _=self.gate.cancel(&self.token);
            return true;
        }
        false
    }
    fn started(&self)->Result<(),String>{
        if self.revoked(){return Err("原生录屏授权已失效。".into());}
        self.gate.started(&self.token)
    }
    fn begin_stop(&self)->Result<(),String>{
        if self.revoked(){return Err("原生录屏授权已失效。".into());}
        self.gate.begin_stop(&self.token)
    }
    fn cancel(&self)->Result<(),String>{self.gate.cancel(&self.token)}
    // For private output creation only. Closure must be short and not
    // enter CaptureState, worker, COM or lifecycle from inside lease.
    fn with_directory<T>(&self,f:impl FnOnce(&std::fs::File)->Result<T,String>)->Result<T,String>{
        if self.revoked(){return Err("原生录屏授权已失效。".into());}
        self.lease.with_live(self.page,f)
    }
    // Called only after genuine private finalization, while the lease
    // and exact token still authorize the new no-replace output.
    fn publish<T>(&self,rename_once:impl FnOnce(&std::fs::File)->Result<T,String>)->Result<T,String>{
        self.gate.publish(&self.token,||{
            self.target.check()?;
            self.lease.with_live(self.page,rename_once)
        })
    }
    // Actual cleanup ACK only: call after all native capture resources
    // and private outputs have dropped; never when merely asking to cancel.
    fn worker_done(&self)->Result<(),String>{self.gate.worker_done(&self.token)}
}

struct FolderGrant {
    id: String,
    path: PathBuf,
    page: u64,
    #[cfg(windows)]
    native: Option<std::sync::Arc<native_recording_directory::NativeDirectoryLease>>,
}
impl FolderGrant {
    fn revoke(&self) {
        #[cfg(windows)]
        if let Some(lease)=&self.native { lease.revoke(); }
    }
}

#[cfg(all(windows,feature="native-window-recording-internal"))]
struct DefaultNativeGrant {
    id:String,
    page:u64,
    lease:std::sync::Arc<native_recording_directory::NativeDirectoryLease>,
}
fn fresh_folder_id()->Result<String,String>{
    let mut seed=[0u8;16];
    getrandom::fill(&mut seed).map_err(|_|"无法生成文件夹授权。")?;
    Ok(seed.iter().map(|b|format!("{b:02x}")).collect())
}

#[derive(Default)]
pub struct CaptureState {
    folder: Mutex<Option<FolderGrant>>,
    busy: AtomicBool,
    page: AtomicU64,
    recording: Mutex<Option<RecordingOwner>>,
    native: std::sync::Arc<native_recording_lifecycle::Lifecycle>,
    #[cfg(all(windows,feature="native-window-recording-internal"))]
    native_controller: Mutex<native_recording_controller::Controller>,
    #[cfg(all(windows,feature="native-window-recording-internal"))]
    native_chooser_busy: std::sync::Arc<AtomicBool>,
    // Access only while holding folder. Separate from the renderer's
    // explicitly selected legacy/native destination grant.
    #[cfg(all(windows,feature="native-window-recording-internal"))]
    native_default:Mutex<Option<DefaultNativeGrant>>,
}
impl CaptureState {
    #[cfg(all(windows, target_arch="x86_64", feature="preview-updater"))]
    pub fn with_update_idle<T>(&self, f: impl FnOnce()->Result<T,String>) -> Result<T,String> {
        if self.busy.swap(true,Ordering::AcqRel) { return Err("截图正在保存。".into()); }
        let _busy = Capturing(&self.busy);
        let _recording = self.recording.try_lock().map_err(|_|"录屏正在处理。".to_owned())?;
        if _recording.is_some() || !self.native.idle() { return Err("请先完成录屏。".into()); }
        f()
    }

    fn install_folder(&self, grant: FolderGrant) -> Result<(),String> {
        let mut folder=self.folder.lock().map_err(|_|"文件夹授权不可用。")?;
        // Serialize the final generation check with reset's folder clear.
        // A native modal may have stayed open across document navigation.
        if self.page.load(Ordering::Acquire)!=grant.page{
            grant.revoke();
            return Err("窗口已切换，请重新选择截屏文件夹。".into());
        }
        #[cfg(all(windows,feature="native-window-recording-internal"))]
        self.revoke_default_under_folder_lock();
        if let Some(old)=folder.take(){
            // The old scope loses publication authority before its lease
            // is revoked. The folder lock also serializes reservation.
            self.native.invalidate_scope(old.page,&old.id);
            old.revoke();
        }
        *folder=Some(grant);
        Ok(())
    }

    #[cfg(windows)]
    pub(crate) fn native_recording_grant(&self,id:&str,page:u64)
        ->Result<std::sync::Arc<native_recording_directory::NativeDirectoryLease>,String>{
        let folder=self.folder.lock().map_err(|_|"原生录屏文件夹授权不可用。")?;
        if self.page.load(Ordering::Acquire)!=page{return Err("原生录屏文件夹授权已失效。".into());}
        folder.as_ref().filter(|f|f.page==page&&f.id==id)
            .and_then(|f|f.native.clone()).ok_or_else(||"请通过本机选择可用于原生录屏的文件夹。".into())
        // Not exposed via IPC. Future native controller must additionally
        // validate its own trusted session, then use the lease's with_live.
    }

    // Only native menu choice may call this start target constructor.
    #[cfg(windows)]
    fn native_main_target(&self,window:&WebviewWindow)->Result<NativeTarget,String>{
        local_main(window)?;
        if !window.is_visible().map_err(|e|e.to_string())?||window.is_minimized().map_err(|e|e.to_string())?{
            return Err("请先还原 DKDS 主窗口。".into());
        }
        let registered=window.app_handle().get_webview_window("main").ok_or("主窗口不可用。")?;
        let hwnd=window.hwnd().map_err(|e|e.to_string())?.0 as usize;
        if registered.hwnd().map_err(|e|e.to_string())?.0 as usize!=hwnd ||
           unsafe{windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow()}.0 as usize!=hwnd{
            return Err("原生录屏要求当前激活主窗口。".into());
        }
        Ok(NativeTarget::OwnMain(AttestedMainWindow::observe(hwnd)?))
    }
    #[cfg(windows)]
    fn reserve_native(&self,window:&WebviewWindow,expected_page:u64,folder_id:&str)->Result<NativeReservation,String>{
        self.reserve_selected_native(expected_page,folder_id,self.native_main_target(window)?)
    }
    #[cfg(all(windows,feature="native-window-recording-internal"))]
    fn reserve_default_native(&self,window:&WebviewWindow,expected_page:u64,
        expected_folder:Option<&str>,lease:std::sync::Arc<native_recording_directory::NativeDirectoryLease>)->Result<NativeReservation,String>{
        self.reserve_default_selected_native(expected_page,expected_folder,lease,self.native_main_target(window)?)
    }
    #[cfg(all(windows,feature="native-window-recording-internal"))]
    fn reserve_default_selected_native(&self,expected_page:u64,expected_folder:Option<&str>,
        lease:std::sync::Arc<native_recording_directory::NativeDirectoryLease>,target:NativeTarget)->Result<NativeReservation,String>{
        if self.busy.swap(true,Ordering::AcqRel){return Err("正在截取窗口。".into());}
        let _busy=Capturing(&self.busy);
        let recording=self.recording.lock().map_err(|_|"录屏会话不可用。")?;
        if recording.is_some(){return Err("已有窗口录屏会话。".into());}
        if self.page.load(Ordering::Acquire)!=expected_page{return Err("窗口已切换。".into());}
        // Keep the same folder-lock interval as explicit selected native
        // reservation and replacement. The default grant is a separate,
        // native-only capability, not ambient authority or legacy selection.
        let folder=self.folder.lock().map_err(|_|"文件夹授权不可用。")?;
        if folder.as_ref().map(|grant|grant.id.as_str())!=expected_folder{
            return Err("文件夹已切换，请重新开始录屏。".into());
        }
        let mut default=self.native_default.lock().map_err(|_|"默认录屏授权不可用。")?;
        let id=fresh_folder_id()?;
        if folder.as_ref().is_some_and(|g|g.id==id)||
           default.as_ref().is_some_and(|g|g.id==id||std::sync::Arc::ptr_eq(&g.lease,&lease)){
            return Err("无法生成独立的默认录屏授权。".into());
        }
        lease.with_live(expected_page,|_|Ok(()))?;
        target.check()?;
        let token=self.native.reserve(native_recording_lifecycle::Scope{page:expected_page,folder_id:id.clone()})?;
        // Reservation succeeds only after previous worker cleanup ACK.
        // Retire an older default lease; no selected/legacy grant changes.
        if let Some(old)=default.replace(DefaultNativeGrant{id,page:expected_page,lease:lease.clone()}){
            old.lease.revoke();
        }
        Ok(NativeReservation{token,lease,gate:self.native.clone(),target,page:expected_page})
    }

    #[cfg(all(windows,feature="native-window-recording-internal"))]
    fn revoke_default_under_folder_lock(&self){
        let mut default=self.native_default.lock().unwrap_or_else(|p|p.into_inner());
        if let Some(old)=default.take(){
            self.native.invalidate_scope(old.page,&old.id);
            old.lease.revoke();
        }
    }

    // The trusted main resize path catches minimization immediately, without
    // waiting for a worker. The worker independently polls OS visibility
    // and identity: no dependence on webview focus/events or renderer data.
    #[cfg(windows)]
    pub(crate) fn native_main_visibility_changed(&self,window:&tauri::Window){
        if window.label()=="main"&&!self.native.idle() &&
           window.hwnd().ok().and_then(|h|AttestedMainWindow::observe(h.0 as usize).ok()).is_none(){
            self.native.invalidate();
        }
    }

    // Also used by dummy state tests, without any window/worker. Lookup
    // and registration MUST stay in one folder-lock interval: a separate
    // native_recording_grant lookup followed by reserve would race replacement.
    #[cfg(windows)]
    fn reserve_selected_native(&self,expected_page:u64,folder_id:&str,target:NativeTarget)
        ->Result<NativeReservation,String>{
        if self.busy.swap(true,Ordering::AcqRel){return Err("正在截取窗口。".into());}
        let _busy=Capturing(&self.busy);
        let recording=self.recording.lock().map_err(|_|"录屏会话不可用。")?;
        if recording.is_some(){return Err("已有窗口录屏会话。".into());}
        if self.page.load(Ordering::Acquire)!=expected_page{return Err("窗口已切换。".into());}
        let folder=self.folder.lock().map_err(|_|"文件夹授权不可用。")?;
        let lease=folder.as_ref().filter(|f|f.page==expected_page&&f.id==folder_id)
            .and_then(|f|f.native.clone()).ok_or("请通过本机选择可用于原生录屏的文件夹。")?;
        // Test liveness now; publication MUST check again under the shared
        // gate. No handle is opened from a pathname after authorization.
        lease.with_live(expected_page,|_|Ok(()))?;
        target.check()?;
        let token=self.native.reserve(native_recording_lifecycle::Scope{page:expected_page,folder_id:folder_id.to_owned()})?;
        Ok(NativeReservation{token,lease,gate:self.native.clone(),target,page:expected_page})
    }

    // Only after the actual worker completed private finalization. Closure
    // must do the short native handle-relative no-replace rename only,
    // without waiting on UI/worker/COM or accessing CaptureState.
    #[cfg(windows)]
    #[allow(dead_code)]
    fn publish_native<T>(&self,reservation:&NativeReservation,
        rename_once:impl FnOnce(&std::fs::File)->Result<T,String>)->Result<T,String>{
        if !std::sync::Arc::ptr_eq(&self.native,&reservation.gate){return Err("原生录屏会话不匹配。".into());}
        reservation.publish(rename_once)
    }

    fn revoke_folder(&self) {
        let mut folder=self.folder.lock().unwrap_or_else(|poisoned|poisoned.into_inner());
        #[cfg(all(windows,feature="native-window-recording-internal"))]
        self.revoke_default_under_folder_lock();
        if let Some(grant)=folder.take(){grant.revoke();}
    }

    pub fn reset(&self) {
        // Existing navigation and approved close paths call reset; revoke
        // under the legacy admission lock before advancing the generation.
        // The lifecycle gate releases before folder/lease cleanup. Never join
        // an active worker here. A poisoned legacy slot must still revoke.
        let mut recording=self.recording.lock().unwrap_or_else(|p|p.into_inner());
        self.native.invalidate();
        self.page.fetch_add(1, Ordering::AcqRel);
        recording.take();
        self.revoke_folder();
    }
}
struct Capturing<'a>(&'a AtomicBool);
impl Drop for Capturing<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Clone,Serialize,Debug)]
#[serde(rename_all="camelCase")]
pub struct NativeReply{
    state:&'static str,
    #[serde(skip_serializing_if="Option::is_none")] id:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")] accepted:Option<u32>,
    #[serde(skip_serializing_if="Option::is_none")] dropped:Option<u64>,
    #[serde(skip_serializing_if="Option::is_none")] width:Option<usize>,
    #[serde(skip_serializing_if="Option::is_none")] height:Option<usize>,
    #[serde(skip_serializing_if="Option::is_none")] source_width:Option<usize>,
    #[serde(skip_serializing_if="Option::is_none")] source_height:Option<usize>,
    #[serde(skip_serializing_if="Option::is_none")] path:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")] name:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")] error:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")] cleanup_error:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")] stop_reason:Option<&'static str>,
}
impl NativeReply{
    fn state(state:&'static str,id:Option<u64>)->Self{
        Self{state,id:id.map(|id|id.to_string()),accepted:None,dropped:None,width:None,height:None,source_width:None,source_height:None,path:None,name:None,error:None,cleanup_error:None,stop_reason:None}
    }
    fn failed(id:u64,error:String)->Self{let mut r=Self::state("failed",Some(id));r.error=Some(error);r}
}
#[derive(Deserialize,Clone,Copy)]
#[serde(rename_all="camelCase")]
pub enum NativeAction{Status,Pause,Resume,Stop,Cancel}
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct NativeRequest{action:NativeAction,id:String}


#[tauri::command]
pub async fn capture_native_recording_support(window:WebviewWindow)->Result<serde_json::Value,String>{
    local_main(&window)?;
    let supported=cfg!(all(windows,feature="native-window-recording-internal"));
    let mut reply=serde_json::json!({"supported":supported,"frameRates":if supported{vec![15,30]}else{vec![]}});
    #[cfg(all(windows,feature="native-window-recording-internal"))]
    {
        let state=window.state::<CaptureState>();
        if let Ok(controller)=state.native_controller.try_lock(){
            if let Some(active)=controller.current(state.page.load(Ordering::Acquire)){
                reply["active"]=serde_json::to_value(active).map_err(|e|e.to_string())?;
            }
        };
    }
    Ok(reply)
}
#[tauri::command]
pub async fn capture_native_recording_choose(app:AppHandle,window:WebviewWindow,name:String,directory_id:Option<String>)->Result<NativeReply,String>{
    local_main(&window)?;
    #[cfg(all(windows,feature="native-window-recording-internal"))]
    {native_recording_controller::choose(app,window,name,directory_id).await}
    #[cfg(not(all(windows,feature="native-window-recording-internal")))]
    {let _=(app,name,directory_id);Ok(NativeReply::state("unsupported",None))}
}
#[tauri::command]
pub async fn capture_native_recording_control(app:AppHandle,window:WebviewWindow,request:NativeRequest)->Result<NativeReply,String>{
    local_main(&window)?;
    #[cfg(all(windows,feature="native-window-recording-internal"))]
    {native_recording_controller::control(app,window,request).await}
    #[cfg(not(all(windows,feature="native-window-recording-internal")))]
    {let _=(app,request);Err("原生录屏不可用。".into())}
}

#[derive(Serialize)]
pub struct Folder {
    id: String,
    name: String,
}
#[derive(Serialize)]
pub struct Shot {
    path: String,
}

#[tauri::command]
pub async fn capture_pick_directory(
    app: AppHandle,
    window: WebviewWindow,
    capture: State<'_, CaptureState>,
) -> Result<Option<Folder>, String> {
    local_main(&window)?;
    if !cfg!(windows) {
        return Err("仅支持 Windows 窗口截屏。".into());
    }
    let page = capture.page.load(Ordering::Acquire);
    let Some(folder) = app
        .dialog()
        .file()
        .set_parent(&window)
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let selected = folder.into_path().map_err(|e| e.to_string())?;
    // Keep a native owned directory lease when available. This does not
    // restrict existing screenshot or WebM selection (e.g. network folders).
    #[cfg(windows)]
    let native = native_recording_directory::NativeDirectoryLease::open(&selected,page)
        .ok().map(std::sync::Arc::new);
    let folder = selected
        .canonicalize()
        .map_err(|_| "无法读取所选文件夹。")?;
    if capture.page.load(Ordering::Acquire) != page {
        return Err("窗口已切换，请重新选择截屏文件夹。".into());
    }
    if !folder.is_dir() {
        return Err("所选位置不是文件夹。".into());
    }
    let id=fresh_folder_id()?;
    let name = folder.to_string_lossy().into_owned();
    #[cfg(windows)]
    let native=native.filter(|lease|lease.matches_display_path(page,&folder));
    capture.install_folder(FolderGrant{
        id:id.clone(),path:folder,page,
        #[cfg(windows)]
        native,
    })?;
    Ok(Some(Folder { id, name }))
}

#[derive(Clone, Copy)]
enum CaptureDestination {
    Screenshot,
    Recording,
}

fn default_root(app: &AppHandle, destination: CaptureDestination) -> Result<PathBuf, String> {
    let product = screenshot_file::capture_product_folder(&app.config().identifier)?;
    #[cfg(feature = "top-ci")]
    if let Some(path) = std::env::var_os("DKDS_TOP_QA_DIR") {
        let folder = match destination {
            CaptureDestination::Screenshot => "screenshots",
            CaptureDestination::Recording => "recordings",
        };
        return Ok(PathBuf::from(path).join(folder));
    }
    let (directory, error) = match destination {
        CaptureDestination::Screenshot => (app.path().picture_dir(), "无法读取系统图片目录。"),
        CaptureDestination::Recording => (app.path().video_dir(), "无法读取系统视频目录。"),
    };
    directory
        .map(|path| path.join(product))
        .map_err(|_| error.into())
}

#[tauri::command]
pub async fn capture_screenshot(
    app: AppHandle,
    window: WebviewWindow,
    capture: State<'_, CaptureState>,
    name: String,
    directory_id: Option<String>,
) -> Result<Shot, String> {
    local_main(&window)?;
    let root = capture_root(&app, &capture, directory_id, CaptureDestination::Screenshot)?;
    let bytes = capture_frame(window, &capture).await?;
    tauri::async_runtime::spawn_blocking(move || {
        screenshot_file::save_png(&root, &name, &bytes).map(|path| Shot {
            path: path.to_string_lossy().into_owned(),
        })
    })
    .await
    .map_err(|_| "截屏保存任务未完成。")?
}

fn capture_root(
    app: &AppHandle,
    capture: &CaptureState,
    directory_id: Option<String>,
    destination: CaptureDestination,
) -> Result<PathBuf, String> {
    if let Some(id) = directory_id {
        capture
            .folder
            .lock()
            .map_err(|_| "文件夹授权不可用。")?
            .as_ref()
            .filter(|grant| grant.id==id && grant.page==capture.page.load(Ordering::Acquire))
            .map(|grant| grant.path.clone())
            .ok_or_else(|| "请重新选择采集保存文件夹。".into())
    } else {
        default_root(app, destination)
    }
}

async fn capture_frame(window: WebviewWindow, capture: &CaptureState) -> Result<Vec<u8>, String> {
    local_main(&window)?;
    if !window.is_visible().map_err(|e| e.to_string())?
        || window.is_minimized().map_err(|e| e.to_string())?
    {
        return Err("请先还原 DKDS 主窗口。".into());
    }
    let size = window.inner_size().map_err(|e| e.to_string())?;
    if size.width == 0
        || size.height == 0
        || size.width as u64 * size.height as u64 > screenshot_file::MAX_PIXELS
    {
        return Err("窗口分辨率超出截屏限制。".into());
    }
    if capture.busy.swap(true, Ordering::AcqRel) {
        return Err("正在截取窗口。".into());
    }
    let _busy = Capturing(&capture.busy);
    if !capture.native.idle(){return Err("请先完成原生录屏。".into());}
    let page = capture.page.load(Ordering::Acquire);
    let bytes = own_webview_png(window.clone()).await?;
    local_main(&window)?;
    if capture.page.load(Ordering::Acquire) != page {
        return Err("窗口已切换，未采集画面。".into());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn capture_recording_frame(
    window: WebviewWindow,
    capture: State<'_, CaptureState>,
) -> Result<tauri::ipc::Response, String> {
    capture_frame(window, &capture)
        .await
        .map(tauri::ipc::Response::new)
}

struct RecordingOwner {
    id: String,
    page: u64,
    file: screenshot_file::RecordingFile,
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum RecordingRequest {
    Begin {
        name: String,
        directory_id: Option<String>,
    },
    Append {
        id: String,
        sequence: u32,
        base64: String,
    },
    Finish {
        id: String,
        count: u32,
    },
    Abort {
        id: String,
    },
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum RecordingReply {
    Begun { id: String },
    Saved(Shot),
    Acknowledged(bool),
}

#[tauri::command]
pub async fn capture_recording_session(
    app: AppHandle,
    window: WebviewWindow,
    request: RecordingRequest,
) -> Result<RecordingReply, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    local_main(&window)?;
    if !cfg!(windows) {
        return Err("仅支持 Windows 窗口录屏。".into());
    }
    let page = app.state::<CaptureState>().page.load(Ordering::Acquire);
    tauri::async_runtime::spawn_blocking(move || {
        let capture = app.state::<CaptureState>();
        let mut slot = capture.recording.lock().map_err(|_| "录屏会话不可用。")?;
        if capture.page.load(Ordering::Acquire) != page {
            return Err("窗口已切换，录屏会话已结束。".into());
        }
        if slot.as_ref().is_some_and(|owner| owner.file.expired()) {
            slot.take();
        }
        let id = match request {
            RecordingRequest::Begin { name, directory_id } => {
                if slot.is_some() || !capture.native.idle() {
                    return Err("已有窗口录屏会话。".into());
                }
                let root =
                    capture_root(&app, &capture, directory_id, CaptureDestination::Recording)?;
                let mut nonce = [0u8; 16];
                getrandom::fill(&mut nonce).map_err(|_| "无法创建录屏会话。")?;
                let id: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
                let file = screenshot_file::RecordingFile::start(root, name)?;
                *slot = Some(RecordingOwner {
                    id: id.clone(),
                    page,
                    file,
                });
                let expiry_id = id.clone();
                let expiry_app = app.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(screenshot_file::RECORDING_MAX_AGE).await;
                    let capture = expiry_app.state::<CaptureState>();
                    if let Ok(mut slot) = capture.recording.lock() {
                        if slot
                            .as_ref()
                            .is_some_and(|r| r.id == expiry_id && r.page == page)
                        {
                            slot.take();
                        }
                    };
                });
                return Ok(RecordingReply::Begun { id });
            }
            RecordingRequest::Append { ref id, .. }
            | RecordingRequest::Finish { ref id, .. }
            | RecordingRequest::Abort { ref id } => id,
        };
        if id.len() != 32 || !slot.as_ref().is_some_and(|r| r.id == *id && r.page == page) {
            return Err("录屏会话无效或已结束。".into());
        }
        match request {
            RecordingRequest::Append {
                sequence, base64, ..
            } => {
                if base64.len() > screenshot_file::RECORDING_MAX_CHUNK.div_ceil(3) * 4 {
                    return Err("单个录屏分段超过限制。".into());
                }
                let bytes = STANDARD.decode(base64).map_err(|_| "录屏分段格式无效。")?;
                slot.as_mut().unwrap().file.append(sequence, &bytes)?;
                Ok(RecordingReply::Acknowledged(true))
            }
            RecordingRequest::Finish { count, .. } => {
                slot.take().unwrap().file.finish(count).map(|path| {
                    RecordingReply::Saved(Shot {
                        path: path.to_string_lossy().into_owned(),
                    })
                })
            }
            RecordingRequest::Abort { .. } => {
                slot.take();
                Ok(RecordingReply::Acknowledged(true))
            }
            RecordingRequest::Begin { .. } => unreachable!(),
        }
    })
    .await
    .map_err(|_| "录屏存储任务未完成。")?
}

#[cfg(windows)]
async fn own_webview_png(window: WebviewWindow) -> Result<Vec<u8>, String> {
    use tokio::sync::oneshot;
    use webview2_com::{
        CapturePreviewCompletedHandler,
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
    };
    use windows::Win32::{
        Foundation::HGLOBAL,
        System::Com::{
            StructuredStorage::CreateStreamOnHGlobal, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET,
        },
    };
    let (complete, wait) = oneshot::channel();
    window
        .with_webview(move |webview| {
            // Use only this window's WebView2 instance: no screen, other process,
            // device-picker or remote target. COM objects stay on its UI thread.
            let begin = || -> windows::core::Result<()> {
                let core = unsafe { webview.controller().CoreWebView2()? };
                let stream = unsafe { CreateStreamOnHGlobal(HGLOBAL::default(), true)? };
                let copy = stream.clone();
                let handler = CapturePreviewCompletedHandler::create(Box::new(move |result| {
                    let pixels = (|| -> Result<Vec<u8>, String> {
                        result.map_err(|_| "WebView2 截屏未完成。")?;
                        unsafe {
                            let mut stat = STATSTG::default();
                            copy.Stat(&mut stat, STATFLAG_NONAME)
                                .map_err(|_| "无法读取截屏大小。")?;
                            let count =
                                usize::try_from(stat.cbSize).map_err(|_| "截屏数据超过限制。")?;
                            if count == 0 || count > screenshot_file::MAX_PNG {
                                return Err("截屏无内容或超过大小限制。".into());
                            }
                            copy.Seek(0, STREAM_SEEK_SET, None)
                                .map_err(|_| "无法读取截屏。")?;
                            let mut bytes = vec![0u8; count];
                            let mut got = 0u32;
                            copy.Read(bytes.as_mut_ptr().cast(), count as u32, Some(&mut got))
                                .ok()
                                .map_err(|_| "无法读取截屏。")?;
                            if got as usize != count {
                                return Err("截屏数据不完整。".into());
                            }
                            Ok(bytes)
                        }
                    })();
                    let _ = complete.send(pixels);
                    Ok(())
                }));
                unsafe {
                    core.CapturePreview(
                        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                        &stream,
                        &handler,
                    )?;
                }
                Ok(())
            };
            if let Err(error) = begin() {
                eprintln!("[DKDS capture] {error}");
            }
        })
        .map_err(|_| "无法访问当前窗口。")?;
    tokio::time::timeout(std::time::Duration::from_secs(8), wait)
        .await
        .map_err(|_| "WebView2 截屏超时。")?
        .map_err(|_| "WebView2 截屏未启动。")?
}
#[cfg(not(windows))]
async fn own_webview_png(_window: WebviewWindow) -> Result<Vec<u8>, String> {
    Err("仅支持 Windows 窗口截屏。".into())
}

#[cfg(all(windows,test))]
mod native_directory_grant_tests {
    use super::*;
    use std::sync::Arc;

    fn grant(path:&std::path::Path,id:&str,page:u64)->(FolderGrant,Arc<native_recording_directory::NativeDirectoryLease>){
        let lease=Arc::new(native_recording_directory::NativeDirectoryLease::open(path,page).unwrap());
        (FolderGrant{id:id.into(),path:path.to_owned(),page,native:Some(lease.clone())},lease)
    }

    #[test]
    fn native_capture_folder_grant_exact_id_generation_replace_and_reset(){
        let root=tempfile::tempdir().unwrap();
        let first=root.path().join("first");
        let second=root.path().join("second");
        std::fs::create_dir(&first).unwrap();
        std::fs::create_dir(&second).unwrap();
        let state=CaptureState::default();
        let (one,old)=grant(&first,"one",0);
        state.install_folder(one).unwrap();
        assert!(state.native_recording_grant("wrong",0).is_err());
        assert!(state.native_recording_grant("one",1).is_err());
        let active=state.native_recording_grant("one",0).unwrap();
        assert!(Arc::ptr_eq(&active,&old));

        let (two,new)=grant(&second,"two",0);
        state.install_folder(two).unwrap();
        assert!(active.with_live(0,|_|Ok(())).is_err());
        assert!(state.native_recording_grant("one",0).is_err());
        assert!(Arc::ptr_eq(&state.native_recording_grant("two",0).unwrap(),&new));

        state.reset();
        assert!(new.with_live(0,|_|Ok(())).is_err());
        let (stale,stale_lease)=grant(&first,"stale",0);
        assert!(state.install_folder(stale).is_err());
        assert!(stale_lease.with_live(0,|_|Ok(())).is_err());
        assert!(state.native_recording_grant("stale",1).is_err());

        // A plain legacy folder is still valid even when native open was
        // unavailable (no new permission requirement for WebM/screenshots).
        state.install_folder(FolderGrant{id:"legacy".into(),path:first.clone(),page:1,native:None}).unwrap();
        assert_eq!(state.folder.lock().unwrap().as_ref().unwrap().path,first);
        assert!(state.native_recording_grant("legacy",1).is_err());
        state.reset();
        assert!(state.folder.lock().unwrap().is_none());
    }
}

#[cfg(test)]
mod native_lifecycle_tests{
    use super::*;
    fn dummy_folder(id:&str,page:u64)->FolderGrant{
        FolderGrant{id:id.into(),path:PathBuf::from("dummy-only"),page,
            #[cfg(windows)] native:None}
    }
    #[test]
    fn capture_reset_revokes_native_reservation_without_releasing_worker_slot(){
        let state=CaptureState::default();
        let token=state.native.reserve(native_recording_lifecycle::Scope{
            page:state.page.load(Ordering::Acquire),folder_id:"a".repeat(32)
        }).unwrap();
        *state.folder.lock().unwrap()=Some(dummy_folder(&"a".repeat(32),0));
        state.native.started(&token).unwrap();
        state.reset();
        assert_eq!(state.page.load(Ordering::Acquire),1);
        assert!(state.folder.lock().unwrap().is_none());
        assert!(token.revoked());assert!(!state.native.idle());
        state.native.worker_done(&token).unwrap();
        assert!(state.native.idle());
    }
    #[test]
    fn poisoned_legacy_slot_cannot_prevent_native_revocation_and_folder_clear(){
        let state=CaptureState::default();
        let token=state.native.reserve(native_recording_lifecycle::Scope{
            page:0,folder_id:"b".repeat(32)
        }).unwrap();
        *state.folder.lock().unwrap()=Some(dummy_folder(&"b".repeat(32),0));
        let _=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||{
            let _slot=state.recording.lock().unwrap();
            panic!("dummy-only poison");
        }));
        assert!(state.recording.is_poisoned());state.reset();
        assert!(token.revoked());assert!(!state.native.idle());
        assert!(state.folder.lock().unwrap().is_none());
        state.native.worker_done(&token).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn exact_native_reservation_suppresses_publication_after_folder_replacement(){
        use std::sync::Arc;
        let root=tempfile::tempdir().unwrap();
        let first=root.path().join("first");let second=root.path().join("second");
        std::fs::create_dir(&first).unwrap();std::fs::create_dir(&second).unwrap();
        let a="a".repeat(32);let b="b".repeat(32);
        let old=Arc::new(native_recording_directory::NativeDirectoryLease::open(&first,0).unwrap());
        let new=Arc::new(native_recording_directory::NativeDirectoryLease::open(&second,0).unwrap());
        let state=CaptureState::default();
        state.install_folder(FolderGrant{id:a.clone(),path:first,page:0,native:Some(old.clone())}).unwrap();
        assert!(state.reserve_selected_native(1,&a,NativeTarget::DummyStateOnly).is_err());
        assert!(state.reserve_selected_native(0,&b,NativeTarget::DummyStateOnly).is_err());
        let reservation=state.reserve_selected_native(0,&a,NativeTarget::DummyStateOnly).unwrap();
        assert!(Arc::ptr_eq(&reservation.lease,&old));
        state.native.started(&reservation.token).unwrap();
        state.native.begin_stop(&reservation.token).unwrap();
        // User selects another directory, before private output publication.
        state.install_folder(FolderGrant{id:b.clone(),path:second,page:0,native:Some(new.clone())}).unwrap();
        assert!(reservation.token.revoked());
        assert!(old.with_live(0,|_|Ok(())).is_err());
        assert!(!state.native.idle());
        assert!(state.publish_native(&reservation,|_|->Result<(),String>{panic!("revoked folder rename")}).is_err());
        assert!(state.reserve_selected_native(0,&b,NativeTarget::DummyStateOnly).is_err());
        state.native.worker_done(&reservation.token).unwrap();
        let successor=state.reserve_selected_native(0,&b,NativeTarget::DummyStateOnly).unwrap();
        assert!(Arc::ptr_eq(&successor.lease,&new));
        state.native.started(&successor.token).unwrap();state.native.begin_stop(&successor.token).unwrap();
        // Even independent lease revocation must fail closed inside publish,
        // despite the lifecycle token still being current before the call.
        new.revoke();assert!(!successor.token.revoked());
        assert!(state.publish_native(&successor,|_|->Result<(),String>{panic!("invalid lease rename")}).is_err());
        assert!(successor.token.revoked());assert!(!state.native.idle());
        state.native.worker_done(&successor.token).unwrap();
        assert!(state.native.idle());
        state.reset();
    }
    #[cfg(windows)]
    #[test]
    fn target_attestation_accepts_only_nonzero_visible_own_live_root(){
        assert!(AttestedMainWindow::verify(10,2,10,77,77,true,true,false).is_some());
        for (h,t,r,p,o,l,v,m) in [
            (0,2,0,77,77,true,true,false),
            (10,0,10,77,77,true,true,false),
            (10,2,11,77,77,true,true,false),
            (10,2,10,78,77,true,true,false),
            (10,2,10,0,0,true,true,false),
            (10,2,10,77,77,false,true,false),
            (10,2,10,77,77,true,false,false),
            (10,2,10,77,77,true,true,true),
        ]{assert!(AttestedMainWindow::verify(h,t,r,p,o,l,v,m).is_none());}
    }

    #[cfg(windows)]
    #[test]
    fn worker_callbacks_bind_exact_reservation_and_stale_ack_cannot_release_new_session(){
        use std::sync::Arc;
        let root=tempfile::tempdir().unwrap();
        let state=CaptureState::default();
        let id="a".repeat(32);
        let installed=Arc::new(native_recording_directory::NativeDirectoryLease::open(root.path(),0).unwrap());
        state.install_folder(FolderGrant{id:id.clone(),path:root.path().to_owned(),page:0,native:Some(installed)}).unwrap();

        let first=state.reserve_selected_native(0,&id,NativeTarget::DummyStateOnly).unwrap();
        assert!(!first.revoked());first.started().unwrap();
        first.with_directory(|_|Ok(())).unwrap();
        first.begin_stop().unwrap();first.cancel().unwrap();
        assert!(first.revoked());assert!(first.with_directory(|_|->Result<(),String>{panic!("revoked directory access")}).is_err());
        assert!(first.publish(|_|->Result<(),String>{panic!("cancelled publish")}).is_err());
        assert!(!state.native.idle());
        first.worker_done().unwrap();

        let second=state.reserve_selected_native(0,&id,NativeTarget::DummyStateOnly).unwrap();
        assert_ne!(first.session_id(),second.session_id());
        assert!(first.worker_done().is_err());assert!(first.started().is_err());
        assert!(first.begin_stop().is_err());assert!(first.cancel().is_err());
        second.started().unwrap();second.begin_stop().unwrap();
        let unrelated=CaptureState::default();
        assert!(unrelated.publish_native(&second,|_|->Result<(),String>{panic!("wrong lifecycle gate")}).is_err());
        // This is only a dummy callback check, NOT a native file/worker test.
        assert_eq!(second.publish(|_|Ok(42)).unwrap(),42);
        assert!(second.cancel().is_err());
        assert!(!state.native.idle());second.worker_done().unwrap();
        assert!(state.native.idle());
        state.reset();
    }

}

#[cfg(all(test,windows,feature="native-window-recording-internal"))]
mod native_default_scope_tests{
    use super::*;
    use std::sync::Arc;
    #[test]
    fn trusted_default_scope_is_fresh_and_revoked_by_folder_change_or_reset(){
        let root=tempfile::tempdir().unwrap();
        let default_path=root.path().join("default");
        let selected_path=root.path().join("selected");
        std::fs::create_dir(&default_path).unwrap();
        std::fs::create_dir(&selected_path).unwrap();
        let state=CaptureState::default();
        let lease=Arc::new(native_recording_directory::NativeDirectoryLease::open(&default_path,0).unwrap());
        let first=state.reserve_default_selected_native(0,None,lease.clone(),NativeTarget::DummyStateOnly).unwrap();
        let first_id={
            let folder=state.folder.lock().unwrap();assert!(folder.is_none());
            let slot=state.native_default.lock().unwrap();
            let grant=slot.as_ref().unwrap();
            assert_eq!(grant.id.len(),32);assert!(grant.id.bytes().all(|b|b.is_ascii_hexdigit()));
            assert_eq!(grant.page,0);assert!(Arc::ptr_eq(&grant.lease,&lease));grant.id.clone()
        };
        first.started().unwrap();first.begin_stop().unwrap();
        let id="a".repeat(32);
        let selected=Arc::new(native_recording_directory::NativeDirectoryLease::open(&selected_path,0).unwrap());
        state.install_folder(FolderGrant{id:id.clone(),path:selected_path,page:0,native:Some(selected.clone())}).unwrap();
        assert!(first.revoked());assert!(lease.with_live(0,|_|Ok(())).is_err());
        assert!(!state.native.idle());
        assert!(first.publish(|_|->Result<(),String>{panic!("revoked default rename")}).is_err());
        assert!(state.native_default.lock().unwrap().is_none());
        assert!(state.reserve_selected_native(0,&id,NativeTarget::DummyStateOnly).is_err());
        first.worker_done().unwrap();
        let stale=Arc::new(native_recording_directory::NativeDirectoryLease::open(&default_path,0).unwrap());
        // The folder chooser completed after an older default menu request.
        assert!(state.reserve_default_selected_native(0,None,stale,NativeTarget::DummyStateOnly).is_err());
        let chosen=state.reserve_selected_native(0,&id,NativeTarget::DummyStateOnly).unwrap();
        assert!(Arc::ptr_eq(&chosen.lease,&selected));
        chosen.cancel().unwrap();chosen.worker_done().unwrap();
        let second_lease=Arc::new(native_recording_directory::NativeDirectoryLease::open(&default_path,0).unwrap());
        let second=state.reserve_default_selected_native(0,Some(&id),second_lease.clone(),NativeTarget::DummyStateOnly).unwrap();
        {
            let folder=state.folder.lock().unwrap();
            assert_eq!(folder.as_ref().unwrap().id,id);
            let slot=state.native_default.lock().unwrap();
            let grant=slot.as_ref().unwrap();
            assert_ne!(grant.id,first_id);assert_ne!(grant.id,id);
        }
        assert!(selected.with_live(0,|_|Ok(())).is_ok());
        second.started().unwrap();state.reset();
        assert!(second.revoked());assert!(!state.native.idle());
        assert!(second_lease.with_live(0,|_|Ok(())).is_err());
        assert!(selected.with_live(0,|_|Ok(())).is_err());
        assert!(state.folder.lock().unwrap().is_none());assert!(state.native_default.lock().unwrap().is_none());
        second.worker_done().unwrap();assert!(state.native.idle());
    }
}
