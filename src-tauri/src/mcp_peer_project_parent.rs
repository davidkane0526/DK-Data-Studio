//! Fixed helper-side parent channel for the future Electron transport.
//! An already-consented native parent owns the inherited pipe and exact
//! current-project mount. No process launch, listener, renderer bridge,
//! shell command, URL, path, storage or arbitrary remote dispatch here.
use super::wire::ReadLease;
use crate::lan_project_projection::Projection;
use crate::lan_project_snapshot::{Page,ProjectIndexPage,WorkflowIndex};
use serde::{Deserialize,Serialize};
use serde_json::Value;
use std::{future::Future,time::Duration};
use tokio::{io::{AsyncRead,AsyncReadExt,AsyncWrite,AsyncWriteExt},sync::{mpsc,oneshot,watch},time::{timeout_at,Instant}};

const MAX_REQUEST:usize=2048;
const PAGE_CAP:usize=256*1024;
const ROW_CAP:usize=96*1024;
const HEADER_CAP:usize=32*1024;
const MAX_REPLY:usize=PAGE_CAP+HEADER_CAP;
const HEARTBEAT:Duration=Duration::from_secs(1);
const IO_LIMIT:Duration=Duration::from_secs(4);
const MAX_LEASE:Duration=Duration::from_secs(2*60*60);
const DATA_QUEUE:usize=4;
const ATTEST_QUEUE:usize=2;

use crate::mcp_peer_project_scope::{id,MAX_SAFE};
pub(super) use crate::mcp_peer_project_scope::ParentScope;
#[derive(Debug,Clone,PartialEq,Eq,Serialize,Deserialize)]
#[serde(tag="kind",rename_all="snake_case",deny_unknown_fields)]
enum Operation {
    Attest{},
    Index{offset:u64,revision:Option<u64>},
    Workflows{offset:u64,revision:Option<u64>},
    Rows{artifact_id:String,lifetime:u64,revision:u64,start:u64,limit:u8},
}
impl Operation {
    fn projection(p:Projection)->Option<Self>{
        let cursor=|offset:u64,revision:Option<u64>| offset<=100_000&&(offset==0||revision.is_some())&&revision.is_none_or(|r|r<=MAX_SAFE);
        match p {
            Projection::Index{offset,revision} if cursor(offset,revision)=>Some(Self::Index{offset,revision}),
            Projection::Workflows{offset,revision} if cursor(offset,revision)=>Some(Self::Workflows{offset,revision}),
            Projection::Rows{artifact_id,lifetime:Some(lifetime),revision,start,limit}
                if id(&artifact_id)&&(1..=MAX_SAFE).contains(&lifetime)&&lifetime<=revision&&revision<=MAX_SAFE&&start<=MAX_SAFE&&(1..=100).contains(&limit)=>
                Some(Self::Rows{artifact_id,lifetime,revision,start,limit}),
            _=>None,
        }
    }
}
#[derive(Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {lease:[u8;32],sequence:u64,scope:ParentScope,operation:Operation}
#[derive(Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Reply {lease:[u8;32],sequence:u64,scope:ParentScope,result:ReplyKind}
#[derive(Debug,Serialize,Deserialize)]
#[serde(tag="kind",rename_all="snake_case",deny_unknown_fields)]
enum ReplyKind {
    Attested{},
    Index{payload:Value},
    Workflows{payload:Value},
    Rows{header:Value,payload:Value},
    Unavailable{},
    Revoked{},
}
enum Delivered {Attested,Data(Vec<u8>),Unavailable}
fn bounded_json(v:Value,limit:usize)->Option<Vec<u8>>{
    let bytes=serde_json::to_vec(&v).ok()?;
    (bytes.len()<=limit).then_some(bytes)
}
fn validate(request:&Request,reply:Reply)->Option<Delivered>{
    if reply.lease!=request.lease||reply.sequence!=request.sequence||reply.scope!=request.scope{return None}
    let project=request.scope.project_id();
    match (&request.operation,reply.result){
        (Operation::Attest{},ReplyKind::Attested{})=>Some(Delivered::Attested),
        (Operation::Index{offset,revision},ReplyKind::Index{payload})=>{
            let raw=bounded_json(payload,PAGE_CAP)?;
            let checked=ProjectIndexPage::checked(&raw,project,*offset,*revision)?;
            Some(Delivered::Data(serde_json::to_vec(&checked).ok()?))
        },
        (Operation::Workflows{offset,revision},ReplyKind::Workflows{payload})=>{
            let raw=bounded_json(payload,PAGE_CAP)?;
            let checked=WorkflowIndex::checked(&raw,project,*offset,*revision)?;
            Some(Delivered::Data(serde_json::to_vec(&checked).ok()?))
        },
        (Operation::Rows{artifact_id,lifetime,revision,start,limit},ReplyKind::Rows{header,payload})=>{
            let header=bounded_json(header,HEADER_CAP)?;
            let raw=bounded_json(payload,ROW_CAP)?;
            let checked=Page::checked_public_range(&raw,std::str::from_utf8(&header).ok()?,project,artifact_id,*lifetime,*revision,*start,*limit)?;
            Some(Delivered::Data(serde_json::to_vec(&checked).ok()?))
        },
        (Operation::Index{..}|Operation::Workflows{..}|Operation::Rows{..},ReplyKind::Unavailable{})=>Some(Delivered::Unavailable),
        _=>None,
    }
}

