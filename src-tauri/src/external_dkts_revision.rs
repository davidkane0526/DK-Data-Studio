// Fixed external DKTS signed update transaction. Ordinary plugin grants and
// immutable ZIP retention remain the existing store; only the exact loaded
// external workbench can advance or settle its signed next-start receipt.
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct ExternalDktsRevision{
    pub loaded_version:String,pub loaded_digest:String,
    pub selected_version:String,pub selected_digest:String,
}
fn external_trial_ids(app_dir:&Path,session:&Session)->Vec<String>{
    let id=crate::official_dkts_plugin::EXTERNAL_ID;
    let Some(row)=session.rows.get(id)else{return vec![]};
    let dir=app_dir.join(STORE).join(id);
    if plugin_revision::external_receipt(&dir).ok().flatten()
        .is_some_and(|receipt|receipt.trial&&receipt.selected_digest==row.digest){
        vec![id.to_owned()]
    }else{vec![]}
}
fn exact_external_row<'a>(session:&'a Session,builtins:&BTreeSet<String>,script_base:&str,loaded_version:&str,document_token:&str)->Result<&'a Loaded,String>{
    let id=crate::official_dkts_plugin::EXTERNAL_ID;
    if builtins.contains(id)||session.document_token.as_deref()!=Some(document_token)||session.hot.is_some()||session.top_trial.is_some(){
        return Err("当前外部插件更新范围不可用。".into());
    }
    #[cfg(all(windows,feature="top-ci"))]
    if session.main_fixture.is_some(){return Err("当前外部插件更新范围不可用。".into());}
    session.rows.get(id).filter(|row|row.package.manifest["id"]==id&&
        row.package.manifest["version"]==loaded_version&&row.package.script_base==script_base&&
        row.package.manifest["pluginType"]=="workbench"&&
        crate::external_activity::manifest_activity(&row.package.manifest)==Some("dkts-keithley-4200"))
        .ok_or_else(||"当前已批准的 DKTS 外部插件版本已变化。".into())
}
fn external_revision_locked(row:&Loaded,dir:&Path,builtins:&BTreeSet<String>)->Result<ExternalDktsRevision,String>{
    let id=crate::official_dkts_plugin::EXTERNAL_ID;
    let selected=plugin_revision::read(dir,id,builtins)?.ok_or("当前外部插件已卸载。")?;
    let loaded_version=row.package.manifest["version"].as_str().ok_or("当前外部插件版本无效。")?;
    Ok(ExternalDktsRevision{loaded_version:loaded_version.to_owned(),loaded_digest:row.digest.clone(),
        selected_version:selected.summary().version.clone(),selected_digest:selected.summary().sha256.clone()})
}
impl InstalledPlugins{
    pub(crate) fn external_dkts_revision(&self,app_dir:&Path,builtins:&BTreeSet<String>,script_base:&str,loaded_version:&str,document_token:&str)->Result<ExternalDktsRevision,String>{
        let session=self.catalog_session(app_dir,builtins)?;
        let row=exact_external_row(&session,builtins,script_base,loaded_version,document_token)?;
        let root=create_store(app_dir)?;let _lock=plugin_revision::lock(&root)?;
        external_revision_locked(row,&root.join(crate::official_dkts_plugin::EXTERNAL_ID),builtins)
    }
    pub(crate) fn stage_external_dkts(&self,app_dir:&Path,builtins:&BTreeSet<String>,script_base:&str,document_token:&str,expected:&ExternalDktsRevision,
        next:Candidate,record:crate::official_dkts_plugin::ExternalReceipt,still_current:impl Fn()->Result<(),String>)->Result<Pending,String>{
        let id=crate::official_dkts_plugin::EXTERNAL_ID;
        let session=self.catalog_session(app_dir,builtins)?;
        let row=exact_external_row(&session,builtins,script_base,&expected.loaded_version,document_token)?;
        let root=create_store(app_dir)?;let _lock=plugin_revision::lock(&root)?;let dir=root.join(id);
        let current=external_revision_locked(row,&dir,builtins)?;
        if &current!=expected||current.selected_digest!=current.loaded_digest||
            record.previous_digest!=current.loaded_digest||record.selected_digest!=next.summary().sha256||!record.trial||
            next.summary().id!=id||!matches!(plan(&root,&next,builtins)?,Plan::Update(_)){
            return Err("外部插件版本或已批准的下一版本已经变化。".into());
        }
        crate::official_dkts_plugin::verify_external_receipt(&record,&next)?;
        let (known,_)=scan(app_dir,builtins)?;
        let ids=known.iter().map(|c|c.summary.id.to_ascii_lowercase()).collect();
        checked(next.summary(),next.files().clone(),builtins,&ids)?;
        // Retain and record before replacing the selector. A failure before
        // selection leaves the old selector; the stale receipt never matches it.
        still_current()?;
        plugin_revision::locked_revision(&dir,id,&current.loaded_digest,builtins)?;
        plugin_revision::retain(&dir,&next,builtins)?;
        plugin_revision::write_external_receipt(&dir,&record)?;
        still_current()?;
        plugin_revision::select(&dir,Some(&next),builtins)?;
        Ok(Pending{id:id.to_owned(),pending_version:next.summary().version.clone(),package_digest:next.summary().sha256.clone(),restart_required:true})
    }
    pub(crate) fn settle_external_dkts(&self,app_dir:&Path,builtins:&BTreeSet<String>,script_base:&str,loaded_version:&str,document_token:&str,keep:bool,
        still_current:impl Fn()->Result<(),String>)->Result<Option<Package>,String>{
        let id=crate::official_dkts_plugin::EXTERNAL_ID;
        let mut session=self.catalog_session(app_dir,builtins)?;
        let row=exact_external_row(&session,builtins,script_base,loaded_version,document_token)?;
        let root=create_store(app_dir)?;let _lock=plugin_revision::lock(&root)?;let dir=root.join(id);
        let current=external_revision_locked(row,&dir,builtins)?;
        let mut receipt=plugin_revision::external_receipt(&dir)?.filter(|r|r.trial&&r.selected_digest==current.loaded_digest&&
            r.selected_digest==current.selected_digest).ok_or("官方外部更新确认记录已变化。")?;
        if keep{
            still_current()?;receipt.trial=false;plugin_revision::write_external_receipt(&dir,&receipt)?;
            return Ok(None);
        }
        // Recovery is scoped to the prior immutable, already-approved ZIP.
        // A newer or manually changed selection is never rolled back.
        let previous=plugin_revision::locked_revision(&dir,id,&receipt.previous_digest,builtins)?;
        let (known,_)=scan(app_dir,builtins)?;
        let ids=known.iter().map(|c|c.summary.id.to_ascii_lowercase()).collect();
        let recovered=checked(previous.summary(),previous.files().clone(),builtins,&ids)?;
        still_current()?;plugin_revision::select(&dir,Some(&previous),builtins)?;
        // Old receipt remains as evidence but no longer matches selection;
        // attempts to settle it again are denied by the selected digest.
        let package=recovered.package.clone();session.rows.insert(id.to_owned(),recovered);Ok(Some(package))
    }
}
