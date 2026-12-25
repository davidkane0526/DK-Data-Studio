//! Hosted-only actual Electron owner process proof. Never a signed/product feature.
//! No arbitrary arguments, named endpoint from caller, shell or real data.
use super::{ParentLease,ParentScope,read_frame,write_frame};
use super::super::{actor::BoundProject,ProjectPeer,wire::{NetworkScope,ReadLease}};
#[cfg(test)]
use super::super::wire::read_one;
use super::super::super::super::{Book,Card,DeviceKey,Identity};
use ring::{rand::SystemRandom,signature::Ed25519KeyPair};
use serde::{Deserialize,Serialize};
use sha2::{Digest,Sha256};
use std::{ffi::OsStr,fs,net::{Ipv4Addr,SocketAddr,SocketAddrV4},path::{Path,PathBuf},sync::Arc,time::Duration};
use tokio::time::{timeout,Instant};
use windows_sys::Win32::{
    Foundation::{CloseHandle,FILETIME,HANDLE,INVALID_HANDLE_VALUE},
    Storage::FileSystem::{GetFileType,FILE_TYPE_PIPE},
    System::{
        Console::{GetStdHandle,STD_INPUT_HANDLE,STD_OUTPUT_HANDLE},
        Diagnostics::ToolHelp::{CreateToolhelp32Snapshot,Process32FirstW,Process32NextW,PROCESSENTRY32W,TH32CS_SNAPPROCESS},
        Pipes::{GetNamedPipeClientProcessId,GetNamedPipeServerProcessId},
        Threading::{GetCurrentProcessId,GetProcessTimes,OpenProcess,QueryFullProcessImageNameW,WaitForSingleObject,PROCESS_QUERY_LIMITED_INFORMATION},
    },
};
const PREFIX:&str="dkds-electron-owner-proof-";
const ARG:&str="--paired-electron-owner-proof";
const HANDSHAKE_CAP:usize=2048;
const SYNCHRONIZE_RIGHT:u32=0x00100000;
const WAIT_TIMEOUT_VALUE:u32=258;

// This fixture-only exact scope does not enable the Tauri product's
// test/top-ci scope in a release library. The generic actor and wire still
// require owner authority and only admit the fixed IPv4 loopback peer.
#[derive(Clone,Copy)]
struct HostedLoopback;
impl NetworkScope for HostedLoopback{
    fn ip(&self)->Ipv4Addr{Ipv4Addr::LOCALHOST}
    fn current(&self)->bool{true}
    fn admits(&self,local:SocketAddrV4,peer:SocketAddr)->bool{
        local.ip()==&Ipv4Addr::LOCALHOST&&local.port()!=0&&matches!(peer,SocketAddr::V4(v) if v.ip()==&Ipv4Addr::LOCALHOST&&v.port()!=0)
    }
    fn allows_port(&self,_port:u16)->bool{true}
}

