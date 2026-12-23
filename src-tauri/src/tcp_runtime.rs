// Compatibility port of Electron tcpOpen/tcpExchange/tcpClose. All socket
// I/O lives off the renderer thread. A failed framed response retires the
// connection and is never a successful measurement.
use crate::tcp_routes::{self,Open};
use base64::{engine::general_purpose::STANDARD,Engine};
use serde::Deserialize;
use serde_json::{json,Value};
use std::{collections::HashMap,io::{self,Read,Write},net::{Shutdown,SocketAddr,TcpStream},sync::{Arc,Mutex,atomic::{AtomicBool,AtomicU64,Ordering}},time::{Duration,Instant}};

const MAX_WRITE:usize=1024*1024;
const MAX_READ:usize=8*1024*1024;
const MAX_SESSIONS:usize=32;

#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Exchange {
    pub session_id:String,
    #[serde(default)] pub base64:String,
    pub read_timeout_ms:Option<u64>,
    pub idle_timeout_ms:Option<u64>,
    pub max_bytes:Option<usize>,
    pub response_terminator:Option<String>,
    #[serde(default)] pub no_reply:bool,
    pub capture_rejected_frame:Option<String>,
}

struct Session {scope:String,io:Mutex<TcpStream>,abort:TcpStream,closed:AtomicBool,
    #[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="preview-updater")))] requested:Open,
    #[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="preview-updater")))] opened:Value,
}
impl Session{
    fn terminate(&self){self.closed.store(true,Ordering::Release);let _=self.abort.shutdown(Shutdown::Both);}
}
#[derive(Default)]
pub struct TcpRuntime(Mutex<HashMap<String,Arc<Session>>>,Mutex<()>,AtomicU64,
    #[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="preview-updater")))] std::sync::RwLock<ExistingHotState>);
#[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="preview-updater")))]
include!("tcp_runtime_hot_existing.rs");

impl TcpRuntime {
    #[cfg(all(windows, target_arch="x86_64", feature="preview-updater"))]
    pub fn with_update_idle<T>(&self, f: impl FnOnce()->Result<T,String>) -> Result<T,String> {
        let _opening = self.1.try_lock().map_err(|_|"设备正在连接。".to_owned())?;
        let _sessions = self.0.try_lock().map_err(|_|"设备正在通信。".to_owned())?;
        if !_sessions.is_empty() { return Err("请先结束设备测试并断开设备，再安装更新。".into()); }
        f()
    }

    pub fn open(&self,scope:String,args:Open,fixture:Option<SocketAddr>)->Result<Value,String>{
        #[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="official-hot-main")))] let _admission=self.admit_existing_operation()?;
        let _opening=self.1.try_lock().map_err(|_|"Another TCP connection is opening.".to_owned())?;
        let epoch=self.2.load(Ordering::Acquire);
        if self.0.lock().map_err(|_|"TCP state unavailable.")?.len()>=MAX_SESSIONS{return Err("Too many TCP sessions.".into());}
        let (socket,binding)=tcp_routes::open(&args,fixture)?;
        let (local,remote)=(socket.local_addr().map_err(|e|e.to_string())?,socket.peer_addr().map_err(|e|e.to_string())?);
        let id=random_session_id()?;
        let abort=socket.try_clone().map_err(|e|e.to_string())?;
        let mut rows=self.0.lock().map_err(|_|"TCP state unavailable.")?;
        if epoch!=self.2.load(Ordering::Acquire){return Err("TCP host session changed before connect completed.".into());}
        let opened=json!({"sessionId":id,"localAddress":local.ip().to_string(),"localPort":local.port(),
            "remoteAddress":remote.ip().to_string(),"remotePort":remote.port(),"interfaceName":binding.name,
            "networkMode":binding.mode,"routeStrategy":binding.strategy});
        rows.insert(id.clone(),Arc::new(Session{
            scope,io:Mutex::new(socket),abort,closed:AtomicBool::new(false),
            #[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="preview-updater")))] requested:args,
            #[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="preview-updater")))] opened:opened.clone(),
        }));
        Ok(opened)
    }
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="preview-updater"))))]
    pub(crate) fn hot_zero_sessions(&self)->Result<u32,String>{
        let _opening=self.1.try_lock().map_err(|_|"Native TCP open not idle")?;
        let rows=self.0.try_lock().map_err(|_|"Native TCP sessions not idle")?;
        u32::try_from(rows.len()).map_err(|_|"Native TCP session count overflow".into())
    }
    #[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="preview-updater")))]
    pub(crate) fn owner_session_ids(&self,scope:&str)->Result<Vec<String>,String>{
        let rows=self.0.lock().map_err(|_|"TCP state unavailable.")?;
        let mut ids=rows.iter().filter(|(_,s)|s.scope==scope&&!s.closed.load(Ordering::Acquire)).map(|(id,_)|id.clone()).collect::<Vec<_>>();
        ids.sort_unstable();Ok(ids)
    }
    fn session(&self,scope:&str,id:&str)->Result<Arc<Session>,String>{
        self.0.lock().map_err(|_|"TCP state unavailable.")?.get(id).filter(|s|s.scope==scope)
            .cloned().ok_or_else(||"TCP session is unavailable or closed.".into())
    }
    pub fn close(&self,scope:&str,id:&str)->Result<bool,String>{
        #[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="official-hot-main")))] let _admission=self.admit_existing_operation()?;
        self.close_inner(scope,id)
    }
    fn close_inner(&self,scope:&str,id:&str)->Result<bool,String>{
        let mut rows=self.0.lock().map_err(|_|"TCP state unavailable.")?;
        let Some(row)=rows.get(id).filter(|s|s.scope==scope) else{return Ok(false);};
        row.terminate();rows.remove(id);
        Ok(true)
    }
    pub fn close_all(&self){
        #[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="official-hot-main")))]
        if let Ok(mut state)=self.3.try_write(){*state=ExistingHotState::default();}
        if let Ok(mut rows)=self.0.lock(){
            self.2.fetch_add(1,Ordering::AcqRel);
            for (_,row) in rows.drain(){row.terminate();}
        }
    }
    pub fn exchange(&self,scope:&str,args:Exchange)->Result<Value,String>{
        #[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="official-hot-main")))] let _admission=self.admit_existing_operation()?;
        if args.no_reply{return Err("This TCP host requires a response for exchanges.".into());}
        let row=self.session(scope,&args.session_id)?;
        let mut io=row.io.try_lock().map_err(|_|"TCP session already has an active exchange.")?;
        if args.base64.len()>(MAX_WRITE+2)/3*4{return Err("TCP write exceeds the 1 MiB safety limit.".into());}
        let bytes=STANDARD.decode(&args.base64).map_err(|_|"Invalid TCP request encoding.")?;
        if bytes.len()>MAX_WRITE{return Err("TCP write exceeds the 1 MiB safety limit.".into());}
        let framed=args.response_terminator.as_deref()==Some("nul");
        if framed&&(bytes.last()!=Some(&0)||bytes[..bytes.len()-1].contains(&0)){
            return Err("Framed exchange requires one NUL-terminated request.".into());
        }
        let total=Duration::from_millis(args.read_timeout_ms.unwrap_or(5000).clamp(250,120000));
        let quiet=Duration::from_millis(args.idle_timeout_ms.unwrap_or(120).clamp(20,10000));
        let cap=args.max_bytes.unwrap_or(65536).clamp(1,MAX_READ);
        let mut response=Vec::new();
        let mut saw=0usize;
        let mut wrote=false;
        let status=(||{
            let deadline=Instant::now()+total;
            let _=io.set_write_timeout(Some(total));
            io.write_all(&bytes).map_err(|e|e.to_string())?;
            wrote=true;
            let mut idle=None;
            let mut chunk=[0u8;8192];
            loop{
                if row.closed.load(Ordering::Acquire){return Err("TCP session closed.".into());}
                let now=Instant::now();
                let stop=idle.map_or(deadline,|v:Instant|v.min(deadline));
                if now>=stop{break;}
                io.set_read_timeout(Some(stop-now)).map_err(|e|e.to_string())?;
                match io.read(&mut chunk){
                    Ok(0)=>return if !framed&&saw>0{Ok(true)}else{Err("TCP session closed before a complete response was received.".into())},
                    Ok(n)=>{
                        saw+=n;
                        let room=cap.saturating_sub(response.len());
                        response.extend_from_slice(&chunk[..room.min(n)]);
                        if saw>cap{return Err(format!("TCP response exceeded {cap} bytes; session closed."));}
                        if framed{
                            if let Some(end)=chunk[..n].iter().position(|v|*v==0){
                                if end+1<n{return Err("TCP received extra bytes after the response terminator; session closed.".into());}
                                return Ok(false);
                            }
                        }else{idle=Some(Instant::now()+quiet);}
                    }
                    Err(e) if e.kind()==io::ErrorKind::Interrupted=>continue,
                    Err(e) if matches!(e.kind(),io::ErrorKind::TimedOut|io::ErrorKind::WouldBlock)=>break,
                    Err(e)=>return Err(e.to_string()),
                }
            }
            if !framed&&saw>0{Ok(false)}
            else{Err("TCP read timeout; session closed to prevent late-response contamination.".into())}
        })();
        if !matches!(status,Ok(false)){let _=self.close_inner(scope,&args.session_id);}
        match status{
            Ok(_)=>Ok(json!({"base64":STANDARD.encode(&response),"bytesRead":saw})),
            Err(error) if framed&&args.capture_rejected_frame.as_deref()==Some("rejected-prefix-v1")=>{
                response.truncate(65536);
                Ok(json!({"rejectedFrame":{"kind":"dkds.tcp.rejected-frame.v1","error":error,"wrote":wrote,
                    "bytesRead":saw,"prefixBytes":response.len(),"truncated":response.len()<saw,"base64":STANDARD.encode(&response)}}))
            }
            Err(error)=>Err(error),
        }
    }
}

