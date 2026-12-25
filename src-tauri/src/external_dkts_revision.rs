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
// Updater identity is intentionally distinct from generic TOP admission, which
// forbids task-backed plugins. This exact official workbench shape confers
// no external activity or task capability.
pub(crate) fn exact_external_dkts_manifest(manifest:&Value)->bool{
    manifest["id"]==crate::official_dkts_plugin::EXTERNAL_ID&&
    manifest["apiVersion"]=="1.19.0"&&manifest["pluginType"]=="workbench"&&manifest["systemCritical"]!=true&&
    manifest["workspace"]["activity"]=="dkts-keithley-4200"&&
    manifest["workspace"]["role"]=="top"&&manifest["workspace"]["defaultSuper"]==true&&
    manifest["window"]["activity"]=="dkts-keithley-4200"&&manifest["window"]["persistence"]=="project"&&
    manifest["window"]["dependencies"]==serde_json::json!(["scientific-renderer"])&&
    manifest["pluginDependencies"]==serde_json::json!([{"id":"builtin.connectivity-center"}])&&
    manifest["tasks"]==serde_json::json!([{"entry":"plot-lod-task.js","id":"project-plot-rows","imports":["model.js","plot-lod.js"]}])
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
        exact_external_dkts_manifest(&row.package.manifest))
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

#[cfg(test)]
mod external_dkts_manifest_tests{
    use super::*;
    #[test]
    fn updater_exact_workbench_shape_is_not_generic_top_admission(){
        let official=serde_json::json!({"id":crate::official_dkts_plugin::EXTERNAL_ID,"apiVersion":"1.19.0","pluginType":"workbench",
          "workspace":{"activity":"dkts-keithley-4200","role":"top","defaultSuper":true},
          "window":{"activity":"dkts-keithley-4200","persistence":"project","dependencies":["scientific-renderer"]},
          "pluginDependencies":[{"id":"builtin.connectivity-center"}],
          "tasks":[{"entry":"plot-lod-task.js","id":"project-plot-rows","imports":["model.js","plot-lod.js"]}]});
        assert!(exact_external_dkts_manifest(&official));
        assert!(crate::external_activity::manifest_activity(&official).is_none());
        for (path,value) in [("/workspace/role",serde_json::json!("bottom")),("/workspace/activity",serde_json::json!("foreign")),("/window/activity",serde_json::json!("foreign")),("/window/persistence",serde_json::json!("global")),("/tasks/0/id",serde_json::json!("other")),("/tasks/0/imports",serde_json::json!([])),("/pluginDependencies/0/id",serde_json::json!("foreign")),("/window/dependencies",serde_json::json!([]))]{
           let mut wrong=official.clone();*wrong.pointer_mut(path).unwrap()=value;
           assert!(!exact_external_dkts_manifest(&wrong),"{path}");
        }
        let mut wrong=official.clone();wrong["systemCritical"]=serde_json::json!(true);
        assert!(!exact_external_dkts_manifest(&wrong));
    }
}
