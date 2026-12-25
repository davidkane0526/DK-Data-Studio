//! Fixed async router for an already established native owner pipe. Separate
//! capacity-limited local command/consent and exact projection lanes; no
//! generic dispatch or JSON normalization. Any invalid/EOF retires all lanes.
use crate::electron_owner_mux::{OwnerMux,ParentFrame,ParentKind,HelperFrame,HelperKind};
use tokio::sync::{mpsc,watch};
const LOCAL_CAP:usize=1;
const PROJECTION_CAP:usize=1;
const OUTBOUND_CAP:usize=2;
type Bytes=Vec<u8>;
fn alive(retired:&watch::Receiver<bool>)->bool{retired.has_changed().is_ok()&&!*retired.borrow()}
async fn next<T>(rx:&mut mpsc::Receiver<T>,retired:&mut watch::Receiver<bool>)->Option<T>{
    if !alive(retired){return None}
    let value=tokio::select!{biased;_=retired.wait_for(|v|*v)=>None,value=rx.recv()=>value}?;
    alive(retired).then_some(value)
}
pub(crate) struct NativeInput{
    input:mpsc::Sender<ParentFrame>,
    stop:watch::Sender<bool>,
    retired:watch::Receiver<bool>,
}
impl NativeInput{
    pub(crate) fn current(&self)->bool{alive(&self.retired)&&!*self.stop.borrow()}
    pub(crate) fn submit(&self,mut frame:ParentFrame,current:&impl Fn()->bool)->bool{
        let deadline=std::time::Instant::now()+std::time::Duration::from_secs(1);
        while self.current()&&current()&&std::time::Instant::now()<deadline{
            match self.input.try_send(frame){
                Ok(())=>return true,
                Err(mpsc::error::TrySendError::Full(value))=>{frame=value;std::thread::sleep(std::time::Duration::from_millis(5));}
                Err(mpsc::error::TrySendError::Closed(_))=>break,
            }
        }
        self.close();false
    }
    pub(crate) fn close(&self){self.stop.send_replace(true);}
}
impl Drop for NativeInput{fn drop(&mut self){self.close()}}
pub(crate) struct RouterIo{
    input:mpsc::Sender<ParentFrame>,
    output:mpsc::Receiver<HelperFrame>,
    stop:watch::Sender<bool>,
    retired:watch::Receiver<bool>,
}
impl RouterIo{
    pub(crate) fn current(&self)->bool{alive(&self.retired)&&!*self.stop.borrow()}
    pub(crate) async fn parent(&mut self,frame:ParentFrame)->bool{
        if !self.current(){return false}
        let sent=tokio::select!{biased;
            _=self.retired.wait_for(|v|*v)=>false,
            result=self.input.send(frame)=>result.is_ok(),
        };
        sent&&self.current()
    }
    pub(crate) async fn helper(&mut self)->Option<HelperFrame>{if !self.current(){return None}let frame=next(&mut self.output,&mut self.retired).await?;self.current().then_some(frame)}
    pub(crate) fn stop(&self){self.stop.send_replace(true);}
    pub(crate) fn retired(&self)->watch::Receiver<bool>{self.retired.clone()}
    pub(crate) fn native_input(&self)->NativeInput{NativeInput{input:self.input.clone(),stop:self.stop.clone(),retired:self.retired.clone()}}
}
impl Drop for RouterIo{fn drop(&mut self){self.stop()}}
pub(crate) struct LocalLink{
    command:mpsc::Receiver<Bytes>,
    consent:mpsc::Receiver<Bytes>,
    outbound:mpsc::Sender<HelperFrame>,
    retired:watch::Receiver<bool>,
    stop:watch::Sender<bool>,
}
impl LocalLink{
    pub(crate) async fn command(&mut self)->Option<Bytes>{next(&mut self.command,&mut self.retired).await}
    pub(crate) async fn consent(&mut self)->Option<Bytes>{next(&mut self.consent,&mut self.retired).await}
    pub(crate) fn close(&self){self.stop.send_replace(true);}
    pub(crate) fn retired(&self)->watch::Receiver<bool>{self.retired.clone()}
    pub(crate) fn prompt(&self,bytes:Bytes)->bool{self.send(HelperKind::ConsentPrompt,bytes)}
    pub(crate) fn reply(&self,bytes:Bytes)->bool{self.send(HelperKind::CommandReply,bytes)}
    fn send(&self,kind:HelperKind,bytes:Bytes)->bool{
        let ok=alive(&self.retired)&&!*self.stop.borrow()&&HelperFrame::checked(kind,bytes).is_some_and(|frame|self.outbound.try_send(frame).is_ok());
        if !ok{self.stop.send_replace(true);}ok
    }
}
pub(crate) struct ProjectionLink{
    reply:mpsc::Receiver<Bytes>,
    outbound:mpsc::Sender<HelperFrame>,
    retired:watch::Receiver<bool>,
    stop:watch::Sender<bool>,
}
impl ProjectionLink{
    pub(crate) async fn reply(&mut self)->Option<Bytes>{next(&mut self.reply,&mut self.retired).await}
    pub(crate) fn close(&self){self.stop.send_replace(true);}
    pub(crate) fn retired(&self)->watch::Receiver<bool>{self.retired.clone()}
    pub(crate) fn request(&self,bytes:Bytes)->bool{
        let ok=alive(&self.retired)&&!*self.stop.borrow()&&HelperFrame::checked(HelperKind::ProjectionRequest,bytes).is_some_and(|frame|self.outbound.try_send(frame).is_ok());
        if !ok{self.stop.send_replace(true);}ok
    }
}
pub(crate) fn start()->(RouterIo,LocalLink,ProjectionLink){
    let (input,parent)=mpsc::channel(1);
    let (helper,output)=mpsc::channel(OUTBOUND_CAP);
    let (command,commands)=mpsc::channel(LOCAL_CAP);
    let (consent,consents)=mpsc::channel(LOCAL_CAP);
    let (local,local_out)=mpsc::channel(LOCAL_CAP);
    let (projection_reply,replies)=mpsc::channel(PROJECTION_CAP);
    let (projection,projection_out)=mpsc::channel(PROJECTION_CAP);
    let (stop,stopped)=watch::channel(false);
    let (retire,retired)=watch::channel(false);
    tokio::spawn(run(parent,helper,command,consent,local_out,projection_reply,projection_out,stopped,retire));
    (RouterIo{input,output,stop:stop.clone(),retired:retired.clone()},LocalLink{command:commands,consent:consents,outbound:local,retired:retired.clone(),stop:stop.clone()},ProjectionLink{reply:replies,outbound:projection,retired,stop})
}
async fn run(mut parent:mpsc::Receiver<ParentFrame>,helper:mpsc::Sender<HelperFrame>,command:mpsc::Sender<Bytes>,consent:mpsc::Sender<Bytes>,mut local:mpsc::Receiver<HelperFrame>,projection_reply:mpsc::Sender<Bytes>,mut projection:mpsc::Receiver<HelperFrame>,mut stopped:watch::Receiver<bool>,retired:watch::Sender<bool>){
    let mut mux=OwnerMux::default();
    loop{
        let ok=tokio::select!{biased;
            _=stopped.wait_for(|v|*v)=>false,
            inbound=parent.recv()=>match inbound{
                Some(frame) if mux.parent(&frame)=>match frame.kind{
                    ParentKind::Command=>command.try_send(frame.payload).is_ok(),
                    ParentKind::ConsentReply=>consent.try_send(frame.payload).is_ok(),
                    ParentKind::ProjectionReply=>projection_reply.try_send(frame.payload).is_ok(),
                },
                _=>false,
            },
            outbound=local.recv()=>match outbound{
                Some(frame) if matches!(frame.kind(),HelperKind::CommandReply|HelperKind::ConsentPrompt)&&mux.helper(&frame)=>helper.try_send(frame).is_ok(),
                _=>false,
            },
            outbound=projection.recv()=>match outbound{
                Some(frame) if frame.kind()==HelperKind::ProjectionRequest&&mux.helper(&frame)=>helper.try_send(frame).is_ok(),
                _=>false,
            },
        };
        if !ok{break}
    }
    mux.close();retired.send_replace(true);
}
#[cfg(test)]
mod tests{
    use super::*;
    use std::time::Duration;
    use tokio::time::timeout;
    fn parent(kind:ParentKind,bytes:&[u8])->ParentFrame{ParentFrame::checked(kind,bytes.to_vec()).unwrap()}
    #[tokio::test]
    async fn actual_bounded_router_services_projection_during_native_consent(){
        let (mut io,mut local,mut projection)=start();
        // The strict consumers see exactly their original bytes.
        let command=b"{\"action\":\"share\"}";
        assert!(io.parent(parent(ParentKind::Command,command)).await);
        assert_eq!(local.command().await.unwrap(),command);
        assert!(local.prompt(b"prompt".to_vec()));
        let first=io.helper().await.unwrap();assert_eq!(first.kind(),HelperKind::ConsentPrompt);
        assert!(projection.request(b"projection-request".to_vec()));
        let request=io.helper().await.unwrap();assert_eq!(request.kind(),HelperKind::ProjectionRequest);
        let raw=b"{\"kind\":\"attested\",\"kind\":\"revoked\"}";
        assert!(io.parent(parent(ParentKind::ProjectionReply,raw)).await);
        assert_eq!(projection.reply().await.unwrap(),raw);
        assert!(io.parent(parent(ParentKind::ConsentReply,b"decision")).await);
        assert_eq!(local.consent().await.unwrap(),b"decision");
        assert!(local.reply(b"typed answer".to_vec()));
        assert_eq!(io.helper().await.unwrap().kind(),HelperKind::CommandReply);
        assert!(io.current());
    }
    #[tokio::test]
    async fn invalid_parallel_local_or_native_owner_eof_retires_both_pending_lanes(){
        for eof in [false,true]{
            let (mut io,mut local,mut projection)=start();let mut retired=io.retired();
            assert!(io.parent(parent(ParentKind::Command,b"one")).await);
            assert_eq!(local.command().await.unwrap(),b"one");
            assert!(projection.request(b"pending".to_vec()));assert_eq!(io.helper().await.unwrap().kind(),HelperKind::ProjectionRequest);
            if eof{drop(io)}else{let _=io.parent(parent(ParentKind::Command,b"two")).await;}
            timeout(Duration::from_secs(1),retired.wait_for(|v|*v)).await.unwrap().unwrap();
            assert!(local.consent().await.is_none());assert!(projection.reply().await.is_none());
        }
    }
}
