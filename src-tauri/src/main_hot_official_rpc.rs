pub(crate) async fn rpc(app:AppHandle,w:WebviewWindow,operation:String,request:Value)->Result<Value,String>{
 scoped_window(&app,&w)?;let host=state(&app);
 if let Some(stage)=match operation.as_str(){
   "source"=>Some("official-hot-rpc-source"),"cancel-queued"=>Some("official-hot-rpc-cancel-queued"),"reserve"=>Some("official-hot-rpc-reserve"),
   "abort-source"=>Some("official-hot-rpc-abort-source"),"source-witnesses"=>Some("official-hot-rpc-source-witnesses"),"checkpoint"=>Some("official-hot-rpc-checkpoint"),
   "preview-ready"=>Some("official-hot-rpc-preview-ready"),"reload"=>Some("official-hot-rpc-reload"),"ready"=>Some("official-hot-rpc-ready"),
   "commit-ack"=>Some("official-hot-rpc-commit-ack"),"publish-ack"=>Some("official-hot-rpc-publish-ack"),"ui-release-ack"=>Some("official-hot-rpc-ui-release-ack"),
   "ui-visibility-authorize"=>Some("official-hot-rpc-visibility-authorize"),"ui-finalized-authorize"=>Some("official-hot-rpc-finalized-authorize"),
   "ui-reveal-authorize"=>Some("official-hot-rpc-reveal-authorize"),"ui-delivery-ack"=>Some("official-hot-rpc-delivery-ack"),"rollback"=>Some("official-hot-rpc-rollback"),_=>None
 }{crate::startup_trace::mark(stage);}
 match operation.as_str(){
  "query"=>{
    if crate::lan_project_native::selected()&&!crate::lan_project_native::hot_document_attested(&app){return Err("Native project-sharing document not attested".into());}
    let url=normal_url(&w)?;let g=generation(&app)?;let selected=selected(&app)?;
    let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    if row.active.is_some()||row.source.is_some()||row.recovery.is_some()||row.visible.is_some()||row.recovery_failed||row.retiring.is_some()||host.denied.load(Ordering::Acquire){return Err("Native official main not available".into());}
    Ok(json!(row.query.issue(g,&url,selected,app.state::<Gate>().inner())?))
  },
  "query-bind"=>{
    let url=normal_url(&w)?;let g=generation(&app)?;let selected=selected(&app)?;
    let scope:CoreScope=serde_json::from_value(request["scope"].clone()).map_err(error)?;
    let token=request["token"].as_str().ok_or("Native support query token missing")?;
    Ok(json!(host.row.lock().map_err(|_|"Native official hot state unavailable")?.query.bind(token,g,&url,&selected,scope)?))
  },
  "query-confirm"=>{
    let url=normal_url(&w)?;let g=generation(&app)?;let selected=selected(&app)?;
    let token=request["token"].as_str().ok_or("Native support query token missing")?;
    let owner:MainOwner=serde_json::from_value(request["owner"].clone()).map_err(error)?;
    let support:SupportResult=serde_json::from_value(request["support"].clone()).map_err(error)?;
    Ok(json!(host.row.lock().map_err(|_|"Native official hot state unavailable")?.query.confirm(token,g,&url,&selected,&owner,support)?))
  },
  "bootstrap"=>{
    let row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    if row.recovery_failed{return Err("Native official interrupted update requires reconciliation".into());}
    if let Some(r)=row.recovery.as_ref(){return if recovery_exact(r,&w,&r.owner){let mut v=r.selector.bootstrap()?;v["publicationProtocol"]=json!("private-ack-v1");v["visibilityProtocol"]=json!("durable-ui-v1");Ok(v)}else{Err("Native recovery owner stale".into())};}
    let Some(a)=row.active.as_ref()else{return Ok(Value::Null)};
    if a.failed{return Err("Native official hot document requires reconciliation".into());}
    let j=a.callbacks.transaction().journal();
    if w.label()==a.label&&j.phase==Phase::Prepared&&exact(a,&w,&a.preview){crate::startup_trace::mark("official-hot-preview-bootstrap-authenticated");return descriptor(a,&a.preview,"preview");}
    if j.phase==Phase::Reloading&&exact(a,&w,&a.next){return descriptor(a,&a.next,"restore");}
    if j.phase==Phase::RollingBack{if let Some(old)=a.rollback.as_ref(){if exact(a,&w,old){return descriptor(a,old,"rollback");}}}
    Err("Native official bootstrap owner stale".into())
  },
  "cancel-queued"=>{
    let token=request["token"].as_str().ok_or("Native queued approval token absent")?;
    let reason=match request["reason"].as_str(){Some("owner-changed")=>Reason::OwnerChanged,Some("unknown-resource-scope")=>Reason::UnknownResourceScope,_=>return Err("Native queued delivery reason refused".into())};
    Ok(json!(cancel_queued_delivery(&app,&w,token,reason)?))
  },
  "source"=>{
    let url=normal_url(&w)?;let g=generation(&app)?;let selected=selected(&app)?;
    let supplied:CoreScope=serde_json::from_value(request["scope"].clone()).map_err(error)?;
    let token=request["token"].as_str().ok_or("Native queued approval token absent")?;
    let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    let queued=row.queued.as_ref().filter(|q|q.token==token).cloned().ok_or("Native queued approval stale")?;
    let a=&queued.approval;
    if row.source.is_some()||row.active.is_some()||row.recovery.is_some()||row.visible.is_some()||row.recovery_failed||g!=a.native_generation||selected.version!=a.owner.version||selected.digest!=a.old_digest||
       supplied.plugin_id!=ID||supplied.version!=a.owner.version||supplied.activity_id!=ACTIVITY||supplied.project_id!=a.owner.project_id||supplied.tab_id!=a.owner.tab_id{
       row.queued=None;let v=row.status.defer(a,Reason::OwnerChanged)?;drop(row);emit_status(&app,&v);restart_into_pending(&app);return Ok(Value::Null);
    }
    let deferred=if app.webview_windows().keys().any(|k|k!="main"){Some(Reason::NativeResourcesBusy)}
      else if !external_empty(&app)?{Some(Reason::ExternalCatalogUnsupported)}
      else if unknown_resources(&app){Some(Reason::UnknownResourceScope)}else{None};
    if let Some(reason)=deferred{row.queued=None;let v=row.status.defer(a,reason)?;drop(row);emit_status(&app,&v);restart_into_pending(&app);return Ok(Value::Null);}
    let source=row.query.live.source_scope(g,&url,&selected.version,&supplied.project_id,&supplied.tab_id,&supplied.activity_id)?;
    if source!=queued.source{return Err("Native exact queued owner generation changed".into());}
    crate::startup_trace::mark("official-hot-native-signed-pin-start");
    let pin=pin_main_hot(&app,&w,&a.version,&a.package_digest)?;
    crate::startup_trace::mark("official-hot-native-signed-pin-ready");
    if pin.old_version()!=a.owner.version||pin.old_digest()!=a.old_digest{return Err("Native signed pending/source identity differs".into());}
    let docs=NativeDocuments::new(a.owner.clone(),g,&url)?;
    row.queued=None;row.source=Some(Source{queued:queued.clone(),pin,docs,witness:None,lease:None,pair:None});
    crate::startup_trace::mark("official-hot-native-source-ready");
    Ok(json!({"owner":a.owner}))
  },
  "reserve"=>{
    let _url=normal_url(&w)?;let g=generation(&app)?;
    let owner:MainOwner=serde_json::from_value(request["owner"].clone()).map_err(error)?;
    let preflight=request["preflightId"].as_str().filter(|v|!v.is_empty()&&v.len()<=128&&!v.chars().any(char::is_control)).ok_or("Exact local Core preflight absent")?;
    let _=preflight;
    let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    let Inner{query,source,..}=&mut *row;
    let s=source.as_mut().ok_or("Native official source absent")?;
    if request["token"].as_str()!=Some(s.queued.token.as_str())||s.owner()!=&owner||s.queued.approval.native_generation!=g||s.witness.is_some()||!external_empty(&app)?||unknown_resources(&app){return Err("Native preflight source no longer eligible".into());}
    verify_main_hot_pin(&app,&w,&s.pin)?;
    let gate=app.state::<Gate>();let provider=provider();
    if let Some(session)=request.get("session").filter(|v|!v.is_null()){
       let rt=app.state::<TcpRuntime>();
       let claim=rt.claim_existing_provider(owner.clone(),session)?;
       let(witness,lease)=match gate.reserve_connected(&owner,&provider,rt.inner(),&claim,||connectivity::hosted_snapshot(&app))?{
         connectivity::ConnectedReservation::Ready{witness,lease}=>(witness,lease),_=>return Ok(json!({"deferred":true})),
       };
       if let Err(e)=query.live.hold_connected(s.queued.source.clone(),witness.clone(),gate.inner(),&provider,rt.inner(),&lease,||connectivity::hosted_snapshot(&app)){
          gate.abort_connected(&witness,rt.inner(),&lease)?;return Err(e);
       }
       let grant=NativeGrant{token:claim.token,session_id:claim.session_id,claimed_plugin_id:owner.plugin_id.clone()};
       let out=json!({"owner":owner,"connectivityWitness":witness,"connectionProof":{"nativeGrant":grant,"connection":session,"leaseId":lease.lease_id}});
       s.witness=Some(witness);s.lease=Some(lease);return Ok(out)
    }
    let reservation=match s.queued.source.previous.as_ref(){
       Some(prior)=>gate.reserve_same_live_document(prior,&owner,&provider,||connectivity::hosted_snapshot(&app))?,
       None=>gate.reserve(&owner,&provider,||connectivity::hosted_snapshot(&app))?,
    };
    let witness=match reservation{connectivity::Reservation::Ready(w)=>w,_=>return Ok(json!({"deferred":true}))};
    if let Err(e)=query.live.hold(s.queued.source.clone(),witness.clone(),gate.inner(),&provider){gate.abort(&witness)?;return Err(e);}
    s.witness=Some(witness.clone());Ok(json!({"owner":owner,"connectivityWitness":witness}))
  },
  "abort-source"=>{
    let _url=normal_url(&w)?;let g=generation(&app)?;
    let owner:MainOwner=serde_json::from_value(request["owner"].clone()).map_err(error)?;
    // Diagnostic-only fixed labels. Never grant, retry or alter authority
    // on this separate renderer-reported diagnostic object.
    if let Some(d)=request["diagnostic"].as_object(){
      if let Some(stage)=match d.get("phase").and_then(Value::as_str){Some("preflight")=>Some("official-hot-local-preflight-refused"),Some("prepare")=>Some("official-hot-local-prepare-refused"),Some("checkpoint")=>Some("official-hot-local-checkpoint-refused"),_=>None}{crate::startup_trace::mark(stage);}
      if let Some(stage)=match d.get("deferPhase").and_then(Value::as_str){Some("target-preflight")=>Some("official-hot-defer-target-preflight"),Some("connectivity-preflight")=>Some("official-hot-defer-connectivity-preflight"),Some("plugin-preflight")=>Some("official-hot-defer-plugin-preflight"),Some("scope-recheck")=>Some("official-hot-defer-scope-recheck"),Some("local-lease-recheck")=>Some("official-hot-defer-local-lease-recheck"),Some("global-lock")=>Some("official-hot-defer-global-lock"),Some("global-freeze")=>Some("official-hot-defer-global-freeze"),Some("native-upgrade")=>Some("official-hot-defer-native-upgrade"),Some("source-recheck")=>Some("official-hot-defer-source-recheck"),_=>None}{crate::startup_trace::mark(stage);}
      if let Some(stage)=match d.get("blockedPluginId").and_then(Value::as_str){
       Some("com.dkts.keithley-4200")=>Some("official-hot-blocked-dkts"),Some("builtin.connectivity-center")=>Some("official-hot-blocked-connectivity"),Some("builtin.status-monitor")=>Some("official-hot-blocked-status-monitor"),
       Some("builtin.data-center")=>Some("official-hot-blocked-data-center"),Some("builtin.workspace-safeguards")=>Some("official-hot-blocked-workspace-safeguards"),Some("builtin.shell-navigation")=>Some("official-hot-blocked-shell-navigation"),Some("builtin.scientific-data-contracts")=>Some("official-hot-blocked-scientific-data"),
       Some("com.dkds.theme.aurora-pop")=>Some("official-hot-blocked-aurora-pop"),Some("com.dkds.theme.liquid-glass")=>Some("official-hot-blocked-liquid-glass"),Some("builtin.flexible-import")=>Some("official-hot-blocked-flexible-import"),
       Some("builtin.pulse-import")=>Some("official-hot-blocked-pulse-import"),Some("builtin.resonance-detector-robust")=>Some("official-hot-blocked-resonance-detector"),Some("builtin.standard-transport-algorithms")=>Some("official-hot-blocked-transport-algorithms"),
       Some("builtin.resonance-workbench")=>Some("official-hot-blocked-resonance-workbench"),Some("builtin.ter-analysis")=>Some("official-hot-blocked-ter-analysis"),Some("builtin.pulse-analysis")=>Some("official-hot-blocked-pulse-analysis"),
       Some("com.dkds.tools.pulse-sampler")=>Some("official-hot-blocked-pulse-sampler"),Some("com.dkds.transfer-vth-lab")=>Some("official-hot-blocked-transfer-vth"),_=>None}{crate::startup_trace::mark(stage);}
      if let Some(stage)=match d.get("targetReason").and_then(Value::as_str){
       Some("RECOVERY_LOADING")=>Some("official-hot-dkts-recovery-loading"),Some("RECOVERY_WRITE_PENDING")=>Some("official-hot-dkts-recovery-write"),Some("RECOVERY_JOURNAL_PENDING")=>Some("official-hot-dkts-recovery-journal"),
       Some("RUNTIME_BUSY")=>Some("official-hot-dkts-runtime-busy"),Some("INSTRUMENT_UI_BUSY")=>Some("official-hot-dkts-instrument-ui-busy"),Some("DIRTY_DRAFT"|"FOCUSED_EDIT"|"UNDO_HISTORY"|"EDITOR_TRANSACTION")=>Some("official-hot-dkts-edit-held"),
       Some("AI_SESSION")=>Some("official-hot-dkts-ai-session"),Some("UNARCHIVED_RUN")=>Some("official-hot-dkts-unarchived-run"),Some("RECOVERY_PENDING_OTHER_PROJECT"|"RECOVERY_FAILED"|"RECOVERY_UNAVAILABLE"|"OWNER_SCOPE")=>Some("official-hot-dkts-scope-unavailable"),_=>None}{crate::startup_trace::mark(stage);}
      if let Some(stage)=match d.get("providerReason").and_then(Value::as_str){Some("STATUS_POLL_INFLIGHT")=>Some("official-hot-status-poll-inflight"),Some("local-operations-in-flight")=>Some("official-hot-provider-operations-inflight"),Some("local-callbacks-pending")=>Some("official-hot-provider-callbacks-pending"),_=>None}{crate::startup_trace::mark(stage);}
    }
    let reason=match request["reason"].as_str(){Some("local-unsupported")=>Reason::LocalUnsupported,Some("native-resources-busy")=>Reason::NativeResourcesBusy,
       Some("local-active")=>Reason::LocalActive,_=>Reason::Reconciliation};
    let detail=request["diagnostic"].as_object().and_then(|d|finite_code(d.get("targetReason")).or_else(||finite_code(d.get("providerReason"))));
    let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    if let Some(s)=row.source.as_ref(){
       if request["token"].as_str()!=Some(s.queued.token.as_str())||s.owner()!=&owner||s.queued.approval.native_generation!=g{return Err("Native old source abort stale".into());}
       let approval=s.queued.approval.clone();
       // Retry only before native reservation, exact same idle zero-session
       // owner, finite trusted Core transient reason and bounded attempts.
       // Active/unknown reasons and any existing socket are never auto retried.
       let retry=request["retry"].as_object().is_some_and(|r|{
          let target=r.get("targetReason").and_then(Value::as_str);
          let provider=r.get("providerReason").and_then(Value::as_str);
          let provider_id=r.get("providerId").and_then(Value::as_str);
          (r.get("targetRetryable")==Some(&json!(true))&&matches!(target,Some("RECOVERY_LOADING"|"RECOVERY_WRITE_PENDING"|"RECOVERY_JOURNAL_PENDING"|"INSTRUMENT_UI_BUSY"|"RUNTIME_BUSY")))||
          (r.get("providerRetryable")==Some(&json!(true))&&matches!((provider_id,provider),(Some("builtin.connectivity-center"),Some("local-operations-in-flight"|"local-callbacks-pending"))|(Some("builtin.status-monitor"),Some("STATUS_POLL_INFLIGHT"))))
       });
       let next=if reason==Reason::LocalActive&&retry&&s.witness.is_none()&&s.queued.retries<4&&app.state::<TcpRuntime>().hot_zero_sessions()==Ok(0){
           let mut q=s.queued.clone();q.retries+=1;q.token=token()?;Some(q)
       }else{None};
       if let Some(witness)=s.witness.as_ref(){s.abort(&app)?;let witness=witness.clone();row.query.live.defer(&owner,&witness,app.state::<Gate>().inner())?;}
       row.defer_detail=detail;
       row.source=None;let next_token=next.as_ref().map(|q|q.token.clone());row.queued=next;
       let view=row.status.defer(&approval,reason)?;drop(row);emit_status(&app,&view);
       if let Some(token)=next_token.as_ref(){watch_queued_delivery(&w,token.clone());}
       else if reason!=Reason::Reconciliation{restart_into_pending(&app);}
       return Ok(if let Some(next)=next_token{json!({"released":true,"retryToken":next})}else{json!(true)})
    }
    let Inner{query,status,active,..}=&mut *row;let a=active.as_mut().ok_or("Native hot source absent")?;
    if request["token"].as_str()!=Some(a.source_token.as_str())||a.old!=owner||a.approval.native_generation!=g||!exact(a,&w,&owner){return Err("Native transaction source no longer current".into());}
    let receipt=a.callbacks.transaction().journal().checkpoint_receipt.clone();
    a.callbacks.defer(&owner,&receipt)?;query.live.defer(&owner,&a.witness,app.state::<Gate>().inner())?;
    let selected=selected(&app)?;let view=status.abort_before_reload(&a.approval,a.callbacks.transaction(),&owner,g,&selected.digest)?;
    let label=a.label.clone();*active=None;host.denied.store(false,Ordering::Release);drop(row);
    if let Some(preview)=app.get_webview_window(&label){let _=preview.destroy();}emit_status(&app,&view);restart_into_pending(&app);Ok(json!(true))
  },
  "source-witnesses"=>{
    let _url=normal_url(&w)?;let g=generation(&app)?;let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    let s=row.source.as_mut().ok_or("Native connected source absent")?;
    if request["token"].as_str()!=Some(s.queued.token.as_str())||g!=s.queued.approval.native_generation||!s.verified(&app)||s.pair.is_some(){return Err("Native source witnesses stale".into());}
    let target:TargetWitness=serde_json::from_value(request["target"].clone()).map_err(error)?;
    let provider:ProviderWitness=serde_json::from_value(request["provider"].clone()).map_err(error)?;
    s.pair=Some(ExistingReceiptPair::new(app.state::<TcpRuntime>().inner(),s.witness()?,s.lease.as_ref().ok_or("Native existing lease absent")?,target,provider)?);Ok(json!(true))
  },
  "checkpoint"=>{
    let _url=normal_url(&w)?;let g=generation(&app)?;
    let (label,profile,dir,view)={
      let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
      let s=row.source.as_ref().ok_or("Native old source absent")?;
      if request["token"].as_str()!=Some(s.queued.token.as_str())||g!=s.queued.approval.native_generation||serde_json::from_value::<MainOwner>(request["owner"].clone()).ok().as_ref()!=Some(s.owner())||!s.verified(&app)||!external_empty(&app)?{
         return Err("Native old signed checkpoint scope stale".into());}
      verify_main_hot_pin(&app,&w,&s.pin)?;
      let lease=request["leaseId"].as_str().ok_or("Core checkpoint lease missing")?.to_owned();
      let receipt=request["receipt"].as_str().ok_or("Core checkpoint receipt missing")?.to_owned();
      let snapshot:WorkspaceSnapshot=serde_json::from_value(request["snapshot"].clone()).map_err(error)?;
      let pending=Pending{version:s.pin.candidate_version().into(),package_digest:s.pin.candidate_digest().into()};
      let mut tx=Transaction::begin_signed_product(&root(&app)?,s.owner().clone(),s.pin.old_digest().into(),pending.clone(),lease,receipt.clone(),snapshot,s.pin.signed_evidence())?;
      let ticket=tx.journal().ticket.clone();s.docs.bind(&ticket,&receipt)?;
      let preview=fresh(s.owner(),&pending.version)?;let next=fresh(s.owner(),&pending.version)?;
      let label=format!("{PREFIX}{}",token()?);let mut profile=[0u8;16];getrandom::fill(&mut profile).map_err(|_|"Native preview profile unavailable")?;
      let dir=root(&app)?.join(format!("preview-webview-{}",profile.iter().map(|x|format!("{x:02x}")).collect::<String>()));
      s.docs.expect_preview(&label,preview.clone(),&pending.version)?;
      let native=app.clone();let probe:Probe=Box::new(move||connectivity::hosted_snapshot(&native));
      let admission=if let Some(l)=s.lease.as_ref(){Admission::Connected(ConnectedAdmission::new(s.docs.clone(),app.state::<Gate>().inner().clone(),s.witness()?.clone(),l.clone(),RuntimeHandle(app.clone()),probe,s.pair.clone().ok_or("Native paired receipts missing")?)?)}
         else{Admission::Offline(OfflineAdmission::new(s.docs.clone(),app.state::<Gate>().inner().clone(),s.witness()?.clone(),probe)?)};
      let selector=match SignedMainSelector::reserve(&app,&w,s.pin.clone(),&tx){Ok(v)=>v,Err(e)=>{tx.abort_before_reload(s.owner(),s.pin.old_digest())?;return Err(e);}};
      let approval=s.queued.approval.clone();let view=row.status.applying(&approval,&tx)?;
      let callbacks=MainCallbacks::new(tx,selector,admission)?;
      let s=row.source.take().ok_or("Native old source absent")?;
      let witness=s.witness()?.clone();let old=s.owner().clone();
      host.denied.store(true,Ordering::Release);row.active=Some(Active{approval,source_token:s.queued.token,witness,callbacks,docs:s.docs,old,preview,next,rollback:None,label:label.clone(),generation:g,preview_started:false,nonce:None,failed:false});
      (label,profile,dir,view)
    };
    emit_status(&app,&view);
    // The explicit application capability list selects only main-project and
    // dedicated-activity. The static preview capability file is therefore not
    // loaded. Register exactly this native-generated one-use label before
    // WebView creation / initial navigation, with only the scoped hot RPC.
    // Old labels are never reused, and every actual RPC still authenticates
    // the current transaction/document; ordinary device/data rights are absent.
    let cap_id=format!("official-hot-preview-{}",label.strip_prefix(PREFIX).ok_or("Native isolated preview label invalid")?);
    app.add_capability(tauri::ipc::CapabilityBuilder::new(cap_id).local(true).window(label.clone()).permission("allow-official-main-hot-rpc")).map_err(|e|{
       crate::startup_trace::mark("official-hot-preview-acl-refused");error(e)
    })?;
    crate::startup_trace::mark("official-hot-preview-acl-registered");
    let first=AtomicBool::new(true);
    let child=WebviewWindowBuilder::new(&app,label,WebviewUrl::App("src/index.html".into())).title("DKTS 插件更新准备")
      .inner_size(1200.,760.).visible(false).focused(false).decorations(false).disable_drag_drop_handler()
      .profile_identifier(profile).data_directory(dir).incognito(true)
      .on_navigation(move|url|url.path()=="/src/index.html"&&matches!((url.scheme(),url.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost")))&&first.swap(false,Ordering::AcqRel))
      .on_new_window(|_,_|NewWindowResponse::Deny).build().map_err(|e|{crate::startup_trace::mark("official-hot-preview-window-failed");error(e)})?;
    crate::startup_trace::mark("official-hot-preview-window-created");Ok(json!({"label":child.label()}))
  },
  "preview-diagnostic"=>{
    let row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    let a=row.active.as_ref().ok_or("Native hot preview diagnostic scope absent")?;
    if a.failed||w.label()!=a.label||!exact(a,&w,&a.preview){return Err("Native isolated preview diagnostic scope stale".into());}
    let stage=match request["stage"].as_str(){
      Some("preview-entry")=>"official-hot-core-preview-entry",Some("preview-bootstrap-authenticated")=>"official-hot-core-preview-bootstrap",
      Some("preview-tabs-restored")=>"official-hot-core-preview-tabs-restored",Some("preview-snapshot-verified")=>"official-hot-core-preview-snapshot-verified",
      Some("preview-ready-ack")=>"official-hot-core-preview-ready-ack",Some("preview-bootstrap-invalid")=>"official-hot-core-preview-bootstrap-invalid",
      Some("preview-bootstrap-missing")=>"official-hot-core-preview-bootstrap-missing",Some("preview-tabs-refused")=>"official-hot-core-preview-tabs-refused",Some("preview-snapshot-mismatch")=>"official-hot-core-preview-snapshot-mismatch",
      Some("preview-ready-refused")=>"official-hot-core-preview-ready-refused",_=>return Err("Native preview diagnostic stage refused".into())
    };
    crate::startup_trace::mark(stage);
    if let Some(field)=request["field"].as_str(){
      let field_stage=match field{"snapshot"=>"official-hot-preview-mismatch-snapshot","activityId"=>"official-hot-preview-mismatch-activity","activeTabId"=>"official-hot-preview-mismatch-active-tab","tabCount"=>"official-hot-preview-mismatch-tab-count","tabIdentity"=>"official-hot-preview-mismatch-tab-identity","projectId"=>"official-hot-preview-mismatch-project","title"=>"official-hot-preview-mismatch-title","projectPath"=>"official-hot-preview-mismatch-path","dirty"=>"official-hot-preview-mismatch-dirty","mainView"=>"official-hot-preview-mismatch-main-view","pluginState"=>"official-hot-preview-mismatch-plugin-state","host"=>"official-hot-preview-mismatch-host","artifactRevision"=>"official-hot-preview-mismatch-artifact-revision","savedProject"=>"official-hot-preview-mismatch-saved-project","dataModel"=>"official-hot-preview-mismatch-data-model","capture"=>"official-hot-preview-mismatch-capture",_=>return Err("Native preview diagnostic field refused".into())};
      if request["stage"]!="preview-snapshot-mismatch"{return Err("Native preview diagnostic field phase refused".into());}
      crate::startup_trace::mark(field_stage);
    }
    Ok(json!(true))
  },
  "preview-ready"=>{
    let receipt:ReadyReceipt=serde_json::from_value(request["receipt"].clone()).map_err(error)?;
    let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;let a=row.active.as_mut().ok_or("Native hot transaction absent")?;
    if !exact(a,&w,&a.preview)||a.failed||w.label()!=a.label{return Err("Native isolated preview scope stale".into());}
    a.callbacks.preview_ready(&a.label,&a.preview,receipt)?;crate::startup_trace::mark("official-hot-native-preview-ready-accepted");Ok(json!(true))
  },
  "status"=>{
    let row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;let a=row.active.as_ref().ok_or("Native hot transaction absent")?;
    if request["token"].as_str()!=Some(a.source_token.as_str())||a.failed||!exact(a,&w,&a.old){return Err("Native original transaction scope stale".into());}Ok(json!({"phase":a.callbacks.transaction().journal().phase}))
  },
  "reload"=>{
    let (nonce,label)={
      let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;let a=row.active.as_mut().ok_or("Native hot transaction absent")?;
      let j=a.callbacks.transaction().journal();
      if request["token"].as_str()!=Some(a.source_token.as_str())||a.failed||!exact(a,&w,&a.old)||request["verified"]!=true||request["leaseId"].as_str()!=Some(j.lease_id.as_str())||
         serde_json::from_value::<MainOwner>(request["owner"].clone()).ok().as_ref()!=Some(&a.old){return Err("Native old checkpoint no longer verified".into());}
      let receipt=request["receipt"].as_str().ok_or("Native checkpoint receipt missing")?;
      let nonce=a.callbacks.arm_reload(&a.old,receipt)?;
      a.docs.arm_main(&a.old,a.next.clone(),&nonce,&a.next.version,false)?;
      let ticket=a.callbacks.transaction().journal().ticket.clone();
      if let Admission::Connected(c)=a.callbacks.admission(){c.arm(a.next.clone(),&ticket,receipt,&nonce)?;}
      (nonce,a.label.clone())
    };
    if let Some(p)=app.get_webview_window(&label){p.destroy().map_err(error)?;}
    let mut url=w.url().map_err(error)?;let query=if crate::lan_project_native::selected(){format!("dkdsNativeOwner=1&dkdsMainHot={nonce}")}else{format!("dkdsMainHot={nonce}")};url.set_query(Some(&query));w.navigate(url).map_err(error)?;Ok(json!(true))
  },
  "catalog"=>{
    let row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;let owner:MainOwner=serde_json::from_value(request["owner"].clone()).map_err(error)?;
    if let Some(r)=row.recovery.as_ref(){return if recovery_exact(r,&w,&owner){r.selector.staged_catalog(&app)}else{Err("Native recovery catalog scope stale".into())};}
    let a=row.active.as_ref().ok_or("Native hot transaction absent")?;
    if a.failed||w.label()!="main"||!exact(a,&w,&owner){return Err("Native staged catalog scope stale".into());}
    a.callbacks.selector().staged_catalog(a.callbacks.transaction())
  },
  "external-catalog"=>{
    let row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;let owner:MainOwner=serde_json::from_value(request["owner"].clone()).map_err(error)?;
    let allowed=if let Some(r)=row.recovery.as_ref(){recovery_exact(r,&w,&owner)}else{row.active.as_ref().is_some_and(|a|!a.failed&&exact(a,&w,&owner))};
    if !allowed||w.label()!="main"{return Err("Native staged external catalog not exact".into());}
    let known=include_str!(concat!(env!("OUT_DIR"),"/tauri-builtin-plugin-ids.txt")).lines().map(str::to_owned).collect::<std::collections::BTreeSet<_>>();
    let list=app.state::<crate::plugin_install::InstalledPlugins>().list(&root(&app)?,&known)?;
    if !list.packages.is_empty()||!list.errors.is_empty(){return Err("Native external catalog changed; reconciliation required".into());}Ok(json!(list))
  },
  "ready"=>{
    let receipt:ReadyReceipt=serde_json::from_value(request["receipt"].clone()).map_err(error)?;
    let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    if let Some(r)=row.recovery.as_mut(){
      if !recovery_exact(r,&w,&receipt.owner)||r.generation.is_some()||!app.state::<Gate>().verify_idle(&r.witness,||connectivity::hosted_snapshot(&app)){return Err("Native recovery Ready stale".into());}
      let g=generation(&app)?;r.selector.ready(receipt)?;r.generation=Some(g);return Ok(json!(true))
    }
    let a=row.active.as_mut().ok_or("Native hot transaction absent")?;
    if a.failed||w.label()!="main"||!exact(a,&w,&receipt.owner)||generation(&app)?!=a.generation{return Err("Native candidate Ready scope stale".into());}
    if a.callbacks.transaction().journal().phase==Phase::RollingBack{a.callbacks.rollback_ready(receipt)?;}else{a.callbacks.ready(receipt)?;}Ok(json!(true))
  },
  "commit-ack"=>{
    let(owner,ticket,receipt)=args(&request)?;if request["ack"]!=true{return Err("Native local commit ACK absent".into());}
    let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    if let Some(r)=row.recovery.as_mut(){if !recovery_exact(r,&w,&owner)||r.generation.is_none()||ticket!=r.ticket{return Err("Native recovery commit ACK stale".into());}
      r.selector.local_ack(&owner,&ticket,&receipt)?;return Ok(json!(true))}
    let a=row.active.as_mut().ok_or("Native hot transaction absent")?;
    if a.failed||!exact(a,&w,&owner)||generation(&app)?!=a.generation{return Err("Native local commit ACK stale".into());}
    if a.callbacks.transaction().journal().phase==Phase::RollbackReady{a.callbacks.rollback_local_ack(&owner,&ticket,&receipt)?;}else{a.callbacks.local_commit_ack(&owner,&ticket,&receipt)?;}Ok(json!(true))
  },
  "publish-ack"=>{
    let(owner,ticket,receipt)=args(&request)?;if request["ack"]!=true{return Err("Native private publication ACK absent".into());}
    let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    if let Some(r)=row.recovery.as_mut(){
      if !recovery_exact(r,&w,&owner)||r.generation.is_none()||ticket!=r.ticket||r.publish_pending.is_some()||
         !app.state::<Gate>().verify_idle(&r.witness,||connectivity::hosted_snapshot(&app)){return Err("Native recovery private publication ACK stale".into());}
      r.publish_pending=Some(receipt);return Ok(json!(true))
    }
    let a=row.active.as_mut().ok_or("Native hot transaction absent")?;
    if a.failed||!exact(a,&w,&owner)||generation(&app)?!=a.generation{return Err("Native private publication ACK stale".into());}
    if let Admission::Connected(c)=a.callbacks.admission_mut(){
       let provider:ProviderReady=serde_json::from_value(request["providerReady"].clone()).map_err(error)?;c.acknowledge_provider(&provider)?;
    }
    if a.callbacks.transaction().journal().phase==Phase::RollbackLocalCommitted{a.callbacks.prepare_rollback_publication_ack(&owner,&ticket,&receipt)?;}
    else{a.callbacks.prepare_publication_ack(&owner,&ticket,&receipt)?;}
    // Outer native IPC rights and terminal public state remain denied. The
    // private Core marker may finalize its local provider synchronously, but
    // normal application startup/UI release is not yet authorized.
    Ok(json!(true))
  },
  "ui-release-ack"=>{
    let(owner,ticket,receipt)=args(&request)?;if request["ack"]!=true{return Err("Native Core private release callback ACK absent".into());}
    let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    if let Some(v)=row.visible.as_ref(){
       if v.owner==owner&&v.ticket==ticket&&v.receipt==receipt&&generation(&app)?==v.generation&&w.label()=="main"&&w.url().map_err(error)?.as_str()==v.native_url{return Ok(json!(true));}
       return Err("Native final ACK replay differs".into());
    }
    if let Some(r)=row.recovery.as_mut(){
      if !recovery_exact(r,&w,&owner)||r.generation.is_none()||ticket!=r.ticket||r.publish_pending.as_deref()!=Some(receipt.as_str())||
         !app.state::<Gate>().verify_idle(&r.witness,||connectivity::hosted_snapshot(&app)){return Err("Native recovery final local ACK stale".into());}
      r.selector.finish(&app,&owner,&ticket,&receipt)?;app.state::<Gate>().abort(&r.witness)?;
      let g=r.generation.ok_or("Native recovered page missing")?;let journal_ticket=r.selector.transaction_ticket().to_owned();row.query.live.adopt_recovered(owner.clone(),g,&normal_url(&w)?,app.state::<Gate>().inner())?;
      row.visible=Some(Visible{approval:None,owner:owner.clone(),generation:g,ticket:ticket.clone(),receipt:receipt.clone(),native_url:w.url().map_err(error)?.to_string(),journal_ticket,connected:false});
      row.recovery=None;return Ok(json!(true))
    }
    let Inner{query,status,active,visible,..}=&mut *row;let a=active.as_mut().ok_or("Native hot transaction absent")?;
    if a.failed||!exact(a,&w,&owner)||generation(&app)?!=a.generation{return Err("Native final Core callback ACK stale".into());}
    a.callbacks.finish_publication(&owner,&ticket,&receipt)?;
    a.docs.release(&owner)?;let selected=selected(&app)?;
    let authoritative=query.live.publish(a.generation,&selected.version,&a.docs,app.state::<Gate>().inner())?;
    if authoritative!=owner{return Err("Native final published owner differs".into());}
    status.attest_terminal(&a.approval,a.callbacks.transaction(),&owner,a.generation,&selected.digest)?;
    *visible=Some(Visible{approval:Some(a.approval.clone()),owner:owner.clone(),generation:a.generation,ticket,receipt,native_url:w.url().map_err(error)?.to_string(),journal_ticket:a.callbacks.transaction().journal().ticket.clone(),connected:matches!(a.callbacks.admission(),Admission::Connected(_))});
    query.invalidate_queries();*active=None;Ok(json!(true))
  },
  "ui-visibility-authorize"|"ui-finalized-authorize"|"ui-reveal-authorize"|"ui-delivery-ack"|"ui-visible-failure"=>{
    let(owner,ticket,receipt)=args(&request)?;let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    if matches!(operation.as_str(),"ui-visibility-authorize"|"ui-finalized-authorize"|"ui-reveal-authorize"|"ui-delivery-ack")&&request["ack"]==true&&row.visible.is_none()&&row.last_visible.as_ref().is_some_and(|v|v.owner==owner&&v.ticket==ticket&&v.receipt==receipt&&generation(&app).ok()==Some(v.generation))&&normal_url(&w).is_ok(){return Ok(json!(true));}
    let v=row.visible.as_ref().ok_or("Native visible update receipt absent")?;
    if v.owner!=owner||v.ticket!=ticket||v.receipt!=receipt||generation(&app)?!=v.generation||normal_url(&w).is_err(){return Err("Native visible update receipt stale".into());}
    let g=v.generation;let approval=v.approval.clone();
    if operation=="ui-visibility-authorize"{
       if request["ack"]!=true{return Err("Native UI previsibility acknowledgement absent".into());}
       let mut journal=Transaction::open(&root(&app)?,&v.journal_ticket)?;journal.authorize_ui_visibility(&owner,&ticket,&receipt)?;return Ok(json!(true))
    }
    if operation=="ui-finalized-authorize"{
       if request["ack"]!=true{return Err("Native UI finalization preparation acknowledgement absent".into());}
       let mut journal=Transaction::open(&root(&app)?,&v.journal_ticket)?;journal.authorize_ui_finalization(&owner,&ticket,&receipt)?;return Ok(json!(true))
    }
    if operation=="ui-reveal-authorize"{
       if crate::lan_project_native::selected()&&!crate::lan_project_native::hot_document_attested(&app){return Err("Native successor project-sharing document not attested".into());}
       if request["ack"]!=true{return Err("Native local final authorization acknowledgement absent".into());}
       let mut journal=Transaction::open(&root(&app)?,&v.journal_ticket)?;journal.authorize_ui_delivery(&owner,&ticket,&receipt)?;
       // Actual provider and ordinary startup can begin only after this
       // durable final authorization; UI remains inert until delivery ACK.
       host.denied.store(false,Ordering::Release);return Ok(json!(true))
    }
    if operation=="ui-delivery-ack"{
       if request["ack"]!=true{return Err("Native visible acknowledgement absent".into());}
       let mut journal=Transaction::open(&root(&app)?,&v.journal_ticket)?;journal.finish_ui_visibility(&owner,&ticket,&receipt)?;
       let view=approval.as_ref().map(|a|row.status.confirm_ui_visible(a,&owner,g)).transpose()?;
       row.last_visible=row.visible.take();drop(row);if let Some(view)=view.as_ref(){emit_status(&app,view);}return Ok(json!(true))
    }
    let view=approval.as_ref().map(|a|row.status.reconcile(a)).transpose()?;
    row.visible=None;row.recovery_failed=true;host.denied.store(true,Ordering::Release);drop(row);
    if let Some(view)=view.as_ref(){emit_status(&app,view);}Ok(json!(true))
  },
  "ui-reveal-failure"=>{
    let(owner,ticket,receipt)=args(&request)?;let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    let v=row.last_visible.as_ref().ok_or("Native terminal reveal receipt absent")?;
    if v.owner!=owner||v.ticket!=ticket||v.receipt!=receipt||generation(&app)?!=v.generation||normal_url(&w).is_err(){return Err("Native terminal reveal failure scope stale".into());}
    let g=v.generation;let approval=v.approval.clone();let view=approval.as_ref().map(|a|row.status.reconcile_visible_failure(a,&owner,g)).transpose()?;
    row.recovery_failed=true;host.denied.store(true,Ordering::Release);drop(row);
    if let Some(view)=view.as_ref(){emit_status(&app,view);}Ok(json!(true))
  },
  "ui-release-failure"=>{
    let(owner,ticket,receipt)=args(&request)?;let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;
    if let Some(v)=row.visible.as_ref(){
      if v.owner!=owner||v.ticket!=ticket||v.receipt!=receipt||generation(&app)?!=v.generation||w.label()!="main"||w.url().map_err(error)?.as_str()!=v.native_url{return Err("Native committed-but-invisible failure receipt stale".into());}
      let approval=v.approval.clone();let view=approval.as_ref().map(|a|row.status.reconcile(a)).transpose()?;
      row.recovery_failed=true;host.denied.store(true,Ordering::Release);drop(row);if let Some(view)=view.as_ref(){emit_status(&app,view);}return Ok(json!(true))
    }
    if let Some(r)=row.recovery.as_ref(){
       if !recovery_exact(r,&w,&owner)||r.ticket!=ticket||r.publish_pending.as_deref()!=Some(receipt.as_str()){return Err("Native recovery failure receipt stale".into());}
       row.recovery_failed=true;return Ok(json!(true))
    }
    let a=row.active.as_mut().ok_or("Native hot transaction absent")?;
    let j=a.callbacks.transaction().journal();
    let exact_ticket=if j.phase==Phase::RolledBack{j.rollback_ticket.as_deref()==Some(ticket.as_str())}else{j.ticket==ticket};
    if !exact(a,&w,&owner)||!exact_ticket||j.checkpoint_receipt!=receipt||j.native_authority_published{return Err("Native failure receipt stale".into());}
    a.failed=true;let approval=a.approval.clone();let view=row.status.reconcile(&approval)?;drop(row);emit_status(&app,&view);Ok(json!(true))
  },
  "rollback"=>{
    let(owner,ticket,receipt)=args(&request)?;if request["ack"]!=true{return Err("Native rollback ACK absent".into());}
    let nonce={
      let mut row=host.row.lock().map_err(|_|"Native official hot state unavailable")?;let a=row.active.as_mut().ok_or("Native hot transaction absent")?;
      if a.failed||!exact(a,&w,&owner)||generation(&app)?!=a.generation{return Err("Native failed candidate rollback stale".into());}
      let restored=fresh(&a.old,&a.old.version)?;let nonce=a.callbacks.arm_rollback(&owner,&ticket,&receipt)?;
      let rt=a.callbacks.transaction().journal().rollback_ticket.as_deref().ok_or("Native rollback ticket absent")?;
      a.docs.arm_main(&owner,restored.clone(),&nonce,&restored.version,true)?;a.docs.bind_rollback_ticket(&ticket,rt)?;a.rollback=Some(restored);nonce
    };
    let mut url=w.url().map_err(error)?;let query=if crate::lan_project_native::selected(){format!("dkdsNativeOwner=1&dkdsMainHot={nonce}")}else{format!("dkdsMainHot={nonce}")};url.set_query(Some(&query));w.navigate(url).map_err(error)?;Ok(json!(true))
  },
  _=>Err("Unknown native official hot update action".into()),
 }
}
