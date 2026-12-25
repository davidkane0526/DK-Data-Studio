//! Hosted-only actual process proof. Never a signed/product feature.
//! No arbitrary arguments, named endpoint from caller, shell or real data.
use super::{ParentLease,ParentScope,Request,Reply,ReplyKind,Operation,read_frame,write_frame,MAX_REQUEST,MAX_REPLY};
use super::super::{BoundProject,ProjectPeer,Scope,read_one,wire::ReadLease};
use super::super::super::super::{Book,Card,DeviceKey,Identity};
use ring::{rand::SystemRandom,signature::Ed25519KeyPair};
use serde::{Deserialize,Serialize};
use sha2::{Digest,Sha256};
use std::{ffi::OsStr,fs,net::{Ipv4Addr,SocketAddrV4},path::{Path,PathBuf},sync::Arc,time::Duration};
use tokio::time::{timeout,Instant};
use windows_sys::Win32::{
    Foundation::{CloseHandle,FILETIME,HANDLE,INVALID_HANDLE_VALUE},
    Storage::FileSystem::{GetFileType,FILE_TYPE_PIPE},
    System::{
        Console::{GetStdHandle,STD_INPUT_HANDLE,STD_OUTPUT_HANDLE},
        Diagnostics::ToolHelp::{CreateToolhelp32Snapshot,Process32FirstW,Process32NextW,PROCESSENTRY32W,TH32CS_SNAPPROCESS},
        Pipes::{GetNamedPipeClientProcessId,GetNamedPipeServerProcessId},
        Threading::{GetCurrentProcess,GetCurrentProcessId,GetProcessTimes,OpenProcess,QueryFullProcessImageNameW,WaitForSingleObject,PROCESS_QUERY_LIMITED_INFORMATION},
    },
};
const PREFIX:&str="dkds-parent-helper-proof-";
const ARG:&str="--paired-parent-helper-proof";
const NODE_ARG:&str="--paired-parent-node-proof";
#[derive(Clone,Copy)]
enum ParentKind { RustHarness, NodeFixture }
const HANDSHAKE_CAP:usize=2048;
const SYNCHRONIZE_RIGHT:u32=0x00100000;
const WAIT_TIMEOUT_VALUE:u32=258;

