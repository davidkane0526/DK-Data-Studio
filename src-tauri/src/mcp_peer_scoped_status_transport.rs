//! Opt-in paired status-only MCP candidate. Two purpose-specific native
//! listeners are created only under a locally granted lease. The receiver
//! exposes standard HTTP on loopback; the provider speaks a private,
//! mutually pinned TLS protocol. No Kernel, files, data, or instrument API.
use super::{Scope,StatusCache,reject,Result};
use super::super::{client_config,server_config,peer_cert,lookup,read_frame,write_frame,Book,Card,DeviceKey,Identity,NAME,DEADLINE,LIMIT,scoped_status_codec as codec};
use std::{net::{Ipv4Addr,SocketAddr,SocketAddrV4},sync::{Arc,atomic::{AtomicBool,Ordering}},time::Duration};
use tokio::{net::{TcpSocket,TcpStream},sync::{Semaphore,watch},task::{JoinHandle,JoinSet},time::{timeout_at,Instant}};
use tokio_rustls::{TlsAcceptor,TlsConnector};
use serde_json::{json,Value};
use ring::rand::{SecureRandom,SystemRandom};
#[path="mcp_peer_scoped_ping_activity.rs"]mod ping_activity;
const ALPN:&[u8]=b"dkds-paired-status-mcp/1";
#[derive(Clone,Copy,PartialEq,Eq)]
enum Purpose{Status,#[cfg(feature="paired-test-context-candidate")] Context,
    #[cfg(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))] SelectedRoutine}
impl Purpose{
    fn alpn(self)->&'static [u8]{match self{Self::Status=>ALPN,#[cfg(feature="paired-test-context-candidate")] Self::Context=>b"dkds-paired-test-context-mcp/1",#[cfg(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))] Self::SelectedRoutine=>b"dkds-paired-selected-routine-mcp/1"}}
    fn list(self)->&'static str{match self{Self::Status=>"tools/list",#[cfg(feature="paired-test-context-candidate")] Self::Context=>"resources/list",#[cfg(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))] Self::SelectedRoutine=>"tools/list"}}
    fn allowed(self,v:&Value)->bool{match self{Self::Status=>codec::parse_op(v).is_some(),#[cfg(feature="paired-test-context-candidate")] Self::Context=>context_codec::parse_op(v).is_some(),#[cfg(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))] Self::SelectedRoutine=>run_codec::parse_op(v).is_some()}}
    fn rpc_error(self,v:&Value)->Value{match self{Self::Status=>codec::rpc_error_request(v),#[cfg(feature="paired-test-context-candidate")] Self::Context=>context_codec::rpc_error_request(v),#[cfg(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))] Self::SelectedRoutine=>run_codec::rpc_error_request(v)}}
    fn validate(self,v:&Value,r:&Value)->Result<()>{match self{Self::Status=>codec::validate(v,r),#[cfg(feature="paired-test-context-candidate")] Self::Context=>context_codec::validate(v,r),#[cfg(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))] Self::SelectedRoutine=>run_codec::validate(v,r)}}
    fn decode(self,bytes:&[u8])->Result<Value>{
        #[cfg(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
        if self==Self::SelectedRoutine{return run_codec::decode_wire(bytes)}
        Ok(serde_json::from_slice(bytes)?)
    }
}
#[cfg(feature="paired-test-context-candidate")]
use super::super::scoped_test_context_codec as context_codec;
#[cfg(feature="paired-test-context-candidate")]
pub(crate) use context_codec::{TestContext,Connection,TestKind,ActiveRun,RunState,RunKind};
#[cfg(all(windows,feature="paired-test-context-candidate"))]
pub(crate) type ContextRead=Arc<dyn Fn(tauri::WebviewWindow,Arc<()>)->std::pin::Pin<Box<dyn std::future::Future<Output=Result<TestContext>>+Send>>+Send+Sync>;
#[cfg(all(windows,feature="paired-test-context-candidate"))]
type ContextCheck=Arc<dyn Fn()->std::pin::Pin<Box<dyn std::future::Future<Output=bool>+Send>>+Send+Sync>;
#[cfg(all(windows,feature="paired-test-context-candidate"))]
type ContextFetch=Arc<dyn Fn(Arc<()>)->std::pin::Pin<Box<dyn std::future::Future<Output=Result<TestContext>>+Send>>+Send+Sync>;
#[cfg(all(windows,feature="paired-test-context-candidate"))]
#[derive(Clone)]
pub(crate) struct TestContextSource{check:ContextCheck,fetch:ContextFetch}
#[cfg(all(windows,feature="paired-test-context-candidate"))]
impl TestContextSource{
    // Capture the precise original native scope once, not whichever scope
    // happens to be active when the remote request arrives.
    pub(crate) async fn capture(app:&tauri::AppHandle,activity:Arc<()>,read:ContextRead)->Result<Self>{
        let owner=Arc::new(crate::lan_project_native::ReceiverScope::capture_tracked(app,Some(activity.clone())).await.ok_or_else(reject)?);
        let window=owner.window().clone();
        let check:ContextCheck=Arc::new(move||{let owner=owner.clone();let activity=activity.clone();Box::pin(async move{owner.current_tracked(Some(activity)).await})});
        let fetch:ContextFetch=Arc::new(move|receipt|read(window.clone(),receipt));
        Ok(Self{check,fetch})
    }
    pub(crate) async fn current(&self)->bool{(self.check)().await}
    async fn read(&self,lease:&PurposeLease)->Result<TestContext>{
        if !lease.live()||!self.current().await||!lease.live(){return Err(reject().into())}
        let activity=lease.activity.clone().ok_or_else(reject)?;
        // Native WebView2 callback must retain this receipt independently
        // until its actual completion, even if this future is cancelled.
        let result=(self.fetch)(activity).await?;
        if !result.checked()||!lease.live()||!self.current().await||!lease.live(){return Err(reject().into())}
        Ok(result)
    }
}
#[cfg(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
use super::super::run_control_codec as run_codec;
#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
use super::super::{run_control_ledger as run_ledger,run_control_synthetic as run_synthetic};
#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
#[derive(Clone)]
pub(crate) struct SyntheticRunSource{owner:Arc<crate::lan_project_native::ReceiverScope>,actor:Arc<run_synthetic::SyntheticRunActor>,activity:Arc<()>}
#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
impl SyntheticRunSource{
    // Exact isolated hosted fixture only. No real DKTS renderer call or
    // acquisition API. Actual native project ownership still guards it.
    pub(crate) async fn capture(app:&tauri::AppHandle,peer:[u8;32],epoch:u64,activity:Arc<()>)->Result<Self>{
        use sha2::{Digest,Sha256};
        if !crate::lan_project_native::paired_run_fixture_selected(){return Err(reject().into())}
        let owner=Arc::new(crate::lan_project_native::ReceiverScope::capture_tracked(app,Some(activity.clone())).await.ok_or_else(reject)?);
        let owner_hash=owner.run_fixture_owner_hash().ok_or_else(reject)?;
        let selection=run_synthetic::fresh_token()?;
        let scope=run_ledger::Scope{peer,epoch,owner:owner_hash,recipe:Sha256::digest(b"fixture-only two DC stages 2 loops").into(),
            binding:Sha256::digest(b"synthetic owner only; no connected instrument").into(),selection};
        let summary=run_codec::SelectedRoutine{selection_token:run_synthetic::token_hex(selection),steps:vec![run_codec::RoutineStep::DcSystem,run_codec::RoutineStep::DcPointByPoint],
            loop_count:2,can_start:true,blocker:run_codec::Blocker::None,stop_capability:run_codec::StopCapability::OwnedRunOnly};
        let actor=Arc::new(run_synthetic::SyntheticRunActor::new(scope,summary,activity.clone())?);
        Ok(Self{owner,actor,activity})
    }
    pub(crate) async fn current(&self)->bool{self.owner.current_tracked(Some(self.activity.clone())).await}
    async fn respond(&self,v:&Value,lease:&PurposeLease)->Result<Value>{
        if !lease.live()||!self.current().await||!lease.live(){return Err(reject().into())}
        let op=run_codec::parse_op(v).ok_or_else(reject)?;
        let out=match &op{run_codec::Op::Init|run_codec::Op::Ping|run_codec::Op::List=>None,_=>Some(self.actor.dispatch(op.clone()).await?)};
        // The native actor owns any committed synthetic run even if this
        // request drops or the original owner changes before reply release.
        if !lease.live()||!self.current().await||!lease.live(){return Err(reject().into())}
        run_codec::response(v,op,out)
    }
    async fn retire(&self)->Result<()>{
        let summary=self.actor.retire().await?;
        println!("RUN_CONTROL_FIXTURE_SUMMARY {}",serde_json::to_string(&summary)?);Ok(())
    }
}
#[derive(Clone)]
enum Data{
    Status{owner:u64,cache:Arc<StatusCache>},
    #[cfg(all(windows,feature="paired-test-context-candidate"))] Context(TestContextSource),
    #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))] RunFixture(SyntheticRunSource),
    #[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))] RendererRunFixture(crate::mcp_peer_run_renderer_fixture::RendererRunSource),
    #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))] ProductRun(crate::mcp_peer_run_product::ProductRunSource),
}
impl Data{
    fn purpose(&self)->Purpose{match self{Self::Status{..}=>Purpose::Status,#[cfg(all(windows,feature="paired-test-context-candidate"))] Self::Context(_)=>Purpose::Context,#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))] Self::RunFixture(_)=>Purpose::SelectedRoutine,#[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))] Self::RendererRunFixture(_)=>Purpose::SelectedRoutine,#[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))] Self::ProductRun(_)=>Purpose::SelectedRoutine}}
    fn immediate(&self)->bool{match self{Self::Status{owner,cache}=>cache.current(*owner),#[cfg(all(windows,feature="paired-test-context-candidate"))] Self::Context(_)=>true,#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))] Self::RunFixture(_)=>true,#[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))] Self::RendererRunFixture(_)=>true,#[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))] Self::ProductRun(_)=>true}}
    fn check_interval(&self)->Duration{match self{Self::Status{..}=>CHECK,#[cfg(all(windows,feature="paired-test-context-candidate"))] Self::Context(_)=>Duration::from_secs(2),#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))] Self::RunFixture(_)=>Duration::from_secs(1),#[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))] Self::RendererRunFixture(_)=>Duration::from_secs(1),#[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))] Self::ProductRun(_)=>Duration::from_secs(1)}}
    async fn current(&self)->bool{match self{Self::Status{owner,cache}=>cache.current(*owner),#[cfg(all(windows,feature="paired-test-context-candidate"))] Self::Context(source)=>source.current().await,#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))] Self::RunFixture(source)=>source.current().await,#[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))] Self::RendererRunFixture(source)=>source.current().await,#[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))] Self::ProductRun(source)=>source.current().await}}
    async fn response(&self,v:&Value,lease:&PurposeLease)->Result<Value>{
        match self{
            Self::Status{owner,cache}=>codec::response(v,codec::parse_op(v).ok_or_else(reject)?,cache,*owner),
            #[cfg(all(windows,feature="paired-test-context-candidate"))]
            Self::Context(source)=>{
                let op=context_codec::parse_op(v).ok_or_else(reject)?;
                let snapshot=if op==context_codec::Op::Read{Some(source.read(lease).await?)}else{None};
                if !lease.live()||!source.current().await||!lease.live(){return Err(reject().into())}
                context_codec::response(v,op,snapshot)
            }
            #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
            Self::RunFixture(source)=>source.respond(v,lease).await,
            #[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))]
            Self::RendererRunFixture(source)=>{
                if !lease.live()||!source.current().await||!lease.live(){return Err(reject().into())}
                let op=run_codec::parse_op(v).ok_or_else(reject)?;
                let result=match &op{
                    run_codec::Op::Init|run_codec::Op::Ping|run_codec::Op::List=>None,
                    run_codec::Op::SelectedRoutine=>Some(run_codec::Output::Selected(serde_json::from_value(source.selected().await?)?)),
                    run_codec::Op::Start{request_id,selection_token}=>Some(run_codec::Output::Receipt(serde_json::from_value(source.start(request_id,selection_token).await?)?)),
                    run_codec::Op::Stop{request_id,run_token}=>Some(run_codec::Output::Receipt(serde_json::from_value(source.stop(request_id,run_token).await?)?)),
                    run_codec::Op::Status{lookup}=>{
                        let args=match lookup{run_codec::RunLookup::RunToken(x)=>json!({"runToken":x}),run_codec::RunLookup::StartRequestId(x)=>json!({"startRequestId":x})};
                        Some(run_codec::Output::Receipt(serde_json::from_value(source.status(args).await?)?))
                    }
                };
                if !lease.live()||!source.current().await||!lease.live(){return Err(reject().into())}
                run_codec::response(v,op,result)
            }
            #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
            Self::ProductRun(source)=>{
                if !lease.live()||!source.current().await||!lease.live(){return Err(reject().into())}
                let op=run_codec::parse_op(v).ok_or_else(reject)?;
                let result=match &op{
                    run_codec::Op::Init|run_codec::Op::Ping|run_codec::Op::List=>None,
                    run_codec::Op::SelectedRoutine=>Some(run_codec::Output::Selected(serde_json::from_value(source.selected().await?)?)),
                    run_codec::Op::Start{request_id,selection_token}=>Some(run_codec::Output::Receipt(serde_json::from_value(source.start(request_id,selection_token).await?)?)),
                    run_codec::Op::Stop{request_id,run_token}=>Some(run_codec::Output::Receipt(serde_json::from_value(source.stop(request_id,run_token).await?)?)),
                    run_codec::Op::Status{lookup}=>{
                        let args=match lookup{run_codec::RunLookup::RunToken(x)=>json!({"runToken":x}),run_codec::RunLookup::StartRequestId(x)=>json!({"startRequestId":x})};
                        Some(run_codec::Output::Receipt(serde_json::from_value(source.status(args).await?)?))
                    }
                };
                if !lease.live()||!source.current().await||!lease.live(){return Err(reject().into())}
                run_codec::response(v,op,result)
            }
        }
    }
    async fn retire(&self)->Result<()>{
        #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
        if let Self::RunFixture(source)=self{return source.retire().await}
        #[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))]
        if let Self::RendererRunFixture(source)=self{return source.retire().await}
        #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
        if let Self::ProductRun(source)=self{return source.retire().await}
        Ok(())
    }
}
#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate",test))]
#[test]
fn synthetic_run_codec_listing_fits_transport(){
    let req=json!({"jsonrpc":"2.0","id":"a".repeat(64),"method":"tools/list","params":{}});
    let r=run_codec::response(&req,run_codec::Op::List,None).unwrap();
    assert!(serde_json::to_vec(&r).unwrap().len()<=LIMIT,"synthetic tool schemas must fit existing TLS bound");
    run_codec::validate(&req,&r).unwrap();
}
const MAX_STREAMS:usize=4;
const CHECK:Duration=Duration::from_millis(400);
// Exact hosted brand proof only. No request arguments, peer/identity,
// addresses, credentials, data or error text ever enters the trace.
fn brand_route(stage:&'static str,v:Option<&Value>){
    #[cfg(feature="paired-run-product-branded-proof")]
    if crate::lan_project_native::paired_run_branded_fixture_selected(){
        let id=v.and_then(|x|x["id"].as_u64()).filter(|x|*x<=1000).unwrap_or(0);
        println!("BRANDED_ROUTE_TRACE {stage} id={id}");
    }
    #[cfg(not(feature="paired-run-product-branded-proof"))]let _=(stage,v);
}

pub(crate) struct PeerPlan {
    scope:Scope,key:Arc<DeviceKey>,identity:Identity,card:Card,revision:u64,fingerprint:[u8;32],
}
impl PeerPlan {
    pub(crate) fn checked(scope:Scope,book:&Book,key:Arc<DeviceKey>,identity:Identity,revision:u64,fingerprint:[u8;32])->Result<Self>{
        if !scope.current()||revision!=book.revision{return Err(reject().into())}
        let card=lookup(book,&key,&identity)?;
        if card.fingerprint().map_err(|_|reject())?!=fingerprint{return Err(reject().into())}
        Ok(Self{scope,key,identity,card,revision,fingerprint})
    }
    pub(crate) fn matches_book(&self,b:&Book)->bool {
        b.revision==self.revision&&lookup(b,&self.key,&self.identity).ok().is_some_and(|c|c==self.card&&c.fingerprint().ok()==Some(self.fingerprint))
    }
    pub(crate) fn route_valid(&self,port:u16,target:Option<SocketAddrV4>)->bool {
        self.scope.current()&&port>=1024&&!matches!(port,8766|8767|8768)&&self.scope.allows_port(port)&&
        target.is_none_or(|t|t.port()==port&&self.scope.admits(SocketAddrV4::new(self.scope.ip(),1),t.into()))
    }
    fn tls_server(&self,purpose:Purpose)->Result<Arc<rustls::ServerConfig>>{
        let mut c=server_config(self.key.clone(),self.card.public_key)?;
        Arc::get_mut(&mut c).ok_or_else(reject)?.alpn_protocols=vec![purpose.alpn().to_vec()];Ok(c)
    }
    fn tls_client(&self,purpose:Purpose)->Result<Arc<rustls::ClientConfig>>{
        let mut c=client_config(self.key.clone(),self.card.public_key)?;
        Arc::get_mut(&mut c).ok_or_else(reject)?.alpn_protocols=vec![purpose.alpn().to_vec()];Ok(c)
    }
}
type Current=Arc<dyn Fn(&PeerPlan)->bool+Send+Sync>;
#[derive(Clone)]
pub(crate) struct PurposeLease{plan:Arc<PeerPlan>,active:Arc<AtomicBool>,cancel:watch::Sender<bool>,current:Current,activity:Option<Arc<()>>,purpose:Purpose}
impl PurposeLease {
    // Native product caller constructs this only after the exact purpose
    // dialog returned OK and owner/trust generation has been revalidated.
    pub(crate) fn grant(plan:PeerPlan,current:Current)->Result<Self>{
        Self::grant_inner(plan,current,None,Purpose::Status)
    }
    pub(crate) fn grant_tracked(plan:PeerPlan,current:Current,activity:Arc<()>)->Result<Self>{
        Self::grant_inner(plan,current,Some(activity),Purpose::Status)
    }
    #[cfg(feature="paired-test-context-candidate")]
    pub(crate) fn grant_context_tracked(plan:PeerPlan,current:Current,activity:Arc<()>)->Result<Self>{
        Self::grant_inner(plan,current,Some(activity),Purpose::Context)
    }
    #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
    pub(crate) fn grant_run_fixture_tracked(plan:PeerPlan,current:Current,activity:Arc<()>)->Result<Self>{
        if !crate::lan_project_native::paired_run_fixture_selected(){return Err(reject().into())}
        Self::grant_inner(plan,current,Some(activity),Purpose::SelectedRoutine)
    }
    #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
    pub(crate) fn grant_run_product_tracked(plan:PeerPlan,current:Current,activity:Arc<()>)->Result<Self>{
        if !crate::mcp_peer_run_product::supported(){return Err(reject().into())}
        Self::grant_inner(plan,current,Some(activity),Purpose::SelectedRoutine)
    }
    fn grant_inner(plan:PeerPlan,current:Current,activity:Option<Arc<()>>,purpose:Purpose)->Result<Self>{
        let(cancel,_)=watch::channel(false);
        let out=Self{plan:Arc::new(plan),active:Arc::new(AtomicBool::new(true)),cancel,current,activity,purpose};
        if !out.live(){return Err(reject().into())}Ok(out)
    }
    // Control handle does not prolong activity after the actor and every
    // child finish. All live task/health/dispatch clones retain the receipt.
    fn control_handle(&self)->Self{let mut out=self.clone();out.activity=None;out}
    pub(crate) fn live(&self)->bool{
        self.active.load(Ordering::Acquire)&&self.plan.scope.current()&&(self.current)(&self.plan)&&self.active.load(Ordering::Acquire)
    }
    pub(crate) fn invalidate(&self){self.active.store(false,Ordering::Release);self.cancel.send_replace(true);}
    async fn cancelled(&self){let mut change=self.cancel.subscribe();if !*change.borrow(){let _=change.changed().await;}}
    fn provider_socket(&self,t:&TcpStream,addr:SocketAddrV4)->bool{
        t.local_addr().ok()==Some(addr.into())&&t.peer_addr().ok().is_some_and(|r|self.plan.scope.admits(addr,r))
    }
    fn client_socket(&self,t:&TcpStream,addr:SocketAddrV4)->bool{
        t.peer_addr().ok()==Some(addr.into())&&t.local_addr().ok().is_some_and(|s|match s{
            SocketAddr::V4(s)=>self.plan.scope.admits(s,addr.into()),_=>false})
    }
}
async fn serve_one(tcp:TcpStream,addr:SocketAddrV4,lease:PurposeLease,data:Data)->Result<()>{
    if !lease.live()||!lease.provider_socket(&tcp,addr)||!data.current().await||!lease.live(){brand_route("provider-initial-current-refused",None);return Err(reject().into())}
    let end=Instant::now()+DEADLINE;
    let mut stream=timeout_at(end,TlsAcceptor::from(lease.plan.tls_server(lease.purpose)?).accept(tcp)).await??;
    let current=|s:&tokio_rustls::server::TlsStream<TcpStream>|{
        let(t,c)=s.get_ref();lease.live()&&lease.provider_socket(t,addr)&&c.alpn_protocol()==Some(lease.purpose.alpn())&&peer_cert(c.peer_certificates(),lease.plan.card.public_key)
    };
    if !current(&stream){return Err(reject().into())}
    let raw=read_frame(&mut stream,end).await?;
    if !current(&stream){return Err(reject().into())}
    let v=lease.purpose.decode(&raw)?;
    brand_route("provider-request",Some(&v));
    if !data.current().await||!current(&stream){brand_route("provider-before-dispatch-current-refused",Some(&v));return Err(reject().into())}
    let r=match timeout_at(end,data.response(&v,&lease)).await{
        Ok(Ok(r))=>r,Ok(Err(e))=>{brand_route("provider-response-refused",Some(&v));return Err(e)},
        Err(e)=>{brand_route("provider-response-timeout",Some(&v));return Err(e.into())}
    };
    if !data.current().await||!current(&stream){brand_route("provider-after-dispatch-current-refused",Some(&v));return Err(reject().into())}
    brand_route("provider-response-ready",Some(&v));
    let bytes=serde_json::to_vec(&r)?;
    // Explicit revocation wins over an outstanding write. A frame already
    // delivered while authorized cannot be recalled; no new frame should
    // start or continue if cancellation is already observable here.
    let result=tokio::select!{biased;_=lease.cancelled()=>Err(reject().into()),sent=write_frame(&mut stream,end,&bytes)=>sent};
    brand_route(if result.is_ok(){"provider-reply-sent"}else{"provider-reply-not-sent"},Some(&v));result
}

pub(crate) struct Provider{
    addr:SocketAddrV4,lease:PurposeLease,task:Option<JoinHandle<()>>,
}
impl Provider{
    pub(crate) async fn open(lease:PurposeLease,port:u16,owner:u64,cache:Arc<StatusCache>)->Result<Self>{
        Self::open_data(lease,port,Data::Status{owner,cache}).await
    }
    #[cfg(all(windows,feature="paired-test-context-candidate"))]
    pub(crate) async fn open_context(lease:PurposeLease,port:u16,source:TestContextSource)->Result<Self>{
        Self::open_data(lease,port,Data::Context(source)).await
    }
    #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
    pub(crate) async fn open_run_fixture(lease:PurposeLease,port:u16,source:SyntheticRunSource)->Result<Self>{
        Self::open_data(lease,port,Data::RunFixture(source)).await
    }
    #[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))]
    pub(crate) async fn open_renderer_run_fixture(lease:PurposeLease,port:u16,source:crate::mcp_peer_run_renderer_fixture::RendererRunSource)->Result<Self>{
        Self::open_data(lease,port,Data::RendererRunFixture(source)).await
    }
    #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
    pub(crate) async fn open_product_run(lease:PurposeLease,port:u16,source:crate::mcp_peer_run_product::ProductRunSource)->Result<Self>{
        Self::open_data(lease,port,Data::ProductRun(source)).await
    }
    async fn open_data(lease:PurposeLease,port:u16,data:Data)->Result<Self>{
        if lease.purpose!=data.purpose()||!lease.live()||!data.current().await||!lease.live()||!lease.plan.route_valid(port,None){return Err(reject().into())}
        let addr=SocketAddrV4::new(lease.plan.scope.ip(),port);let socket=TcpSocket::new_v4()?;
        socket.bind(addr.into())?;let listener=socket.listen(MAX_STREAMS as u32)?;
        if listener.local_addr().ok()!=Some(addr.into())||!lease.live()||!data.current().await||!lease.live(){return Err(reject().into())}
        let l=lease.clone();let running=tokio::spawn(async move{
            let mut streams=JoinSet::new();let slots=Arc::new(Semaphore::new(MAX_STREAMS));
            let mut tick=tokio::time::interval(data.check_interval());tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                if !l.live()||!data.immediate(){brand_route("provider-monitor-immediate-refused",None);break}
                tokio::select! {
                    biased;
                    _=l.cancelled()=>{brand_route("provider-monitor-cancelled",None);break},
                    _=tick.tick()=>{if !data.current().await||!l.live(){brand_route("provider-monitor-owner-refused",None);break}},
                    next=listener.accept()=>{let Ok((tcp,remote))=next else{break};if !l.plan.scope.admits(addr,remote){continue}
                        let Ok(slot)=slots.clone().try_acquire_owned()else{continue};
                        let lease=l.clone();let data=data.clone();
                        streams.spawn(async move{let _slot=slot;let _=serve_one(tcp,addr,lease,data).await;});
                    },
                    _=streams.join_next(),if !streams.is_empty()=>{},
                }
            }l.invalidate();drop(listener);streams.abort_all();while streams.join_next().await.is_some(){}
            if data.retire().await.is_err(){eprintln!("RUN_CONTROL_FIXTURE_RETIRE_FAILED");}
        });
        Ok(Self{addr,lease:lease.control_handle(),task:Some(running)})
    }
    pub(crate) fn address(&self)->SocketAddrV4{self.addr}
    pub(crate) fn cleanup_pending(&self)->bool{self.task.as_ref().is_some_and(|t|!t.is_finished())}
    pub(crate) fn active(&self)->bool{self.lease.live()&&self.cleanup_pending()}
    pub(crate) async fn stop(mut self){self.lease.invalidate();if let Some(t)=self.task.take(){let _=t.await;}}
}
impl Drop for Provider{fn drop(&mut self){self.lease.invalidate();self.task.take();}}

async fn request(lease:&PurposeLease,addr:SocketAddrV4,v:&Value)->Result<Value>{
    brand_route("receiver-native-request",Some(v));
    if !lease.live()||!lease.plan.route_valid(addr.port(),Some(addr)){brand_route("receiver-route-not-live",Some(v));return Err(reject().into())}
    let end=Instant::now()+DEADLINE;
    let socket=TcpSocket::new_v4()?;socket.bind(SocketAddrV4::new(lease.plan.scope.ip(),0).into())?;
    let tcp=timeout_at(end,socket.connect(addr.into())).await??;
    if !lease.client_socket(&tcp,addr)||!lease.live(){return Err(reject().into())}
    let mut stream=timeout_at(end,TlsConnector::from(lease.plan.tls_client(lease.purpose)?).connect(rustls::pki_types::ServerName::try_from(NAME)?,tcp)).await??;
    let current=|s:&tokio_rustls::client::TlsStream<TcpStream>|{
        let(t,c)=s.get_ref();lease.live()&&lease.client_socket(t,addr)&&c.alpn_protocol()==Some(lease.purpose.alpn())&&peer_cert(c.peer_certificates(),lease.plan.card.public_key)};
    if !current(&stream){return Err(reject().into())}
    write_frame(&mut stream,end,&serde_json::to_vec(v)?).await?;
    let raw=read_frame(&mut stream,end).await.map_err(|e|{brand_route("receiver-read-failed",Some(v));e})?;
    let r=lease.purpose.decode(&raw).map_err(|e|{brand_route("receiver-decode-failed",Some(v));e})?;
    if !current(&stream){brand_route("receiver-after-frame-not-current",Some(v));return Err(reject().into())}
    lease.purpose.validate(v,&r).map_err(|e|{brand_route("receiver-validation-refused",Some(v));e})?;
    brand_route("receiver-validated-reply",Some(v));Ok(r)
}
pub(crate) struct Receiver{
    target:SocketAddrV4,addr:SocketAddr,token:Arc<str>,lease:PurposeLease,task:Option<JoinHandle<()>>,
}
impl Receiver{
    pub(crate) async fn connect(lease:PurposeLease,target:SocketAddrV4)->Result<Self>{
        if !lease.live()||!lease.plan.route_valid(target.port(),Some(target)){return Err(reject().into())}
        let init=json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":crate::mcp_http::VERSION,"capabilities":{},"clientInfo":{"name":"DKDS paired MCP","version":"1"}}});
        request(&lease,target,&init).await?;
        request(&lease,target,&json!({"jsonrpc":"2.0","id":2,"method":lease.purpose.list(),"params":{}})).await?;
        if !lease.live(){return Err(reject().into())}
        let listener=crate::mcp_http::bind(0,false).await?;let addr=listener.local_addr()?;
        if !addr.ip().is_loopback()||!lease.live(){return Err(reject().into())}
        let mut bytes=[0;32];SystemRandom::new().fill(&mut bytes).map_err(|_|reject())?;
        let token:Arc<str>=super::super::super::hex(bytes).into();
        let l=lease.clone();let proof=lease.clone();let wire=token.clone();
        #[cfg(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
        let selected_run=lease.purpose==Purpose::SelectedRoutine;
        #[cfg(not(any(all(windows,feature="top-ci",feature="paired-run-control-candidate"),all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))))]
        let selected_run=false;
        let (traffic,mut monitor_activity)=ping_activity::Activity::new();
        let task=tokio::spawn(async move{
            let stop=async move {
                let monitor=async {
                    loop{
                        if !proof.live(){break}
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        if !proof.live(){break}
                        let ping=json!({"jsonrpc":"2.0","id":3,"method":"ping"});
                        if selected_run{
                            match ping_activity::idle_ping(&mut monitor_activity,request(&proof,target,&ping)).await{
                                Some(Err(_))=>break,Some(Ok(_))=>(),None=>brand_route("receiver-idle-ping-skipped-real-traffic",None)
                            }
                        }else if request(&proof,target,&ping).await.is_err(){break}
                    }
                };
                tokio::select!{biased;_=proof.cancelled()=>{},_=monitor=>{}}
                proof.invalidate();
            };
            crate::mcp_http::serve_until(listener,addr,wire,None,move|parcel|{
                 let l=l.clone();let traffic=traffic.clone();
                 async move{
                     let(body,protocol)=parcel.scoped_status_request();
                     if body.len()>LIMIT||!matches!(protocol,""|crate::mcp_http::VERSION|"2025-11-25"){return Err("配对 MCP 请求无效。".into())}
                     let v=l.purpose.decode(body.as_bytes()).map_err(|_|"配对 MCP 请求无效。")?;
                     if !l.purpose.allowed(&v){return Ok(l.purpose.rpc_error(&v))}
                     if !l.live(){return Err("配对 MCP 授权已停止。".into())}
                     // This receipt only suppresses redundant idle pings. The
                     // caller still independently proves exact owner/purpose.
                     let _traffic=selected_run.then(||traffic.begin());
                     request(&l,target,&v).await.map_err(|_|"配对 DKTS 状态不可用。".into())
                 }},stop).await;
        });
        Ok(Self{target,addr,token,lease:lease.control_handle(),task:Some(task)})
    }
    pub(crate) fn target(&self)->SocketAddrV4{self.target}
    pub(crate) fn url(&self)->String{format!("http://{}/mcp",self.addr)}
    pub(crate) fn cleanup_pending(&self)->bool{self.task.as_ref().is_some_and(|t|!t.is_finished())}
    pub(crate) fn active(&self)->bool{self.lease.live()&&self.cleanup_pending()}
    pub(crate) fn copy(&self)->Result<(String,String)>{
        if !self.active(){return Err(reject().into())}Ok((self.url(),self.token.to_string()))
    }
    pub(crate) async fn stop(mut self){self.lease.invalidate();if let Some(t)=self.task.take(){let _=t.await;}}
}
impl Drop for Receiver{fn drop(&mut self){self.lease.invalidate();self.task.take();}}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::Ed25519KeyPair;
    use std::sync::Mutex;
    fn key()->Arc<DeviceKey>{let seed=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();Arc::new(DeviceKey::from_pkcs8(seed.as_ref()).unwrap())}
    fn id(name:&str)->Identity{Identity{stable_peer:name.into(),user:1}}
    fn book(owner:&DeviceKey,id:Identity,remote:&DeviceKey)->Book{
        let b=Book::empty(owner.public_key()).unwrap();let card=Card::own(id,remote).unwrap();b.approve(b.plan(card).unwrap().unwrap(),true).unwrap().unwrap()
    }
    fn plan(book:&Book,key:Arc<DeviceKey>,peer:Identity)->PeerPlan{
        let fp=lookup(book,&key,&peer).unwrap().fingerprint().unwrap();
        PeerPlan::checked(Scope::Loopback,book,key,peer,book.revision,fp).unwrap()
    }
    fn lease(b:Arc<Mutex<Book>>,plan:PeerPlan,activity:Arc<()>)->PurposeLease{
        PurposeLease::grant_tracked(plan,Arc::new(move|plan|b.lock().ok().is_some_and(|b|plan.matches_book(&b))),activity).unwrap()
    }
    async fn spare()->SocketAddrV4{
        let listener=tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST,0)).await.unwrap();
        let SocketAddr::V4(addr)=listener.local_addr().unwrap()else{panic!()};assert!(addr.port()>=1024&&!matches!(addr.port(),8766|8767|8768));drop(listener);addr
    }
    async fn post(url:&str,token:&str,body:Value)->(u16,Value){
        let host=url.strip_prefix("http://").unwrap().strip_suffix("/mcp").unwrap();let addr:SocketAddr=host.parse().unwrap();assert!(addr.ip().is_loopback());
        let mut tcp=tokio::time::timeout(DEADLINE,TcpStream::connect(addr)).await.unwrap().unwrap();
        let bytes=serde_json::to_vec(&body).unwrap();let head=format!("POST /mcp HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nAccept: application/json\r\nmcp-protocol-version: {}\r\nx-dkds-token: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",addr,crate::mcp_http::VERSION,token,bytes.len());
        use tokio::io::{AsyncReadExt,AsyncWriteExt};tcp.write_all(head.as_bytes()).await.unwrap();tcp.write_all(&bytes).await.unwrap();
        let mut out=Vec::new();tokio::time::timeout(DEADLINE,tcp.read_to_end(&mut out)).await.unwrap().unwrap();
        let h=out.windows(4).position(|b|b==b"\r\n\r\n").unwrap();
        let status=std::str::from_utf8(&out[..h]).unwrap().split_whitespace().nth(1).unwrap().parse().unwrap();
        (status,serde_json::from_slice(&out[h+4..]).unwrap())
    }
    async fn refused(addr:SocketAddr){
        let end=Instant::now()+Duration::from_secs(10);
        // Windows loopback commonly returns WSAECONNREFUSED after 2s.
        // Do not mistake a short *client timeout* for an observed refusal.
        loop{let result=tokio::time::timeout(Duration::from_secs(3),TcpStream::connect(addr)).await;
            if let Ok(Err(e))=result{if e.kind()==std::io::ErrorKind::ConnectionRefused{return}}
            assert!(Instant::now()<end,"fixture port did not close");tokio::time::sleep(Duration::from_millis(50)).await;}
    }
    #[cfg(windows)]
    #[tokio::test]
    async fn product_transport_loopback_independent_endpoints_and_closed_lifecycle(){
        let a=key();let b=key();let aid=id("first");let bid=id("second");let remote=spare().await;
        let ba=Arc::new(Mutex::new(book(&a,bid.clone(),&b)));let bb=Arc::new(Mutex::new(book(&b,aid.clone(),&a)));
        let pa=plan(&ba.lock().unwrap(),a.clone(),bid.clone());let pb=plan(&bb.lock().unwrap(),b.clone(),aid.clone());
        // Before an explicit purpose lease neither side can connect. A
        // denied native grant must fail before any resource acquisition.
        refused(remote.into()).await;println!("PAIRED MCP PRODUCT stage: pregrant closed");
        assert!(PurposeLease::grant(plan(&ba.lock().unwrap(),a.clone(),bid.clone()),Arc::new(|_|false)).is_err());
        let cache=Arc::new(StatusCache::new(51,[0,8,284]));cache.publish(51,false).unwrap();
        let host=crate::mcp_peer_ipc::PeerHost::default();
        use crate::connectivity_hot_idle::{Gate,Counts,Operation,Reservation,Provider as GateProvider};
        let gate=Gate::default();
        let owner=crate::main_hot_transaction::MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main".into(),project_id:"project".into(),tab_id:"tab".into(),activity_id:"4200".into(),session_id:"scope-test".into(),document_generation:"a".repeat(48),version:"0.8.284".into()};
        let gate_provider=GateProvider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()};
        let probe=||host.hot_zero_other().map(|other|Counts{other,..Counts::default()});
        let Reservation::Ready(w)=gate.reserve(&owner,&gate_provider,probe).unwrap()else{panic!("unused scope must be idle")};
        assert!(gate.admit(Operation::McpClient).is_err());gate.abort(&w).unwrap();
        let admission=gate.admit(Operation::McpClient).unwrap();
        let provider=Provider::open(lease(ba.clone(),pa,host.activity().unwrap()),remote.port(),51,cache.clone()).await.unwrap();
        let receiver=Receiver::connect(lease(bb.clone(),pb,host.activity().unwrap()),remote).await.unwrap();
        drop(admission);assert_eq!(gate.reserve(&owner,&gate_provider,probe).unwrap(),Reservation::Deferred);
        assert!(receiver.active()&&provider.active());
        let(url,token)=receiver.copy().unwrap();assert_eq!(token.len(),64);
        let list=json!({"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}});
        assert_eq!(post(&url,"not-token",list.clone()).await.0,401);
        let (code,result)=post(&url,&token,list).await;assert_eq!(code,200);assert_eq!(result["result"]["tools"].as_array().unwrap().len(),1);
        let status=json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":codec::TOOL,"arguments":{}}});
        let(code,value)=post(&url,&token,status.clone()).await;assert_eq!(code,200);assert_eq!(value["result"]["structuredContent"],json!({"version":[0,8,284],"connected":false}));
        cache.publish(51,true).unwrap();
        assert_eq!(post(&url,&token,status.clone()).await.1["result"]["structuredContent"]["connected"],true);
        let bad=json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"kernel_call","arguments":{"tool":"data.delete"}}});
        assert_eq!(post(&url,&token,bad).await.1["error"]["code"],-32601);
        let local=receiver.addr;
        // Actual provider stop withdraws network service. Receiver must stop
        // reporting connected and close its own local URI automatically.
        let pending_tls=TcpStream::connect(remote).await.unwrap();
        let pending_http=TcpStream::connect(local).await.unwrap();
        provider.stop().await;drop(pending_tls);refused(remote.into()).await;println!("PAIRED MCP PRODUCT stage: provider stopped");
        let end=Instant::now()+Duration::from_secs(8);while receiver.active(){assert!(Instant::now()<end,"receiver did not notice remote stop");tokio::time::sleep(Duration::from_millis(80)).await;}
        refused(local).await;println!("PAIRED MCP PRODUCT stage: local adapter closed");assert!(receiver.copy().is_err());
        let end=Instant::now()+Duration::from_secs(8);
        while receiver.cleanup_pending()||host.hot_zero_other().unwrap()!=0{
            assert!(Instant::now()<end,"remote stop did not retire receiver native activity");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        // The old local handle still exists, exactly as in a retained slot.
        // No local Disconnect click is needed after completed remote stop.
        assert_eq!(host.hot_zero_other().unwrap(),0,"actual native listener, health and HTTP children have retired");
        receiver.stop().await;drop(pending_http);
        let Reservation::Ready(w)=gate.reserve(&owner,&gate_provider,probe).unwrap()else{panic!("stopped scope must become idle")};
        assert!(gate.verify_idle(&w,probe));gate.abort(&w).unwrap();
        println!("PAIRED MCP PRODUCT TRANSPORT: exactBoundSyntheticEndpoints=true standardLocalHTTP=true toolListCount=1 remoteStopClosesAdapter=true");
    }
    #[cfg(all(windows,feature="paired-test-context-candidate"))]
    #[tokio::test]
    async fn context_read_rejects_owner_change_and_revocation_during_fetch(){
        use std::sync::atomic::{AtomicU64,Ordering};
        let a=key();let b=key();let bid=id("context-peer");
        let ba=book(&a,bid.clone(),&b);
        let owner=Arc::new(AtomicU64::new(1));
        let allowed=Arc::new(AtomicBool::new(true));
        let grant={let allowed=allowed.clone();PurposeLease::grant_context_tracked(plan(&ba,a.clone(),bid.clone()),Arc::new(move|_|allowed.load(Ordering::Acquire)),Arc::new(())).unwrap()};
        let check:ContextCheck={let owner=owner.clone();Arc::new(move||{let owner=owner.clone();Box::pin(async move{owner.load(Ordering::Acquire)==1})})};
        fn snapshot()->TestContext{TestContext{schema:1,version:"0.8.284".into(),connection:Connection::Connected,selected_test_kind:Some(TestKind::PmuSmuCorun),active_run:None,shutdown_unknown:false}}
        let good=TestContextSource{check:check.clone(),fetch:Arc::new(|_receipt|Box::pin(async{Ok(snapshot())}))};
        assert_eq!(good.read(&grant).await.unwrap(),snapshot());
        let changed=TestContextSource{check:check.clone(),fetch:{let owner=owner.clone();Arc::new(move|_receipt|{let owner=owner.clone();Box::pin(async move{owner.store(2,Ordering::Release);Ok(snapshot())})})}};
        assert!(changed.read(&grant).await.is_err());
        owner.store(1,Ordering::Release);
        let revoked=TestContextSource{check,fetch:{let allowed=allowed.clone();Arc::new(move|_receipt|{let allowed=allowed.clone();Box::pin(async move{allowed.store(false,Ordering::Release);Ok(snapshot())})})}};
        assert!(revoked.read(&grant).await.is_err());
    }

    #[cfg(all(windows,feature="paired-test-context-candidate"))]
    #[tokio::test]
    async fn context_transport_exact_resource_and_distinct_status_alpn(){
        let a=key();let b=key();let aid=id("context-a");let bid=id("context-b");let remote=spare().await;
        let ba=book(&a,bid.clone(),&b);let bb=book(&b,aid.clone(),&a);
        let mk=|p|PurposeLease::grant_context_tracked(p,Arc::new(|_|true),Arc::new(())).unwrap();
        let ready=Arc::new(AtomicBool::new(true));
        let src=TestContextSource{check:{let ready=ready.clone();Arc::new(move||{let ready=ready.clone();Box::pin(async move{ready.load(Ordering::Acquire)})})},fetch:Arc::new(|_receipt|Box::pin(async{Ok(TestContext{schema:1,version:"0.8.284".into(),connection:Connection::Connected,selected_test_kind:Some(TestKind::Dc),active_run:None,shutdown_unknown:false})}))};
        let wrong=PurposeLease::grant(plan(&ba,a.clone(),bid.clone()),Arc::new(|_|true)).unwrap();
        assert!(Provider::open_context(wrong,remote.port(),src.clone()).await.is_err());
        let provider=Provider::open_context(mk(plan(&ba,a,bid)),remote.port(),src).await.unwrap();
        let wrong=PurposeLease::grant(plan(&bb,b.clone(),aid.clone()),Arc::new(|_|true)).unwrap();
        assert!(Receiver::connect(wrong,remote).await.is_err(),"status grant cannot negotiate current-test ALPN");
        let receiver=Receiver::connect(mk(plan(&bb,b,aid)),remote).await.unwrap();
        let(url,token)=receiver.copy().unwrap();
        let list=json!({"jsonrpc":"2.0","id":1,"method":"resources/list","params":{}});
        assert_eq!(post(&url,&token,list).await.1["result"]["resources"][0]["uri"],context_codec::URI);
        let read=json!({"jsonrpc":"2.0","id":2,"method":"resources/read","params":{"uri":context_codec::URI}});
        let(code,reply)=post(&url,&token,read.clone()).await;assert_eq!(code,200);assert!(context_codec::validate(&read,&reply).is_ok());
        assert_eq!(post(&url,&token,json!({"jsonrpc":"2.0","id":3,"method":"tools/list"})).await.1["error"]["code"],-32601);
        ready.store(false,Ordering::Release);
        let end=Instant::now()+Duration::from_secs(10);
        while provider.active()||receiver.active(){assert!(Instant::now()<end);tokio::time::sleep(Duration::from_millis(50)).await;}
        provider.stop().await;receiver.stop().await;
    }
}
