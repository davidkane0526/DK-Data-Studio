// Transport core shared by tests and the opt-in simulator. No address or byte
// stream is accepted by renderer IPC; only the host can supply the peer.
use std::{
    io::{self, Read, Write},
    net::{Shutdown, SocketAddr, TcpStream},
    time::{Duration, Instant},
};

#[cfg(any(test,feature="top-ci"))]
use std::sync::{Mutex,MutexGuard,TryLockError};

const MAX_FRAME: usize=4096;
#[cfg(any(test,feature="top-ci"))]
const DEADLINE: Duration=Duration::from_millis(650);

pub struct FramedTcp(TcpStream,Duration);

impl FramedTcp {
    #[cfg(any(test,feature="top-ci"))]
    pub fn connect(peer: SocketAddr) -> Result<Self,String> {
        Self::connect_with_budget(peer,DEADLINE)
    }

    pub fn connect_with_budget(peer:SocketAddr,budget:Duration)->Result<Self,String>{
        let stream=TcpStream::connect_timeout(&peer,budget).map_err(|e|e.to_string())?;
        stream.set_nodelay(true).map_err(|e|e.to_string())?;
        stream.set_write_timeout(Some(budget)).map_err(|e|e.to_string())?;
        Ok(Self(stream,budget))
    }

    pub fn call(&mut self, request: &[u8]) -> Result<String,String> {
        if request.len()<2 || request.len()>MAX_FRAME || request.last()!=Some(&0) ||
            request[..request.len()-1].contains(&0) {
            return Err("invalid device request frame".into());
        }
        self.0.write_all(request).map_err(|e|e.to_string())?;
        let deadline=Instant::now()+self.1;
        let mut response=Vec::new();
        let mut chunk=[0u8;512];
        loop {
            let remain=deadline.saturating_duration_since(Instant::now());
            if remain.is_zero() {return Err("device response timed out".into());}
            self.0.set_read_timeout(Some(remain)).map_err(|e|e.to_string())?;
            match self.0.read(&mut chunk) {
                Ok(0)=>return Err("device disconnected before a complete response".into()),
                Ok(n)=>{
                    if response.len()+n>MAX_FRAME {return Err("device response exceeds frame limit".into());}
                    let data=&chunk[..n];
                    if let Some(end)=data.iter().position(|b|*b==0) {
                        if end+1!=n || response.is_empty()&&end==0 {
                            return Err("unexpected bytes in device response frame".into());
                        }
                        response.extend_from_slice(&data[..end]);
                        return String::from_utf8(response).map_err(|_|"device response is not valid UTF-8".into());
                    }
                    response.extend_from_slice(data);
                }
                Err(e) if e.kind()==io::ErrorKind::Interrupted=>continue,
                Err(e) if matches!(e.kind(),io::ErrorKind::TimedOut|io::ErrorKind::WouldBlock)=>
                    return Err("device response timed out".into()),
                Err(e)=>return Err(e.to_string()),
            }
        }
    }
}

impl Drop for FramedTcp {
    fn drop(&mut self) {let _=self.0.shutdown(Shutdown::Both);}
}

#[cfg(any(test,feature="top-ci"))]
struct Session {owner:String,id:u64,io:FramedTcp}
#[cfg(any(test,feature="top-ci"))]
#[derive(Default)]
struct Slot {next:u64,session:Option<Session>}

