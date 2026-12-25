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

const MAX_SAFE:u64=9_007_199_254_740_991;
const MAX_REQUEST:usize=2048;
const PAGE_CAP:usize=256*1024;
const ROW_CAP:usize=96*1024;
const HEADER_CAP:usize=32*1024;
const MAX_REPLY:usize=PAGE_CAP+HEADER_CAP;
const HEARTBEAT:Duration=Duration::from_secs(1);
const IO_LIMIT:Duration=Duration::from_secs(4);
const MAX_LEASE:Duration=Duration::from_secs(2*60*60);

fn id(s:&str)->bool{!s.is_empty()&&s.len()<=160&&!s.chars().any(char::is_control)}
#[derive(Debug,Clone,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(super) struct ParentScope {
    project_id:String,tab_id:String,mount:u64,
}
impl ParentScope {
    pub(super) fn checked(project_id:String,tab_id:String,mount:u64)->Option<Self>{
        (id(&project_id)&&id(&tab_id)&&(1..=MAX_SAFE).contains(&mount))
            .then_some(Self{project_id,tab_id,mount})
    }
}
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
    let project=&request.scope.project_id;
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
    retired:watch::Receiver<bool>,
    stop:watch::Sender<bool>,
    expiry:Instant,
}
impl ParentLease {
    /// The future native helper caller must supply OS-inherited pipe ends
    /// of its authenticated, locally approved exact parent. This private
    /// seam does not create a listener or authorize an Electron renderer.
    pub(super) fn open<R,W>(reader:R,writer:W,scope:ParentScope,expiry:Instant)->Option<Self>
        where R:AsyncRead+Unpin+Send+'static,W:AsyncWrite+Unpin+Send+'static
    {
        let now=Instant::now();
        if expiry<=now||expiry>now+MAX_LEASE||ParentScope::checked(scope.project_id.clone(),scope.tab_id.clone(),scope.mount).is_none(){return None}
        let mut lease=[0;32];getrandom::fill(&mut lease).ok()?;
        if lease==[0;32]{return None}
        let (work,requests)=mpsc::channel(1);
        let (retire,retired)=watch::channel(false);
        let (stop,stopped)=watch::channel(false);
        tokio::spawn(run(reader,writer,scope,lease,expiry,requests,retire,stopped));
        Some(Self{work,retired,stop,expiry})
    }
    pub(super) fn stop(&self){self.stop.send_replace(true);}
    async fn request(&self,operation:Operation,deadline:Instant)->Option<Delivered>{
        if !self.current()||Instant::now()>=deadline{return None}
        let (answer,reply)=oneshot::channel();
        self.work.try_send(Work{operation,deadline,answer}).ok()?;
        let mut retired=self.retired.clone();
        let mut stop=self.stop.subscribe();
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
    mut requests:mpsc::Receiver<Work>,retire:watch::Sender<bool>,mut stopped:watch::Receiver<bool>)
where R:AsyncRead+Unpin,W:AsyncWrite+Unpin{
    let mut sequence=0u64;
    let mut tick=tokio::time::interval(HEARTBEAT);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    while Instant::now()<expiry&&!*stopped.borrow(){
        let (operation,deadline,answer)=tokio::select!{biased;
            _=stopped.wait_for(|flag|*flag)=>break,
            _=tokio::time::sleep_until(expiry)=>break,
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
                match wrong{0=>wrong_reply.scope.mount+=1,1=>wrong_reply.sequence+=1,2=>wrong_reply.lease[0]^=1,3=>wrong_reply.scope.project_id="other".into(),_=>wrong_reply.scope.tab_id="other-tab".into()}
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