async fn write_frame<W:AsyncWrite+Unpin,T:Serialize>(writer:&mut W,value:&T,cap:usize)->Option<()>{
    let bytes=serde_json::to_vec(value).ok()?;
    if bytes.is_empty()||bytes.len()>cap{return None}
    writer.write_u32(bytes.len() as u32).await.ok()?;
    writer.write_all(&bytes).await.ok()?;
    writer.flush().await.ok()
}
async fn read_frame<R:AsyncRead+Unpin,T:for<'de> Deserialize<'de>>(reader:&mut R,cap:usize)->Option<T>{
    let size=reader.read_u32().await.ok()? as usize;
    if size==0||size>cap{return None}
    let mut bytes=vec![0;size];
    reader.read_exact(&mut bytes).await.ok()?;
    serde_json::from_slice(&bytes).ok()
}
async fn exchange<R:AsyncRead+Unpin,W:AsyncWrite+Unpin>(reader:&mut R,writer:&mut W,request:&Request)->Option<Delivered>{
    write_frame(writer,request,MAX_REQUEST).await?;
    let reply:Reply=read_frame(reader,MAX_REPLY).await?;
    validate(request,reply)
}

struct Work {operation:Operation,deadline:Instant,answer:oneshot::Sender<Option<Delivered>>}
#[derive(Clone)]
pub(super) struct ParentLease {
    work:mpsc::Sender<Work>,
    attest:mpsc::Sender<Work>,
    retired:watch::Receiver<bool>,
    stop:watch::Sender<bool>,
    expiry:Instant,
    scope:ParentScope,
}
impl ParentLease {
    /// The future native helper caller must supply OS-inherited pipe ends
    /// of its authenticated, locally approved exact parent. This private
    /// seam does not create a listener or authorize an Electron renderer.
    pub(super) fn open<R,W>(reader:R,writer:W,scope:ParentScope,expiry:Instant)->Option<Self>
        where R:AsyncRead+Unpin+Send+'static,W:AsyncWrite+Unpin+Send+'static
    {
        let now=Instant::now();
        if expiry<=now||expiry>now+MAX_LEASE||!scope.valid(){return None}
        let mut lease=[0;32];getrandom::fill(&mut lease).ok()?;
        if lease==[0;32]{return None}
        let (work,requests)=mpsc::channel(DATA_QUEUE);
        let (attest,attestations)=mpsc::channel(ATTEST_QUEUE);
        let (retire,retired)=watch::channel(false);
        let (stop,stopped)=watch::channel(false);
        tokio::spawn(run(reader,writer,scope.clone(),lease,expiry,requests,attestations,retire,stopped));
        Some(Self{work,attest,retired,stop,expiry,scope})
    }
    pub(super) fn scope(&self)->&ParentScope{&self.scope}
    pub(super) fn stop(&self){self.stop.send_replace(true);}
    async fn request(&self,operation:Operation,deadline:Instant)->Option<Delivered>{
        if !self.current()||Instant::now()>=deadline{return None}
        let (answer,reply)=oneshot::channel();
        let queue=if matches!(&operation,Operation::Attest{}){&self.attest}else{&self.work};
        let mut retired=self.retired.clone();
        let mut stop=self.stop.subscribe();
        // Bounded queue admission waits only within the caller's deadline.
        // Being behind other valid local projections is not scope revocation.
        tokio::select!{biased;
            _=retired.wait_for(|flag|*flag)=>return None,
            _=stop.wait_for(|flag|*flag)=>return None,
            queued=timeout_at(deadline,queue.send(Work{operation,deadline,answer}))=>queued.ok()?.ok()?,
        }
        let delivered=tokio::select!{biased;
            _=retired.wait_for(|flag|*flag)=>None,
            _=stop.wait_for(|flag|*flag)=>None,
            result=timeout_at(deadline,reply)=>result.ok()?.ok()?,
        }?;
        self.current().then_some(delivered)
    }
}
impl ReadLease for ParentLease {
    fn current(&self)->bool{
        Instant::now()<self.expiry&&self.retired.has_changed().is_ok()&&!*self.retired.borrow()&&!*self.stop.borrow()
    }
    fn retired(&self)->watch::Receiver<bool>{self.retired.clone()}
    fn confirmed(&self,deadline:Instant)->impl Future<Output=bool>+Send{
        async move{matches!(self.request(Operation::Attest{},deadline).await,Some(Delivered::Attested))}
    }
    fn read(&self,request:Projection,deadline:Instant)->impl Future<Output=Option<Vec<u8>>>+Send{
        async move{match self.request(Operation::projection(request)?,deadline).await?{
            Delivered::Data(bytes)=>Some(bytes),_=>None,
        }}
    }
}
async fn run<R,W>(mut reader:R,mut writer:W,scope:ParentScope,lease:[u8;32],expiry:Instant,
    mut requests:mpsc::Receiver<Work>,mut attestations:mpsc::Receiver<Work>,retire:watch::Sender<bool>,mut stopped:watch::Receiver<bool>)