#[cfg(any(test,feature="top-ci"))]
#[derive(Default)]
pub struct DeviceTransport(Mutex<Slot>);
#[cfg(any(test,feature="top-ci"))]
impl DeviceTransport {
    fn available(&self)->Result<MutexGuard<'_,Slot>,String> {
        self.0.try_lock().map_err(|fault|match fault {
            TryLockError::WouldBlock=>"device already has an active exchange".into(),
            TryLockError::Poisoned(_)=>"device session state is unavailable".into(),
        })
    }
    fn owned<'a>(slot:&'a mut Slot,owner:&str)->Result<Option<&'a mut Session>,String>{
        match slot.session.as_mut() {
            Some(session) if session.owner!=owner=>Err("device session belongs to another project".into()),
            session=>Ok(session),
        }
    }
    pub fn open(&self,owner:&str,peer:SocketAddr)->Result<u64,String>{
        if owner.is_empty()||owner.len()>128||owner.chars().any(char::is_control){return Err("invalid device project owner".into());}
        let mut slot=self.available()?;
        if let Some(current)=Self::owned(&mut slot,owner)? {return Ok(current.id);}
        let io=FramedTcp::connect(peer)?;
        slot.next=slot.next.checked_add(1).ok_or("device session counter exhausted")?;
        let id=slot.next;
        slot.session=Some(Session{owner:owner.into(),id,io});
        Ok(id)
    }
    pub fn current(&self,owner:&str)->Result<Option<u64>,String>{
        let mut slot=self.available()?;
        Ok(Self::owned(&mut slot,owner)?.map(|s|s.id))
    }
    pub fn exchange(&self,owner:&str,generation:u64,bytes:&[u8])->Result<String,String>{
        let mut slot=self.available()?;
        let session=Self::owned(&mut slot,owner)?.ok_or("no connected device session")?;
        if session.id!=generation {return Err("stale device session".into());}
        let result=session.io.call(bytes);
        if result.is_err() {
            // Never reuse a stream after a partial frame or timeout; late data
            // cannot be misread as the next sample. Do not auto-replay requests.
            slot.session=None;
        }
        result
    }
    pub fn close(&self,owner:&str,generation:u64)->Result<bool,String>{
        let mut slot=self.available()?;
        let Some(session)=Self::owned(&mut slot,owner)? else {return Ok(false);};
        if session.id!=generation {return Err("stale device session".into());}
        slot.session=None;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::{Ipv4Addr,TcpListener},thread};

    #[test]
    fn fragmented_reply_reconnect_stale_and_cross_project_are_isolated() {
        let server=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();
        let peer=server.local_addr().unwrap();
        let worker=thread::spawn(move||{
            let (mut first,_)=server.accept().unwrap();
            let mut buf=[0u8;5]; first.read_exact(&mut buf).unwrap(); assert_eq!(&buf,b"READ\0");
            first.write_all(b"4").unwrap();
            thread::sleep(Duration::from_millis(12));
            first.write_all(b"1\0").unwrap();
            first.read_exact(&mut buf).unwrap(); first.write_all(b"9").unwrap(); drop(first);
            let (mut second,_)=server.accept().unwrap();
            second.read_exact(&mut buf).unwrap(); second.write_all(b"42\0").unwrap();
        });
        let device=DeviceTransport::default();
        let a=device.open("original",peer).unwrap();
        assert_eq!(device.open("original",peer).unwrap(),a);
        assert!(device.open("another",peer).is_err());
        assert!(device.exchange("another",a,b"READ\0").is_err());
        assert_eq!(device.exchange("original",a,b"READ\0").unwrap(),"41");
        assert!(device.exchange("original",a,b"READ\0").is_err());
        assert!(device.current("original").unwrap().is_none());
        let b=device.open("original",peer).unwrap();
        assert_ne!(a,b);
        assert!(device.exchange("original",a,b"READ\0").is_err());
        assert!(device.close("original",a).is_err());
        assert_eq!(device.exchange("original",b,b"READ\0").unwrap(),"42");
        assert!(device.close("original",b).unwrap());
        worker.join().unwrap();
    }

    #[test]
    fn ambiguous_bytes_and_non_utf8_do_not_stay_connected(){
        for reply in [b"1\0trailing".as_slice(),b"\xff\0".as_slice()] {
            let server=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();
            let peer=server.local_addr().unwrap();
            let worker=thread::spawn(move||{
                let (mut stream,_)=server.accept().unwrap();
                let mut bytes=[0;5];stream.read_exact(&mut bytes).unwrap();
                stream.write_all(reply).unwrap();
            });
            let device=DeviceTransport::default();
            let id=device.open("one",peer).unwrap();
            assert!(device.exchange("one",id,b"READ\0").is_err());
            assert!(device.current("one").unwrap().is_none());
            worker.join().unwrap();
        }
    }
    #[test]
    fn one_exchange_at_a_time_and_a_late_sample_never_commits() {
        use std::sync::{mpsc,Arc};
        let server=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();
        let peer=server.local_addr().unwrap();
        let (seen,request)=mpsc::channel();
        let worker=thread::spawn(move||{
            let (mut stream,_)=server.accept().unwrap();
            let mut cmd=[0;5];
            stream.read_exact(&mut cmd).unwrap();assert_eq!(&cmd,b"READ\0");
            seen.send(()).unwrap();
            thread::sleep(DEADLINE+Duration::from_millis(75));
            let _=stream.write_all(b"late\0");
        });
        let device=Arc::new(DeviceTransport::default());
        let id=device.open("one",peer).unwrap();
        let second=device.clone();
        let pending=thread::spawn(move||second.exchange("one",id,b"READ\0"));
        request.recv_timeout(DEADLINE).unwrap();
        assert!(device.exchange("one",id,b"READ\0").unwrap_err().contains("active exchange"));
        assert!(pending.join().unwrap().unwrap_err().contains("timed out"));
        assert!(device.current("one").unwrap().is_none());
        worker.join().unwrap();
    }

}