fn exact_root()->Result<PathBuf,&'static str>{
    if std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted"){return Err("hosted")}
    let temp=fs::canonicalize(std::env::var_os("RUNNER_TEMP").ok_or("root")?).map_err(|_|"root")?;
    let root=fs::canonicalize(std::env::var_os("DKDS_PARENT_HELPER_PROOF_ROOT").ok_or("root")?).map_err(|_|"root")?;
    let name=root.file_name().and_then(OsStr::to_str).ok_or("root")?;
    if root.parent()!=Some(temp.as_path())||!name.starts_with(PREFIX)||name.len()!=PREFIX.len()+32||
        !name[PREFIX.len()..].bytes().all(|x|x.is_ascii_hexdigit()){return Err("root")}
    Ok(root)
}
fn exact_helper(root:&Path,path:&Path)->bool{
    fs::canonicalize(root.join("target/release/dkds-tauri-desktop.exe")).ok().as_deref()==Some(path)
}
fn exact_parent(root:&Path,path:&Path)->bool{
    let Some(name)=path.file_name().and_then(OsStr::to_str) else{return false};
    let Some(hash)=name.strip_prefix("dkds_tauri_desktop-").and_then(|x|x.strip_suffix(".exe")) else{return false};
    if hash.len()<12||hash.len()>64||!hash.bytes().all(|x|x.is_ascii_hexdigit()){return false}
    if fs::canonicalize(root.join("target/debug/deps")).ok().as_deref()==path.parent(){return true}
    // The repository's Cargo build script places the Windows harness under
    // target/debug/build/<package>/<same hash>/out rather than deps.
    // Require both canonical directory and matching exact binary hash;
    // never accept a pathname suffix or a foreign executable.
    let Some(out)=path.parent().filter(|p|p.file_name().and_then(OsStr::to_str)==Some("out")) else{return false};
    let Some(hash_dir)=out.parent().filter(|p|p.file_name().and_then(OsStr::to_str)==Some(hash)) else{return false};
    fs::canonicalize(root.join("target/debug/build/dkds-tauri-desktop")).ok().as_deref()==hash_dir.parent()
}
fn node_path()->Option<PathBuf>{
    let cache=fs::canonicalize(PathBuf::from(std::env::var_os("RUNNER_TOOL_CACHE")?).join("node")).ok()?;
    let node=fs::canonicalize(std::env::var_os("DKDS_PARENT_NODE_EXE")?).ok()?;
    let relative=node.strip_prefix(cache).ok()?;
    let parts:Vec<_>=relative.components().collect();
    if parts.len()!=3{return None}
    let version=parts[0].as_os_str().to_str()?;
    let numbers:Vec<_>=version.split('.').collect();
    if numbers.len()!=3||numbers.iter().any(|n|n.is_empty()||!n.bytes().all(|b|b.is_ascii_digit()))||
        parts[1].as_os_str()!=OsStr::new("x64")||
        !parts[2].as_os_str().to_str()?.eq_ignore_ascii_case("node.exe"){return None}
    Some(node)
}
fn exact_node_parent(path:&Path)->bool{node_path().as_deref()==Some(path)}
fn creation_text(value:u64)->String{format!("{value:016x}")}
fn creation(handle:HANDLE)->Option<u64>{
    let mut created:FILETIME=unsafe{std::mem::zeroed()};
    let mut exit:FILETIME=unsafe{std::mem::zeroed()};let mut kernel:FILETIME=unsafe{std::mem::zeroed()};let mut user:FILETIME=unsafe{std::mem::zeroed()};
    if unsafe{GetProcessTimes(handle,&mut created,&mut exit,&mut kernel,&mut user)}==0{return None}
    Some((u64::from(created.dwHighDateTime)<<32)|u64::from(created.dwLowDateTime))
}
fn parent_pid()->Option<u32>{
    let snapshot=unsafe{CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0)};
    if snapshot==INVALID_HANDLE_VALUE{return None}
    let mut entry:PROCESSENTRY32W=unsafe{std::mem::zeroed()};
    entry.dwSize=std::mem::size_of::<PROCESSENTRY32W>() as u32;
    let own=unsafe{GetCurrentProcessId()};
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
    fn capture(root:&Path,kind:ParentKind)->Result<Self,&'static str>{
        let pid=parent_pid().ok_or("parent-pid")?;
        let handle=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE_RIGHT,0,pid)};
        if handle.is_null(){return Err("parent-handle")}
        let result=(||{
            let created=creation(handle).ok_or("parent-created")?;
            let path=image(handle).ok_or("parent-image")?;
            let exact=match kind{ParentKind::RustHarness=>exact_parent(root,&path),ParentKind::NodeFixture=>exact_node_parent(&path)};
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
fn scope()->ParentScope{ParentScope::checked("project".into(),"tab-a".into(),8).expect("synthetic scope")}
#[derive(Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Bootstrap {nonce:[u8;32],parent_pid:u32,parent_created:String,scope:ParentScope,remote_card:String}
#[derive(Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Hello {nonce:[u8;32],parent_pid:u32,parent_created:String,child_pid:u32,card:String,address:String}
async fn child(root:PathBuf,kind:ParentKind)->Result<(),&'static str>{
    let exe=fs::canonicalize(std::env::current_exe().map_err(|_|"helper-image")?).map_err(|_|"helper-image")?;
    if !exact_helper(&root,&exe){return Err("helper-image")}
    let parent=Arc::new(ParentProcess::capture(&root,kind)?);
    if !exact_pipes(parent.pid){return Err("parent-pipes")}
    let mut reader=tokio::io::stdin();let mut writer=tokio::io::stdout();
    let input:Bootstrap=timeout(Duration::from_secs(5),read_frame(&mut reader,HANDSHAKE_CAP)).await.map_err(|_|"bootstrap-timeout")?.ok_or("bootstrap-frame")?;
    if input.nonce==[0;32]||input.parent_pid!=parent.pid||input.parent_created!=creation_text(parent.created)||input.scope!=scope()||!parent.current(){return Err("bootstrap-owner")}
    let local=key().ok_or("key")?;
    let own=card(&local).ok_or("card")?;
    let remote=Card::parse(input.remote_card.as_bytes()).map_err(|_|"remote-card")?;
    let peer=Arc::new(paired_peer(local,remote).ok_or("peer")?);
    let live_parent=parent.clone();
    let bound=BoundProject::reserve(Scope::Loopback,0,peer,Arc::new(move||live_parent.current())).map_err(|_|"reserve")?;
    let hello=Hello{nonce:input.nonce,parent_pid:parent.pid,parent_created:creation_text(parent.created),
        child_pid:unsafe{GetCurrentProcessId()},card:serde_json::to_string(&own).map_err(|_|"card")?,address:bound.addr.to_string()};
    timeout(Duration::from_secs(5),write_frame(&mut writer,&hello,HANDSHAKE_CAP)).await.map_err(|_|"hello")?.ok_or("hello")?;
    let expiry=Instant::now()+Duration::from_secs(45);
    let lease=ParentLease::open(reader,writer,input.scope,expiry).ok_or("lease")?;
    if !lease.confirmed(Instant::now()+Duration::from_secs(5)).await||!parent.current(){return Err("attest")}
    let endpoint=bound.activate(lease,expiry).map_err(|_|"activate")?;
    timeout(Duration::from_secs(50),async{
        while endpoint.running(){tokio::time::sleep(Duration::from_millis(25)).await;}
    }).await.map_err(|_|"endpoint-timeout")?;
    endpoint.stop().await;
    Ok(())
}
pub(crate) fn entry()->bool{
    let run=(||{
        let args:Vec<_>=std::env::args_os().skip(1).collect();
        let kind=match args.as_slice(){
            [arg] if arg.as_os_str()==OsStr::new(ARG)=>ParentKind::RustHarness,
            [arg] if arg.as_os_str()==OsStr::new(NODE_ARG)=>ParentKind::NodeFixture,
            _=>return Err("args"),
        };
        let root=exact_root()?;
        let runtime=tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|_|"runtime")?;
        runtime.block_on(child(root,kind))
    })();
    if let Err(code)=run{eprintln!("DKDS_PARENT_HELPER_PROOF_DENY={code}");false}else{true}
}

