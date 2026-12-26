//! A disposable native test owner for the independent helper. The only path
//! input reaches the helper through the real IFileOpenDialog UI. Parent fixture
//! env describes expected results only and is removed from the child.
use crate::{owner as own,wire::{self,Command,Outcome,Reply,Request,Selection}};
use serde_json::Value;
use std::{io::Write,process::{Child,ChildStdin,ChildStdout,Command as ProcessCommand,Stdio},sync::atomic::{AtomicU32,AtomicUsize,Ordering},time::{Duration,Instant}};
use windows_sys::Win32::{
    Foundation::{HWND,LPARAM,LRESULT,WPARAM},
    System::LibraryLoader::GetModuleHandleW,
    UI::WindowsAndMessaging::{
        CreateWindowExW,DefWindowProcW,DestroyWindow,DispatchMessageW,GetMessageW,PostMessageW,PostQuitMessage,
        RegisterClassW,SetForegroundWindow,ShowWindow,TranslateMessage,BN_CLICKED,CW_USEDEFAULT,
        MSG,SW_SHOW,WM_CLOSE,WM_COMMAND,WM_DESTROY,WNDCLASSW,WS_CHILD,WS_OVERLAPPEDWINDOW,WS_VISIBLE,
    },
};
type Result<T>=std::result::Result<T,String>;
static CLICKS:AtomicU32=AtomicU32::new(0);
static BUTTON:AtomicUsize=AtomicUsize::new(0);
const BUTTON_ID:u16=19;
fn wide(text:&str)->Vec<u16>{text.encode_utf16().chain(Some(0)).collect()}
unsafe extern "system" fn wndproc(hwnd:HWND,msg:u32,w:WPARAM,l:LPARAM)->LRESULT{
    match msg{
        WM_COMMAND if (w&0xffff) as u16==BUTTON_ID&&((w>>16)&0xffff) as u32==BN_CLICKED
            &&l as usize==BUTTON.load(Ordering::Acquire)=>{
            CLICKS.fetch_add(1,Ordering::AcqRel);0
        }
        WM_CLOSE=>{DestroyWindow(hwnd);0}
        WM_DESTROY=>{PostQuitMessage(0);0}
        _=>DefWindowProcW(hwnd,msg,w,l),
    }
}
struct Session{child:Child,input:Option<ChildStdin>,output:ChildStdout,nonce:[u8;32],seq:u64}
impl Drop for Session{
    fn drop(&mut self){
        self.input.take();
        if matches!(self.child.try_wait(),Ok(None)){
            let _=self.child.kill();let _=self.child.wait();
        }
    }
}
impl Session{
    fn start(hwnd:usize)->Result<Self>{
        let parent=std::env::current_exe().map_err(|_|"Missing exact packaged fixture parent.")?;
        let exe=parent.parent().ok_or("Missing packaged fixture parent directory.")?.join("resources").join("dkds-native").join("dkds-smb-picker-host.exe");
        let mut child=ProcessCommand::new(exe).arg("--dkds-smb-picker-owner-v1")
            .env_remove("DKDS_SMB_PROOF_UNC").env_remove("DKDS_SMB_PROOF_DRIVE").env_remove("DKDS_SMB_PROOF_LOCAL")
            .env_remove("DKDS_SMB_FIXTURE_PARENT").env_remove("DKDS_SMB_FIXTURE_PARENT_SHA")
            .env_remove("DKDS_ELECTRON_PRODUCT_FAMILY").env_remove("DKDS_ELECTRON_PACKAGE_VERSION")
            .env_remove("DKDS_ELECTRON_PARENT_SHA256").env_remove("DKDS_ELECTRON_ASAR_SHA256")
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn()
            .map_err(|_|"Cannot launch exact proof helper.")?;
        let input=child.stdin.take().ok_or("Missing helper stdin.")?;
        let output=child.stdout.take().ok_or("Missing helper stdout.")?;
        let mut session=Self{child,input:Some(input),output,nonce:[0;32],seq:0};
        let witness=wire::read_witness(&mut session.output).ok_or("Missing exact helper witness.")?;
        let pid=std::process::id();
        if witness.parent_pid!=pid||witness.helper_pid!=session.child.id()||witness.nonce==[0;32]||
            Some(witness.parent_created.clone())!=own::process_creation(pid){return Err("Incorrect exact helper witness.".into())}
        session.nonce=witness.nonce;
        wire::echo(session.input.as_mut().unwrap(),&own::Echo{witness,window:hwnd as u64})
            .ok_or("Unable to echo exact helper witness.")?;
        Ok(session)
    }
    fn send(&mut self,command:Command)->Result<Outcome>{
        self.seq=self.seq.checked_add(1).ok_or("Sequence exhausted.")?;
        let request=Request{nonce:self.nonce,seq:self.seq,command};
        wire::write_frame(self.input.as_mut().ok_or("No owner pipe.")?,&request,wire::COMMAND_CAP)
            .ok_or("Could not write exact owner command.")?;
        let reply=wire::read_frame::<Reply>(&mut self.output,wire::REPLY_CAP).ok_or("Missing exact helper reply.")?;
        if reply.nonce!=self.nonce||reply.seq!=self.seq{return Err("Incorrect exact helper reply witness.".into())}
        Ok(reply.result)
    }
    fn ok(&mut self,command:Command)->Result<Value>{
        match self.send(command)?{Outcome::Ok{value}=>Ok(value),Outcome::Error{message}=>Err(format!("Native helper denied: {message}"))}
    }
    fn deny(&mut self,command:Command)->Result<()>{
        match self.send(command)?{Outcome::Error{..}=>Ok(()),Outcome::Ok{..}=>Err("An invalid scoped action was accepted.".into())}
    }
    fn exit_code(&mut self)->Result<i32>{
        let deadline=Instant::now()+Duration::from_secs(5);
        loop{
            if let Some(code)=self.child.try_wait().map_err(|_|"Helper exit query failed.")?{
                return code.code().ok_or_else(||"Helper exit lacked code.".into())
            }
            if Instant::now()>=deadline{return Err("Exact helper failed to terminate.".into())}
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}
fn expect_selection(value:Value,share:&str)->Result<Selection>{
    let row:Selection=serde_json::from_value(value).map_err(|_|"Missing actual native selection.")?;
    if row.scope==[0;32]||row.identity.server!="127.0.0.1"||row.identity.share!=share||
        row.identity.folder!="OrdinalSample"{return Err("Native selection did not identify the exact fixture root.".into())}
    Ok(row)
}
fn assert_scope(session:&mut Session,scope:[u8;32])->Result<()>{
    let list=session.ok(Command::List{scope,relative:String::new()})?;
    let rows=list.as_array().ok_or("Invalid list reply.")?;
    if rows.len()!=1||rows[0]["name"]!="sample.csv"||rows[0]["path"]!="sample.csv"||
        rows[0]["directory"]!=false{return Err("Selected root list did not match precisely.".into())}
    let files=session.ok(Command::Read{scope,paths:vec!["sample.csv".into()]})?;
    let rows=files.as_array().ok_or("Invalid read reply.")?;
    if rows.len()!=1||rows[0]["name"]!="sample.csv"||rows[0]["base64"]!="eCx5CjEsMgo="{return Err("Selected root file bytes differ.".into())}
    for path in ["../outside.csv","/outside.csv","C:/outside.csv",r"\\127.0.0.1\outside.csv","sample.csv:ads.csv","secret.exe","./sample.csv"]{
        session.deny(Command::Read{scope,paths:vec![path.into()]})?;
    }
    session.deny(Command::List{scope,relative:"..".into()})?;
    session.deny(Command::Read{scope:[42;32],paths:vec!["sample.csv".into()]})?;
    session.deny(Command::Read{scope,paths:vec!["sample.csv".into();33]})?;
    Ok(())
}
fn click(stage:&str,expected:u32,hwnd:usize,helper:u32)->Result<()>{
    println!("PICK_READY {stage} owner={} child={helper} hwnd={hwnd}",std::process::id());
    let _=std::io::stdout().flush();
    let deadline=Instant::now()+Duration::from_secs(90);
    loop {
        let count=CLICKS.load(Ordering::Acquire);
        if count==expected{return Ok(())}
        if count>expected||Instant::now()>=deadline{return Err("Native fixture click was missing or duplicated.".into())}
        std::thread::sleep(Duration::from_millis(30));
    }
}
fn run(hwnd:usize)->Result<()>{
    let unc=std::env::var("DKDS_SMB_PROOF_UNC").map_err(|_|"Missing exact disposable share.")?;
    let share=unc.strip_prefix(r"\\127.0.0.1\").filter(|s|s.starts_with("dkds-smb-proof-")&&s.len()==47&&s[15..].bytes().all(|b|b.is_ascii_hexdigit())).ok_or("Invalid disposable loopback share.")?;
    let mut owner=Session::start(hwnd)?;
    owner.deny(Command::List{scope:[1;32],relative:String::new()})?;
    click("mapped",1,hwnd,owner.child.id())?;
    let selected=expect_selection(owner.ok(Command::Pick{})?,share)?;
    assert_scope(&mut owner,selected.scope)?;
    println!("PICK_PASS mapped: actual-result={} SMB/LanMan selected root, bounded relative list/read, outside denied",selected.picked_kind.label());
    click("unc",2,hwnd,owner.child.id())?;
    let next=expect_selection(owner.ok(Command::Pick{})?,share)?;
    if next.scope==selected.scope{return Err("New picker reused scope.".into())}
    owner.deny(Command::List{scope:selected.scope,relative:String::new()})?;
    assert_scope(&mut owner,next.scope)?;
    println!("PICK_PASS unc: actual-result={} exact selected root, old token revoked",next.picked_kind.label());
    click("cancel",3,hwnd,owner.child.id())?;
    if !owner.ok(Command::Pick{})?.is_null(){return Err("Native cancel issued a grant.".into())}
    assert_scope(&mut owner,next.scope)?;
    println!("PICK_PASS cancel: no new root, prior scope unchanged");
    click("local",4,hwnd,owner.child.id())?;
    owner.deny(Command::Pick{})?;
    assert_scope(&mut owner,next.scope)?;
    println!("PICK_PASS local: actual local folder denied, old scope unchanged");
    owner.ok(Command::Revoke{scope:next.scope})?;
    owner.deny(Command::List{scope:next.scope,relative:String::new()})?;
    owner.ok(Command::Close{})?;
    if owner.exit_code()?!=0{return Err("Normal helper close failed.".into())}
    let mut replay=Session::start(hwnd)?;
    replay.deny(Command::List{scope:[1;32],relative:String::new()})?;
    wire::write_frame(replay.input.as_mut().unwrap(),&Request{nonce:replay.nonce,seq:replay.seq,
        command:Command::Pick{}},wire::COMMAND_CAP).ok_or("Cannot submit replay negative.")?;
    if replay.exit_code()?!=1{return Err("Replay did not retire the exact helper.".into())}
    let mut eof=Session::start(hwnd)?;
    eof.input.take();
    if eof.exit_code()?!=1{return Err("Owner pipe closure did not retire helper.".into())}
    println!("PICK_PASS lifecycle: one grant, revoke, old/foreign/replay/EOF denied, close=0");
    Ok(())
}
pub(super) fn parent()->bool{
    let class=wide("DKDSScopedSmbProofOwner");let title=wide("DKDS scoped SMB picker proof owner");
    let button=wide("Open native SMB folder picker");let btnclass=wide("BUTTON");
    let module=unsafe{GetModuleHandleW(std::ptr::null())};
    if module.is_null(){return false}
    let mut wc:WNDCLASSW=unsafe{std::mem::zeroed()};wc.lpfnWndProc=Some(wndproc);wc.hInstance=module;wc.lpszClassName=class.as_ptr();
    if unsafe{RegisterClassW(&wc)}==0{return false}
    let hwnd=unsafe{CreateWindowExW(0,class.as_ptr(),title.as_ptr(),WS_OVERLAPPEDWINDOW|WS_VISIBLE,
        CW_USEDEFAULT,CW_USEDEFAULT,540,220,std::ptr::null_mut(),std::ptr::null_mut(),module,std::ptr::null())};
    if hwnd.is_null(){return false}
    let control=unsafe{CreateWindowExW(0,btnclass.as_ptr(),button.as_ptr(),WS_CHILD|WS_VISIBLE,
        24,38,450,62,hwnd,BUTTON_ID as usize as *mut _,module,std::ptr::null())};
    if control.is_null(){unsafe{DestroyWindow(hwnd);}return false}
    BUTTON.store(control as usize,Ordering::Release);
    unsafe{ShowWindow(hwnd,SW_SHOW);SetForegroundWindow(hwnd);}
    println!("PICK_OWNER pid={} hwnd={} button={}",std::process::id(),hwnd as usize,control as usize);
    let _=std::io::stdout().flush();
    let raw=hwnd as usize;
    let worker=std::thread::spawn(move||{
        let result=run(raw);
        match &result{
            Ok(())=>println!("PICK_PROOF_COMPLETE"),
            Err(message)=>eprintln!("PICK_PROOF_FAILED {message}"),
        }
        let _=std::io::stdout().flush();
        unsafe{PostMessageW(raw as HWND,WM_CLOSE,0,0);}
        result.is_ok()
    });
    let mut msg:MSG=unsafe{std::mem::zeroed()};
    while unsafe{GetMessageW(&mut msg,std::ptr::null_mut(),0,0)}>0{
        unsafe{TranslateMessage(&msg);DispatchMessageW(&msg);}
    }
    worker.join().unwrap_or(false)
}
