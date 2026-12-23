    /// In-process native reservation input for the main hot-update controller.
    /// Never sent to JS: contains the signed release record and the prior rollback
    /// record. Selection remains staged for an ordinary restart until the outer
    /// owner transaction has proved all-tab checkpoint and isolation.
    #[allow(dead_code)]
    #[derive(Clone)]
    pub(crate) struct MainHotPin {
        old_version:String, old_digest:String,
        candidate_version:String,candidate_digest:String,
        candidate_record:Record,previous_record:Option<Record>,
        watermark:Option<(String,String)>,
        document_generation:u64,
    }
    #[allow(dead_code)]
    impl MainHotPin {
        pub(crate) fn old_version(&self)->&str{&self.old_version}
        pub(crate) fn old_digest(&self)->&str{&self.old_digest}
        pub(crate) fn candidate_version(&self)->&str{&self.candidate_version}
        pub(crate) fn candidate_digest(&self)->&str{&self.candidate_digest}
        pub(crate) fn signed_evidence(&self)->crate::main_hot_transaction::SignedSelectorEvidence{
            let fingerprint=|index:&str,signature:&str|{
                let mut hash=Sha256::new();hash.update((index.len() as u64).to_be_bytes());hash.update(index.as_bytes());hash.update((signature.len() as u64).to_be_bytes());hash.update(signature.as_bytes());format!("{:x}",hash.finalize())
            };
            crate::main_hot_transaction::SignedSelectorEvidence{original_watermark:self.watermark.as_ref().map(|(i,s)|fingerprint(i,s)),candidate_watermark:fingerprint(&self.candidate_record.index,&self.candidate_record.signature)}
        }
        fn matches_journal(&self,j:&crate::main_hot_transaction::Journal)->bool{
            j.old.plugin_id==ID&&j.old.activity_id==ACTIVITY&&j.old.version==self.old_version&&j.old_package_digest==self.old_digest&&j.pending.version==self.candidate_version&&j.pending.package_digest==self.candidate_digest&&j.signed_selector.as_ref()==Some(&self.signed_evidence())
        }
    }
    fn running_identity(live:&Session,floor:&HostVersion,builtin_bytes:&[u8])->Result<(String,String),String>{
        if !live.checked||live.fallback.is_some()||live.hot_ticket.is_some()||live.loaded.as_ref().is_some_and(|p|p.trial){
            return Err("当前官方插件版本尚未确认，不能切换。".into());
        }
        if let Some(p)=live.loaded.as_ref(){
            let running=p.package.manifest["version"].as_str().ok_or("当前插件版本无效。")?;
            if p.package.manifest["id"]!=ID||version(running).is_none()||!hex(&p.digest,64){
                return Err("当前官方插件身份无效。".into());
            }
            Ok((running.to_owned(),p.digest.clone()))
        }else{
            Ok((floor.plugin.to_string(),format!("{:x}",Sha256::digest(builtin_bytes))))
        }
    }
    fn watermark_identity(selection:&Selection)->Option<(String,String)>{
        selection.watermark.as_ref().map(|w|(w.index.clone(),w.signature.clone()))
    }
    fn exact_pin_selection(selection:&Selection,pin:&MainHotPin)->bool{
        selection.trial&&selection.selected.as_ref()==Some(&pin.candidate_record)&&
          selection.previous==pin.previous_record&&watermark_identity(selection)==pin.watermark
    }
    fn pin_from_verified(state:&State,base:&Path,key:&str,floor:&HostVersion,generation:u64,
        requested_version:&str,requested_digest:&str,builtin_bytes:&[u8],
        check_top:impl Fn(&plugin_zip::PluginZip)->Result<(),String>)->Result<MainHotPin,String>{
        let folder=initialise_dir(base)?;
        let _lock=crate::plugin_revision::lock(&folder)?;
        let selection=read(base)?;
        if !selection.trial{return Err("没有已批准待启用的官方插件版本。".into());}
        let candidate=selection.selected.as_ref().ok_or("无待启用的官方插件。")?;
        let (index,zip)=candidate.verify(key,floor)?;
        check_top(&zip)?;
        if index.version!=requested_version||index.sha256!=requested_digest{
            return Err("已批准的待启用插件与本次更新不符。".into());
        }
        if let Some(watermark)=selection.watermark.as_ref(){
            let seen=watermark.verify(key)?;
            let seen_version=version(&seen.version).ok_or("官方插件版本记录异常。")?;
            let target_version=version(&index.version).ok_or("官方插件版本无效。")?;
            if target_version<seen_version||(target_version==seen_version&&index.sha256!=seen.sha256){
                return Err("待启用官方插件低于现有版本记录。".into());
            }
        }
        let live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
        let (old_version,old_digest)=running_identity(&live,floor,builtin_bytes)?;
        if version(&index.version)<=version(&old_version){
            return Err("待启用插件不是当前已确认版本的升级。".into());
        }
        match (live.loaded.as_ref(),selection.previous.as_ref()) {
            (None,None)=>(),
            (Some(_),Some(previous))=>{
                let (old,zip)=previous.verify(key,floor)?;
                check_top(&zip)?;
                if old.version!=old_version||old.sha256!=old_digest{return Err("已签名回退版本与当前运行版本不符。".into());}
            },
            _=>return Err("当前插件没有确切的可恢复版本。".into()),
        }
        Ok(MainHotPin{old_version,old_digest,candidate_version:index.version,candidate_digest:index.sha256,
            candidate_record:candidate.clone(),previous_record:selection.previous.clone(),
            watermark:watermark_identity(&selection),document_generation:generation})
    }
    #[allow(dead_code)]
    pub(crate) fn pin_main_hot(app:&AppHandle,window:&WebviewWindow,requested_version:&str,requested_digest:&str)->Result<MainHotPin,String>{
        let generation=crate::preview_update::host_document_generation(app).ok_or("没有可用的 DKTS 主窗口。")?;
        native_document(app,window,generation)?;
        let (base,key,floor)=configured(app)?;
        let state=app.state::<State>();
        let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
        let (bytes,bundled)=crate::plugin_export::builtin_zip(ID)?.ok_or("找不到发行版 DKTS 插件。")?;
        if bundled.manifest["version"].as_str()!=Some(floor.plugin.to_string().as_str()){
            return Err("发行版 DKTS 插件版本封印不符。".into());
        }
        let pin=pin_from_verified(&state,&base,&key,&floor,generation,requested_version,requested_digest,bytes,|zip|compatible_top(app,zip))?;
        #[cfg(feature="official-hot-main")]
        {
            // Archive actual embedded old baseline before any durable owner checkpoint exists.
            let digest=format!("{:x}",Sha256::digest(bytes));
            let folder=initialise_dir(&base)?;let _lock=crate::plugin_revision::lock(&folder)?;
            let history=baseline_history(&floor.plugin.to_string(),&digest)?;
            crate::official_dkts_baseline_history::preserve(&folder,&history,&floor.plugin.to_string(),&digest,bytes)?;
        }
        native_document(app,window,generation)?;
        Ok(pin)
    }
    #[allow(dead_code)]
    pub(crate) fn verify_main_hot_pin(app:&AppHandle,window:&WebviewWindow,pin:&MainHotPin)->Result<(),String>{
        native_document(app,window,pin.document_generation)?;
        let (base,key,floor)=configured(app)?;
        let state=app.state::<State>();
        let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
        let (bytes,_)=crate::plugin_export::builtin_zip(ID)?.ok_or("找不到发行版 DKTS 插件。")?;
        let folder=initialise_dir(&base)?;
        let _lock=crate::plugin_revision::lock(&folder)?;
        let selection=read(&base)?;
        if !exact_pin_selection(&selection,pin){return Err("待启用插件已变化，不能切换。".into());}
        let (index,zip)=pin.candidate_record.verify(&key,&floor)?;
        compatible_top(app,&zip)?;
        if index.version!=pin.candidate_version||index.sha256!=pin.candidate_digest{return Err("待启用插件签名身份已变化。".into());}
        let live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
        if running_identity(&live,&floor,bytes)?!=(pin.old_version.clone(),pin.old_digest.clone()){
            return Err("当前运行插件已变化，不能切换。".into());
        }
        native_document(app,window,pin.document_generation)
    }

    /// Native-only signed selector CAS. It has no renderer IPC and cannot
    /// start a transaction by itself. The owner controller must first persist
    /// the exact all-tab checkpoint and install native rights denial, then
    /// call this on its one-use navigation/receipt callbacks.
    #[allow(dead_code)]
    pub(crate) struct MainHotSelector { pin:MainHotPin,ticket:String,phase:MainHotSelectorPhase }
    #[derive(Clone,Copy,PartialEq,Eq)]
    enum MainHotSelectorPhase{Reserved,Candidate,Published,Rollback,Finished}
    impl MainHotSelector {
        #[allow(dead_code)]
        pub(crate) fn reserve(app:&AppHandle,window:&WebviewWindow,pin:MainHotPin,tx:&crate::main_hot_transaction::Transaction)->Result<Self,String>{
            let journal=tx.journal();
            if journal.phase!=crate::main_hot_transaction::Phase::Prepared||!pin.matches_journal(journal){return Err("原生热更新事务与已批准签名插件不符。".into());}
            let ticket=journal.ticket.clone();
            // Revalidate BEFORE obtaining the mutation serialization. Then
            // independently re-verify exact records and running identity under
            // the same locks as the reservation; no check/commit gap.
            verify_main_hot_pin(app,window,&pin)?;
            let (base,key,floor)=configured(app)?;
            let state=app.state::<State>();
            let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
            native_document(app,window,pin.document_generation)?;
            let folder=initialise_dir(&base)?;
            let _lock=crate::plugin_revision::lock(&folder)?;
            let selection=read(&base)?;
            if !exact_pin_selection(&selection,&pin){return Err("待启用插件事务已变化。".into());}
            let candidate=pin.candidate_record.verify(&key,&floor)?;
            compatible_top(app,&candidate.1)?;
            let (bytes,_)=crate::plugin_export::builtin_zip(ID)?.ok_or("找不到发行版 DKTS 插件。")?;
            let mut live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
            if running_identity(&live,&floor,bytes)?!=(pin.old_version.clone(),pin.old_digest.clone()){
                return Err("当前运行版本已变化。".into());
            }
            native_document(app,window,pin.document_generation)?;
            live.hot_ticket=Some(ticket.clone());
            Ok(Self{pin,ticket,phase:MainHotSelectorPhase::Reserved})
        }
        fn check_transaction(&self,tx:&crate::main_hot_transaction::Transaction,phases:&[crate::main_hot_transaction::Phase])->Result<(),String>{
            let journal=tx.journal();
            if journal.ticket!=self.ticket||!self.pin.matches_journal(journal)||!phases.contains(&journal.phase){return Err("原生事务或持久检查点阶段不符。".into());}
            Ok(())
        }
        fn check_ticket(&self,live:&Session)->Result<(),String>{
            if live.hot_ticket.as_deref()!=Some(self.ticket.as_str()){return Err("官方插件热更新原生事务已失效。".into());}
            Ok(())
        }
        /// Called ONLY after native observed the exact armed successor
        /// navigation nonce; the old JS document must no longer execute.
        #[allow(dead_code)]
        pub(crate) fn stage_candidate(&mut self,app:&AppHandle,tx:&crate::main_hot_transaction::Transaction)->Result<(),String>{
            self.check_transaction(tx,&[crate::main_hot_transaction::Phase::Reloading])?;
            if self.phase!=MainHotSelectorPhase::Reserved{return Err("原生插件事务阶段不符。".into());}
            let (base,key,floor)=configured(app)?;
            let state=app.state::<State>();
            let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
            let folder=initialise_dir(&base)?;
            let _lock=crate::plugin_revision::lock(&folder)?;
            let selection=read(&base)?;
            if !exact_pin_selection(&selection,&self.pin){return Err("待启用插件事务已变化。".into());}
            let (index,zip)=self.pin.candidate_record.verify(&key,&floor)?;
            compatible_top(app,&zip)?;
            if index.version!=self.pin.candidate_version||index.sha256!=self.pin.candidate_digest{return Err("候选插件签名身份不符。".into());}
            let loaded=build_loaded(index,zip,true)?;
            let mut live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
            self.check_ticket(&live)?;
            live.loaded=Some(loaded);self.phase=MainHotSelectorPhase::Candidate;Ok(())
        }
        /// Called only after exact candidate Ready and local commit receipt.
        /// The durable selection remains recoverable to the exact old record;
        /// native rights are still denied and watermark is not advanced.
        #[allow(dead_code)]
        pub(crate) fn publish_selector(&mut self,app:&AppHandle,tx:&crate::main_hot_transaction::Transaction)->Result<String,String>{
            self.check_transaction(tx,&[crate::main_hot_transaction::Phase::CommitPrepared])?;
            if self.phase!=MainHotSelectorPhase::Candidate{return Err("候选插件尚未通过本地提交。".into());}
            let (base,key,floor)=configured(app)?;
            let state=app.state::<State>();
            let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
            let folder=initialise_dir(&base)?;
            let _lock=crate::plugin_revision::lock(&folder)?;
            let mut selection=read(&base)?;
            if !exact_pin_selection(&selection,&self.pin){return Err("候选插件持久状态已变化。".into());}
            let live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
            self.check_ticket(&live)?;
            if live.loaded.as_ref().is_none_or(|p|p.digest!=self.pin.candidate_digest||!p.trial){
                return Err("候选插件运行状态不符。".into());
            }
            let (index,zip)=self.pin.candidate_record.verify(&key,&floor)?;
            compatible_top(app,&zip)?;
            if index.sha256!=self.pin.candidate_digest{return Err("候选插件签名身份不符。".into());}
            selection.trial=false;
            save_locked(&folder,&selection)?;
            self.phase=MainHotSelectorPhase::Published;Ok(self.pin.candidate_digest.clone())
        }
        /// Only native final publish ACK can retire the selector reservation.
        #[allow(dead_code)]
        pub(crate) fn finish(&mut self,app:&AppHandle,tx:&crate::main_hot_transaction::Transaction)->Result<(),String>{
            self.check_transaction(tx,&[crate::main_hot_transaction::Phase::Committed])?;
            if self.phase!=MainHotSelectorPhase::Published{return Err("候选插件持久状态尚未确认。".into());}
            let (base,key,floor)=configured(app)?;
            let state=app.state::<State>();
            let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
            let folder=initialise_dir(&base)?;
            let _lock=crate::plugin_revision::lock(&folder)?;
            let mut selection=read(&base)?;
            if !self.matches_published(&selection){return Err("候选插件持久状态已变化。".into());}
            let mut live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
            self.check_ticket(&live)?;
            if live.loaded.as_ref().is_none_or(|p|p.digest!=self.pin.candidate_digest||!p.trial){return Err("候选插件运行状态不符。".into());}
            let (index,zip)=self.pin.candidate_record.verify(&key,&floor)?;
            compatible_top(app,&zip)?;
            if index.sha256!=self.pin.candidate_digest{return Err("候选插件签名身份不符。".into());}
            let actual=selection.selected.as_ref().ok_or("找不到候选插件。")?;
            selection.watermark=Some(Watermark{index:actual.index.clone(),signature:actual.signature.clone()});
            save_locked(&folder,&selection)?;
            live.loaded.as_mut().ok_or("候选插件不存在。")?.trial=false;
            live.hot_ticket=None;self.phase=MainHotSelectorPhase::Finished;Ok(())
        }
        /// Dedicated native candidate catalog. Caller must first authenticate
        /// the exact staged main document/nonce; never route ordinary List
        /// or another window through this method.
        #[allow(dead_code)]
        pub(crate) fn staged_catalog(&self,app:&AppHandle,tx:&crate::main_hot_transaction::Transaction)->Result<Value,String>{
            use crate::main_hot_transaction::Phase;
            let valid=match self.phase{
                MainHotSelectorPhase::Candidate=>[Phase::Reloading,Phase::CommitPrepared].as_slice().contains(&tx.journal().phase),
                MainHotSelectorPhase::Published=>tx.journal().phase==Phase::SelectorPublished,
                MainHotSelectorPhase::Rollback=>[Phase::RollingBack,Phase::RollbackReady,Phase::RollbackLocalCommitted].as_slice().contains(&tx.journal().phase),
                _=>false,
            };
            if !valid||tx.journal().ticket!=self.ticket||!self.pin.matches_journal(tx.journal()){return Err("候选插件目录不属于当前原生事务。".into());}
            let state=app.state::<State>();
            let live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
            self.check_ticket(&live)?;
            let expected=if self.phase==MainHotSelectorPhase::Rollback{self.pin.previous_record.as_ref().map(|_|self.pin.old_digest.as_str())}else{Some(self.pin.candidate_digest.as_str())};
            if live.loaded.as_ref().map(|p|p.digest.as_str())!=expected{return Err("候选插件目录身份不符。".into());}
            Ok(json!({"packages":live.loaded.iter().map(|r|&r.package).collect::<Vec<_>>(),"trialIds":[],"fallback":Value::Null}))
        }
        fn matches_published(&self,selection:&Selection)->bool{
            !selection.trial&&selection.selected.as_ref()==Some(&self.pin.candidate_record)&&
              selection.previous==self.pin.previous_record&&watermark_identity(selection)==self.pin.watermark
        }
        /// Abort prior to reload retains the approved pending package for the
        /// next idle retry; the source renderer and its grant remain unchanged.
        #[allow(dead_code)]
        pub(crate) fn defer(&mut self,app:&AppHandle,tx:&crate::main_hot_transaction::Transaction)->Result<(),String>{
            self.check_transaction(tx,&[crate::main_hot_transaction::Phase::Aborted])?;
            if self.phase!=MainHotSelectorPhase::Reserved{return Err("原生插件事务不能直接延期。".into());}
            let state=app.state::<State>();
            let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
            let mut live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
            self.check_ticket(&live)?;live.hot_ticket=None;self.phase=MainHotSelectorPhase::Finished;Ok(())
        }
        /// A failed successor is destroyed/reloaded only by the native owner
        /// controller. Restore exact signed old selector and fresh script grant,
        /// keeping native rights withheld through the old renderer Ready/ACK.
        #[allow(dead_code)]
        pub(crate) fn stage_rollback(&mut self,app:&AppHandle,tx:&crate::main_hot_transaction::Transaction)->Result<String,String>{
            self.check_transaction(tx,&[crate::main_hot_transaction::Phase::Reloading,crate::main_hot_transaction::Phase::CommitPrepared,crate::main_hot_transaction::Phase::SelectorPublished])?;
            if !matches!(self.phase,MainHotSelectorPhase::Candidate|MainHotSelectorPhase::Published){return Err("无可回退的原生候选插件。".into());}
            let (base,key,floor)=configured(app)?;
            let state=app.state::<State>();
            let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
            let folder=initialise_dir(&base)?;
            let _lock=crate::plugin_revision::lock(&folder)?;
            let selection=read(&base)?;
            if !(if self.phase==MainHotSelectorPhase::Published{self.matches_published(&selection)}else{exact_pin_selection(&selection,&self.pin)}){
                return Err("不能回退已变化的官方插件选择。".into());
            }
            let old_loaded=if let Some(record)=self.pin.previous_record.as_ref(){
                let (index,zip)=record.verify(&key,&floor)?;
                compatible_top(app,&zip)?;
                if index.version!=self.pin.old_version||index.sha256!=self.pin.old_digest{return Err("回退插件签名身份不符。".into());}
                Some(build_loaded(index,zip,false)?)
            }else{
                let (bytes,zip)=crate::plugin_export::builtin_zip(ID)?.ok_or("找不到原始内置 DKTS 插件。")?;
                if zip.manifest["version"].as_str()!=Some(self.pin.old_version.as_str())||format!("{:x}",Sha256::digest(bytes))!=self.pin.old_digest{return Err("原始内置版本已变化。".into());}
                None
            };
            let mut live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
            self.check_ticket(&live)?;
            let recovered=Selection{selected:self.pin.previous_record.clone(),previous:None,trial:false,watermark:selection.watermark};
            save_locked(&folder,&recovered)?;
            live.loaded=old_loaded;self.phase=MainHotSelectorPhase::Rollback;Ok(self.pin.old_digest.clone())
        }
        #[allow(dead_code)]
        pub(crate) fn finish_rollback(&mut self,app:&AppHandle,tx:&crate::main_hot_transaction::Transaction)->Result<(),String>{
            self.check_transaction(tx,&[crate::main_hot_transaction::Phase::RolledBack])?;
            if self.phase!=MainHotSelectorPhase::Rollback{return Err("原始插件尚未恢复。".into());}
            let (base,_,floor)=configured(app)?;
            let state=app.state::<State>();
            let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
            let folder=initialise_dir(&base)?;
            let _lock=crate::plugin_revision::lock(&folder)?;
            let selection=read(&base)?;
            if selection.trial||selection.selected!=self.pin.previous_record||selection.previous.is_some()||watermark_identity(&selection)!=self.pin.watermark{
                return Err("原始插件回退选择已变化。".into());
            }
            let mut live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
            self.check_ticket(&live)?;
            if live.loaded.as_ref().map(|p|p.digest.as_str())!=self.pin.previous_record.as_ref().map(|_|self.pin.old_digest.as_str())||
              (live.loaded.is_none()&&floor.plugin.to_string()!=self.pin.old_version){return Err("原始插件运行状态已变化。".into());}
            live.hot_ticket=None;self.phase=MainHotSelectorPhase::Finished;Ok(())
        }
    }
    fn ordinary_mutation_allowed(state:&State)->Result<(),String>{
        let live=state.session.lock().map_err(|_|"官方插件启动状态不可用。")?;
        if live.hot_ticket.is_some(){return Err("官方插件热更新事务正在进行，不能同时更换插件。".into());}
        Ok(())
    }


    /// Adapter used by native callback ordering; not public renderer IPC.
    #[allow(dead_code)]
    pub(crate) struct SignedMainSelector {app:AppHandle,inner:MainHotSelector}
    impl SignedMainSelector{
        #[allow(dead_code)]
        pub(crate) fn reserve(app:&AppHandle,window:&WebviewWindow,pin:MainHotPin,tx:&crate::main_hot_transaction::Transaction)->Result<Self,String>{
            Ok(Self{app:app.clone(),inner:MainHotSelector::reserve(app,window,pin,tx)?})
        }
        #[allow(dead_code)]
        pub(crate) fn staged_catalog(&self,tx:&crate::main_hot_transaction::Transaction)->Result<Value,String>{self.inner.staged_catalog(&self.app,tx)}
    }
    impl crate::main_hot_callbacks::Selector for SignedMainSelector{
        fn stage_candidate(&mut self,tx:&crate::main_hot_transaction::Transaction)->Result<(),String>{self.inner.stage_candidate(&self.app,tx)}
        fn publish_selector(&mut self,tx:&crate::main_hot_transaction::Transaction)->Result<String,String>{self.inner.publish_selector(&self.app,tx)}
        fn finish(&mut self,tx:&crate::main_hot_transaction::Transaction)->Result<(),String>{self.inner.finish(&self.app,tx)}
        fn defer(&mut self,tx:&crate::main_hot_transaction::Transaction)->Result<(),String>{self.inner.defer(&self.app,tx)}
        fn stage_rollback(&mut self,tx:&crate::main_hot_transaction::Transaction)->Result<String,String>{self.inner.stage_rollback(&self.app,tx)}
        fn finish_rollback(&mut self,tx:&crate::main_hot_transaction::Transaction)->Result<(),String>{self.inner.finish_rollback(&self.app,tx)}
    }

    // Hosted fixture only: stage exact disposable signed successor AFTER the
    // old baseline session is confirmed. This deliberately does not pretend
    // to be a user-approved production install; production approval remains
    // the existing signed/native picker flow.
    #[cfg(all(windows,feature="top-ci",feature="preview-updater"))]
    pub(crate) fn stage_disposable_pending(app:&AppHandle,window:&WebviewWindow,expected_version:&str,expected_digest:&str)->Result<(),String>{
        if !crate::main_hot_product_fixture::selected(){return Err("Disposable signed main fixture disabled".into());}
        let generation=crate::preview_update::host_document_generation(app).ok_or("Native main fixture document unavailable")?;
        native_document(app,window,generation)?;
        let (base,key,floor)=configured(app)?;
        let state=app.state::<State>();
        let _serial=state.mutation.try_lock().map_err(|_|"Official fixture update already processing")?;
        ordinary_mutation_allowed(&state)?;
        let repeat=expected_version=="0.8.266"&&std::env::var("DKDS_SIGNED_MAIN_CONNECTED_PROOF").as_deref()==Ok("1");
        let first_digest=std::env::var("DKDS_SIGNED_MAIN_CANDIDATE_DIGEST").ok().filter(|d|hex(d,64)).ok_or("Exact disposable first successor digest missing")?;
        if (repeat&&std::env::var("DKDS_SIGNED_MAIN_REPEAT_DIGEST").as_deref()!=Ok(expected_digest))||
           (!repeat&&(expected_version!="0.8.265"||first_digest!=expected_digest)){return Err("Disposable signed candidate not exact pinned phase".into());}
        {
            let session=state.session.lock().map_err(|_|"Official fixture session unavailable")?;
            if !session.checked||session.fallback.is_some()||
               if repeat{!session.loaded.as_ref().is_some_and(|r|!r.trial&&r.digest==first_digest&&r.package.manifest["version"]=="0.8.265")}else{session.loaded.is_some()}{
                return Err("Exact prior signed DKTS source did not initialize before staging successor".into());
            }
        }
        let root=fs::canonicalize(crate::plugin_stage_ipc::installed_dir(app)?).map_err(|_|"Disposable signed fixture directory unavailable")?;
        ordinary_dir(&root)?;
        let (builtin,zip)=crate::plugin_export::builtin_zip(ID)?.ok_or("Actual embedded DKTS baseline missing")?;
        let expected_old=std::env::var("DKDS_SIGNED_MAIN_BASELINE_DIGEST").ok().filter(|d|hex(d,64)).ok_or("Exact disposable baseline digest missing")?;
        if zip.manifest["version"]!="0.8.264"||format!("{:x}",Sha256::digest(builtin))!=expected_old{return Err("Actual embedded DKTS baseline SHA differs".into());}
        let raw=read_local_bounded(&root.join(if repeat{"signed-candidate-266.json"}else{"signed-candidate.json"}),MAX_RECORD)?;
        let record:Record=serde_json::from_slice(&raw).map_err(|_|"Disposable signed fixture record invalid")?;
        let (index,zip)=record.verify(&key,&floor)?;
        compatible_top(app,&zip)?;
        if index.version!=expected_version||index.sha256!=expected_digest{return Err("Disposable successor identity changed".into());}
        let existing=read(&base)?;
        if repeat{
            let prior=if existing.trial{existing.previous.as_ref()}else{existing.selected.as_ref()};
            let prior=prior.ok_or("Disposable second update prior signed record absent")?;
            let (old,old_zip)=prior.verify(&key,&floor)?;compatible_top(app,&old_zip)?;
            if old.version!="0.8.265"||old.sha256!=first_digest||!existing.watermark.as_ref().is_some_and(|w|w.index==prior.index&&w.signature==prior.signature){
               return Err("Disposable second update prior signed identity/watermark differs".into());
            }
            if existing.trial&&existing.selected.as_ref()==Some(&record){return Ok(());}
            if existing.trial||existing.previous.is_some(){return Err("Disposable second update prior selector not committed".into());}
        }else{
            if existing.trial&&existing.selected.as_ref()==Some(&record)&&existing.previous.is_none(){return Ok(());}
            if existing.selected.is_some()||existing.previous.is_some()||existing.watermark.is_some(){
              return Err("Disposable fixture expected empty prior official selection".into());
            }
        }
        install(&base,&key,&floor,&index,record,||native_document(app,window,generation))?;Ok(())
    }
