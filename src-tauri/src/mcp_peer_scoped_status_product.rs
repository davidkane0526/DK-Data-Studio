//! Independently consented, one-tool candidate. Existing paired status
//! permission and project shares do not authorize this route. No auto-start.
use super::*;
use super::super::direct_tls::endpoint::scoped_status::{PeerPlan,PurposeLease,Provider,Receiver};
use std::sync::atomic::{AtomicU64,Ordering};
use crate::mcp_peer_ipc::McpPurpose;
#[cfg(feature="paired-test-context-candidate")]
use super::super::direct_tls::endpoint::scoped_status::{ContextRead,TestContext,TestContextSource};
#[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
use super::super::direct_tls::endpoint::scoped_status::SyntheticRunSource;

#[derive(Clone,PartialEq,Eq)]
struct Choice{
    scope:NetScope,peer:Identity,fingerprint:[u8;32],revision:u64,owner:u64,port:u16,target:Option<SocketAddrV4>,purpose:McpPurpose,
}
struct ServeSlot{choice:Choice,endpoint:Option<Provider>,cache:Option<Arc<StatusCache>>,poll:Option<JoinHandle<()>>}
impl ServeSlot{
    fn active(&self)->bool{self.endpoint.as_ref().is_some_and(Provider::active)}
    fn cleanup_pending(&self)->bool{self.poll.as_ref().is_some_and(|p|!p.is_finished())||self.endpoint.as_ref().is_some_and(Provider::cleanup_pending)}
    fn cancel_cache(&self){if let Some(c)=&self.cache{c.invalidate();}if let Some(p)=&self.poll{p.abort();}}
    async fn stop(mut self){self.cancel_cache();if let Some(e)=self.endpoint.take(){e.stop().await;}if let Some(p)=self.poll.take(){let _=p.await;}}
}
impl Drop for ServeSlot{fn drop(&mut self){self.cancel_cache();self.endpoint.take();}}
struct ClientSlot{choice:Choice,endpoint:Option<Receiver>}
impl ClientSlot{
    fn active(&self)->bool{self.endpoint.as_ref().is_some_and(Receiver::active)}
    async fn stop(mut self){if let Some(e)=self.endpoint.take(){e.stop().await;}}
}
#[derive(Default)]
struct State{server:Option<ServeSlot>,client:Option<ClientSlot>}
impl State{
    // Drop inert credentials/control closures only once all known actor and
    // polling tasks have fully returned. Detached COM/child receipts remain
    // independently counted by the Host weak ledger until actual completion.
    fn purge_retired(&mut self){
        if self.server.as_ref().is_some_and(|s|!s.cleanup_pending()){self.server.take();}
        if self.client.as_ref().is_some_and(|s|s.endpoint.as_ref().is_none_or(|e|!e.cleanup_pending())){self.client.take();}
    }
}

#[cfg(feature="paired-test-context-candidate")]
async fn context_witness(app:&AppHandle,window:&WebviewWindow,owner:u64,expected:[u16;3],activity:Arc<()>)->Result<TestContext,String>{
    const CONTEXT_SCRIPT:&str=r#"(()=>{if(window.top!==window||location.pathname!=='/src/index.html')return null;return window.__DKDSPairedContextWitness?.()??null})()"#;
    if generation(app,window)?!=owner||active_version(app)?!=Some(expected){return Err(deny())}
    let expected_url=window.url().map_err(|_|deny())?.to_string();
    let expected_version=format!("{}.{}.{}",expected[0],expected[1],expected[2]);
    let(tx,rx)=tokio::sync::oneshot::channel();window.with_webview(move|platform|{
        let Ok(core)=(unsafe{platform.controller().CoreWebView2()})else{return};
        let mut raw=PWSTR::null();
        if unsafe{core.Source(&mut raw)}.is_err()||CoTaskMemPWSTR::from(raw).to_string()!=expected_url{return}
        let done=ExecuteScriptCompletedHandler::create(Box::new(move|status,json|{
            let _activity=&activity;
            let value=if status.is_ok()&&json.len()<=1024{
                serde_json::from_str::<TestContext>(&json).ok().filter(|row|row.checked()&&row.version==expected_version&&serde_json::from_str::<Value>(&json).ok()==serde_json::to_value(row).ok())
            }else{None};
            let _=tx.send(value);Ok(())
        }));let script=CoTaskMemPWSTR::from(CONTEXT_SCRIPT);unsafe{let _=core.ExecuteScript(*script.as_ref().as_pcwstr(),&done);}
    }).map_err(|_|deny())?;
    let row=tokio::time::timeout(Duration::from_millis(900),rx).await.map_err(|_|deny())?.map_err(|_|deny())?.ok_or("当前 4200A 插件没有就绪的当前测试只读源。")?;
    if generation(app,window)?!=owner||active_version(app)?!=Some(expected){return Err(deny())}Ok(row)
}