fn exact_root()->Result<PathBuf,&'static str>{
    if std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted"){return Err("hosted")}
    let temp=fs::canonicalize(std::env::var_os("RUNNER_TEMP").ok_or("root")?).map_err(|_|"root")?;
    let root=fs::canonicalize(std::env::var_os("DKDS_ELECTRON_OWNER_PROOF_ROOT").ok_or("root")?).map_err(|_|"root")?;
    let name=root.file_name().and_then(OsStr::to_str).ok_or("root")?;
    if root.parent()!=Some(temp.as_path())||!name.starts_with(PREFIX)||name.len()!=PREFIX.len()+32||
        !name[PREFIX.len()..].bytes().all(|x|x.is_ascii_hexdigit()){return Err("root")}
    Ok(root)
}
fn exact_helper(root:&Path,path:&Path)->bool{
    fs::canonicalize(root.join("target/release/dkds-paired-project-electron-proof.exe")).ok().as_deref()==Some(path)
}
fn digest_file(path:&Path)->Option<String>{
    use std::io::Read;
    let mut file=fs::File::open(path).ok()?;
    let size=file.metadata().ok()?.len();
    if size==0||size>512*1024*1024{return None}
    let mut digest=Sha256::new();let mut total=0u64;let mut bytes=[0u8;64*1024];
    loop{let n=file.read(&mut bytes).ok()?;if n==0{break}total+=n as u64;if total>size{return None}digest.update(&bytes[..n]);}
    if total!=size{return None}
    Some(digest.finalize().iter().map(|v|format!("{v:02x}")).collect())
}
fn electron_path(root:&Path)->Option<PathBuf>{
    let expected=fs::canonicalize(root.join("electron/node_modules/electron/dist/electron.exe")).ok()?;
    let stage=fs::canonicalize(root.join("electron/node_modules/electron/dist")).ok()?;
    if expected.parent()!=Some(stage.as_path())||expected.file_name()!=Some(OsStr::new("electron.exe")){return None}
    let pin=std::env::var("DKDS_ELECTRON_OWNER_RUNTIME_SHA256").ok()?;
    if pin.len()!=64||!pin.bytes().all(|v|v.is_ascii_hexdigit())||pin.to_ascii_lowercase()!=digest_file(&expected)?{return None}
    Some(expected)
}
fn exact_parent(root:&Path,path:&Path)->bool{electron_path(root).as_deref()==Some(path)}
fn creation_text(value:u64)->String{format!("{value:016x}")}
fn creation(handle:HANDLE)->Option<u64>{
    let mut created:FILETIME=unsafe{std::mem::zeroed()};
    let mut exit:FILETIME=unsafe{std::mem::zeroed()};let mut kernel:FILETIME=unsafe{std::mem::zeroed()};let mut user:FILETIME=unsafe{std::mem::zeroed()};
    if unsafe{GetProcessTimes(handle,&mut created,&mut exit,&mut kernel,&mut user)}==0{return None}
    Some((u64::from(created.dwHighDateTime)<<32)|u64::from(created.dwLowDateTime))
}
fn parent_pid()->Option<u32>{parent_pid_of(unsafe{GetCurrentProcessId()})}
fn parent_pid_of(own:u32)->Option<u32>{
    let snapshot=unsafe{CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0)};
    if snapshot==INVALID_HANDLE_VALUE{return None}
    let mut entry:PROCESSENTRY32W=unsafe{std::mem::zeroed()};
    entry.dwSize=std::mem::size_of::<PROCESSENTRY32W>() as u32;
    let mut result=None;
    if unsafe{Process32FirstW(snapshot,&mut entry)}!=0{
        loop{
            if entry.th32ProcessID==own{result=(entry.th32ParentProcessID!=0).then_some(entry.th32ParentProcessID);break}
            if unsafe{Process32NextW(snapshot,&mut entry)}==0{break}
        }
    }
    unsafe{CloseHandle(snapshot);}result
}
fn image(handle:HANDLE)->Option<PathBuf>{
    let mut buf=[0u16;32768];let mut n=buf.len() as u32;
    if unsafe{QueryFullProcessImageNameW(handle,0,buf.as_mut_ptr(),&mut n)}==0||n==0||n as usize>buf.len(){return None}
    use std::os::windows::ffi::OsStringExt;
    fs::canonicalize(std::ffi::OsString::from_wide(&buf[..n as usize])).ok()
}
struct ParentProcess {handle:isize,pid:u32,created:u64}
impl ParentProcess {
    fn capture(root:&Path)->Result<Self,&'static str>{
        let pid=parent_pid().ok_or("parent-pid")?;
        let handle=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE_RIGHT,0,pid)};
        if handle.is_null(){return Err("parent-handle")}
        let result=(||{
            let created=creation(handle).ok_or("parent-created")?;
            let path=image(handle).ok_or("parent-image")?;
            let exact=exact_parent(root,&path);
            if !exact{return Err("parent-image")}
            if unsafe{WaitForSingleObject(handle,0)}!=WAIT_TIMEOUT_VALUE{return Err("parent-exited")}
            Ok(created)
        })();
        match result{Ok(created)=>Ok(Self{handle:handle as isize,pid,created}),Err(e)=>{unsafe{CloseHandle(handle);}Err(e)}}
    }
    fn current(&self)->bool{(unsafe{WaitForSingleObject(self.handle as HANDLE,0)})==WAIT_TIMEOUT_VALUE}
}
impl Drop for ParentProcess{fn drop(&mut self){unsafe{CloseHandle(self.handle as HANDLE);}}}
fn pipe_from_parent(handle:HANDLE,pid:u32)->bool{
    if handle.is_null()||handle==INVALID_HANDLE_VALUE||(unsafe{GetFileType(handle)})!=FILE_TYPE_PIPE{return false}
    let mut server=0u32;let mut client=0u32;
    // Each inherited pipe end must carry an OS-verified peer/creator PID;
    // no claimed PID or merely pipe type is sufficient.
    let s=unsafe{GetNamedPipeServerProcessId(handle,&mut server)}!=0;
    let c=unsafe{GetNamedPipeClientProcessId(handle,&mut client)}!=0;
    (s&&server==pid)||(c&&client==pid)
}
fn exact_pipes(pid:u32)->bool{
    let input=unsafe{GetStdHandle(STD_INPUT_HANDLE)};let output=unsafe{GetStdHandle(STD_OUTPUT_HANDLE)};
    input!=output&&pipe_from_parent(input,pid)&&pipe_from_parent(output,pid)
}
fn key()->Option<Arc<DeviceKey>>{
    let raw=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).ok()?;
    DeviceKey::from_pkcs8(raw.as_ref()).ok().map(Arc::new)
}
fn identity(public:[u8;32])->Identity{
    let digest:[u8;32]=Sha256::digest(public).into();
    let hex:String=digest.iter().map(|b|format!("{b:02x}")).collect();
    Identity{stable_peer:format!("dkds-{hex}"),user:1}
}
fn card(key:&DeviceKey)->Option<Card>{Card::own(identity(key.public_key()),key).ok()}
fn paired_peer(local:Arc<DeviceKey>,remote:Card)->Option<ProjectPeer>{
    let remote_identity=identity(remote.public_key);
    if remote.stable_peer!=remote_identity.stable_peer||remote.user!=remote_identity.user{return None}
    let fingerprint=remote.fingerprint().ok()?;
    let empty=Book::empty(local.public_key()).ok()?;
    // Test-only synthetic cards in this exact disposable proof; no product
    // approval model or real stored trust is contacted or changed.
    let book=empty.approve(empty.plan(remote).ok()??,true).ok()??;
    ProjectPeer::checked(&book,local,remote_identity,book.revision,fingerprint).ok()
}
fn scope()->ParentScope{ParentScope::checked("fixture-live-project".into(),"fixture-owner".into(),1).expect("synthetic scope")}
#[derive(Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Bootstrap {nonce:[u8;32],parent_pid:u32,parent_created:String,scope:ParentScope,remote_card:String}
#[derive(Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Hello {nonce:[u8;32],parent_pid:u32,parent_created:String,child_pid:u32,card:String,address:String}
async fn child(root:PathBuf)->Result<(),&'static str>{
    let exe=fs::canonicalize(std::env::current_exe().map_err(|_|"helper-image")?).map_err(|_|"helper-image")?;
    if !exact_helper(&root,&exe){return Err("helper-image")}
    let parent=Arc::new(ParentProcess::capture(&root)?);
    if !exact_pipes(parent.pid){return Err("parent-pipes")}
    let mut reader=tokio::io::stdin();let mut writer=tokio::io::stdout();
    let input:Bootstrap=timeout(Duration::from_secs(5),read_frame(&mut reader,HANDSHAKE_CAP)).await.map_err(|_|"bootstrap-timeout")?.ok_or("bootstrap-frame")?;
    if input.nonce==[0;32]||input.parent_pid!=parent.pid||input.parent_created!=creation_text(parent.created)||input.scope!=scope()||!parent.current(){return Err("bootstrap-owner")}
    let local=key().ok_or("key")?;
    let own=card(&local).ok_or("card")?;
    let remote=Card::parse(input.remote_card.as_bytes()).map_err(|_|"remote-card")?;
    let peer=Arc::new(paired_peer(local,remote).ok_or("peer")?);
    let live_parent=parent.clone();
    let bound=BoundProject::reserve(HostedLoopback,0,peer,Arc::new(move||live_parent.current())).map_err(|_|"reserve")?;
    let hello=Hello{nonce:input.nonce,parent_pid:parent.pid,parent_created:creation_text(parent.created),
        child_pid:unsafe{GetCurrentProcessId()},card:serde_json::to_string(&own).map_err(|_|"card")?,address:bound.addr.to_string()};
    timeout(Duration::from_secs(5),write_frame(&mut writer,&hello,HANDSHAKE_CAP)).await.map_err(|_|"hello")?.ok_or("hello")?;
    let expiry=Instant::now()+Duration::from_secs(90);
    let lease=ParentLease::open(reader,writer,input.scope,expiry).ok_or("lease")?;
    if !lease.confirmed(Instant::now()+Duration::from_secs(5)).await||!parent.current(){return Err("attest")}
    let endpoint=bound.activate(lease,expiry,parent).map_err(|_|"activate")?;
    timeout(Duration::from_secs(95),async{
        while endpoint.running(){tokio::time::sleep(Duration::from_millis(25)).await;}
    }).await.map_err(|_|"endpoint-timeout")?;
    endpoint.stop().await;
    Ok(())
}
pub(crate) fn entry()->bool{
    let run=(||{
        let args:Vec<_>=std::env::args_os().skip(1).collect();
        if !matches!(args.as_slice(),[arg] if arg.as_os_str()==OsStr::new(ARG)){return Err("args")}
        let root=exact_root()?;
        let runtime=tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|_|"runtime")?;
        runtime.block_on(child(root))
    })();
    if let Err(code)=run{eprintln!("DKDS_ELECTRON_OWNER_HELPER_PROOF_DENY={code}");false}else{true}
}