where R:AsyncRead+Unpin,W:AsyncWrite+Unpin{
    let mut sequence=0u64;
    let mut tick=tokio::time::interval(HEARTBEAT);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    while Instant::now()<expiry&&!*stopped.borrow(){
        let (operation,deadline,answer)=tokio::select!{biased;
            _=stopped.wait_for(|flag|*flag)=>break,
            _=tokio::time::sleep_until(expiry)=>break,
            // Owner-current checks bypass queued data, but never overlap the
            // one exact native projection exchange already in flight.
            next=attestations.recv()=>{let Some(work)=next else{break};(work.operation,work.deadline,Some(work.answer))},
            next=requests.recv()=>{let Some(work)=next else{break};(work.operation,work.deadline,Some(work.answer))},
            _=tick.tick()=>(Operation::Attest{},expiry,None),
        };
        if Instant::now()>=deadline{
            if let Some(answer)=answer{let _=answer.send(None);}
            continue
        }
        let Some(next)=sequence.checked_add(1).filter(|v|*v<=MAX_SAFE) else{break};
        sequence=next;
        let request=Request{lease,sequence,scope:scope.clone(),operation};
        let end=expiry.min(deadline).min(Instant::now()+IO_LIMIT);
        let result=tokio::select!{biased;
            _=stopped.wait_for(|flag|*flag)=>None,
            result=timeout_at(end,exchange(&mut reader,&mut writer,&request))=>result.ok().flatten(),
        };
        if result.is_none(){
            retire.send_replace(true);
            if let Some(answer)=answer{let _=answer.send(None);}
            break
        }
        if let Some(answer)=answer{let _=answer.send(result);}
    }
    retire.send_replace(true);
    let _=tokio::time::timeout(Duration::from_secs(1),writer.shutdown()).await;
}

