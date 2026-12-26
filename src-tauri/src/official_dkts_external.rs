// Stock DKDS external DKTS update: reuse the signed catalog parser without
// sharing the bundled-host selector or its signing configuration.
const EXTERNAL_HOST:&str="com.dk.datastudio.tauripreview";
const EXTERNAL_KEY_SHA256:&str="0b934e8cdf5b98d3700a95d0c67aed1d71ab3b4eb6b43e11bcfff7a8b0472a2e";
fn external_key()->Result<&'static str,String>{
    let key=include_str!("dkts-external-signing-public-key.pub").trim();
    if format!("{:x}",Sha256::digest(key.as_bytes()))!=EXTERNAL_KEY_SHA256{return Err("官方外部 DKTS 公钥身份不符。".into());}
    Ok(key)
}
fn external_floor(loaded:&str)->Result<HostVersion,String>{
    let plugin=version(loaded).ok_or("当前外部插件版本无效。")?;
    let core=version(include_str!(concat!(env!("OUT_DIR"),"/signed_pulse_core.txt")).trim()).ok_or("宿主 Core 版本身份无效。")?;
    Ok(HostVersion{plugin,core})
}
pub(super) fn verify_external_record_identity(receipt:&ExternalReceipt)->Result<(),String>{
    let row=catalog(external_key()?,&decode(&receipt.index,INDEX)?,&receipt.signature)?;
    check_core(&row,&external_floor(&row.version)?)?;
    if row.sha256!=receipt.selected_digest{return Err("官方外部插件更新记录摘要不符。".into());}
    Ok(())
}
pub(super) fn verify_external_receipt(receipt:&ExternalReceipt,candidate:&crate::plugin_stage::Candidate)->Result<(),String>{
    let row=catalog(external_key()?,&decode(&receipt.index,INDEX)?,&receipt.signature)?;
    check_core(&row,&external_floor(&candidate.summary().version)?)?;
    let m=&candidate.files().manifest;
    if row.sha256!=receipt.selected_digest||row.sha256!=candidate.summary().sha256||row.bytes!=candidate.bytes().len()||
        row.version!=candidate.summary().version||!crate::plugin_install::exact_external_dkts_manifest(m) {
        return Err("官方外部插件更新记录与所选 ZIP 不符。".into());
    }
    Ok(())
}
fn external_document(app:&AppHandle,window:&WebviewWindow,generation:Option<u64>)->Result<(),String>{
    if app.config().identifier!=EXTERNAL_HOST{return Err("此入口仅用于 DKDS 外部 DKTS 插件。".into());}
    crate::local_main(window)?;
    let url=window.url().map_err(|_|"无法核对主窗口。")?;
    // The production native-project owner loads the same bundled document with one
    // fixed marker. Use the branded updater's exact selected-owner rule, not a
    // query-prefix test; all other URLs, tokens and generations stay denied.
    if url.port().is_some()||!url.username().is_empty()||url.password().is_some()||
        !native_owner_query_allowed(&url,crate::lan_project_native::selected())||url.fragment().is_some()||
        generation.is_some_and(|expected|crate::preview_update::host_document_generation(app)!=Some(expected)){
        return Err("DKDS 主窗口已变化，请重新检查插件更新。".into());
    }
    Ok(())
}
type ExternalSetup=(PathBuf,std::collections::BTreeSet<String>,crate::plugin_install::ExternalDktsRevision);
async fn external_revision(app:&AppHandle,window:&WebviewWindow,generation:Option<u64>,script_base:&str,loaded_version:&str,document_token:&str)->Result<ExternalSetup,String>{
    external_document(app,window,generation)?;
    let native=app.clone();let window=window.clone();let script_base=script_base.to_owned();let loaded=loaded_version.to_owned();let token=document_token.to_owned();
    tauri::async_runtime::spawn_blocking(move||{
        external_document(&native,&window,generation)?;
        let base=crate::plugin_stage_ipc::installed_dir(&native)?;
        let builtins=include_str!(concat!(env!("OUT_DIR"),"/tauri-builtin-plugin-ids.txt")).lines().map(str::to_owned).collect();
        let row=native.state::<crate::plugin_install::InstalledPlugins>().external_dkts_revision(&base,&builtins,&script_base,&loaded,&token)?;
        Ok::<_,String>((base,builtins,row))
    }).await.map_err(|_|"不能读取 DKTS 外部插件安装状态。".to_owned())?
}
async fn external_check(app:AppHandle,window:WebviewWindow,script_base:String,loaded_version:String,document_token:String)->Result<Value,String>{
    let generation=Some(crate::preview_update::host_document_generation(&app).ok_or("没有可用的 DKDS 主窗口。")?);
    external_revision(&app,&window,generation,&script_base,&loaded_version,&document_token).await?;
    let (_,_,row)=latest(&client()?,external_key()?).await?;
    check_core(&row,&external_floor(&loaded_version)?)?;
    let (_,_,installed)=external_revision(&app,&window,generation,&script_base,&loaded_version,&document_token).await?;
    let mut result=json!(row);
    result["pendingVersion"]=if installed.selected_digest!=installed.loaded_digest{
        if version(&installed.selected_version).is_none_or(|next|version(&installed.loaded_version).is_none_or(|old|next<=old)){
            return Err("另一个本地插件变更等待重启。".into());
        }
        json!(installed.selected_version)
    }else{json!("")};
    Ok(result)
}
async fn external_install(app:AppHandle,window:WebviewWindow,script_base:String,loaded_version:String,document_token:String,expected_version:String,sha256:String)->Result<Value,String>{
    let generation=Some(crate::preview_update::host_document_generation(&app).ok_or("没有可用的 DKDS 主窗口。")?);
    if version(&expected_version).is_none()||!hex(&sha256,64){return Err("缺少已确认的准确插件版本。".into());}
    let (_,_,initial)=external_revision(&app,&window,generation,&script_base,&loaded_version,&document_token).await?;
    let http=client()?;let (index,signature,row)=latest(&http,external_key()?).await?;
    let floor=external_floor(&loaded_version)?;check_core(&row,&floor)?;
    if row.version!=expected_version||row.sha256!=sha256||version(&row.version).is_none_or(|next|next<=floor.plugin){
        return Err("官方插件目录已变更，请重新检查更新。".into());
    }
    let (base,builtins,current)=external_revision(&app,&window,generation,&script_base,&loaded_version,&document_token).await?;
    if current!=initial{return Err("外部插件安装状态已变化，请重新检查更新。".into());}
    if current.selected_digest!=current.loaded_digest{
        if current.selected_version==row.version&&current.selected_digest==row.sha256{
            return Ok(json!({"pendingVersion":row.version,"requiresRestart":true,"installationKind":"external"}));
        }
        return Err("另一个已批准的插件变更等待重启。".into());
    }
    let bytes=fetch(&http,&row.url,row.bytes).await?;
    verify_zip(&row,&bytes)?;
    let candidate=crate::plugin_stage::verify(bytes,&builtins)?;
    let (_,_,after_fetch)=external_revision(&app,&window,generation,&script_base,&loaded_version,&document_token).await?;
    if after_fetch!=current{return Err("外部插件安装状态已变化，请重新检查更新。".into());}
    let prompt=Prompt::new("更新 DKTS 插件",format!("从 v{} 更新到 v{}，重启后生效。当前插件及工程数据不变。",current.loaded_version,row.version),"更新").warning()
        .row("插件",format!("{} v{}",candidate.summary().name,row.version)).row("ID",ID)
        .row("当前版本",current.loaded_version.clone()).row("SHA-256",row.sha256.clone());
    if !ask(&window,prompt).await?{return Ok(json!({"cancelled":true}));}
    external_document(&app,&window,generation)?;
    let receipt=ExternalReceipt{schema:1,previous_digest:current.loaded_digest.clone(),selected_digest:row.sha256,
        index:STANDARD.encode(index),signature,trial:true};
    let native=app.clone();let owner=window.clone();
    let pending=tauri::async_runtime::spawn_blocking(move||{
        native.state::<crate::plugin_install::InstalledPlugins>().stage_external_dkts(&base,&builtins,&script_base,&document_token,&current,candidate,receipt,
            ||external_document(&native,&owner,generation))
    }).await.map_err(|_|"不能暂存官方 DKTS 外部插件。".to_owned())??;
    Ok(json!({"pendingVersion":pending.pending_version,"requiresRestart":true,"installationKind":"external"}))
}
async fn external_settle(app:AppHandle,window:WebviewWindow,script_base:String,loaded_version:String,document_token:String,keep:bool)->Result<Value,String>{
    // Startup registration can complete before PageLoad Finished. The same
    // native InstalledPlugins document token is captured before this request
    // and checked again under its store lock; honor a live generation too.
    let generation=crate::preview_update::host_document_generation(&app);
    let (base,builtins,_)=external_revision(&app,&window,generation,&script_base,&loaded_version,&document_token).await?;
    let native=app.clone();let owner=window.clone();
    let package=tauri::async_runtime::spawn_blocking(move||{
        native.state::<crate::plugin_install::InstalledPlugins>().settle_external_dkts(&base,&builtins,&script_base,&loaded_version,&document_token,keep,
            ||external_document(&native,&owner,generation))
    }).await.map_err(|_|"不能确认官方外部插件启动结果。".to_owned())??;
    Ok(json!({"ok":true,"package":package}))
}

