//! Explicit local original-archive recovery. No remote tool, no live actor
//! reconstruction, no instrument command and no project data write. Only
//! the current signed main-mount verifier receives the exact durable V2 run.
use super::{Result,reject,fail,hex,valid_digest,valid_token,provider_ready,archive_recovery_ready,MountIdentity,ProductRunHost,manager,journal,diagnostic_json};
use super::recovered_archive_codec::{RecoveryIdentity,RecoveryChallenge,AcceptedRecovery,RecoveryOperationGate};
use super::run_control_ledger::Token;
use crate::lan_project_native::ReceiverScope;
use std::{sync::{Arc,Mutex},time::{Duration,Instant}};
use serde::Deserialize;
use serde_json::{json,Value};
use tauri::{AppHandle,Manager,WebviewWindow};
use tokio::sync::oneshot;

type Reply=Result<Option<AcceptedRecovery>>;
struct ProbeState{challenge:RecoveryChallenge,begun:bool,reply:Option<oneshot::Sender<Reply>>}
pub(super) struct ArchiveProbe{
    owner:Arc<ReceiverScope>,mount:MountIdentity,expected:RecoveryIdentity,ticket:Token,run_id:String,
    state:Mutex<ProbeState>,
}
impl ArchiveProbe{
    fn new(owner:Arc<ReceiverScope>,mount:MountIdentity,expected:RecoveryIdentity,target:journal::RecoveryTarget)->Result<(Self,oneshot::Receiver<Reply>)>{
        let challenge=RecoveryChallenge::new(expected,target)?;
        let ticket=challenge.token();let run_id=challenge.run_id();let(tx,rx)=oneshot::channel();
        Ok((Self{owner,mount,expected,ticket,run_id,state:Mutex::new(ProbeState{challenge,begun:false,reply:Some(tx)})},rx))
    }
    fn signal(&self,kind:&str)->Result<()>{
        if !self.owner.run_product_document_current(){return fail()}
        let event=serde_json::to_string(&json!({"kind":kind,"identity":self.mount,"challenge":hex(self.ticket.as_bytes()),"runId":self.run_id}))?;
        self.owner.window().eval(format!("window.__DKDSPairedRoutineScopeAccept?.({event})"))?;Ok(())
    }
    fn begun(&self)->Result<bool>{Ok(self.state.lock().map_err(|_|reject())?.begun)}
    fn cancel(&self){
        if let Ok(mut s)=self.state.lock(){s.challenge.cancel();if let Some(tx)=s.reply.take(){let _=tx.send(Ok(None));}}
        let _=self.signal("cancel-original-archive");
    }
    async fn observed(&self,app:&AppHandle)->Option<RecoveryIdentity>{
        if !archive_recovery_ready(app)||!self.owner.current_product_tracked(None).await{return None}
        let signed=crate::official_dkts_plugin::current_signed_archive_recovery_identity(app).ok()?;
        if signed!=(self.mount.version.clone(),self.mount.digest.clone()){return None}
        let(volatile_owner,document,durable_owner)=self.owner.run_product_hashes()?;
        let current=RecoveryIdentity{durable_owner,document,volatile_owner,signed_digest:decode_digest(&signed.1).ok()?};
        (current==self.expected).then_some(current)
    }
    fn owns_request(&self,identity:&MountIdentity,ticket:&str)->bool{
        identity==&self.mount&&valid_token(&json!(ticket)).is_some()&&ticket==hex(self.ticket.as_bytes())
    }
    async fn begin(&self,app:&AppHandle,operation:&Operation)->Result<Value>{
        let current=self.observed(app).await;
        {
            let mut s=self.state.lock().map_err(|_|reject())?;
            if !operation.gate.pending()||s.begun||s.reply.is_none(){return fail()}
            if current!=Some(self.expected){
                s.challenge.cancel();if let Some(tx)=s.reply.take(){let _=tx.send(Ok(None));}
                return fail()
            }
            s.begun=true;
        }
        // Test-only fixed transport-delay window: exercise actual local UI
        // cancel while this exact native challenge has begun. No fake
        // proof, no raw read substitution, no production time limit.
        #[cfg(feature="paired-run-product-branded-proof")]
        if std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("mcp-peer-product-branded-recovery-resume"){
            if let Some(root)=crate::lan_project_native::paired_run_branded_fixture_root(app){
                let request=root.join("brand-recovery-cancel-read-request");let started=root.join("brand-recovery-read-started");
                if std::fs::symlink_metadata(&request).is_ok_and(|m|m.file_type().is_file()&&m.len()==4)&&
                    std::fs::read(&request).ok().as_deref()==Some(b"true".as_slice())&&!started.exists(){
                    use std::io::Write;
                    let mut marker=std::fs::OpenOptions::new().create_new(true).write(true).open(started)?;
                    marker.write_all(b"true")?;marker.sync_all()?;
                    let deadline=Instant::now()+Duration::from_secs(8);
                    while operation.gate.pending()&&Instant::now()<deadline{tokio::time::sleep(Duration::from_millis(50)).await}
                    if !operation.gate.pending(){
                        let mut marker=std::fs::OpenOptions::new().create_new(true).write(true).open(root.join("brand-recovery-cancel-read-drained"))?;
                        marker.write_all(b"done")?;marker.sync_all()?;
                        return fail()
                    }
                }
            }
        }
        Ok(json!(true))
    }
    async fn complete(&self,app:&AppHandle,operation:&Operation,projection:Value)->Result<Value>{
        let current=self.observed(app).await;
        let mut s=self.state.lock().map_err(|_|reject())?;
        if !operation.gate.pending()||!s.begun||s.reply.is_none(){return fail()}
        let received=s.challenge.receive(self.ticket,current,projection);
        let ok=received.is_ok();
        let tx=s.reply.take().ok_or_else(reject)?;
        tx.send(received).map_err(|_|reject())?;
        if ok{Ok(json!(true))}else{fail()}
    }
}
#[derive(Default)]
pub(super) struct Operation{gate:RecoveryOperationGate,probe:Mutex<Option<Arc<ArchiveProbe>>>}
impl Operation{
    fn install_probe(&self,probe:Arc<ArchiveProbe>)->Result<()>{
        let mut slot=self.probe.lock().map_err(|_|reject())?;
        if !self.gate.pending()||slot.is_some(){return fail()}
        *slot=Some(probe);Ok(())
    }
    fn current_probe(&self)->Result<Arc<ArchiveProbe>>{self.probe.lock().map_err(|_|reject())?.clone().ok_or_else(||reject().into())}
    fn cancel(&self)->Result<()>{
        if !self.gate.cancel(){return fail()}
        let active=self.probe.lock().map_err(|_|reject())?.clone();
        if let Some(probe)=active{probe.cancel()}
        Ok(())
    }
}
struct OperationOwner<'a>{host:&'a ProductRunHost,operation:Arc<Operation>}
impl<'a> OperationOwner<'a>{
    fn install(host:&'a ProductRunHost)->Result<Self>{
        let mut slot=host.archive_operation.lock().map_err(|_|reject())?;
        if slot.is_some(){return fail()}
        let operation=Arc::new(Operation::default());
        *slot=Some(operation.clone());Ok(Self{host,operation})
    }
}
impl Drop for OperationOwner<'_>{
    fn drop(&mut self){
        // Pending/failed read-only attempt must release the private verifier.
        // Once commit won the gate, cancel cannot rewrite durable history.
        let _=self.operation.cancel();
        if let Ok(mut slot)=self.host.archive_operation.lock(){if slot.as_ref().is_some_and(|v|Arc::ptr_eq(v,&self.operation)){slot.take();}}
    }
}
fn decode_digest(s:&str)->Result<[u8;32]>{
    if !valid_digest(s){return fail()}
    let mut bytes=[0;32];for(i,b)in bytes.iter_mut().enumerate(){*b=u8::from_str_radix(&s[i*2..i*2+2],16).map_err(|_|reject())?}Ok(bytes)
}
pub(super) async fn recover_local(app:&AppHandle)->Result<Value>{
    if !archive_recovery_ready(app){return fail()}
    let signed=crate::official_dkts_plugin::current_signed_archive_recovery_identity(app).map_err(|_|reject())?;
    let host=app.try_state::<ProductRunHost>().ok_or_else(reject)?;
    let recovery_guard=host.recovery.try_lock().map_err(|_|reject())?;
    if host.current()?.is_some(){return fail()}
    let held=OperationOwner::install(&host)?;
    let op=&held.operation;
    let owner=Arc::new(ReceiverScope::capture(app).await.ok_or_else(reject)?);
    let(volatile_owner,document,durable_owner)=owner.run_product_hashes().ok_or_else(reject)?;
    let expected=RecoveryIdentity{durable_owner,document,volatile_owner,signed_digest:decode_digest(&signed.1)?};
    let mount=MountIdentity{plugin_id:"com.dkts.keithley-4200".into(),version:signed.0.clone(),digest:signed.1.clone(),document_token:hex(&document),owner_token:hex(&volatile_owner)};
    if !mount.checked(){return fail()}
    let root=super::product_profile_root(app)?;
    let(manager,id,target)=tokio::task::spawn_blocking(move||manager::ProfileJournalManager::inspect_recoverable_existing(&root,durable_owner)).await??;
    if !op.gate.pending()||!owner.current_product_tracked(None).await||!provider_ready(app)||host.current()?.is_some()||
        crate::official_dkts_plugin::current_signed_archive_recovery_identity(app).ok()!=Some(signed.clone()){return fail()}
    let w=owner.window();
    if !w.is_focused().unwrap_or(false){return fail()}
    // One explicit native consent for exactly this prior original V2 run.
    // Positively verified original archive is REQUIRED afterwards.
    let prompt=crate::confirm::Prompt::new("核实原档案并结束恢复",
       "仅核实当前原工程已保存的这一次历史运行及其原始归档。若原始数据、归档及关断凭证完全一致，则补记历史恢复记录；否则保留待恢复状态。不发测试指令、不重测、不修改或删除数据。","核实归档");
    if !op.gate.pending()||!crate::confirm::ask(w,prompt).await.unwrap_or(false){return fail()}
    if !op.gate.pending()||!owner.current_product_tracked(None).await||!archive_recovery_ready(app)||host.current()?.is_some()||
        crate::official_dkts_plugin::current_signed_archive_recovery_identity(app).ok()!=Some(signed.clone()){return fail()}
    let(probe,mut rx)=ArchiveProbe::new(owner.clone(),mount,expected,target)?;
    let probe=Arc::new(probe);op.install_probe(probe.clone())?;
    if !op.gate.pending(){return fail()}
    probe.signal("verify-original-archive")?;
    // Bound a missing SDK binding, not the length or size of an actual
    // original archive. The user can cancel during a long read-only check.
    let startup=Instant::now()+Duration::from_secs(10);
    let accepted=loop{
        tokio::select!{
            result=&mut rx=>break result.map_err(|_|reject())??.ok_or_else(reject)?,
            _=tokio::time::sleep(Duration::from_millis(200))=>{
                if !op.gate.pending()||!owner.run_product_document_current()||
                    (!probe.begun()?&&Instant::now()>=startup){return fail()}
            }
        }
    };
    let observed=probe.observed(app).await;
    if observed!=Some(expected)||host.current()?.is_some()||!op.gate.begin_commit(){return fail()}
    // No pending cancel can now win after the durable commit begins.
    // The original native profile lock is still held. No live Ledger is
    // constructed and no hardware/remote callback is involved.
    let verified=tokio::task::spawn_blocking(move||->Result<manager::RecoveryDiagnostic>{
        accepted.commit(&manager,id,observed)?;
        let histories=manager.histories()?;
        if histories.iter().any(manager::HistoryEntry::blocks_new_scope){return fail()}
        let mut result=manager::RecoveryDiagnostic::state(manager::DiagnosticState::Ready);
        result.archived=u32::try_from(histories.iter().filter(|h|h.state==journal::RecoveryState::TerminalHistory).count()).map_err(|_|reject())?;
        Ok(result)
    }).await??;
    if probe.observed(app).await!=Some(expected){return fail()}
    drop(held);drop(recovery_guard);
    Ok(diagnostic_json(verified))
}
pub(super) fn cancel_local(app:&AppHandle)->Result<Value>{
    let host=app.try_state::<ProductRunHost>().ok_or_else(reject)?;
    let op=host.archive_operation.lock().map_err(|_|reject())?.clone().ok_or_else(reject)?;
    op.cancel()?;Ok(json!({"cancelled":true}))
}
#[derive(Deserialize)]
#[serde(tag="action",rename_all="snake_case",deny_unknown_fields)]
pub(crate) enum Request{
    Begin{identity:MountIdentity,challenge:String},
    Complete{identity:MountIdentity,challenge:String,proof:Value},
}
pub(super) async fn command(app:AppHandle,window:WebviewWindow,request:Request)->Result<Value>{
    crate::local_main(&window)?;
    if !archive_recovery_ready(&app){return fail()}
    let host=app.try_state::<ProductRunHost>().ok_or_else(reject)?;
    let op=host.archive_operation.lock().map_err(|_|reject())?.clone().ok_or_else(reject)?;
    let probe=op.current_probe()?;
    match request{
        Request::Begin{identity,challenge}=>{
            if !probe.owns_request(&identity,&challenge){return fail()}
            probe.begin(&app,&op).await
        }
        Request::Complete{identity,challenge,proof}=>{
            if !probe.owns_request(&identity,&challenge){return fail()}
            probe.complete(&app,&op,proof).await
        }
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn archive_mailbox_only_fixed_private_begin_or_complete_no_paths_or_actions(){
        for (action,extra) in [("begin",false),("complete",true)]{
            let mut value=json!({"action":action,"identity":{"pluginId":"com.dkts.keithley-4200","version":"0.8.290","digest":"11".repeat(32),"documentToken":"22".repeat(32),"ownerToken":"33".repeat(32)},"challenge":"44".repeat(16)});
            if extra{value["proof"]=Value::Null}
            assert!(serde_json::from_value::<Request>(value.clone()).is_ok());
            for key in ["path","target","projectId","runId","peer","command","force","approved"]{
                let mut bad=value.clone();bad[key]=json!("not a private recovery field");
                assert!(serde_json::from_value::<Request>(bad).is_err(),"{key}");
            }
            let mut bad=value;bad["action"]=json!("start");assert!(serde_json::from_value::<Request>(bad).is_err());
        }
    }
}