#[cfg(test)]
mod helper_process_tests{
    use super::*;
    use std::{io::{Read,Write},process::{Child,Command,Stdio,ExitStatus},sync::atomic::{AtomicBool,Ordering}};
    use tokio::{net::TcpStream,sync::oneshot};
    use serde_json::Value;
    const HEADER:&str=r#"{"id":"iv","name":"Sampling","classification":"dkts-committed","lifetime":1,"revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}"#;
    const INDEX:&str=r#"{"projectId":"project","revision":2,"total":1,"offset":0,"nextOffset":null,"omittedTableCount":0,"legacyTableCount":0,"tables":[{"id":"iv","name":"Sampling","classification":"dkts-committed","lifetime":1,"revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}]}"#;
    const WORKFLOWS:&str=r#"{"projectId":"project","revision":2,"total":1,"offset":0,"omitted":0,"nextOffset":null,"rows":[{"workflowId":"flow","workflowName":"Test flow","test":{"id":"test","name":"Sweep","testType":"dc"}}]}"#;
    const ROWS:&str=r#"{"artifactId":"iv","revision":2,"start":0,"values":[[-3.5]]}"#;
    const Q_INDEX:&[u8]=b"/api/desktop-project/index?offset=0";
    const Q_WORKFLOWS:&[u8]=b"/api/desktop-project/workflows?offset=0";
    const Q_ROWS:&[u8]=b"/api/desktop-project/rows?id=iv&lifetime=1&revision=2&start=0&limit=1";
    fn value(s:&str)->Value{serde_json::from_str(s).unwrap()}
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
    // Test parent uses the standard OS child process/stdio API. No new Tokio
    // process/signal dependency or lockfile change; the native child itself
    // retains the proven asynchronous bounded inherited-pipe protocol.
    fn write_blocking<W:Write,T:Serialize>(writer:&mut W,value:&T,cap:usize)->Option<()>{
        let bytes=serde_json::to_vec(value).ok()?;
        if bytes.is_empty()||bytes.len()>cap{return None}
        writer.write_all(&(bytes.len() as u32).to_be_bytes()).ok()?;
        writer.write_all(&bytes).ok()?;writer.flush().ok()
    }
    fn read_blocking<R:Read,T:for<'de> Deserialize<'de>>(reader:&mut R,cap:usize)->Option<T>{
        let mut header=[0;4];reader.read_exact(&mut header).ok()?;
        let size=u32::from_be_bytes(header) as usize;
        if size==0||size>cap{return None}
        let mut bytes=vec![0;size];reader.read_exact(&mut bytes).ok()?;
        serde_json::from_slice(&bytes).ok()
    }
    fn spawn(root:&Path,piped:bool)->OwnedChild{
        let expected=fs::canonicalize(root.join("target/release/dkds-tauri-desktop.exe")).unwrap();
        let owner=fs::canonicalize(std::env::current_exe().unwrap()).unwrap();
        assert!(exact_helper(root,&expected)&&exact_parent(root,&owner));
        OwnedChild(Command::new(expected).arg(ARG).stdin(if piped{Stdio::piped()}else{Stdio::null()})
            .stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap())
    }
    fn bootstrap(local:&DeviceKey)->Bootstrap{
        let mut nonce=[0;32];getrandom::fill(&mut nonce).unwrap();assert_ne!(nonce,[0;32]);
        Bootstrap{nonce,parent_pid:unsafe{GetCurrentProcessId()},parent_created:creation_text(creation(unsafe{GetCurrentProcess()}).unwrap()),scope:scope(),
            remote_card:serde_json::to_string(&card(local).unwrap()).unwrap()}
    }
    #[tokio::test]
    #[ignore="hosted exact helper process fixture only"]
    async fn real_helper_inherited_owner_pipe_interoperates_and_eof_retires_endpoint(){
        let root=exact_root().unwrap();let local=key().unwrap();let input=bootstrap(&local);
        let mut child=spawn(&root,true);let child_pid=child.0.id();
        let mut writer=child.0.stdin.take().unwrap();let mut reader=child.0.stdout.take().unwrap();
        let expected=(input.nonce,input.parent_pid,input.parent_created.clone(),child_pid);
        let (greet,hello)=oneshot::channel();
        let stop=Arc::new(AtomicBool::new(false));let stop_pump=stop.clone();
        let pump=std::thread::spawn(move||{
            let hello=write_blocking(&mut writer,&input,HANDSHAKE_CAP)
                .and_then(|_|read_blocking::<_,Hello>(&mut reader,HANDSHAKE_CAP));
            let ready=hello.is_some();let _=greet.send(hello);
            if !ready{return}
            let mut sequence=0;let mut pinned=None;
            while let Some(request)=read_blocking::<_,Request>(&mut reader,MAX_REQUEST){
                if stop_pump.load(Ordering::Acquire){break}
                assert_eq!(request.scope,scope());assert_eq!(request.sequence,sequence+1);sequence=request.sequence;
                assert_ne!(request.lease,[0;32]);
                if let Some(pin)=pinned{assert_eq!(request.lease,pin)}else{pinned=Some(request.lease)}
                let result=match &request.operation{
                    Operation::Attest=>ReplyKind::Attested,
                    Operation::Index{offset:0,revision:None}=>ReplyKind::Index{payload:value(INDEX)},
                    Operation::Workflows{offset:0,revision:None}=>ReplyKind::Workflows{payload:value(WORKFLOWS)},
                    Operation::Rows{artifact_id,lifetime:1,revision:2,start:0,limit:1} if artifact_id=="iv"=>
                        ReplyKind::Rows{header:value(HEADER),payload:value(ROWS)},
                    _=>panic!("Unexpected helper parent operation"),
                };
                let reply=Reply{lease:request.lease,sequence:request.sequence,scope:request.scope,result};
                if write_blocking(&mut writer,&reply,MAX_REPLY).is_none(){break}
            }
        });
        let hello=timeout(Duration::from_secs(8),hello).await.unwrap().unwrap().expect("Actual verified inherited parent Hello");
        assert_eq!((hello.nonce,hello.parent_pid,hello.parent_created,hello.child_pid),expected);
        let addr:SocketAddrV4=hello.address.parse().unwrap();assert_eq!(*addr.ip(),Ipv4Addr::LOCALHOST);assert_ne!(addr.port(),0);
        let remote=Card::parse(hello.card.as_bytes()).unwrap();
        let client=paired_peer(local,remote).unwrap();
        // Retry only the OS refusal while the exact reserved endpoint is
        // waiting for the first native parent attestation. Authentication,
        // scope or protocol failures are never treated as readiness.
        let first=timeout(Duration::from_secs(8),async{
            loop{
                match read_one(&Scope::Loopback,addr,&client,Q_INDEX,None,||true).await{
                    Ok(frame)=>break frame,
                    Err(e) if e.downcast_ref::<std::io::Error>().is_some_and(|io|io.kind()==std::io::ErrorKind::ConnectionRefused)=>
                        tokio::time::sleep(Duration::from_millis(50)).await,
                    Err(_)=>panic!("Actual helper TLS initial read denied"),
                }
            }
        }).await.unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&first.bytes).unwrap(),value(INDEX));
        let instance=Some(first.instance);
        let workflows=read_one(&Scope::Loopback,addr,&client,Q_WORKFLOWS,instance,||true).await.unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&workflows.bytes).unwrap(),value(WORKFLOWS));
        let rows=read_one(&Scope::Loopback,addr,&client,Q_ROWS,instance,||true).await.unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&rows.bytes).unwrap(),value(ROWS));
        // The child heartbeats once per second. Stop replying to the next
        // fixed request and drop both parent pipe ends; keep the parent
        // process alive to prove EOF independently retires the endpoint.
        stop.store(true,Ordering::Release);
        let status=wait_exit(&mut child,Duration::from_secs(10)).await;
        pump.join().unwrap();
        assert!(status.success(),"Helper did not retire cleanly on owning parent pipe EOF");
        match timeout(Duration::from_secs(6),TcpStream::connect(addr)).await{
            Ok(Err(e)) if e.kind()==std::io::ErrorKind::ConnectionRefused=>{},
            _=>panic!("Exact helper listening endpoint not explicitly refused after EOF"),
        }
    }
    // Node's Windows module loader expects a conventional absolute DOS
    // file argument, not Rust's verbatim disk path. Canonical identity is
    // still mandatory, and UNC/non-absolute/different paths are refused.
    fn ordinary_script_arg(canonical:&Path)->Option<PathBuf>{
        let raw=canonical.to_str()?;
        let ordinary=raw.strip_prefix(r"\\?\").unwrap_or(raw);
        let chars=ordinary.as_bytes();
        if chars.len()<3||!chars[0].is_ascii_alphabetic()||chars[1]!=b':'||chars[2]!=b'\\'{return None}
        let candidate=PathBuf::from(ordinary);
        (fs::canonicalize(&candidate).ok().as_deref()==Some(canonical)).then_some(candidate)
    }
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct NodeClosed {kind:String,child_pid:u32,reads:u64,attests:u64}
    fn observed_node_creation(pid:u32,expected:&Path)->u64{
        let handle=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE_RIGHT,0,pid)};
        assert!(!handle.is_null());
        let result=(||{
            assert_eq!(image(handle).as_deref(),Some(expected));
            assert_eq!(unsafe{WaitForSingleObject(handle,0)},WAIT_TIMEOUT_VALUE);
            creation(handle).unwrap()
        })();
        unsafe{CloseHandle(handle);}result
    }
    #[tokio::test]
    #[ignore="hosted exact Node parent/helper process fixture only"]
    async fn real_node_parent_exact_channel_interoperates_with_native_tls_and_eof(){
        let root=exact_root().unwrap();
        let node=node_path().expect("Exact hosted Node executable");
        let script=fs::canonicalize(root.join("node-fixture.cjs")).unwrap();
        assert_eq!(script.parent(),Some(root.as_path()));
        let script_arg=ordinary_script_arg(&script).expect("Exact canonical Node fixture DOS spelling");
        assert!(ordinary_script_arg(Path::new(r"\\?\UNC\other\fixture.cjs")).is_none());
        assert!(ordinary_script_arg(Path::new("D:")).is_none());
        let mut process=OwnedChild(Command::new(&node).arg(&script_arg).stdin(Stdio::piped())
            .stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap());
        let node_pid=process.0.id();
        let node_created=creation_text(observed_node_creation(node_pid,&node));
        let local=key().unwrap();
        let mut input=bootstrap(&local);input.parent_pid=node_pid;input.parent_created=node_created.clone();
        let expected_nonce=input.nonce;
        let mut writer=process.0.stdin.take().unwrap();let mut reader=process.0.stdout.take().unwrap();
        let (greet,hello)=oneshot::channel();
        let (stop,stopped)=std::sync::mpsc::sync_channel::<()>(1);
        let (closed,finished)=oneshot::channel();
        let worker=std::thread::spawn(move||{
            let hello=write_blocking(&mut writer,&input,HANDSHAKE_CAP)
                .and_then(|_|read_blocking::<_,Hello>(&mut reader,HANDSHAKE_CAP));
            let ready=hello.is_some();let _=greet.send(hello);
            if !ready||stopped.recv_timeout(Duration::from_secs(35)).is_err(){return}
            let result=write_blocking(&mut writer,&serde_json::json!({"kind":"close"}),HANDSHAKE_CAP)
                .and_then(|_|read_blocking::<_,NodeClosed>(&mut reader,HANDSHAKE_CAP));
            let _=closed.send(result);
        });
        let hello=timeout(Duration::from_secs(15),hello).await.unwrap().unwrap().expect("Actual Node-owned helper Hello");
        assert_eq!(hello.nonce,expected_nonce);assert_eq!(hello.parent_pid,node_pid);
        assert_eq!(hello.parent_created,node_created);assert_ne!(hello.child_pid,0);assert_ne!(hello.child_pid,node_pid);
        let addr:SocketAddrV4=hello.address.parse().unwrap();assert_eq!(*addr.ip(),Ipv4Addr::LOCALHOST);assert_ne!(addr.port(),0);
        let peer=paired_peer(local,Card::parse(hello.card.as_bytes()).unwrap()).unwrap();
        let first=timeout(Duration::from_secs(8),async{
            loop{
                match read_one(&Scope::Loopback,addr,&peer,Q_INDEX,None,||true).await{
                    Ok(frame)=>break frame,
                    Err(e) if e.downcast_ref::<std::io::Error>().is_some_and(|io|io.kind()==std::io::ErrorKind::ConnectionRefused)=>
                        tokio::time::sleep(Duration::from_millis(50)).await,
                    Err(_)=>panic!("Node-owned helper initial TLS read denied"),
                }
            }
        }).await.unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&first.bytes).unwrap(),value(INDEX));
        let instance=Some(first.instance);
        let workflow=read_one(&Scope::Loopback,addr,&peer,Q_WORKFLOWS,instance,||true).await.unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&workflow.bytes).unwrap(),value(WORKFLOWS));
        let rows=read_one(&Scope::Loopback,addr,&peer,Q_ROWS,instance,||true).await.unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&rows.bytes).unwrap(),value(ROWS));
        stop.send(()).unwrap();
        let closed=timeout(Duration::from_secs(15),finished).await.unwrap().unwrap().expect("Exact Node owner closed helper");
        assert_eq!(closed.kind,"closed");assert_eq!(closed.child_pid,hello.child_pid);assert_eq!(closed.reads,3);assert!(closed.attests>=3);
        let status=wait_exit(&mut process,Duration::from_secs(10)).await;worker.join().unwrap();assert!(status.success());
        match timeout(Duration::from_secs(6),TcpStream::connect(addr)).await{
            Ok(Err(e)) if e.kind()==std::io::ErrorKind::ConnectionRefused=>{},
            _=>panic!("Node-owned helper endpoint not explicitly refused after parent EOF"),
        }
    }
    #[tokio::test]
    #[ignore="hosted exact helper process fixture only"]
    async fn real_helper_rejects_wrong_claimed_parent_or_nonpipe_before_hello(){
        let root=exact_root().unwrap();let local=key().unwrap();
        for bad in 0..3{
            let mut child=spawn(&root,bad!=2);
            let mut reader=child.0.stdout.take().unwrap();let mut writer=child.0.stdin.take();
            let mut input=bootstrap(&local);
            if bad==0{input.parent_pid=input.parent_pid.wrapping_add(1)}else if bad==1{input.parent_created=creation_text(u64::from_str_radix(&input.parent_created,16).unwrap()^1)}
            let (done,answer)=oneshot::channel();
            let worker=std::thread::spawn(move||{
                if let Some(writer)=writer.as_mut(){let _=write_blocking(writer,&input,HANDSHAKE_CAP);}
                let _=done.send(read_blocking::<_,Hello>(&mut reader,HANDSHAKE_CAP));
            });
            let hello=timeout(Duration::from_secs(8),answer).await.unwrap().unwrap();
            assert!(hello.is_none(),"A wrong parent or non-pipe received helper Hello");
            let status=wait_exit(&mut child,Duration::from_secs(8)).await;
            worker.join().unwrap();assert!(!status.success());
        }
    }
}
