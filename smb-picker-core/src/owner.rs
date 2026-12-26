//! Exact packaged Electron owner for the independent SMB picker only.
//! Parent/package bytes are pinned by the fixed compiled seal; both inherited
//! pipe peers and the actual parent native window are required. No persistence,
//! network/account initialization, or general path authority.
use crate::package_owner::{PackageSeal,PackagedOwner,exact_pipes};
pub(super) use crate::package_owner::OwnerWitness as Witness;
use serde::{Deserialize,Serialize};
use std::{sync::{Arc,atomic::{AtomicBool,AtomicU64,Ordering}},time::{Duration,Instant}};
use windows_sys::Win32::{
    Foundation::HWND,
    System::{Console::{GetStdHandle,STD_INPUT_HANDLE},Pipes::PeekNamedPipe},
    UI::WindowsAndMessaging::{GetAncestor,GetForegroundWindow,GetWindowThreadProcessId,IsWindow,IsWindowVisible,GA_ROOT},
};
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Echo{pub witness:Witness,pub window:u64}
pub(super) fn random()->Option<[u8;32]>{
    let mut nonce=[0;32];getrandom::fill(&mut nonce).ok()?;(nonce!=[0;32]).then_some(nonce)
}
fn input_alive()->bool{
    let input=unsafe{GetStdHandle(STD_INPUT_HANDLE)};
    (unsafe{PeekNamedPipe(input,std::ptr::null_mut(),0,std::ptr::null_mut(),std::ptr::null_mut(),std::ptr::null_mut())})!=0
}
struct Binding{window:AtomicU64,retired:AtomicBool}
pub(super) struct Owner{package:PackagedOwner,pub witness:Witness,binding:Arc<Binding>}
impl Drop for Owner{
    fn drop(&mut self){self.binding.retired.store(true,Ordering::Release);}
}
impl Owner{
    pub(super) fn capture()->Option<Self>{
        let seal=PackageSeal::embedded()?;
        let package=PackagedOwner::capture(&seal)?;
        let witness=package.witness().clone();
        let binding=Arc::new(Binding{window:AtomicU64::new(0),retired:AtomicBool::new(false)});
        let watch=binding.clone();let life=package.life();let pid=witness.parent_pid;
        // A sealed parent's hung/closed handshake or native modal may not
        // leave a helper orphaned. The watchdog exits only this exact helper.
        std::thread::spawn(move||
            {
                let deadline=Instant::now()+Duration::from_secs(5);
                loop{
                    if watch.retired.load(Ordering::Acquire){break}
                    let window=watch.window.load(Ordering::Acquire);
                    if !life.current()||!exact_pipes(pid)||!input_alive()||
                        (window==0&&Instant::now()>=deadline)||
                        (window!=0&&!valid_window_for(pid,window,false)){
                        std::process::exit(1);
                    }
                    std::thread::sleep(Duration::from_millis(150));
                }
            });
        Some(Self{package,witness,binding})
    }
    pub(super) fn accept(&mut self,echo:Echo)->bool{
        if self.binding.window.load(Ordering::Acquire)!=0||!self.package.accept_echo(&echo.witness)||
            !exact_pipes(self.witness.parent_pid)||!valid_window_for(self.witness.parent_pid,echo.window,false){return false}
        self.binding.window.compare_exchange(0,echo.window,Ordering::AcqRel,Ordering::Acquire).is_ok()
    }
    pub(super) fn current(&self)->bool{
        let window=self.binding.window.load(Ordering::Acquire);
        self.package.current()&&exact_pipes(self.witness.parent_pid)&&valid_window_for(self.witness.parent_pid,window,false)
    }
    pub(super) fn picker_owner(&self)->Option<windows::Win32::Foundation::HWND>{
        let raw=self.binding.window.load(Ordering::Acquire);
        if !self.current()||!valid_window_for(self.witness.parent_pid,raw,true){return None}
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
#[cfg(feature="hosted-picker-fixture")]
pub(super) fn process_creation(pid:u32)->Option<String>{
    use windows_sys::Win32::{Foundation::{CloseHandle,FILETIME},
        System::Threading::{GetProcessTimes,OpenProcess,PROCESS_QUERY_LIMITED_INFORMATION}};
    let handle=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,0,pid)};
    if handle.is_null(){return None}
    let mut c:FILETIME=unsafe{std::mem::zeroed()};let mut e:FILETIME=unsafe{std::mem::zeroed()};
    let mut k:FILETIME=unsafe{std::mem::zeroed()};let mut u:FILETIME=unsafe{std::mem::zeroed()};
    let code=unsafe{GetProcessTimes(handle,&mut c,&mut e,&mut k,&mut u)};
    unsafe{CloseHandle(handle);}
    (code!=0).then(||format!("{:016x}",(u64::from(c.dwHighDateTime)<<32)|u64::from(c.dwLowDateTime)))
}
