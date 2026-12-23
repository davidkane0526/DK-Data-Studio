// Private signed-selector crash reconciliation. No normal startup, renderer
// IPC, project-file writes, or device reconnect is initiated by this module.
#[allow(dead_code)]
pub(crate) struct MainHotRecoverySelector {
    tx:crate::main_hot_transaction::Transaction,
    selection:Selection,
    old_record:Option<Record>,
    archived_builtin:bool,
    restore_selected:bool,
    selected_digest:String,
    previous_digest:Option<String>,
    watermark_digest:Option<String>,
}
fn signed_watermark_digest(index:&str,signature:&str)->String{
    let mut h=Sha256::new();h.update((index.len() as u64).to_be_bytes());h.update(index.as_bytes());
    h.update((signature.len() as u64).to_be_bytes());h.update(signature.as_bytes());format!("{:x}",h.finalize())
}
fn signed_selection_equal(a:&Selection,b:&Selection)->bool{
    a.trial==b.trial&&a.selected==b.selected&&a.previous==b.previous&&watermark_identity(a)==watermark_identity(b)
}
impl MainHotRecoverySelector{
    /// The caller is a native application bootstrap controller. Only the fixed
    /// private transaction store is searched. Unknown/ambiguous state is an
    /// explicit reconciliation failure, not a fallback to unverified startup.
    #[allow(dead_code)]
    pub(crate) fn open(app:&AppHandle)->Result<Option<Self>,String>{
        let (base,key,floor)=configured(app)?;
        let journal_root=crate::plugin_stage_ipc::installed_dir(app)?;
        // A fresh ordinary product has never created a transaction root.
        // Missing is no interruption; an existing malformed/link root is
        // still fail-closed, never silently opened as an empty workspace.
        match fs::symlink_metadata(&journal_root){
            Err(e) if e.kind()==ErrorKind::NotFound=>return Ok(None),
            Err(e)=>return Err(e.to_string()),Ok(_)=>(),
        }
        let Some(tx)=crate::main_hot_transaction::Transaction::interrupted(&journal_root)?else{return Ok(None)};
        let j=tx.journal();
        if j.old.plugin_id!=ID||j.old.activity_id!=ACTIVITY||j.signed_selector.is_none(){
            return Err("中断的热更新不是 DKTS 已签名插件事务。".into());
        }
        let folder=initialise_dir(&base)?;
        let _lock=crate::plugin_revision::lock(&folder)?;
        let selection=read(&base)?;
        // None means the old transaction's builtin, not automatically
        // the newly upgraded executable's builtin. Verify historical bytes.
        let prior_builtin=||->Result<(String,String,bool),String>{
            let (zip,historical)=historical_builtin(&folder,&floor,&j.old.version,&j.old_package_digest)?;
            compatible_top(app,&zip)?;Ok((j.old.version.clone(),j.old_package_digest.clone(),historical))
        };
        let actual=|record:&Record|->Result<(String,String),String>{
            let (index,zip)=record.verify_historical(&key,&floor)?;compatible_top(app,&zip)?;Ok((index.version,index.sha256))
        };
        let (selected_version,selected_digest)=match selection.selected.as_ref(){Some(r)=>actual(r)?,None=>{let(v,d,_)=prior_builtin()?;(v,d)}};
        let previous=selection.previous.as_ref().map(actual).transpose()?;
        let (old_record,previous_digest)=if selected_version==j.pending.version&&selected_digest==j.pending.package_digest{
            let (old_version,old_digest)=match previous{Some(pair)=>pair,None=>{let(v,d,_)=prior_builtin()?;(v,d)}};
            if old_version!=j.old.version||old_digest!=j.old_package_digest{return Err("中断事务的原始回退版本不符。".into());}
            (selection.previous.clone(),Some(old_digest))
        }else if selected_version==j.old.version&&selected_digest==j.old_package_digest{
            if previous.is_some(){return Err("原始恢复选择仍含有意外回退记录。".into());}
            (selection.selected.clone(),None)
        }else{return Err("中断事务的官方插件选择已变化。".into());};
        let watermark_digest=selection.watermark.as_ref().map(|w|->Result<String,String>{
            w.verify(&key)?;Ok(signed_watermark_digest(&w.index,&w.signature))
        }).transpose()?;
        use crate::main_hot_transaction::Recovery;
        let recovery=tx.recover_signed_selector(&selected_digest,previous_digest.as_deref(),selection.trial,watermark_digest.as_deref());
        if !matches!(recovery,Recovery::RestoreOldCheckpoint|Recovery::ResumePublicationDenied|Recovery::ResumeSelectedCheckpoint){
            return Err("中断事务的签名版本与持久状态不能自动恢复。".into());
        }
        let restore_selected=recovery==Recovery::ResumeSelectedCheckpoint;
        let old_record=if restore_selected{Some(selection.selected.clone().ok_or("已发布候选签名包缺失。")?)}else{old_record};
        let archived_builtin=if old_record.is_none(){prior_builtin()?.2}else{false};
        Ok(Some(Self{tx,selection,old_record,archived_builtin,restore_selected,selected_digest,previous_digest,watermark_digest}))
    }
    #[allow(dead_code)]
    pub(crate) fn original(&self)->&crate::main_hot_transaction::MainOwner{&self.tx.journal().old}
    #[allow(dead_code)] pub(crate) fn target_version(&self)->&str{self.tx.journal().recovery_version()}
    #[allow(dead_code)] pub(crate) fn transaction_ticket(&self)->&str{&self.tx.journal().ticket}
    /// Fresh owner identity comes only from native current-document attestation.
    /// Retains the exact all-tab checkpoint; does not touch or rewrite a project.
    #[allow(dead_code)]
    pub(crate) fn arm(&mut self,owner:crate::main_hot_transaction::MainOwner)->Result<String,String>{
        self.tx.arm_crash_recovery(owner,&self.selected_digest,self.previous_digest.as_deref(),
            self.selection.trial,self.watermark_digest.as_deref())
    }
    /// Called only while native main rights remain denied, before ordinary
    /// plugin script bootstrap. Atomically revert exact signed selection and
    /// keep the watermark (including an already accepted candidate watermark).
    #[allow(dead_code)]
    pub(crate) fn install_original(&mut self,app:&AppHandle,owner:&crate::main_hot_transaction::MainOwner,ticket:&str)->Result<(),String>{
        use crate::main_hot_transaction::CrashRecoveryPhase;
        let recovery=self.tx.journal().crash_recovery.as_ref().ok_or("未建立原生恢复事务。")?;
        if recovery.phase!=CrashRecoveryPhase::Armed||&recovery.owner!=owner||recovery.ticket!=ticket{
            return Err("原生恢复文档身份已变化。".into());
        }
        let (base,key,floor)=configured(app)?;
        let state=app.state::<State>();
        let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
        let folder=initialise_dir(&base)?;
        let _lock=crate::plugin_revision::lock(&folder)?;
        let selection=read(&base)?;
        if !signed_selection_equal(&selection,&self.selection){return Err("官方插件恢复选择已变化。".into());}
        let target_version=self.tx.journal().recovery_version().to_owned();
        let digest=self.tx.journal().recovery_digest().to_owned();
        let loaded=if let Some(record)=self.old_record.as_ref(){
            let (index,zip)=record.verify_historical(&key,&floor)?;compatible_top(app,&zip)?;
            if index.version!=target_version||index.sha256!=digest{return Err("原始签名插件不符。".into());}
            Some(build_loaded(index,zip,false)?)
        }else{
            let (zip,archived)=historical_builtin(&folder,&floor,&target_version,&digest)?;
            compatible_top(app,&zip)?;
            if archived!=self.archived_builtin{return Err("历史内置插件恢复来源变化。".into());}
            if archived{Some(build_loaded_digest(digest.clone(),zip,false)?)}else{None}
        };
        let mut live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
        if live.checked||live.hot_ticket.is_some(){return Err("普通插件启动已开始，不能在现有文档恢复。".into());}
        #[cfg(feature="official-hot-main")]
        preserve_signed_selection(&folder,&selection)?;
        let recovered=if self.restore_selected{selection}else{
            let reverted=Selection{selected:self.old_record.clone(),previous:None,trial:false,watermark:selection.watermark};
            save_locked(&folder,&reverted)?;reverted
        };
        self.tx.observe_crash_selector(owner,ticket,&digest,self.watermark_digest.as_deref())?;
        live.hot_ticket=Some(ticket.to_owned());live.loaded=loaded;live.checked=true;live.fallback=None;
        self.selected_digest=digest;if !self.restore_selected{self.previous_digest=None;}self.selection=recovered;
        Ok(())
    }
    #[allow(dead_code)]
    pub(crate) fn bootstrap(&self)->Result<Value,String>{
        use crate::main_hot_transaction::CrashRecoveryPhase;
        let j=self.tx.journal();let r=j.crash_recovery.as_ref().ok_or("原生恢复事务不存在。")?;
        if r.phase!=CrashRecoveryPhase::Restoring{return Err("原生恢复事务尚未装载原始版本。".into());}
        // Standard Core rollback bootstrap; private transport grant omitted
        // because a process interruption cannot preserve the old socket.
        if self.restore_selected{
            return Ok(json!({"kind":"main-workspace","phase":"restore","ticket":r.ticket,
              "owner":r.owner,"previousOwner":j.old,"pending":j.pending,
              "checkpoint":{"owner":j.old,"leaseId":j.lease_id,"receipt":j.checkpoint_receipt,"digest":j.checkpoint_digest,"snapshot":self.tx.checkpoint()}}))
        }
        Ok(json!({"kind":"main-workspace","phase":"rollback","ticket":r.ticket,"rollbackOfTicket":j.ticket,
            "owner":r.owner,"previousOwner":j.old,"pending":{"version":j.old.version,"packageDigest":j.old_package_digest},
            "checkpoint":{"owner":j.old,"oldPackageDigest":j.old_package_digest,"leaseId":j.lease_id,"receipt":j.checkpoint_receipt,
                "digest":j.checkpoint_digest,"snapshot":self.tx.checkpoint()}}))
    }
    #[allow(dead_code)]
    pub(crate) fn staged_catalog(&self,app:&AppHandle)->Result<Value,String>{
        use crate::main_hot_transaction::CrashRecoveryPhase;
        let r=self.tx.journal().crash_recovery.as_ref().ok_or("原生恢复事务不存在。")?;
        if !matches!(r.phase,CrashRecoveryPhase::Restoring|CrashRecoveryPhase::Ready|CrashRecoveryPhase::LocalCommitted){return Err("原生恢复目录不属于当前文档。".into());}
        let state=app.state::<State>();let live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
        if live.hot_ticket.as_deref()!=Some(r.ticket.as_str())||live.loaded.as_ref().map(|p|p.digest.as_str())!=(self.old_record.is_some()||self.archived_builtin).then_some(self.selected_digest.as_str()){
            return Err("原始恢复插件目录身份不符。".into());
        }
        Ok(json!({"packages":live.loaded.iter().map(|r|&r.package).collect::<Vec<_>>(),"trialIds":[],"fallback":Value::Null}))
    }
    #[allow(dead_code)]
    pub(crate) fn ready(&mut self,receipt:crate::main_hot_transaction::ReadyReceipt)->Result<(),String>{self.tx.crash_ready(receipt)}
    #[allow(dead_code)]
    pub(crate) fn local_ack(&mut self,owner:&crate::main_hot_transaction::MainOwner,ticket:&str,receipt:&str)->Result<(),String>{self.tx.crash_local_ack(owner,ticket,receipt)}
    /// Outer native controller must independently attest the fresh document and
    /// exact durable workspace authority before it invokes this. Only then can
    /// normal renderer/UI/data admission be reopened; no reconnect is implied.
    #[allow(dead_code)]
    pub(crate) fn finish(&mut self,app:&AppHandle,owner:&crate::main_hot_transaction::MainOwner,ticket:&str,receipt:&str)->Result<(),String>{
        let (base,_,floor)=configured(app)?;
        let state=app.state::<State>();
        let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
        let folder=initialise_dir(&base)?;
        let _lock=crate::plugin_revision::lock(&folder)?;
        let current=read(&base)?;
        if !signed_selection_equal(&current,&self.selection){return Err("原始恢复选择已变化。".into());}
        let mut live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
        if live.hot_ticket.as_deref()!=Some(ticket)||live.loaded.as_ref().map(|p|p.digest.as_str())!=(self.old_record.is_some()||self.archived_builtin).then_some(self.selected_digest.as_str())||
          (live.loaded.is_none()&&floor.plugin.to_string()!=owner.version){return Err("恢复后的原始插件身份不符。".into());}
        self.tx.crash_complete(owner,ticket,receipt)?;
        live.hot_ticket=None;Ok(())
    }
}