#[cfg(test)]
mod electron_owner_process_tests{
    use super::*;
    use std::{io::{Read,Write},process::{Child,Command,Stdio,ExitStatus},thread};
    use tokio::{net::TcpStream,sync::oneshot};
    use serde_json::Value;
    use windows_sys::Win32::{
        Foundation::{HWND,RECT},
        System::Threading::{TerminateProcess,PROCESS_TERMINATE},
        UI::{
            WindowsAndMessaging::{GetWindowThreadProcessId,GetWindowRect,GetForegroundWindow,SetForegroundWindow,SetCursorPos},
            Input::KeyboardAndMouse::{mouse_event,MOUSEEVENTF_LEFTDOWN,MOUSEEVENTF_LEFTUP},
        }
    };
    const Q_INDEX:&[u8]=b"/api/desktop-project/index?offset=0";
    const Q_WORKFLOWS:&[u8]=b"/api/desktop-project/workflows?offset=0";
    struct OwnedChild(Child);
    impl Drop for OwnedChild{
        fn drop(&mut self){if self.0.try_wait().ok().flatten().is_none(){let _=self.0.kill();let _=self.0.wait();}}
    }
    async fn wait_exit(child:&mut OwnedChild,limit:Duration)->ExitStatus{
        timeout(limit,async{loop{
            if let Some(status)=child.0.try_wait().unwrap(){break status}
            tokio::time::sleep(Duration::from_millis(25)).await;
        }}).await.unwrap()
    }
    fn write_blocking<W:Write,T:Serialize>(writer:&mut W,value:&T,cap:usize)->Option<()>{
        let bytes=serde_json::to_vec(value).ok()?;
        if bytes.is_empty()||bytes.len()>cap{return None}
        writer.write_all(&(bytes.len() as u32).to_be_bytes()).ok()?;
        writer.write_all(&bytes).ok()?;writer.flush().ok()
    }
    fn read_blocking<R:Read,T:for<'de> Deserialize<'de>>(reader:&mut R,cap:usize)->Option<T>{
        let mut header=[0;4];
        if let Err(e)=reader.read_exact(&mut header){eprintln!("DKDS_ELECTRON_CONTROL_FRAME_DENY=header-read:{:?}",e.kind());return None}
        let size=u32::from_be_bytes(header) as usize;
        if size==0||size>cap{eprintln!("DKDS_ELECTRON_CONTROL_FRAME_DENY=length");return None}
        let mut bytes=vec![0;size];
        if let Err(e)=reader.read_exact(&mut bytes){eprintln!("DKDS_ELECTRON_CONTROL_FRAME_DENY=body-read:{:?}",e.kind());return None}
        match serde_json::from_slice(&bytes){Ok(value)=>Some(value),Err(_)=>{eprintln!("DKDS_ELECTRON_CONTROL_FRAME_DENY=json-shape");None}}
    }
    fn ordinary_script_arg(canonical:&Path)->Option<PathBuf>{
        let raw=canonical.to_str()?;
        let ordinary=raw.strip_prefix(r"\\?\").unwrap_or(raw);
        let chars=ordinary.as_bytes();
        if chars.len()<3||!chars[0].is_ascii_alphabetic()||chars[1]!=b':'||chars[2]!=b'\\'{return None}
        let candidate=PathBuf::from(ordinary);
        (fs::canonicalize(&candidate).ok().as_deref()==Some(canonical)).then_some(candidate)
    }
    fn observed_creation(pid:u32,expected:&Path)->u64{
        let handle=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE_RIGHT,0,pid)};
        assert!(!handle.is_null());
        let result=(||{
            assert_eq!(image(handle).as_deref(),Some(expected));
            assert_eq!(unsafe{WaitForSingleObject(handle,0)},WAIT_TIMEOUT_VALUE);
            creation(handle).unwrap()
        })();
        unsafe{CloseHandle(handle);}result
    }
    fn node_path()->Option<PathBuf>{
        let cache=fs::canonicalize(PathBuf::from(std::env::var_os("RUNNER_TOOL_CACHE")?).join("node")).ok()?;
        let node=fs::canonicalize(std::env::var_os("DKDS_ELECTRON_OWNER_NODE_EXE")?).ok()?;
        let rel=node.strip_prefix(cache).ok()?;let parts:Vec<_>=rel.components().collect();
        if parts.len()!=3{return None}
        let version=parts[0].as_os_str().to_str()?;
        let numbers:Vec<_>=version.split('.').collect();
        if numbers.len()!=3||numbers.iter().any(|n|n.is_empty()||!n.bytes().all(|b|b.is_ascii_digit()))||
           parts[1].as_os_str()!=OsStr::new("x64")||!parts[2].as_os_str().to_str()?.eq_ignore_ascii_case("node.exe"){return None}
        Some(node)
    }
    struct ObservedElectron{handle:HANDLE,created:u64}
    impl ObservedElectron{
        fn capture(pid:u32,expected:&Path,controller:u32)->Self{
            assert_ne!(pid,controller);assert_eq!(parent_pid_of(pid),Some(controller));
            let handle=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE_RIGHT|PROCESS_TERMINATE,0,pid)};
            assert!(!handle.is_null());
            let result=(||{
                if parent_pid_of(pid)!=Some(controller)||image(handle).as_deref()!=Some(expected)||
                   unsafe{WaitForSingleObject(handle,0)}!=WAIT_TIMEOUT_VALUE{return None}
                creation(handle)
            })();
            if let Some(created)=result{Self{handle,created}}
            else{unsafe{CloseHandle(handle);}panic!("Exact spawned Electron process identity denied")}
        }
        fn current(&self)->bool{(unsafe{WaitForSingleObject(self.handle,0)})==WAIT_TIMEOUT_VALUE}
    }
    impl Drop for ObservedElectron{
        fn drop(&mut self){
            // Only the exact disposable spawned Electron handle verified
            // against the controller PID and staged runtime can be stopped.
            if self.current(){unsafe{TerminateProcess(self.handle,1);WaitForSingleObject(self.handle,5000);}}
            unsafe{CloseHandle(self.handle);}
        }
    }
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Started{kind:String,electron_pid:u32}
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Target{kind:String,hwnd:String,x:i32,y:i32}
    fn click(target:Target,expected:&str,pid:u32){
        assert_eq!(target.kind,expected);
        assert_eq!(target.hwnd.len(),16);
        let hwnd=usize::from_str_radix(&target.hwnd,16).unwrap() as HWND;
        assert!(!hwnd.is_null());
        let mut owner=0;let mut rect:RECT=unsafe{std::mem::zeroed()};
        assert_ne!(unsafe{GetWindowThreadProcessId(hwnd,&mut owner)},0);
        assert_eq!(owner,pid);
        assert_ne!(unsafe{GetWindowRect(hwnd,&mut rect)},0);
        assert!(target.x>rect.left&&target.x<rect.right&&target.y>rect.top&&target.y<rect.bottom);
        for _ in 0..20{
            if unsafe{GetForegroundWindow()}==hwnd{break}
            unsafe{SetForegroundWindow(hwnd);}
            thread::sleep(Duration::from_millis(100));
        }
        assert_eq!(unsafe{GetForegroundWindow()},hwnd,"Exact owned Electron window must be foreground for physical input");
        assert_ne!(unsafe{SetCursorPos(target.x,target.y)},0);
        unsafe{mouse_event(MOUSEEVENTF_LEFTDOWN,0,0,0,0);mouse_event(MOUSEEVENTF_LEFTUP,0,0,0,0);}
    }
    #[derive(Serialize)]
    struct Launch{bootstrap:Bootstrap,helper_sha256:String}
    fn row_query(index:&Value,id:&str)->Vec<u8>{
        let rows=index["tables"].as_array().unwrap();
        let table=rows.iter().find(|row|row["id"]==id).unwrap();
        assert_eq!(table["classification"],"dkts-committed");
        assert_eq!(table["columns"].as_array().unwrap().len(),1);
        assert_eq!(table["columns"][0]["id"],"vd");
        let l=table["lifetime"].as_u64().unwrap();let r=table["revision"].as_u64().unwrap();
        assert!(l>0&&r>=l);
        format!("/api/desktop-project/rows?id={id}&lifetime={l}&revision={r}&start=0&limit=2").into_bytes()
    }
    #[tokio::test]
    #[ignore="hosted exact Electron BrowserWindow and helper proof only"]
    async fn real_electron_browserwindow_physical_consent_native_tls_and_scope_revoke(){
        let root=exact_root().unwrap();
        let electron=electron_path(&root).expect("Exact staged Electron executable");
        let node=node_path().expect("Exact hosted controller Node executable");
        let script=fs::canonicalize(root.join("electron/tests/fixtures/electron-paired-project-owner-proof-controller.cjs")).unwrap();
        assert!(script.starts_with(root.join("electron")));
        let script_arg=ordinary_script_arg(&script).expect("Canonical ordinary controller script");
        let helper=fs::canonicalize(root.join("target/release/dkds-paired-project-electron-proof.exe")).unwrap();
        assert!(exact_helper(&root,&helper));
        let mut process=OwnedChild(Command::new(&node).arg(&script_arg).current_dir(root.join("electron"))
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap());
        let controller=process.0.id();let _=observed_creation(controller,&node);
        let mut writer=process.0.stdin.take().unwrap();let mut reader=process.0.stdout.take().unwrap();
        let (started,started_receiver)=oneshot::channel();
        let (launch_tx,launch_rx)=std::sync::mpsc::sync_channel::<Launch>(1);
        let (greet,hello)=oneshot::channel();
        let (command,commands)=std::sync::mpsc::sync_channel::<&'static str>(1);
        let (advanced,advance)=oneshot::channel();let (closed,finished)=oneshot::channel();
        let worker=thread::spawn(move||{
            let report=read_blocking::<_,Started>(&mut reader,HANDSHAKE_CAP).expect("Exact controller launch report");
            assert_eq!(report.kind,"electron-started");let pid=report.electron_pid;
            started.send(pid).unwrap();
            let launch=launch_rx.recv_timeout(Duration::from_secs(15)).expect("OS-attested Electron launch");
            write_blocking(&mut writer,&launch,HANDSHAKE_CAP).expect("Fixture launch");
            click(read_blocking(&mut reader,HANDSHAKE_CAP).expect("actual trusted main button"),"main-ready",pid);
            click(read_blocking(&mut reader,HANDSHAKE_CAP).expect("actual native cancel dialog"),"confirm-cancel",pid);
            click(read_blocking(&mut reader,HANDSHAKE_CAP).expect("main ready after cancel"),"main-ready",pid);
            click(read_blocking(&mut reader,HANDSHAKE_CAP).expect("actual native accept dialog"),"confirm-accept",pid);
            let greeting=read_blocking::<_,Hello>(&mut reader,HANDSHAKE_CAP);
            let ok=greeting.is_some();let _=greet.send(greeting);if !ok{return}
            assert_eq!(commands.recv_timeout(Duration::from_secs(45)).unwrap(),"advance");
            write_blocking(&mut writer,&serde_json::json!({"kind":"advance"}),HANDSHAKE_CAP).unwrap();
            let _=advanced.send(read_blocking::<_,Value>(&mut reader,HANDSHAKE_CAP));
            assert_eq!(commands.recv_timeout(Duration::from_secs(45)).unwrap(),"switch");
            write_blocking(&mut writer,&serde_json::json!({"kind":"switch"}),HANDSHAKE_CAP).unwrap();
            let _=closed.send(read_blocking::<_,Value>(&mut reader,HANDSHAKE_CAP));
            assert_eq!(commands.recv_timeout(Duration::from_secs(15)).unwrap(),"finish");
            write_blocking(&mut writer,&serde_json::json!({"kind":"finish"}),HANDSHAKE_CAP).unwrap();
        });
        let pid=timeout(Duration::from_secs(15),started_receiver).await.unwrap().unwrap();
        let observed=ObservedElectron::capture(pid,&electron,controller);
        let created=creation_text(observed.created);
        let local=key().unwrap();let mut nonce=[0;32];getrandom::fill(&mut nonce).unwrap();assert_ne!(nonce,[0;32]);
        let launch=Launch{bootstrap:Bootstrap{nonce,parent_pid:pid,parent_created:created.clone(),scope:scope(),
            remote_card:serde_json::to_string(&card(&local).unwrap()).unwrap()},helper_sha256:digest_file(&helper).unwrap()};
        launch_tx.send(launch).unwrap();
        let hello=match timeout(Duration::from_secs(75),hello).await{
            Ok(Ok(Some(value)))=>value,
            _=>{
                match process.0.try_wait(){
                    Ok(Some(status))=>eprintln!("DKDS_ELECTRON_CONTROL_CHILD_EXIT={:?}",status.code()),
                    Ok(None)=>eprintln!("DKDS_ELECTRON_CONTROL_CONTROLLER_STILL_ALIVE actual_electron_alive={}",observed.current()),
                    Err(e)=>eprintln!("DKDS_ELECTRON_CONTROL_CHILD_QUERY={:?}",e.kind()),
                }
                panic!("Actual Electron-owned helper Hello not received");
            }
        };
        assert_eq!(hello.nonce,nonce);assert_eq!(hello.parent_pid,pid);assert_eq!(hello.parent_created,created);
        assert_ne!(hello.child_pid,pid);assert_ne!(hello.child_pid,0);
        let addr:SocketAddrV4=hello.address.parse().unwrap();assert_eq!(*addr.ip(),Ipv4Addr::LOCALHOST);assert_ne!(addr.port(),0);
        let peer=paired_peer(local,Card::parse(hello.card.as_bytes()).unwrap()).unwrap();
        let first=timeout(Duration::from_secs(8),async{
            loop{
                match read_one(&HostedLoopback,addr,&peer,Q_INDEX,None,||true).await{
                    Ok(frame)=>break frame,
                    Err(e) if e.downcast_ref::<std::io::Error>().is_some_and(|io|io.kind()==std::io::ErrorKind::ConnectionRefused)=>
                        tokio::time::sleep(Duration::from_millis(50)).await,
                    Err(_)=>panic!("Electron-owned helper initial TLS read denied"),
                }
            }
        }).await.unwrap();
        let index:Value=serde_json::from_slice(&first.bytes).unwrap();
        assert_eq!(index["projectId"],"fixture-live-project");assert_eq!(index["total"],1);
        assert!(!index.to_string().contains("PRIVATE_CAPTURED"));assert!(!index.to_string().contains("888888"));
        let instance=Some(first.instance);
        let flow=read_one(&HostedLoopback,addr,&peer,Q_WORKFLOWS,instance,||true).await.unwrap();
        let flow:Value=serde_json::from_slice(&flow.bytes).unwrap();
        assert_eq!(flow["rows"][0]["test"]["name"],"Fixture test");assert_eq!(flow["rows"][0]["test"]["testType"],"smu-list-pulse");
        let rows=read_one(&HostedLoopback,addr,&peer,&row_query(&index,"measurement"),instance,||true).await.unwrap();
        let rows:Value=serde_json::from_slice(&rows.bytes).unwrap();
        assert_eq!(rows["values"],serde_json::json!([[111111.0],[222222.0]]));
        command.send("advance").unwrap();
        // The local browser updates and performs its own HTTP read while an
        // independent paired native reader probes the *same* document owner.
        // A transient busy must not invalidate either already approved lease.
        let (advanced,overlap)=tokio::join!(timeout(Duration::from_secs(15),advance),read_one(&HostedLoopback,addr,&peer,Q_INDEX,instance,||true));
        let advanced=advanced.unwrap().unwrap().expect("Live owner advance");
        assert_eq!(advanced["kind"],"advanced");assert_eq!(advanced["localStatus"],200);assert_eq!(advanced["storeCount"],2);
        if let Ok(frame)=overlap{let value:Value=serde_json::from_slice(&frame.bytes).unwrap();assert_eq!(value["projectId"],"fixture-live-project");}
        let next=read_one(&HostedLoopback,addr,&peer,Q_INDEX,instance,||true).await.unwrap();
        let next:Value=serde_json::from_slice(&next.bytes).unwrap();assert_eq!(next["total"],2);
        let flow=read_one(&HostedLoopback,addr,&peer,Q_WORKFLOWS,instance,||true).await.unwrap();
        let flow:Value=serde_json::from_slice(&flow.bytes).unwrap();assert_eq!(flow["rows"][0]["test"]["name"],"Renamed current test");
        let rows=read_one(&HostedLoopback,addr,&peer,&row_query(&next,"new-result"),instance,||true).await.unwrap();
        let rows:Value=serde_json::from_slice(&rows.bytes).unwrap();assert_eq!(rows["values"],serde_json::json!([[333333.0],[444444.0]]));
        command.send("switch").unwrap();
        let closed=timeout(Duration::from_secs(15),finished).await.unwrap().unwrap().expect("Scope switch revoked actual helper");
        assert_eq!(closed["kind"],"closed");assert_eq!(closed["child_pid"],hello.child_pid);
        assert_eq!(closed["storeCount"],2);assert_eq!(closed["physicalCancelled"],true);assert_eq!(closed["physicalAccepted"],true);
        assert!(process.0.try_wait().unwrap().is_none()&&observed.current(),"Actual Electron parent must remain alive while helper is revoked");
        match timeout(Duration::from_secs(6),TcpStream::connect(addr)).await{
            Ok(Err(e)) if e.kind()==std::io::ErrorKind::ConnectionRefused=>{},
            _=>panic!("Electron-owned helper listener not explicitly refused after exact scope revoke"),
        }
        command.send("finish").unwrap();
        let status=wait_exit(&mut process,Duration::from_secs(10)).await;worker.join().unwrap();assert!(status.success());assert!(!observed.current());
    }
}