// One in-memory adapter for the existing exact parent protocol. The OS
// owner router may carry only these bounded projection request/reply bytes on
// its dedicated namespace while servicing a local native consent separately.
pub(crate) struct ParentProjectionBridge{
    lease:ParentLease,
    outgoing:mpsc::Receiver<Vec<u8>>,
    incoming:mpsc::Sender<Vec<u8>>,
    waiting:std::sync::Arc<std::sync::atomic::AtomicBool>,
}
impl ParentProjectionBridge{
    pub(crate) fn open(scope:ParentScope,expiry:Instant)->Option<Self>{
        let (inner,outer)=tokio::io::duplex(MAX_REPLY+MAX_REQUEST+8);
        let (reader,writer)=tokio::io::split(inner);
        let lease=ParentLease::open(reader,writer,scope,expiry)?;
        let (outgoing,out)=mpsc::channel(1);
        let (incoming,replies)=mpsc::channel(1);
        let waiting=std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        tokio::spawn(bridge_projection_frames(outer,lease.clone(),outgoing,replies,waiting.clone()));
        Some(Self{lease,outgoing:out,incoming,waiting})
    }
    pub(super) fn lease(&self)->ParentLease{self.lease.clone()}
    pub(crate) fn current(&self)->bool{self.lease.current()}
    pub(crate) async fn confirmed(&self,deadline:Instant)->bool{self.lease.confirmed(deadline).await}
    pub(crate) async fn next_request(&mut self)->Option<Vec<u8>>{
        if !self.current(){return None}
        let request=self.outgoing.recv().await?;
        self.current().then_some(request)
    }
    pub(crate) fn reply(&self,bytes:Vec<u8>)->bool{
        use std::sync::atomic::Ordering;
        if !self.current()||bytes.is_empty()||bytes.len()>MAX_REPLY||!self.waiting.swap(false,Ordering::AcqRel)||self.incoming.try_send(bytes).is_err(){
            self.lease.stop();return false
        }
        true
    }
    pub(crate) fn stop(&self){self.lease.stop();self.waiting.store(false,std::sync::atomic::Ordering::Release)}
}
impl Drop for ParentProjectionBridge{fn drop(&mut self){self.stop()}}
async fn bridge_projection_frames(stream:tokio::io::DuplexStream,lease:ParentLease,outgoing:mpsc::Sender<Vec<u8>>,mut incoming:mpsc::Receiver<Vec<u8>>,waiting:std::sync::Arc<std::sync::atomic::AtomicBool>){
    use std::sync::atomic::Ordering;
    let (mut reader,mut writer)=tokio::io::split(stream);
    let mut stopped=lease.stop.subscribe();let mut retired=lease.retired();
    loop{
        let request=tokio::select!{biased;
            _=stopped.wait_for(|v|*v)=>None,
            _=retired.wait_for(|v|*v)=>None,
            value=async{
                let n=reader.read_u32().await.ok()? as usize;
                if n==0||n>MAX_REQUEST{return None}
                let mut bytes=vec![0;n];reader.read_exact(&mut bytes).await.ok()?;Some(bytes)
            }=>value,
        };
        let Some(request)=request else{break};
        if !lease.current()||waiting.swap(true,Ordering::AcqRel)||outgoing.try_send(request).is_err(){break}
        let reply=tokio::select!{biased;
            _=stopped.wait_for(|v|*v)=>None,
            _=retired.wait_for(|v|*v)=>None,
            value=incoming.recv()=>value,
        };
        let Some(reply)=reply else{break};
        if !lease.current()||reply.is_empty()||reply.len()>MAX_REPLY{break}
        let written=tokio::select!{biased;
            _=stopped.wait_for(|v|*v)=>false,
            _=retired.wait_for(|v|*v)=>false,
            value=async{
                writer.write_u32(reply.len() as u32).await?;
                writer.write_all(&reply).await?;
                writer.flush().await
            }=>value.is_ok(),
        };
        if !written{break}
    }
    waiting.store(false,Ordering::Release);lease.stop();
}

