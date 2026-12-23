// Interrupted-process workspace restoration; no inherited device grant.
impl Transaction{
    /// Fresh process recovery keeps the original immutable checkpoint and
    /// signed selector evidence. A native-authenticated fresh main document
    /// is required; no former document, socket or grant is inherited.
    #[allow(dead_code)]
    pub fn arm_crash_recovery(&mut self,owner:MainOwner,selected:&str,previous:Option<&str>,trial:bool,watermark:Option<&str>)->Result<String,String>{
        if !matches!(self.recover_signed_selector(selected,previous,trial,watermark),
            Recovery::RestoreOldCheckpoint|Recovery::ResumePublicationDenied|Recovery::ResumeSelectedCheckpoint)||
            self.journal.phase==Phase::Aborted||self.journal.native_authority_published&&!self.journal.visibility_pending()||
            self.journal.crash_recovery.as_ref().is_some_and(|r|r.phase==CrashRecoveryPhase::Completed||r.owner.same_generation(&owner)){
            return Err("Native crash recovery selection or generation not attested".into());
        }
        let ticket=token()?;let copy=ticket.clone();let retained_watermark=watermark.map(str::to_owned);
        self.change(|j|{j.crash_recovery=Some(CrashRecovery{ticket:copy,owner,retained_watermark,phase:CrashRecoveryPhase::Armed});j.ui_visibility_authorized=false;j.ui_finalization_authorized=false;j.ui_delivery_authorized=false;})?;
        Ok(ticket)
    }
    #[allow(dead_code)]
    pub fn observe_crash_selector(&mut self,owner:&MainOwner,ticket:&str,selected:&str,watermark:Option<&str>)->Result<(),String>{
        let r=self.journal.crash_recovery.as_ref().ok_or("Native crash recovery not armed")?;
        if r.phase!=CrashRecoveryPhase::Armed||&r.owner!=owner||r.ticket!=ticket||
            selected!=self.journal.recovery_digest()||watermark!=r.retained_watermark.as_deref(){
            return Err("Native crash recovery selector not exact".into());
        }
        self.change(|j|j.crash_recovery.as_mut().unwrap().phase=CrashRecoveryPhase::Restoring)
    }
    #[allow(dead_code)]
    pub fn crash_ready(&mut self,receipt:ReadyReceipt)->Result<(),String>{
        let j=&self.journal;let r=j.crash_recovery.as_ref().ok_or("Native crash recovery not armed")?;
        if r.phase!=CrashRecoveryPhase::Restoring||receipt.owner!=r.owner||receipt.ticket!=r.ticket||
            receipt.rollback_of_ticket.as_deref()!=(if j.recovery_selected(){None}else{Some(j.ticket.as_str())})||receipt.package_digest!=j.recovery_digest()||
            receipt.checkpoint_receipt!=j.checkpoint_receipt||receipt.checkpoint_digest!=j.checkpoint_digest||
            receipt.restored!=Some(true)||receipt.provider_ready.is_some()||
            receipt.artifact_revision.is_none_or(|revision|self.checkpoint.tabs.iter().find(|t|t.id==self.checkpoint.active_tab_id).is_none_or(|t|t.artifact_revision!=revision))||
            digest(&receipt.snapshot.bytes()?)!=j.checkpoint_digest{return Err("Native crash recovery restored workspace mismatch".into());}
        self.change(|j|j.crash_recovery.as_mut().unwrap().phase=CrashRecoveryPhase::Ready)
    }
    #[allow(dead_code)]
    pub fn crash_local_ack(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        let j=&self.journal;let r=j.crash_recovery.as_ref().ok_or("Native crash recovery not armed")?;
        if r.phase!=CrashRecoveryPhase::Ready||&r.owner!=owner||r.ticket!=ticket||j.checkpoint_receipt!=checkpoint_receipt{return Err("Native crash recovery local acknowledgement stale".into());}
        self.change(|j|j.crash_recovery.as_mut().unwrap().phase=CrashRecoveryPhase::LocalCommitted)
    }
    /// Caller must not lift ordinary native rights until this durable exact
    /// acknowledgement completes. No network socket is auto-reconnected.
    #[allow(dead_code)]
    pub fn crash_complete(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        let j=&self.journal;let r=j.crash_recovery.as_ref().ok_or("Native crash recovery not armed")?;
        if r.phase!=CrashRecoveryPhase::LocalCommitted||&r.owner!=owner||r.ticket!=ticket||j.checkpoint_receipt!=checkpoint_receipt{return Err("Native crash recovery final acknowledgement stale".into());}
        self.change(|j|j.crash_recovery.as_mut().unwrap().phase=if j.ui_visibility_required{CrashRecoveryPhase::NativeCommitted}else{CrashRecoveryPhase::Completed})
    }
}