pub(super) struct Slots{state:Mutex<State>,revision:Arc<AtomicU64>,serial:tokio::sync::Mutex<()>}
impl Default for Slots{fn default()->Self{Self{state:Default::default(),revision:Arc::new(AtomicU64::new(1)),serial:Default::default()}}}
impl Slots{
    pub(super) fn hot_zero_other(&self)->Result<u32,String>{
        let _serial=self.serial.try_lock().map_err(|_|"Native scoped MCP transition not idle")?;
        let mut state=self.state.try_lock().map_err(|_|"Native scoped MCP owner not idle")?;state.purge_retired();
        // Completed, stopped handles can remain as inert UI choices. Only
        // actual actor/poll continuation blocks; detached native receipts
        // are independently counted by Host even after slot removal.
        Ok(u32::from(state.server.as_ref().is_some_and(ServeSlot::cleanup_pending))+
           u32::from(state.client.as_ref().is_some_and(|c|c.endpoint.as_ref().is_some_and(Receiver::cleanup_pending))))
    }
    pub(super) fn invalidate(&self){
        self.revision.fetch_add(1,Ordering::SeqCst);let mut old=None;
        if let Ok(mut s)=self.state.lock(){old=Some(std::mem::take(&mut *s));}
        drop(old);
    }
    fn epoch(&self)->u64{self.revision.load(Ordering::Acquire)}
    fn state_json(&self,app:&AppHandle)->Result<Value,String>{
        // Read-only status does not initialize an identity, authorize,
        // generate a token, open a port or query the other machine.
        let mut state=self.state.lock().map_err(|_|deny())?;state.purge_retired();
        let serving=state.server.as_ref().filter(|s|s.active()).and_then(|s|s.endpoint.as_ref().map(|e|
            json!({"peer":s.choice.peer.stable_peer,"address":e.address().to_string(),"purpose":s.choice.purpose.label()})));
        let client=state.client.as_ref().filter(|s|s.active()).and_then(|s|s.endpoint.as_ref().map(|e|
            json!({"peer":s.choice.peer.stable_peer,"target":e.target().to_string(),"address":e.url(),"purpose":s.choice.purpose.label()})));
        let fixture=crate::lan_project_native::paired_run_fixture_selected()&&proof_root(app)?.is_some();
        #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
        let (product,provider)=(crate::mcp_peer_run_product::supported(),crate::mcp_peer_run_product::provider_ready(app));
        #[cfg(not(all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))] let (product,provider)=(false,false);
        #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
        let archive_recovery=crate::mcp_peer_run_product::archive_recovery_ready(app);
        #[cfg(not(all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
        let archive_recovery=false;
        Ok(json!({"supported":true,"providerAvailable":active_version(app)?.is_some(),"contextSupported":cfg!(feature="paired-test-context-candidate"),"runControlSupported":fixture||product,"runControlProduct":product,"runControlProviderAvailable":fixture||provider,"runControlRecoverySupported":product&&provider,"runControlRetireUnclaimedSupported":product&&provider,"runControlVerifiedArchiveRecoverySupported":archive_recovery,"serving":serving,"client":client}))
    }
    fn still_current(&self,app:&AppHandle,window:&WebviewWindow,owner:u64,epoch:u64)->Result<(),String>{
        if self.epoch()!=epoch||generation(app,window)?!=owner{return Err(deny())}Ok(())
    }
    fn lease(&self,app:&AppHandle,window:&WebviewWindow,root:PathBuf,owner:u64,epoch:u64,
             local_pin:[u8;32],plan:PeerPlan,activity:Arc<()>,purpose:McpPurpose,provider_version:Option<[u16;3]>)->Result<PurposeLease,String>{
        let rev=self.revision.clone();let a=app.clone();let w=window.clone();
        // Ownership, exact identity/revision and live local interface are
        // native witnesses rechecked by each transport before releasing.
        let current=Arc::new(move|plan:&PeerPlan|->bool{
            rev.load(Ordering::Acquire)==epoch&&generation(&a,&w).ok()==Some(owner)&&
            provider_version.is_none_or(|v|active_version(&a).ok().flatten()==Some(v))&&
            dpapi::load(&root,local_pin).ok().is_some_and(|book|plan.matches_book(&book))&&rev.load(Ordering::Acquire)==epoch
        });
        match purpose{
            McpPurpose::Status=>PurposeLease::grant_tracked(plan,current,activity).map_err(|_|deny()),
            McpPurpose::CurrentTest=>{
                #[cfg(feature="paired-test-context-candidate")]
                {PurposeLease::grant_context_tracked(plan,current,activity).map_err(|_|deny())}
                #[cfg(not(feature="paired-test-context-candidate"))]
                {Err(deny())}
            }
            McpPurpose::SelectedRoutine=>{
                #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
                if crate::mcp_peer_run_product::supported(){
                    return PurposeLease::grant_run_product_tracked(plan,current,activity).map_err(|_|deny())
                }
                #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
                {if !crate::lan_project_native::paired_run_fixture_selected(){return Err(deny())}
                    return PurposeLease::grant_run_fixture_tracked(plan,current,activity).map_err(|_|deny())}
                #[cfg(not(all(windows,feature="top-ci",feature="paired-run-control-candidate")))]
                {Err(deny())}
            }
        }
    }
    pub(super) async fn command(&self,host:&Host,app:&AppHandle,window:&WebviewWindow,request:Request)->Result<Value,String>{
        crate::local_main(window)?;
        if matches!(&request,Request::McpStatus){return self.state_json(app)}
        let _pair_serial=host.serial.try_lock().map_err(|_|"正在处理配对设置。")?;
        let _serial=self.serial.try_lock().map_err(|_|"正在处理配对 MCP。")?;
        match &request{
            Request::McpStop=>{
                let server=self.state.lock().map_err(|_|deny())?.server.take();
                if let Some(s)=server{s.stop().await;}return self.state_json(app)
            },
            Request::McpDisconnect=>{
                let client=self.state.lock().map_err(|_|deny())?.client.take();
                if let Some(c)=client{c.stop().await;}return self.state_json(app)
            },
            Request::McpCopy=>{
                let state=self.state.lock().map_err(|_|deny())?;
                let e=state.client.as_ref().filter(|c|c.active()).and_then(|x|x.endpoint.as_ref()).ok_or("没有可复制的配对 MCP 连接。")?;
                let(url,token)=e.copy().map_err(|_|deny())?;
                return Ok(json!({"url":url,"token":token}))
            },
            _=>{}
        }
        let owner=generation(app,window)?;let epoch=self.epoch();
        let (peer,fingerprint,revision,index,ip,port,target,purpose)=match request{
            Request::McpStart{peer,fingerprint,revision,index,address:ip,port,purpose}=>(peer,fingerprint,revision,index,ip,port,None,purpose),
            Request::McpConnect{peer,fingerprint,revision,index,address:ip,target,port,purpose}=>(peer,fingerprint,revision,index,ip,port,Some(SocketAddrV4::new(address(&target)?,port)),purpose),
            _=>return Err(deny()),
        };
        if purpose==McpPurpose::CurrentTest&&!cfg!(feature="paired-test-context-candidate"){return Err(deny())}
        let selected_run=purpose==McpPurpose::SelectedRoutine;
        #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
        let product_run=selected_run&&crate::mcp_peer_run_product::supported();
        #[cfg(not(all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))] let product_run=false;
        let run_fixture=selected_run&&!product_run;
        if run_fixture&&(!crate::lan_project_native::paired_run_fixture_selected()||proof_root(app)?.is_none()){return Err(deny())}
        #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
        if product_run&&target.is_none()&&!crate::mcp_peer_run_product::provider_ready(app){return Err("请打开已支持选定流程控制的正式 DKTS 4200A 插件。".into())}
        let scope=scope_for(app,index,address(&ip)?)?;
        let root=Host::root(app)?;let key=host.store(&root,false)?.ok_or("请先完成设备配对。")?;
        let book=dpapi::load(&root,key.public_key())?;
        let id=selected(&book,revision,&peer,&fingerprint)?;let fp=parse_fp(&fingerprint)?;
        let plan=PeerPlan::checked(scope,&book,key.clone(),id.clone(),revision,fp).map_err(|_|deny())?;
        if !plan.route_valid(port,target){return Err("配对 MCP 仅支持选定同一私网接口和有效专用端口（不占用 8766–8768）。".into())}
        let choice=Choice{scope,peer:id.clone(),fingerprint:fp,revision,owner,port,target,purpose};
        let running={let state=self.state.lock().map_err(|_|deny())?;
            if target.is_some(){state.client.as_ref().filter(|x|x.active()).map(|s|s.choice==choice)}
            else{state.server.as_ref().filter(|x|x.active()).map(|s|s.choice==choice)}};
        if let Some(same)=running{return if same{self.state_json(app)}else{Err("请停止当前对应的配对 MCP 连接后再修改。".into())}}
        let local_pin=key.public_key();
        let context=purpose==McpPurpose::CurrentTest;
        let activity=host.activity()?;
        let provider_version=if target.is_none(){Some(active_version(app)?.ok_or("请打开 4200A 测试页面，等待官方只读源就绪。")?)}else{None};
        #[cfg(feature="paired-test-context-candidate")]
        let context_source=if context&&target.is_none(){
            let expected=provider_version.ok_or_else(deny)?;
            let a=app.clone();let read:ContextRead=Arc::new(move|w,receipt|{let a=a.clone();Box::pin(async move{context_witness(&a,&w,owner,expected,receipt).await.map_err(|e|e.into())})});
            let source=TestContextSource::capture(app,activity.clone(),read).await.map_err(|_|"当前工程只读源尚未就绪。")?;
            context_witness(app,window,owner,expected,activity.clone()).await?;
            if !source.current().await{return Err(deny())}Some(source)
        }else{None};
        #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
        let run_source=if run_fixture&&target.is_none()&&!crate::lan_project_native::paired_run_renderer_fixture_selected(){
            let source=SyntheticRunSource::capture(app,fp,epoch,activity.clone()).await.map_err(|_|deny())?;
            if !source.current().await{return Err(deny())}Some(source)
        }else{None};
        #[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))]
        let renderer_source=if run_fixture&&target.is_none()&&crate::lan_project_native::paired_run_renderer_fixture_selected(){
            let source=crate::mcp_peer_run_renderer_fixture::RendererRunSource::capture(app,fp,epoch,revision,activity.clone()).await.map_err(|_|deny())?;
            if !source.current().await{return Err(deny())}Some(source)
        }else{None};
        #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
        let product_source=if product_run&&target.is_none(){
            let prompt=crate::mcp_peer_run_product::Prompt{peer:id.stable_peer.clone(),fingerprint:hex(fp),address:format!("{}:{}",ip,port)};
            let source=crate::mcp_peer_run_product::ProductRunSource::capture(app,fp,epoch,revision,activity.clone(),prompt).await
                .map_err(|_|{
                    #[cfg(feature="paired-run-product-branded-proof")] if crate::lan_project_native::paired_run_branded_fixture_selected(){println!("BRANDED_PRODUCT_TRACE native-source-capture-failed");}
                    "选定流程尚不可用。请检查原工程归档、设备连接和上一流程恢复状态。"
                })?;
            #[cfg(feature="paired-run-product-branded-proof")] if crate::lan_project_native::paired_run_branded_fixture_selected(){println!("BRANDED_PRODUCT_TRACE native-source-capture-ok");}
            if !source.current().await{return Err(deny())}Some(source)
        }else{None};
        let access=if product_run{"DKTS exact selected saved routine; start/status/owned stop only. No settings or existing data changes."}else if run_fixture{"DKTS selected routine control fixture only (synthetic, no instrument)."}else if context{"DKTS current test context only (type, run state and counts; no names, measurement values or commands)."}else{"DKTS connection status only."};
        let message=if let Some(t)=target{
            format!("Device: {}\nFingerprint:\n{}\nPeer: {}\nAccess: {}\nCreate a local-only standard MCP adapter. Does not grant any other tools or project access.",id.stable_peer,hex(fp),t,access)
        }else{
            let extra=if run_fixture{"Two synthetic DC stages, two loops; only exact selected routine and owned-run stop."}else if context{"Share only the fixed resource dkts://paired/current-test, until the current project or tab changes."}else{"Share only the two status fields with this exact paired device."};
            format!("Device: {}\nFingerprint:\n{}\nBind: {}:{}\nAccess: {}\n{}",id.stable_peer,hex(fp),ip,port,access,extra)
        };
        let title=if product_run{"连接选定流程 MCP"}else if run_fixture{if target.is_some(){"连接合成流程 MCP"}else{"开放合成流程 MCP"}}else if target.is_some(){"连接配对只读 MCP"}else{"开放配对只读 MCP"};
        // Product provider uses one native approval after actual SDK preflight,
        // not the earlier generic route modal. Receiver still approves local adapter.
        let approved=if product_run&&target.is_none(){true}else{confirm(window,title,message).await?};
        self.still_current(app,window,owner,epoch)?;
        if !approved{return self.state_json(app)}
        // Native consent was for this exact purpose, device, interface and
        // route. Re-read durable trust after the modal; not a renderer bit.
        let current=dpapi::load(&root,local_pin)?;
        if !plan.matches_book(&current)||!plan.route_valid(port,target){return Err(deny())}
        #[cfg(feature="paired-test-context-candidate")]
        if let Some(source)=&context_source{if !source.current().await{return Err(deny())}}
        #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
        if let Some(source)=&run_source{if !source.current().await{return Err(deny())}}
        #[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))]
        if let Some(source)=&renderer_source{if !source.current().await{return Err(deny())}}
        let lease=self.lease(app,window,root,owner,epoch,local_pin,plan,activity.clone(),purpose,if context||selected_run{provider_version}else{None})?;
        if let Some(target)=target{
            let endpoint=Receiver::connect(lease,target).await.map_err(|_|"无法与已配对的只读 MCP 端点建立连接。")?;
            if self.still_current(app,window,owner,epoch).is_err(){endpoint.stop().await;return Err(deny())}
            let mut new=Some(ClientSlot{choice,endpoint:Some(endpoint)});
            {let mut s=self.state.lock().map_err(|_|deny())?;if self.epoch()==epoch&&generation(app,window)?==owner{s.client=new.take();}}
            if let Some(c)=new{c.stop().await;return Err(deny())}
        }else{
            #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
            if let Some(source)=product_source{
                let lease_check=lease.clone();
                if source.initialize(Arc::new(move||lease_check.live())).await.is_err(){
                    #[cfg(feature="paired-run-product-branded-proof")] if crate::lan_project_native::paired_run_branded_fixture_selected(){println!("BRANDED_PRODUCT_TRACE native-initialize-declined-or-failed");}
                    lease.invalidate();let _=source.retire().await;return Err("选定流程未授权或本机预检未完成。".into())
                }
                #[cfg(feature="paired-run-product-branded-proof")] if crate::lan_project_native::paired_run_branded_fixture_selected(){println!("BRANDED_PRODUCT_TRACE native-initialize-ok");}
                let endpoint=match Provider::open_product_run(lease.clone(),port,source.clone()).await{
                    Ok(e)=>e,Err(_)=>{lease.invalidate();let _=source.retire().await;return Err(deny())}
                };
                if !source.current().await||self.still_current(app,window,owner,epoch).is_err(){endpoint.stop().await;return Err(deny())}
                let mut new=Some(ServeSlot{choice,endpoint:Some(endpoint),cache:None,poll:None});
                {let mut s=self.state.lock().map_err(|_|deny())?;if self.epoch()==epoch&&generation(app,window)?==owner{s.server=new.take();}}
                if let Some(s)=new{s.stop().await;return Err(deny())}
                return self.state_json(app)
            }
            #[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))]
            if let Some(source)=renderer_source{
                let lease_check=lease.clone();
                if source.initialize(Arc::new(move||lease_check.live())).await.is_err(){
                    println!("RUN_RENDERER_BRIDGE_TRACE provider-initialize-failed");
                    lease.invalidate();let _=source.retire().await;return Err(deny())
                }
                println!("RUN_RENDERER_BRIDGE_TRACE provider-initialize-ok");
                let endpoint=match Provider::open_renderer_run_fixture(lease.clone(),port,source.clone()).await{
                    Ok(e)=>e,Err(_)=>{println!("RUN_RENDERER_BRIDGE_TRACE provider-listen-failed");lease.invalidate();let _=source.retire().await;return Err(deny())}
                };
                println!("RUN_RENDERER_BRIDGE_TRACE provider-listen-ok");
                if !source.current().await||self.still_current(app,window,owner,epoch).is_err(){endpoint.stop().await;return Err(deny())}
                let mut new=Some(ServeSlot{choice,endpoint:Some(endpoint),cache:None,poll:None});
                {let mut s=self.state.lock().map_err(|_|deny())?;if self.epoch()==epoch&&generation(app,window)?==owner{s.server=new.take();}}
                if let Some(s)=new{s.stop().await;return Err(deny())}
                return self.state_json(app)
            }
            #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
            if let Some(source)=run_source{
                let endpoint=Provider::open_run_fixture(lease,port,source.clone()).await.map_err(|_|deny())?;
                if !source.current().await||self.still_current(app,window,owner,epoch).is_err(){endpoint.stop().await;return Err(deny())}
                let mut new=Some(ServeSlot{choice,endpoint:Some(endpoint),cache:None,poll:None});
                {let mut s=self.state.lock().map_err(|_|deny())?;if self.epoch()==epoch&&generation(app,window)?==owner{s.server=new.take();}}
                if let Some(s)=new{s.stop().await;return Err(deny())}
                return self.state_json(app)
            }
            #[cfg(feature="paired-test-context-candidate")]
            if let Some(source)=context_source{
                let endpoint=Provider::open_context(lease,port,source.clone()).await.map_err(|_|"无法开启当前工程只读 MCP 专用端口。")?;
                if !source.current().await||self.still_current(app,window,owner,epoch).is_err(){endpoint.stop().await;return Err(deny())}
                let mut new=Some(ServeSlot{choice,endpoint:Some(endpoint),cache:None,poll:None});
                {let mut s=self.state.lock().map_err(|_|deny())?;if self.epoch()==epoch&&generation(app,window)?==owner{s.server=new.take();}}
                if let Some(s)=new{s.stop().await;return Err(deny())}
                return self.state_json(app)
            }
            let version=active_version(app)?.ok_or_else(deny)?;
            let cache=Arc::new(StatusCache::new(owner,version));
            cache.publish(owner,witness(app,window,owner,version,activity.clone()).await?).map_err(|_|deny())?;
            if active_version(app)?!=Some(version)||self.still_current(app,window,owner,epoch).is_err(){return Err(deny())}
            let endpoint=Provider::open(lease.clone(),port,owner,cache.clone()).await.map_err(|_|"无法开启所选配对 MCP 专用端口。")?;
            if self.still_current(app,window,owner,epoch).is_err(){endpoint.stop().await;return Err(deny())}
            let c=cache.clone();let a=app.clone();let w=window.clone();let poll=tokio::spawn(async move{
                while lease.live()&&c.current(owner)&&active_version(&a).ok().flatten()==Some(version){
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    if !lease.live()||active_version(&a).ok().flatten()!=Some(version){break}
                    match witness(&a,&w,owner,version,activity.clone()).await{
                        Ok(value)=>if c.publish(owner,value).is_err(){break},
                        Err(_)=>break,
                    }
                }
                c.invalidate();
            });
            let mut new=Some(ServeSlot{choice,endpoint:Some(endpoint),cache:Some(cache),poll:Some(poll)});
            {let mut s=self.state.lock().map_err(|_|deny())?;if self.epoch()==epoch&&generation(app,window)?==owner{s.server=new.take();}}
            if let Some(s)=new{s.stop().await;return Err(deny())}
        }
        self.state_json(app)
    }
}