#[cfg(test)]
mod tests{
    use super::*;
    use tokio::{io::{duplex,split},sync::Notify,time::timeout};
    use std::sync::Arc;
    const HEADER:&str=r#"{"id":"iv","name":"Sampling","classification":"dkts-committed","lifetime":1,"revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}"#;
    const INDEX:&str=r#"{"projectId":"project","revision":2,"total":1,"offset":0,"nextOffset":null,"omittedTableCount":0,"legacyTableCount":0,"tables":[{"id":"iv","name":"Sampling","classification":"dkts-committed","lifetime":1,"revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}]}"#;
    const WORKFLOWS:&str=r#"{"projectId":"project","revision":2,"total":1,"offset":0,"omitted":0,"nextOffset":null,"rows":[{"workflowId":"flow","workflowName":"Test flow","test":{"id":"test","name":"Sweep","testType":"dc"}}]}"#;
    const ROWS:&str=r#"{"artifactId":"iv","revision":2,"start":0,"values":[[-3.5]]}"#;
    fn scope()->ParentScope{ParentScope::checked("project".into(),"tab-a".into(),8).unwrap()}
    fn deadline()->Instant{Instant::now()+Duration::from_secs(5)}
    fn value(raw:&str)->Value{serde_json::from_str(raw).unwrap()}
    fn rows(revision:u64)->Projection{Projection::Rows{artifact_id:"iv".into(),lifetime:Some(1),revision,start:0,limit:1}}
    fn reply(request:&Request,result:ReplyKind)->Reply{
        Reply{lease:request.lease,sequence:request.sequence,scope:request.scope.clone(),result}
    }
    fn record(request:&Request,last:&mut u64,pin:&mut Option<[u8;32]>){
        assert_eq!(request.sequence,*last+1);
        *last=request.sequence;
        assert_eq!(request.scope,scope());assert_ne!(request.lease,[0;32]);
        if let Some(key)=pin{assert_eq!(*key,request.lease)}else{*pin=Some(request.lease)}
    }
    async fn retired(lease:&ParentLease){
        let mut channel=lease.retired();
        timeout(Duration::from_secs(3),channel.wait_for(|flag|*flag)).await.unwrap().unwrap();
        assert!(!lease.current());
    }
    #[tokio::test]
    async fn bounded_projection_bridge_preserves_inner_schema_and_eof_retires(){
        let mut bridge=ParentProjectionBridge::open(scope(),Instant::now()+Duration::from_secs(20)).unwrap();
        let lease=bridge.lease();
        let raw=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
        let first:Request=serde_json::from_slice(&raw).unwrap();assert_eq!(first.operation,Operation::Attest{});
        assert!(bridge.reply(serde_json::to_vec(&reply(&first,ReplyKind::Attested{})).unwrap()));
        let request=tokio::spawn({let lease=lease.clone();async move{lease.read(Projection::Index{offset:0,revision:None},deadline()).await}});
        let data=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
        let next:Request=serde_json::from_slice(&data).unwrap();assert!(matches!(next.operation,Operation::Index{..}));
        assert!(bridge.reply(serde_json::to_vec(&reply(&next,ReplyKind::Index{payload:value(INDEX)})).unwrap()));
        assert!(request.await.unwrap().is_some());
        let request=tokio::spawn({let lease=lease.clone();async move{lease.read(Projection::Index{offset:0,revision:None},deadline()).await}});
        let data=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
        let next:Request=serde_json::from_slice(&data).unwrap();
        // Raw extra field is not normalized away by the bridge; exact inner
        // parser rejects it and the already opened lease retires.
        let mut bad=serde_json::to_value(reply(&next,ReplyKind::Unavailable{})).unwrap();
        bad["result"]["approved"]=serde_json::json!(true);
        assert!(bridge.reply(serde_json::to_vec(&bad).unwrap()));
        assert!(request.await.unwrap().is_none());retired(&lease).await;
        drop(bridge);assert!(!lease.current());
    }
    #[tokio::test]
    async fn bounded_parent_queue_prioritizes_live_attestation_without_false_revocation(){
        let mut bridge=ParentProjectionBridge::open(scope(),Instant::now()+Duration::from_secs(20)).unwrap();
        let lease=bridge.lease();
        let raw=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
        let first:Request=serde_json::from_slice(&raw).unwrap();
        assert!(bridge.reply(serde_json::to_vec(&reply(&first,ReplyKind::Attested{})).unwrap()));
        let first_data=tokio::spawn({let lease=lease.clone();async move{lease.read(Projection::Index{offset:0,revision:None},deadline()).await}});
        let raw=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
        let active:Request=serde_json::from_slice(&raw).unwrap();assert!(matches!(active.operation,Operation::Index{..}));
        let second_data=tokio::spawn({let lease=lease.clone();async move{lease.read(Projection::Workflows{offset:0,revision:None},deadline()).await}});
        let attest_a=tokio::spawn({let lease=lease.clone();async move{lease.confirmed(deadline()).await}});
        let attest_b=tokio::spawn({let lease=lease.clone();async move{lease.confirmed(deadline()).await}});
        timeout(Duration::from_secs(1),async{while lease.attest.capacity()!=0||lease.work.capacity()==DATA_QUEUE{tokio::task::yield_now().await;}}).await.unwrap();
        assert!(bridge.reply(serde_json::to_vec(&reply(&active,ReplyKind::Index{payload:value(INDEX)})).unwrap()));
        for _ in 0..2{
            let raw=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
            let request:Request=serde_json::from_slice(&raw).unwrap();assert_eq!(request.operation,Operation::Attest{});
            assert!(bridge.reply(serde_json::to_vec(&reply(&request,ReplyKind::Attested{})).unwrap()));
        }
        let raw=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
        let request:Request=serde_json::from_slice(&raw).unwrap();assert!(matches!(request.operation,Operation::Workflows{..}));
        assert!(bridge.reply(serde_json::to_vec(&reply(&request,ReplyKind::Workflows{payload:value(WORKFLOWS)})).unwrap()));
        assert!(first_data.await.unwrap().is_some());assert!(second_data.await.unwrap().is_some());
        assert!(attest_a.await.unwrap());assert!(attest_b.await.unwrap());assert!(lease.current());
        drop(bridge);retired(&lease).await;
    }
    #[tokio::test]
    async fn bounded_parent_busy_admission_timeout_does_not_retire_current_scope(){
        let mut bridge=ParentProjectionBridge::open(scope(),Instant::now()+Duration::from_secs(20)).unwrap();
        let lease=bridge.lease();
        let raw=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
        let first:Request=serde_json::from_slice(&raw).unwrap();assert!(bridge.reply(serde_json::to_vec(&reply(&first,ReplyKind::Attested{})).unwrap()));
        let active=tokio::spawn({let lease=lease.clone();async move{lease.read(Projection::Index{offset:0,revision:None},deadline()).await}});
        let _=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
        let mut queued=Vec::new();
        for _ in 0..DATA_QUEUE{let lease=lease.clone();queued.push(tokio::spawn(async move{lease.read(Projection::Index{offset:0,revision:None},deadline()).await}));}
        timeout(Duration::from_secs(1),async{while lease.work.capacity()!=0{tokio::task::yield_now().await;}}).await.unwrap();
        assert!(lease.read(Projection::Index{offset:0,revision:None},Instant::now()+Duration::from_millis(30)).await.is_none());
        assert!(lease.current());
        drop(bridge);assert!(active.await.unwrap().is_none());for task in queued{assert!(task.await.unwrap().is_none());}
        retired(&lease).await;
    }
    #[tokio::test]
    async fn bounded_projection_bridge_drop_retires_inflight_and_exact_waiter(){
        let mut bridge=ParentProjectionBridge::open(scope(),Instant::now()+Duration::from_secs(20)).unwrap();
        let lease=bridge.lease();
        let raw=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
        let att:Request=serde_json::from_slice(&raw).unwrap();
        assert!(bridge.reply(serde_json::to_vec(&reply(&att,ReplyKind::Attested{})).unwrap()));
        let request=tokio::spawn({let lease=lease.clone();async move{lease.read(Projection::Index{offset:0,revision:None},deadline()).await}});
        let _=timeout(Duration::from_secs(2),bridge.next_request()).await.unwrap().unwrap();
        drop(bridge);
        assert!(timeout(Duration::from_secs(2),request).await.unwrap().unwrap().is_none());
        retired(&lease).await;
    }
    #[test]
    fn parent_zero_field_variants_preserve_exact_wire_and_reject_extra_fields(){
        assert_eq!(serde_json::to_value(Operation::Attest{}).unwrap(),serde_json::json!({"kind":"attest"}));
        assert_eq!(serde_json::from_str::<Operation>(r#"{"kind":"attest"}"#).unwrap(),Operation::Attest{});
        assert!(serde_json::from_str::<Operation>(r#"{"kind":"attest","approved":true}"#).is_err());
        for (kind,reply) in [("attested",ReplyKind::Attested{}),("unavailable",ReplyKind::Unavailable{}),("revoked",ReplyKind::Revoked{})]{
            assert_eq!(serde_json::to_value(reply).unwrap(),serde_json::json!({"kind":kind}));
            assert!(serde_json::from_value::<ReplyKind>(serde_json::json!({"kind":kind})).is_ok());
            assert!(serde_json::from_value::<ReplyKind>(serde_json::json!({"kind":kind,"url":"other"})).is_err(),"extra field accepted in {kind}");
        }
    }
    #[tokio::test]
    async fn parent_channel_exact_scope_fixed_typed_reads_and_unavailable_revision(){
        let (helper,parent)=duplex(MAX_REPLY+MAX_REQUEST);
        let (hr,hw)=split(helper);let (mut pr,mut pw)=split(parent);
        let lease=ParentLease::open(hr,hw,scope(),Instant::now()+Duration::from_secs(20)).unwrap();
        let task=tokio::spawn(async move{
            let (mut last,mut pin)=(0,None);
            while let Some(request)=read_frame::<_,Request>(&mut pr,MAX_REQUEST).await{
                record(&request,&mut last,&mut pin);
                let result=match &request.operation{
                    Operation::Attest{}=>ReplyKind::Attested{},
                    Operation::Index{offset:0,revision:None}=>ReplyKind::Index{payload:value(INDEX)},
                    Operation::Workflows{offset:0,revision:None}=>ReplyKind::Workflows{payload:value(WORKFLOWS)},
                    Operation::Rows{artifact_id,lifetime:1,revision:2,start:0,limit:1} if artifact_id=="iv"=>
                        ReplyKind::Rows{header:value(HEADER),payload:value(ROWS)},
                    Operation::Rows{revision:3,..}=>ReplyKind::Unavailable{},
                    _=>panic!("Unexpected parent request"),
                };
                if write_frame(&mut pw,&reply(&request,result),MAX_REPLY).await.is_none(){break}
            }
        });
        assert!(lease.confirmed(deadline()).await);
        let index=lease.read(Projection::Index{offset:0,revision:None},deadline()).await.unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&index).unwrap(),value(INDEX));
        let flow=lease.read(Projection::Workflows{offset:0,revision:None},deadline()).await.unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&flow).unwrap(),value(WORKFLOWS));
        let read=lease.read(rows(2),deadline()).await.unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&read).unwrap(),value(ROWS));
        assert!(lease.read(rows(3),deadline()).await.is_none());assert!(lease.current());
        assert!(lease.read(Projection::Catalog,deadline()).await.is_none());
        lease.stop();retired(&lease).await;
        timeout(Duration::from_secs(3),task).await.unwrap().unwrap();
    }
    #[tokio::test]
    async fn parent_channel_rejects_wrong_mount_sequence_or_lease_before_data(){
        for wrong in 0..5{
            let (helper,parent)=duplex(MAX_REPLY+MAX_REQUEST);
            let (hr,hw)=split(helper);let (mut pr,mut pw)=split(parent);
            let lease=ParentLease::open(hr,hw,scope(),Instant::now()+Duration::from_secs(20)).unwrap();
            let task=tokio::spawn(async move{
                let request:Request=read_frame(&mut pr,MAX_REQUEST).await.unwrap();
                let mut wrong_reply=reply(&request,ReplyKind::Attested{});
                match wrong{0=>wrong_reply.scope=ParentScope::checked("project".into(),"tab-a".into(),9).unwrap(),1=>wrong_reply.sequence+=1,2=>wrong_reply.lease[0]^=1,3=>wrong_reply.scope=ParentScope::checked("other".into(),"tab-a".into(),8).unwrap(),_=>wrong_reply.scope=ParentScope::checked("project".into(),"other-tab".into(),8).unwrap()}
                write_frame(&mut pw,&wrong_reply,MAX_REPLY).await.unwrap();
            });
            assert!(!lease.confirmed(deadline()).await);
            retired(&lease).await;task.await.unwrap();
        }
    }
    #[tokio::test]
    async fn parent_channel_eof_or_explicit_stop_retires_inflight_owner_read(){
        for stop in [false,true]{
            let (helper,parent)=duplex(MAX_REPLY+MAX_REQUEST);
            let (hr,hw)=split(helper);let (mut pr,mut pw)=split(parent);
            let lease=ParentLease::open(hr,hw,scope(),Instant::now()+Duration::from_secs(20)).unwrap();
            let entered=Arc::new(Notify::new());let observed=entered.clone();
            let task=tokio::spawn(async move{
                while let Some(request)=read_frame::<_,Request>(&mut pr,MAX_REQUEST).await{
                    if request.operation==(Operation::Attest{}){
                        if write_frame(&mut pw,&reply(&request,ReplyKind::Attested{}),MAX_REPLY).await.is_none(){break}
                    }else{
                        assert!(matches!(&request.operation,Operation::Rows{..}));
                        observed.notify_one();
                        if stop{std::future::pending::<()>().await;}
                        break
                    }
                }
            });
            assert!(lease.confirmed(deadline()).await);
            let pending=lease.clone();
            let read=tokio::spawn(async move{pending.read(rows(2),deadline()).await});
            timeout(Duration::from_secs(3),entered.notified()).await.unwrap();
            if stop{lease.stop();}
            assert!(timeout(Duration::from_secs(3),read).await.unwrap().unwrap().is_none());
            retired(&lease).await;
            if stop{task.abort();}else{task.await.unwrap();}
        }
    }
    #[test]
    fn parent_operation_schema_has_no_command_url_path_or_unbound_range(){
        for bad in [
            serde_json::json!({"kind":"shell","command":"cmd"}),
            serde_json::json!({"kind":"index","offset":0,"revision":null,"url":"http://other"}),
            serde_json::json!({"kind":"workflows","offset":0,"revision":null,"path":"private"}),
            serde_json::json!({"kind":"rows","artifact_id":"iv","revision":2,"start":0,"limit":1}),
        ]{assert!(serde_json::from_value::<Operation>(bad).is_err());}
        assert!(Operation::projection(Projection::Catalog).is_none());
        assert!(Operation::projection(Projection::Rows{artifact_id:"iv".into(),lifetime:None,revision:2,start:0,limit:1}).is_none());
        assert!(ParentScope::checked("project".into(),"tab-a".into(),0).is_none());
    }
    #[tokio::test]
    async fn parent_channel_idle_eof_retires_without_a_new_remote_read(){
        let (helper,parent)=duplex(MAX_REPLY+MAX_REQUEST);
        let (hr,hw)=split(helper);let (mut pr,mut pw)=split(parent);
        let lease=ParentLease::open(hr,hw,scope(),Instant::now()+Duration::from_secs(20)).unwrap();
        let (last,close)=oneshot::channel::<()>();
        let task=tokio::spawn(async move{
            let mut close=close;
            loop{
                let next=tokio::select!{biased; _=&mut close=>break, request=read_frame::<_,Request>(&mut pr,MAX_REQUEST)=>request};
                let Some(request)=next else{break};
                assert_eq!(request.operation,Operation::Attest{});
                write_frame(&mut pw,&reply(&request,ReplyKind::Attested{}),MAX_REPLY).await.unwrap();
            }
        });
        assert!(lease.confirmed(deadline()).await);assert!(lease.current());
        last.send(()).unwrap();task.await.unwrap();
        retired(&lease).await;
    }
    #[tokio::test]
    async fn parent_channel_rejects_invalid_row_header_dimensions_and_oversize_frame(){
        for bad in 0..3{
            let (helper,parent)=duplex(MAX_REPLY+MAX_REQUEST);
            let (hr,hw)=split(helper);let (mut pr,mut pw)=split(parent);
            let lease=ParentLease::open(hr,hw,scope(),Instant::now()+Duration::from_secs(20)).unwrap();
            let task=tokio::spawn(async move{
                while let Some(request)=read_frame::<_,Request>(&mut pr,MAX_REQUEST).await{
                    if bad==2{
                        pw.write_u32((MAX_REPLY+1) as u32).await.unwrap();
                        pw.flush().await.unwrap();break
                    }
                    if request.operation==(Operation::Attest{}){
                        if write_frame(&mut pw,&reply(&request,ReplyKind::Attested{}),MAX_REPLY).await.is_none(){break}
                    }else{
                        let mut header=value(HEADER);let mut payload=value(ROWS);
                        if bad==0{header["revision"]=Value::from(3);}else{payload["values"]=serde_json::json!([[-3.5,9.9]]);}
                        write_frame(&mut pw,&reply(&request,ReplyKind::Rows{header,payload}),MAX_REPLY).await.unwrap();break
                    }
                }
            });
            if bad==2{assert!(!lease.confirmed(deadline()).await);}
            else{assert!(lease.confirmed(deadline()).await);assert!(lease.read(rows(2),deadline()).await.is_none());}
            retired(&lease).await;task.await.unwrap();
        }
    }
}
