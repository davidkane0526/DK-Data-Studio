//! Disposable hosted prototype owner witness. This is deliberately NOT the
//! packaged Electron seal. The same exact proof executable is the known parent
//! image, with both inherited pipe peers and a pinned process handle/creation.
use std::{path::PathBuf,sync::{Arc,atomic::{AtomicBool,Ordering}},time::Duration};
use serde::{Deserialize,Serialize};
use windows_sys::Win32::{
    Foundation::{CloseHandle,FILETIME,HANDLE,HWND,INVALID_HANDLE_VALUE},
    Storage::FileSystem::{GetFileType,FILE_TYPE_PIPE},
    System::{
        Console::{GetStdHandle,STD_INPUT_HANDLE,STD_OUTPUT_HANDLE},
        Diagnostics::ToolHelp::{CreateToolhelp32Snapshot,Process32FirstW,Process32NextW,PROCESSENTRY32W,TH32CS_SNAPPROCESS},
        Pipes::{GetNamedPipeClientProcessId,GetNamedPipeServerProcessId,PeekNamedPipe},
        Threading::{GetCurrentProcessId,GetProcessTimes,OpenProcess,QueryFullProcessImageNameW,WaitForSingleObject,PROCESS_QUERY_LIMITED_INFORMATION},
    },
    UI::WindowsAndMessaging::{GetAncestor,GetForegroundWindow,GetWindowThreadProcessId,IsWindow,IsWindowVisible,GA_ROOT},
};
const SYNCHRONIZE_RIGHT:u32=0x00100000;
const WAIT_TIMEOUT_VALUE:u32=258;
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Witness{
    pub nonce:[u8;32],pub parent_pid:u32,pub parent_created:String,pub helper_pid:u32,
}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Echo{pub witness:Witness,pub window:u64}
pub(super) fn random()->Option<[u8;32]>{
    let mut nonce=[0;32];getrandom::fill(&mut nonce).ok()?;(nonce!=[0;32]).then_some(nonce)
}
fn creation(handle:HANDLE)->Option<u64>{
    let mut c:FILETIME=unsafe{std::mem::zeroed()};let mut e:FILETIME=unsafe{std::mem::zeroed()};let mut k:FILETIME=unsafe{std::mem::zeroed()};let mut u:FILETIME=unsafe{std::mem::zeroed()};
    if unsafe{GetProcessTimes(handle,&mut c,&mut e,&mut k,&mut u)}==0{return None}
    Some((u64::from(c.dwHighDateTime)<<32)|u64::from(c.dwLowDateTime))
}
pub(super) fn process_creation(pid:u32)->Option<String>{
    let handle=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,0,pid)};
    if handle.is_null(){return None}
    let answer=creation(handle).map(|created|format!("{created:016x}"));
    unsafe{CloseHandle(handle);}answer
}
fn parent_pid()->Option<u32>{
    let snapshot=unsafe{CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0)};
    if snapshot==INVALID_HANDLE_VALUE{return None}
    let mut entry:PROCESSENTRY32W=unsafe{std::mem::zeroed()};
    entry.dwSize=std::mem::size_of::<PROCESSENTRY32W>() as u32;
    let own=unsafe{GetCurrentProcessId()};let mut result=None;
    if unsafe{Process32FirstW(snapshot,&mut entry)}!=0{
        loop{
            if entry.th32ProcessID==own{result=(entry.th32ParentProcessID!=0).then_some(entry.th32ParentProcessID);break}
            if unsafe{Process32NextW(snapshot,&mut entry)}==0{break}
        }
    }
    unsafe{CloseHandle(snapshot);}result
}
fn image(handle:HANDLE)->Option<PathBuf>{
    use std::os::windows::ffi::OsStringExt;
    let mut buf=[0u16;32768];let mut n=buf.len() as u32;
    if unsafe{QueryFullProcessImageNameW(handle,0,buf.as_mut_ptr(),&mut n)}==0||n==0||n as usize>buf.len(){return None}
    let path=PathBuf::from(std::ffi::OsString::from_wide(&buf[..n as usize]));
    let meta=std::fs::symlink_metadata(&path).ok()?;
    if !meta.is_file()||meta.file_type().is_symlink(){return None}
    path.canonicalize().ok()
}
fn owned_pipe(handle:HANDLE,pid:u32)->bool{
    if handle.is_null()||handle==INVALID_HANDLE_VALUE||unsafe{GetFileType(handle)}!=FILE_TYPE_PIPE{return false}
    let mut server=0;let mut client=0;
    (unsafe{GetNamedPipeServerProcessId(handle,&mut server)}!=0&&server==pid)||
    (unsafe{GetNamedPipeClientProcessId(handle,&mut client)}!=0&&client==pid)
}
fn exact_pipes(pid:u32)->bool{
    let input=unsafe{GetStdHandle(STD_INPUT_HANDLE)};let output=unsafe{GetStdHandle(STD_OUTPUT_HANDLE)};
    input!=output&&owned_pipe(input,pid)&&owned_pipe(output,pid)
}
fn input_alive()->bool{
    let input=unsafe{GetStdHandle(STD_INPUT_HANDLE)};
    (unsafe{PeekNamedPipe(input,std::ptr::null_mut(),0,std::ptr::null_mut(),std::ptr::null_mut(),std::ptr::null_mut())})!=0
}
struct Live{handle:isize,pid:u32,retired:AtomicBool}
impl Drop for Live{fn drop(&mut self){unsafe{CloseHandle(self.handle as HANDLE);}}}
impl Live{
    fn current(&self)->bool{
        !self.retired.load(Ordering::Acquire)&&unsafe{WaitForSingleObject(self.handle as HANDLE,0)}==WAIT_TIMEOUT_VALUE
        &&exact_pipes(self.pid)
    }
}
pub(super) struct Owner{live:Arc<Live>,pub witness:Witness,window:Option<u64>}
impl Drop for Owner{fn drop(&mut self){self.live.retired.store(true,Ordering::Release);}}
impl Owner{
    pub(super) fn capture()->Option<Self>{
        let own=unsafe{GetCurrentProcessId()};
        let pid=parent_pid()?;
        if pid==own||!exact_pipes(pid){return None}
        let handle=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE_RIGHT,0,pid)};
        if handle.is_null(){return None}
        let live=Arc::new(Live{handle:handle as isize,pid,retired:AtomicBool::new(false)});
        // Proof only: exact same ordinary executable as our launched image.
        // A production owner must replace this with the separately signed sealed
        // product's exact app.exe + app.asar identity. Never enable by a flag.
        let own_image=std::env::current_exe().ok()?.canonicalize().ok()?;
        if image(handle)?!=own_image||parent_pid()!=Some(pid)||!live.current(){return None}
        let created=format!("{:016x}",creation(handle)?);
        let witness=Witness{nonce:random()?,parent_pid:pid,parent_created:created,helper_pid:own};
        Some(Self{live,witness,window:None})
    }
    pub(super) fn accept(&mut self,echo:Echo)->bool{
        if self.window.is_some()||echo.witness!=self.witness||!self.live.current()||
            !self.valid_window(echo.window,false){return false}
        self.window=Some(echo.window);
        let live=self.live.clone();
        let window=echo.window;
        std::thread::spawn(move||loop{
            if live.retired.load(Ordering::Acquire){break}
            if !live.current()||!input_alive()||!valid_window_for(live.pid,window,false){
                // Exit the exact helper itself. No other process or connection
                // is touched. A modal picker cannot survive a dead owner.
                std::process::exit(1);
            }
            std::thread::sleep(Duration::from_millis(150));
        });
        true
    }
    fn valid_window(&self,raw:u64,front:bool)->bool{valid_window_for(self.live.pid,raw,front)}
    pub(super) fn current(&self)->bool{self.live.current()&&self.window.is_some_and(|w|self.valid_window(w,false))}
    pub(super) fn picker_owner(&self)->Option<windows::Win32::Foundation::HWND>{
        let raw=self.window?;
        if !self.current()||!self.valid_window(raw,true){return None}
        Some(windows::Win32::Foundation::HWND(raw as usize as *mut _))
    }
}
fn valid_window_for(pid:u32,raw:u64,front:bool)->bool{
    let Ok(value)=usize::try_from(raw) else{return false};
    let hwnd=value as HWND;
    if hwnd.is_null()||unsafe{IsWindow(hwnd)}==0||unsafe{IsWindowVisible(hwnd)}==0||
        unsafe{GetAncestor(hwnd,GA_ROOT)}!=hwnd{return false}
    let mut actual=0u32;
    if unsafe{GetWindowThreadProcessId(hwnd,&mut actual)}==0||actual!=pid{return false}
    // Only the actual primary native owner can start the chooser.
    !front||unsafe{GetForegroundWindow()}==hwnd
}
