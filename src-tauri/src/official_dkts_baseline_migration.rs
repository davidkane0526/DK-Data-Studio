    // Preserve exact signed selector evidence before a recovery/promotion
    // replaces its pointer. This append-only copy never becomes authorization.
    #[cfg(feature="official-hot-main")]
    fn preserve_signed_selection(folder:&Path,selection:&Selection)->Result<(),String>{
        ordinary_dir(folder)?;
        let bytes=serde_json::to_vec(selection).map_err(|e|e.to_string())?;
        if bytes.is_empty()||bytes.len() as u64>MAX_RECORD{return Err("历史签名选择大小不符。".into());}
        let digest=format!("{:x}",Sha256::digest(&bytes));
        let archive=folder.join("historical-signed-selectors-v1");
        match fs::create_dir(&archive){Ok(())=>(),Err(e) if e.kind()==ErrorKind::AlreadyExists=>(),Err(e)=>return Err(e.to_string())}
        ordinary_dir(&archive)?;
        let path=archive.join(format!("{digest}.json"));
        let check=||->Result<(),String>{
            let m=fs::symlink_metadata(&path).map_err(|e|e.to_string())?;
            use std::os::windows::fs::MetadataExt;
            if m.file_attributes()&0x400!=0||!m.is_file()||m.file_type().is_symlink()||m.len()!=bytes.len() as u64{return Err("历史签名选择不是普通文件。".into());}
            use std::io::Read;
            let mut actual=Vec::with_capacity(bytes.len());fs::File::open(&path).map_err(|e|e.to_string())?.take(MAX_RECORD+1).read_to_end(&mut actual).map_err(|e|e.to_string())?;
            if actual!=bytes{return Err("历史签名选择已被更改。".into());}Ok(())
        };
        match fs::symlink_metadata(&path){Ok(_)=>return check(),Err(e) if e.kind()==ErrorKind::NotFound=>(),Err(e)=>return Err(e.to_string())}
        let mut temp=tempfile::NamedTempFile::new_in(&archive).map_err(|e|e.to_string())?;
        temp.write_all(&bytes).and_then(|_|temp.flush()).and_then(|_|temp.as_file().sync_all()).map_err(|e|e.to_string())?;
        if let Err(e)=temp.persist_noclobber(&path){if e.error.kind()!=ErrorKind::AlreadyExists{return Err(e.error.to_string());}}
        check()
    }
    /// Only called on fresh ordinary process startup after native journal
    /// inspection found no unfinished transaction. A historical recovery
    /// renderer always retains its exact old version for that process.
    #[cfg(feature="official-hot-main")]
    pub(super) fn promote_higher_baseline(app:&AppHandle)->Result<(),String>{
        let (base,key,floor)=configured(app)?;
        let state=app.state::<State>();let _mutation=state.mutation.try_lock().map_err(|_|"官方插件更新正在处理。")?;
        let current=read(&base)?;let Some(record)=current.selected.as_ref()else{return Ok(());};
        let (index,zip)=record.verify_historical(&key,&floor)?;compatible_top(app,&zip)?;
        let selected=version(&index.version).ok_or("历史签名版本无效。")?;
        if selected>floor.plugin{return Ok(());}
        let folder=initialise_dir(&base)?;let _lock=crate::plugin_revision::lock(&folder)?;
        let latest=read(&base)?;
        if !signed_selection_equal(&latest,&current){return Err("发行版更新期间签名选择变化。".into());}
        if let Some(previous)=latest.previous.as_ref(){
            let (old,zip)=previous.verify_historical(&key,&floor)?;compatible_top(app,&zip)?;
            if version(&old.version).is_none_or(|v|v>selected){return Err("历史回退签名版本异常。".into());}
        }
        if let Some(watermark)=latest.watermark.as_ref(){watermark.verify(&key)?;}
        preserve_signed_selection(&folder,&latest)?;
        save_locked(&folder,&Selection{selected:None,previous:None,trial:false,watermark:latest.watermark})
    }
    #[cfg(feature="official-hot-main")]
    fn baseline_history(current:&str,digest:&str)->Result<crate::official_dkts_baseline_history::History,String>{
        crate::official_dkts_baseline_history::History::parse(include_str!(concat!(env!("OUT_DIR"),"/dkts-bundled-baseline-history.tsv")),current,digest)
    }
    // For crash reconciliation only, exact old bundled package from signed
    // historical release seal. A current ordinary installation never uses it.
    fn historical_builtin(base:&Path,floor:&HostVersion,old_version:&str,old_digest:&str)->Result<(plugin_zip::PluginZip,bool),String>{
        let (bytes,zip)=crate::plugin_export::builtin_zip(ID)?.ok_or("找不到发行版 DKTS 插件。")?;
        let digest=format!("{:x}",Sha256::digest(bytes));
        if zip.manifest["version"].as_str()!=Some(floor.plugin.to_string().as_str()){return Err("发行版 DKTS 插件身份不符。".into());}
        if old_version==floor.plugin.to_string()&&old_digest==digest{return Ok((zip,false));}
        #[cfg(feature="official-hot-main")]
        {
            let history=baseline_history(&floor.plugin.to_string(),&digest)?;
            let old=crate::official_dkts_baseline_history::recover(base,&history,old_version,old_digest)?;
            let zip=plugin_zip::read(&old)?;
            if zip.manifest["id"]!=ID||zip.manifest["version"]!=old_version||zip.manifest["apiVersion"]!=API||zip.manifest["pluginType"]!="workbench"||zip.manifest["workspace"]["activity"]!=ACTIVITY||zip.manifest["window"]["activity"]!=ACTIVITY||zip.manifest["systemCritical"].as_bool()==Some(true){return Err("历史发行版插件身份不符。".into());}
            return Ok((zip,true));
        }
        #[cfg(not(feature="official-hot-main"))]
        {let _=base;Err("原始发行版插件与当前应用不符。".into())}
    }