fn random_session_id()->Result<String,String>{
    let mut seed=[0u8;16];getrandom::fill(&mut seed).map_err(|e|e.to_string())?;
    Ok(seed.iter().map(|b|format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests{
    use super::*;
    use std::{net::{Ipv4Addr,TcpListener},thread};
    fn request(id:&str,write:&[u8],mode:Option<&str>,capture:bool)->Exchange{
        serde_json::from_value(json!({ "sessionId":id,"base64":STANDARD.encode(write),
            "responseTerminator":mode,"captureRejectedFrame":capture.then_some("rejected-prefix-v1"),
            "readTimeoutMs":500,"idleTimeoutMs":35,"maxBytes":64})).unwrap()
    }
    fn config(peer:SocketAddr)->Open{
        serde_json::from_value(json!({"host":"127.0.0.1","port":peer.port(),"localAddress":"127.0.0.1"})).unwrap()
    }
    #[test]
    fn real_tcp_uses_electron_wire_mode_and_retires_a_rejected_frame(){
        let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();
        let peer=listener.local_addr().unwrap();
        let worker=thread::spawn(move||{
            let (mut stream,_)=listener.accept().unwrap();
            let mut buf=[0;6];
            stream.read_exact(&mut buf).unwrap();assert_eq!(&buf,b"*IDN?\0");
            stream.write_all(b"KI4200A,").unwrap();
            thread::sleep(Duration::from_millis(20));
            stream.write_all(b"test,V1.0\0").unwrap();
            let mut small=[0;5];
            stream.read_exact(&mut small).unwrap();assert_eq!(&small,b"PLAIN");
            stream.write_all(b"ordinary").unwrap();
            stream.read_exact(&mut small).unwrap();assert_eq!(&small,b"TEST\0");
            stream.write_all(b"bad\0tail").unwrap();
        });
        let broker=TcpRuntime::default();
        let opened=broker.open("desktop".into(),config(peer),Some(peer)).unwrap();
        let id=opened["sessionId"].as_str().unwrap();
        assert_eq!(opened["localAddress"],"127.0.0.1");
        assert_eq!(opened["routeStrategy"],"explicit-local-address");
        assert!(broker.exchange("different",request(id,b"BAD\0",Some("nul"),false)).is_err());
        let mut unsupported=request(id,b"BAD\0",Some("nul"),false);
        unsupported.no_reply=true;
        assert!(broker.exchange("desktop",unsupported).unwrap_err().contains("requires a response"));
        let explicit_reply=serde_json::from_value(json!({"sessionId":id,"base64":STANDARD.encode(b"*IDN?\0"),
            "responseTerminator":"nul","readTimeoutMs":500,"maxBytes":64,"noReply":false})).unwrap();
        let identity=broker.exchange("desktop",explicit_reply).unwrap();
        assert_eq!(STANDARD.decode(identity["base64"].as_str().unwrap()).unwrap(),b"KI4200A,test,V1.0\0");
        let plain=broker.exchange("desktop",request(id,b"PLAIN",None,false)).unwrap();
        assert_eq!(STANDARD.decode(plain["base64"].as_str().unwrap()).unwrap(),b"ordinary");
        let rejected=broker.exchange("desktop",request(id,b"TEST\0",Some("nul"),true)).unwrap();
        assert!(rejected.get("base64").is_none());
        assert_eq!(STANDARD.decode(rejected["rejectedFrame"]["base64"].as_str().unwrap()).unwrap(),b"bad\0tail");
        assert!(broker.exchange("desktop",request(id,b"TEST\0",Some("nul"),true)).is_err());
        assert!(!broker.close("desktop",id).unwrap());
        worker.join().unwrap();
    }
    #[test]
    fn loads_no_late_read_after_timeout_and_an_explicit_close_interrupts_pending_io(){
        let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();
        let peer=listener.local_addr().unwrap();
        let (sent,got)=std::sync::mpsc::channel();
        let worker=thread::spawn(move||{
            let (mut stream,_)=listener.accept().unwrap();
            let mut buf=[0;5];stream.read_exact(&mut buf).unwrap();
            sent.send(()).unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
            assert_eq!(stream.read(&mut buf).unwrap(),0);
        });
        let broker=Arc::new(TcpRuntime::default());
        let opened=broker.open("desktop".into(),config(peer),Some(peer)).unwrap();
        let id=opened["sessionId"].as_str().unwrap();
        let args=request(id,b"TEST\0",Some("nul"),false);
        let another=broker.clone();
        let current=thread::spawn(move||another.exchange("desktop",args));
        got.recv_timeout(Duration::from_millis(500)).unwrap();
        assert!(broker.exchange("desktop",request(id,b"TEST\0",Some("nul"),false)).is_err());
        assert!(broker.close("desktop",id).unwrap());
        assert!(current.join().unwrap().is_err());
        worker.join().unwrap();
    }
}