// Only the exact hosted later stage enabled by proof_root may exchange public
// synthetic cards through its own fixed, bounded scratch files. No arbitrary
// paths, write payload, token, real data or grant are accepted by this helper.
#[cfg(feature="top-ci")]
pub(super) fn fixture(host:&Host,app:&AppHandle,window:&WebviewWindow,root:&Path,action:&str)->Result<Value,String>{
    use std::io::Write;
    generation(app,window)?;
    if proof_root(app)?.as_deref()!=Some(root){return Err(deny())}
    let phase=std::env::var("DKDS_TOP_QA_PHASE").map_err(|_|deny())?;
    let context=cfg!(feature="paired-test-context-candidate")&&matches!(phase.as_str(),"mcp-peer-context-provider"|"mcp-peer-context-receiver")&&std::env::args().any(|a|a=="--paired-current-test-proof");
    let branded=crate::lan_project_native::paired_run_branded_fixture_selected();
    let run=crate::lan_project_native::paired_run_fixture_selected()||branded;
    let project_provider=(context&&phase=="mcp-peer-context-provider")||(run&&matches!(phase.as_str(),"mcp-peer-run-provider"|"mcp-peer-run-renderer-provider"|"mcp-peer-product-branded-provider"|"mcp-peer-product-branded-recovery-resume"));
    if !matches!(phase.as_str(),"mcp-peer-scope-provider"|"mcp-peer-scope-receiver")&&!context&&!run{return Err(deny())}
    fn existing(path:&Path,cap:u64)->Result<Option<Vec<u8>>,String>{
        let m=match fs::symlink_metadata(path){Ok(m)=>m,Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),Err(_)=>return Err(deny())};
        use std::os::windows::fs::MetadataExt;
        if !m.file_type().is_file()||m.file_attributes()&0x400!=0||m.len()>cap{return Err(deny())}
        let bytes=fs::read(path).map_err(|_|deny())?;if bytes.len() as u64>cap{return Err(deny())}Ok(Some(bytes))
    }
    fn new_file(path:&Path,bytes:&[u8])->Result<(),String>{
        let parent=path.parent().ok_or_else(deny)?;
        let mut file=tempfile::NamedTempFile::new_in(parent).map_err(|_|deny())?;
        file.write_all(bytes).and_then(|_|file.as_file().sync_all()).map_err(|_|deny())?;
        file.persist_noclobber(path).map_err(|_|deny())?;Ok(())
    }
    match action{
        "peer-scope-own-card"=>{
            let rows=host.rows(app)?;
            if rows["initialized"]!=true||rows["running"]==true{return Err(deny())}
            let card=rows["ownCard"].as_str().ok_or_else(deny)?;let parsed=Card::parse(card.as_bytes()).map_err(|_|deny())?;
            let body=serde_json::to_vec(&json!({"card":card,"fingerprint":hex(parsed.fingerprint().map_err(|_|deny())?),"peer":parsed.stable_peer})).map_err(|_|deny())?;
            if body.len()>4096{return Err(deny())}new_file(&root.join("scoped-own-card.json"),&body)?;Ok(json!(true))
        }
        "peer-scope-other-card"=>{
            let Some(card)=existing(&root.join("scoped-other-card.json"),2048)?else{return Ok(Value::Null)};
            let parsed=Card::parse(&card).map_err(|_|deny())?;
            Ok(json!({"card":String::from_utf8(card).map_err(|_|deny())?,"fingerprint":hex(parsed.fingerprint().map_err(|_|deny())?),"peer":parsed.stable_peer}))
        }
        "peer-scope-port"=>{
            let p=std::env::var("DKDS_PAIRED_SCOPE_PROOF_PORT").map_err(|_|deny())?.parse::<u16>().map_err(|_|deny())?;
            if p<1024||matches!(p,8766|8767|8768){return Err(deny())}Ok(json!(p))
        }
        "peer-brand-cancel-idle-request" if branded&&project_provider=>Ok(json!(existing(&root.join("brand-cancel-idle-request"),4)?.as_deref()==Some(b"true".as_slice()))),
        "peer-brand-cancel-idle-done" if branded&&project_provider=>{if host.hot_zero_other()!=Ok(0){return Err(deny())}new_file(&root.join("brand-cancel-idle-done"),b"done")?;Ok(json!(true))},
        "peer-brand-standing-ready" if branded&&project_provider=>{new_file(&root.join("brand-standing-ready"),b"ready")?;Ok(json!(true))},
        "peer-brand-standing-finished" if branded&&project_provider=>Ok(json!(existing(&root.join("brand-standing-finished"),4)?.as_deref()==Some(b"done".as_slice()))),
        "peer-brand-recovery-pause-ready" if branded&&phase=="mcp-peer-product-branded-provider"=>
            Ok(json!(existing(&root.join("brand-recovery-before-archive-ack"),4)?.as_deref()==Some(b"true".as_slice()))),
        "peer-brand-recovery-witness-read" if branded&&phase=="mcp-peer-product-branded-recovery-resume"=>{
            let bytes=existing(&root.join("brand-recovery-original-witness"),64)?.ok_or_else(deny)?;
            let hash=std::str::from_utf8(&bytes).map_err(|_|deny())?;
            if hash.len()!=64||!hash.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err(deny())}
            Ok(json!(hash))
        }
        "peer-brand-recovery-ui-ready" if branded&&phase=="mcp-peer-product-branded-recovery-resume"=>{
            new_file(&root.join("brand-recovery-ui-ready"),b"ready")?;Ok(json!(true))
        }
        "peer-brand-recovery-complete" if branded&&phase=="mcp-peer-product-branded-recovery-resume"=>{
            new_file(&root.join("brand-recovery-complete"),b"done")?;Ok(json!(true))
        }
        "peer-brand-recovery-finish" if branded&&phase=="mcp-peer-product-branded-recovery-resume"=>
            Ok(json!(existing(&root.join("brand-recovery-finish"),4)?.as_deref()==Some(b"done".as_slice()))),
        _ if branded&&phase=="mcp-peer-product-branded-provider"&&action.starts_with("peer-brand-recovery-witness:")=>{
            let hash=action.strip_prefix("peer-brand-recovery-witness:").ok_or_else(deny)?;
            if hash.len()!=64||!hash.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err(deny())}
            new_file(&root.join("brand-recovery-original-witness"),hash.as_bytes())?;Ok(json!(true))
        }
        "peer-brand-original-reopened" if branded&&project_provider=>{new_file(&root.join("brand-original-reopened"),b"done")?;Ok(json!(true))},
        "peer-brand-time-first-archive-ready" if branded&&project_provider=>{new_file(&root.join("brand-time-first-archive-ready"),b"done")?;Ok(json!(true))},
        "peer-brand-time-partial-request" if branded&&project_provider=>Ok(json!(existing(&root.join("brand-time-partial-request"),4)?.as_deref()==Some(b"true".as_slice()))),
        "peer-brand-time-partial-ready" if branded&&project_provider=>{new_file(&root.join("brand-time-partial-ready"),b"done")?;Ok(json!(true))},
        "peer-brand-busy-1-request" if branded&&project_provider=>Ok(json!(existing(&root.join("brand-busy-1-request"),4)?.as_deref()==Some(b"true".as_slice()))),
        "peer-brand-busy-1-started" if branded&&project_provider=>{new_file(&root.join("brand-busy-1-started"),b"done")?;Ok(json!(true))},
        "peer-brand-busy-1-finished" if branded&&project_provider=>{new_file(&root.join("brand-busy-1-finished"),b"done")?;Ok(json!(true))},
        "peer-brand-busy-2-request" if branded&&project_provider=>Ok(json!(existing(&root.join("brand-busy-2-request"),4)?.as_deref()==Some(b"true".as_slice()))),
        "peer-brand-busy-2-started" if branded&&project_provider=>{new_file(&root.join("brand-busy-2-started"),b"done")?;Ok(json!(true))},
        "peer-brand-busy-2-finished" if branded&&project_provider=>{new_file(&root.join("brand-busy-2-finished"),b"done")?;Ok(json!(true))},
        "peer-scope-pair-ready"=>{new_file(&root.join("scoped-pair-ready"),b"ready")?;Ok(json!(true))}
        "peer-scope-pair-finished"=>Ok(json!(existing(&root.join("scoped-pair-finished"),4)?.as_deref()==Some(b"done".as_slice()))),
        "peer-scope-ready"=>{new_file(&root.join("scoped-ui-ready"),b"ready")?;Ok(json!(true))}
        "peer-scope-switch"=>Ok(json!(existing(&root.join("scoped-connected"),5)?.as_deref()==Some(b"true".as_slice()))),
        "peer-scope-project-switch" if project_provider=>Ok(json!(existing(&root.join("scoped-project-switch"),4)?.as_deref()==Some(b"true".as_slice()))),
        "peer-scope-project-switched" if project_provider=>{new_file(&root.join("scoped-project-switched"),b"done")?;Ok(json!(true))},
        "peer-scope-idle" if run=>Ok(json!(host.hot_zero_other()==Ok(0))),
        "peer-scope-finish"=>Ok(json!(existing(&root.join("scoped-finish"),4)?.as_deref()==Some(b"done".as_slice()))),
        _=>Err(deny()),
    }
}


#[cfg(test)]
mod idle_tests{
    use super::*;
    #[test]fn scope_unused_idle_and_transition_unknown(){
        let h=Host::default();
        assert_eq!(h.hot_zero_other().unwrap(),0);
        let transition=h.scoped_mcp.serial.try_lock().unwrap();assert!(h.hot_zero_other().is_err());drop(transition);
        let state=h.scoped_mcp.state.lock().unwrap();assert!(h.hot_zero_other().is_err());drop(state);
        let receipt=h.activity().unwrap();h.invalidate();assert_eq!(h.hot_zero_other().unwrap(),1);
        drop(receipt);assert_eq!(h.hot_zero_other().unwrap(),0);
    }
}