#[cfg(test)]
mod external_tests{
    use super::*;
    use crate::plugin_install::{InstalledPlugins,InstallResult,Plan};
    #[test]
    #[ignore="hosted exact public signed external packages"]
    fn hosted_stock_external_signed_update_revision_and_rollback(){
        assert_eq!(std::env::var("DKDS_EXTERNAL_SIGNED_PROOF").as_deref(),Ok("1"));
        assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(),Ok("true"));
        assert_eq!(std::env::var("RUNNER_ENVIRONMENT").as_deref(),Ok("github-hosted"));
        assert!(!Path::new("C:\\S4200").exists());
        let runner=fs::canonicalize(std::env::var_os("RUNNER_TEMP").unwrap()).unwrap();
        let fixture=fs::canonicalize(std::env::var_os("DKDS_EXTERNAL_SIGNED_FIXTURE").unwrap()).unwrap();
        assert!(fixture.starts_with(&runner));
        let old=fs::read(fixture.join("old.dkplugin")).unwrap();
        let next=fs::read(fixture.join("next.dkplugin")).unwrap();
        let index=fs::read(fixture.join("next.json")).unwrap();
        let signature_file=fs::read(fixture.join("next.sig")).unwrap();
        let hash=|bytes:&[u8]|format!("{:x}",Sha256::digest(bytes));
        assert_eq!(hash(&old),"23e62ffe79ec6d5282fb6b1ee91689ca98f288565f0db92d127a7fd5a5963add");
        assert_eq!(hash(&next),"22658473655f982d992849fb65e6cfbd86a6c5c2889f7953e46dc91234d363f3");
        assert_eq!(hash(&index),"7a3c5cb2bb2c6309d07d011c93a30eb79ddb6af5709d644ea3765bfcd35df77a");
        assert_eq!(hash(&signature_file),"f53ae09c486b036d92302d683e8bff408708e99f08815505fa89f27c708cd016");
        let sig=std::str::from_utf8(&signature_file).unwrap().trim();
        let row=catalog(external_key().unwrap(),&index,sig).unwrap();
        assert_eq!(row.version,"0.8.273");assert!(verify_zip(&row,&next).is_ok());
        let mut bad=index.clone();bad[0]^=1;assert!(catalog(external_key().unwrap(),&bad,sig).is_err());
        let known:std::collections::BTreeSet<String>=include_str!(concat!(env!("OUT_DIR"),"/tauri-builtin-plugin-ids.txt")).lines().map(str::to_owned).collect();
        assert!(!known.contains(ID),"Hosted fixture must be the actual stock host, not bundled DKTS");
        let package=|bytes:&Vec<u8>|crate::plugin_stage::verify(bytes.clone(),&known).unwrap();
        let receipt=||ExternalReceipt{schema:1,previous_digest:hash(&old),selected_digest:hash(&next),index:STANDARD.encode(&index),signature:sig.to_owned(),trial:true};
        for mode in ["keep","rollback","tamper","bad-receipt"]{
            let dir=tempfile::tempdir_in(&runner).unwrap();let root=fs::canonicalize(dir.path()).unwrap();
            let witness=root.join("synthetic-project.dkds.json");let raw=b"disposable protected raw witness";fs::write(&witness,raw).unwrap();
            let store=InstalledPlugins::default();
            let InstallResult::Immediate(p)=store.install(&root,package(&old),&known,&Plan::New).unwrap()else{panic!("expected old external package")};
            let token=store.hot_scope().unwrap();
            assert!(store.external_dkts_revision(&root,&known,&p.script_base,"0.8.272","bad").is_err());
            assert!(store.external_dkts_revision(&root,&known,"wrong","0.8.272",&token).is_err());
            let revision=store.external_dkts_revision(&root,&known,&p.script_base,"0.8.272",&token).unwrap();
            let mut unsigned=receipt();unsigned.signature="bad".into();
            assert!(store.stage_external_dkts(&root,&known,&p.script_base,&token,&revision,package(&next),unsigned,||Ok(())).is_err());
            let checks=std::cell::Cell::new(0);
            assert!(store.stage_external_dkts(&root,&known,&p.script_base,&token,&revision,package(&next),receipt(),||{
                checks.set(checks.get()+1);if checks.get()==2{Err("changed document".into())}else{Ok(())}
            }).is_err());
            assert_eq!(store.external_dkts_revision(&root,&known,&p.script_base,"0.8.272",&token).unwrap(),revision);
            let pending=store.stage_external_dkts(&root,&known,&p.script_base,&token,&revision,package(&next),receipt(),||Ok(())).unwrap();
            assert_eq!(pending.pending_version,"0.8.273");assert!(pending.restart_required);
            assert_eq!(store.list(&root,&known).unwrap().packages[0].manifest["version"],"0.8.272");
            assert!(store.stage_external_dkts(&root,&known,&p.script_base,&token,&revision,package(&next),receipt(),||Ok(())).is_err());
            let installed=root.join("plugin-installed").join(ID);
            let original=installed.join(format!("{}.dkplugin",hash(&old)));
            let selected=installed.join(".revisions").join(format!("{}.dkplugin",hash(&next)));
            if mode=="tamper"{let mut corrupt=next.clone();corrupt[0]^=1;fs::write(&selected,corrupt).unwrap();}
            if mode=="bad-receipt"{let mut corrupt=receipt();corrupt.signature="bad".into();crate::plugin_revision::write_external_receipt(&installed,&corrupt).unwrap();}
            let fresh=InstalledPlugins::default();let cat=fresh.list(&root,&known).unwrap();
            if mode=="bad-receipt"{
                assert!(cat.packages.is_empty());assert!(cat.trial_ids.is_empty());
                assert_eq!(fs::read(installed.join(".next-start")).unwrap(),hash(&next).into_bytes());
            }else if mode=="tamper"{
                assert_eq!(cat.packages[0].manifest["version"],"0.8.272");assert!(cat.trial_ids.is_empty());
                assert!(serde_json::to_value(&cat.errors).unwrap().as_array().unwrap().iter().any(|r|r["file"]==ID));
            }else{
                assert_eq!(cat.packages[0].manifest["version"],"0.8.273");assert_eq!(cat.trial_ids,vec![ID.to_owned()]);
                let token=fresh.hot_scope().unwrap();let base=&cat.packages[0].script_base;
                let recovered=fresh.settle_external_dkts(&root,&known,base,"0.8.273",&token,mode=="keep",||Ok(())).unwrap();
                assert!(fresh.settle_external_dkts(&root,&known,base,"0.8.273",&token,false,||Ok(())).is_err());
                let next_boot=InstalledPlugins::default().list(&root,&known).unwrap();
                assert!(next_boot.trial_ids.is_empty());
                if mode=="keep"{assert!(recovered.is_none());assert_eq!(next_boot.packages[0].manifest["version"],"0.8.273");}
                else{assert_eq!(recovered.unwrap().manifest["version"],"0.8.272");assert_eq!(next_boot.packages[0].manifest["version"],"0.8.272");}
                assert_eq!(fs::read(&selected).unwrap(),next);
            }
            assert_eq!(fs::read(original).unwrap(),old);assert_eq!(fs::read(witness).unwrap(),raw.to_vec());
            println!("PASS exact external DKTS signed revision {mode}: immutable old archive and unrelated synthetic bytes preserved");
        }
    }
}
