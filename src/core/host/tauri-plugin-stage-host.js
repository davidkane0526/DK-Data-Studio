(() => {
  'use strict';
  const win=window,invoke=win.__TAURI__?.core?.invoke;
  if(!win.DKDSTauriProjectHost||typeof invoke!=='function')return;
  let retryClick=null;
  win.document?.addEventListener?.('click',event=>{
    retryClick=null;
    if(!event.isTrusted)return;
    const button=event.target?.closest?.('.plugin-resource-retry-btn');
    const card=button?.closest?.('.plugin-manager-card[data-plugin-id]');
    if(card&&button&&!button.disabled&&card.dataset.pluginId)retryClick={pluginId:card.dataset.pluginId,expires:Date.now()+1000};
  },true);
  const resourceRetry=pluginId=>{
    const click=retryClick;retryClick=null;
    return click&&click.pluginId===pluginId&&Date.now()<=click.expires&&win.navigator?.userActivation?.isActive===true
      ?invoke('plugin_resource_retry',{pluginId}):Promise.resolve(false);
  };

  const basePattern=/^http:\/\/dkds-plugin\.localhost\/[a-f0-9]{48}\/$/;
  const segment=/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
  const dkts='com.dkts.keithley-4200',pulse=win.DKDSNativeProductPolicy?.signedBundledTool?.pluginId||null,officialPackages=new WeakSet(),pulsePackages=new WeakMap();
  const externalDktsPackages=new WeakMap(),externalDktsTrials=new WeakSet();
  let pulseReceipt=null,pulseProductAvailable=false;
  const supportsDkts=()=>win.DKDS_BUILTIN_PLUGINS?.some(row=>(row?.id||row?.manifest?.id)===dkts)===true;
  const officialInvoke=(operation,args={})=>invoke('official_dkts_plugin',{request:{operation,...args}});
  const officialHotHost=()=>win.DKDSTauriMainHotUpdateHost?.officialProduct===true?win.DKDSTauriMainHotUpdateHost:null;
  const stagedOfficialHost=()=>{const h=officialHotHost(),c=h?.currentMainHotUpdateCandidate?.();return h&&['restore','rollback'].includes(c?.phase)&&!h.isMainHotUpdatePublished()?h:null;};
  function rememberExternal(result){
    if(!supportsDkts())for(const pkg of result?.packages||[result?.package].filter(Boolean)){
      if(pkg?.manifest?.id!==dkts)continue;
      const version=pkg.manifest.version,scriptBase=pkg.scriptBase;
      if(!basePattern.test(scriptBase)||typeof version!=='string'||!/^\d+\.\d+\.\d+$/.test(version))throw Error('官方外部插件身份不符。');
      externalDktsPackages.set(pkg,Object.freeze({scriptBase,loadedVersion:version}));
      if(result.trialIds?.includes(dkts))externalDktsTrials.add(pkg);
    }
    return result;
  }
  const listExternal=async()=>{const h=stagedOfficialHost();return rememberExternal(await (h?h.readStagedExternalCatalog():invoke('plugin_zip_list')));};
  async function externalDktsInvoke(pkg,operation,args={}){
    const scope=externalDktsPackages.get(pkg);
    if(supportsDkts()||!scope||pkg.manifest?.id!==dkts||pkg.manifest.version!==scope.loadedVersion||pkg.scriptBase!==scope.scriptBase)
      throw Error('当前已批准的 DKTS 外部插件已变化。');
    const documentToken=await invoke('plugin_hot_scope');
    if(typeof documentToken!=='string'||!/^[a-f0-9]{48}$/.test(documentToken))throw Error('插件更新文档身份无效。');
    return officialInvoke(operation,{...scope,documentToken,...args});
  }
  function externalDktsFor(pkg){
    if(supportsDkts()||!externalDktsPackages.has(pkg))return null;
    return Object.freeze({check:()=>externalDktsInvoke(pkg,'externalCheck'),install:({version,sha256})=>externalDktsInvoke(pkg,'externalInstall',{version,sha256})});
  }
  async function settleExternalDkts(pkg,keep){
    if(!externalDktsTrials.has(pkg))throw Error('官方外部插件启动记录已变化。');
    const result=await externalDktsInvoke(pkg,'externalSettle',{keep:keep===true});
    if(result?.ok===true){externalDktsTrials.delete(pkg);rememberExternal(result);}
    return result;
  }
  const queryOfficialSupport=async()=>{const h=officialHotHost();if(h)await h.signedCapability();};
  function rememberOfficial(result){
    if(!result||typeof result!=='object')throw Error('官方插件回复无效。');
    for(const pkg of result.packages||[result.package].filter(Boolean)){
      if(pkg?.manifest?.id!==dkts||!basePattern.test(pkg.scriptBase))throw Error('官方插件身份不符。');
      officialPackages.add(pkg);
    }
    return result;
  }
  // The kernel scans overrides during renderer bootstrap, before the native
  // PageLoad Finished event may have made its document generation live.
  // Retry only this pre-dispatch readiness rejection for the read-only list.
  // Every attempt still goes through the same native owner/generation check.
  const pendingDocument='没有可用的 DKTS 主窗口。';
  const startupRetryDelays=Object.freeze([50,100,200,400,800,1000,1000,1000]);
  async function listOfficial(){
    const h=stagedOfficialHost();if(h)return rememberOfficial(await h.readStagedOfficialCatalog());
    for(let attempt=0;;attempt++){
      try{return rememberOfficial(await officialInvoke('list'));}
      catch(error){
        if(String(error?.message??error)!==pendingDocument)throw error;
        if(attempt===startupRetryDelays.length)throw Error(pendingDocument);
        await new Promise(resolve=>setTimeout(resolve,startupRetryDelays[attempt]));
      }
    }
  }
  const officialDkts=Object.freeze({
    check:async()=>{await queryOfficialSupport();return officialInvoke('check');},install:async({version,sha256})=>{await queryOfficialSupport();return officialInvoke('install',{version,sha256});},
    list:listOfficial,
    settle:async(version,keep)=>rememberOfficial(await officialInvoke('settle',{version,keep}))
  });
  function rememberPulse(result){
    if(!result||typeof result!=='object')throw Error('Signed Pulse startup response invalid.');
    const rows=result.packages||[result.package].filter(Boolean);
    if(rows.length>1)throw Error('Signed Pulse startup package count invalid.');
    pulseReceipt=null;
    for(const pkg of rows){
      if(!pulse||pkg?.manifest?.id!==pulse||!basePattern.test(pkg.scriptBase)||!/^[a-f0-9]{64}$/.test(result.digest||''))throw Error('Signed Pulse startup identity invalid.');
      const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){for(const key of Object.keys(value))freeze(value[key]);Object.freeze(value);}return value;};
      freeze(pkg);pulsePackages.set(pkg,result.digest);pulseReceipt={version:pkg.manifest.version,digest:result.digest,scriptBase:pkg.scriptBase};
    }
    return result;
  }
  const pulseInvoke=(operation,args={})=>invoke('activity_signed_bundled_startup',{request:{operation,...args}});
  const signedPulse=Object.freeze({
    list:async()=>{
      const result=rememberPulse(await pulseInvoke('list'));
      pulseProductAvailable=result.productAvailable===true;return result;
    },
    get productAvailable(){return pulseProductAvailable;},
    async approvedOwner(version,sha256){
      if(!pulseProductAvailable)return false;
      return (await pulseInvoke('approved',{version,sha256}))===true;
    },
    async closeTransient(label,version,sha256){
      if(!pulseProductAvailable)return false;
      return (await pulseInvoke('closeTransient',{label,version,sha256}))===true;
    },
    async restartApproved(version,sha256){
      if(!pulseProductAvailable)return false;
      return (await pulseInvoke('restart',{version,sha256}))===true;
    },
    async checkAndStage(event,core){
      if(!pulseProductAvailable||event?.type!=='click'||event.isTrusted!==true||!event.currentTarget?.classList?.contains('plugin-signed-pulse-update-btn'))return null;
      const checked=await pulseInvoke('check');
      if(checked?.available!==true)return {unchanged:true};
      if(typeof checked.version!=='string'||!/^\d+\.\d+\.\d+$/.test(checked.version)||!/^[a-f0-9]{64}$/.test(checked.sha256||''))throw Error('签名插件索引无效。');
      const approved=await pulseInvoke('install',{version:checked.version,sha256:checked.sha256});
      if(approved?.cancelled)return null;
      if(approved?.approved!==true||approved.version!==checked.version||approved.sha256!==checked.sha256)throw Error('签名插件授权身份不符。');
      return core.stagePendingHotUpdate(pulse,approved.version,approved.sha256);
    },
    settle:async(version,keep)=>{
      if(!pulseReceipt||pulseReceipt.version!==version)throw Error('Signed Pulse startup receipt stale.');
      const result=await pulseInvoke('settle',{...pulseReceipt,keep});
      return keep?result:rememberPulse(result);
    }
  });
  function preflight(pkg,bundled,retired,source="external"){
    const manifest=pkg?.manifest,id=String(manifest?.id||'');
    if(!segment.test(id)||id.endsWith('.')||id.toLowerCase().startsWith('builtin.')||(bundled.some(x=>String(x).toLowerCase()===id.toLowerCase())&&
       !(source==='override'&&((id===dkts&&officialPackages.has(pkg))||(id===pulse&&pulsePackages.has(pkg)))))||retired.has(id))throw Error('此 ZIP 不能替换内置插件。');
    if(!basePattern.test(pkg?.scriptBase)||!pkg.files||typeof pkg.files!=='object'||Array.isArray(pkg.files))throw Error('无效的原生插件资源。');
    const result=win.DKDSPluginContract?.validateManifest(manifest);
    if(!result?.ok)throw Error(result?.errors?.join(' ')||'插件声明校验不可用。');
  }
  function loadScript(pkg,file){
    if(!basePattern.test(pkg?.scriptBase)||typeof file!=='string'||!file.endsWith('.js')||file.split('/').some(p=>!segment.test(p)||p.endsWith('.'))||!Object.hasOwn(pkg.files,file)||typeof pkg.files[file]!=='string')throw Error('插件脚本不在原生 ZIP 中。');
    const source=pkg.scriptBase+file.split('/').map(encodeURIComponent).join('/');
    return new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.async=false;
      script.crossOrigin='anonymous';
      script.src=source;
      script.dataset.dkdsExternalPlugin=file;
      script.dataset.dkdsPackageSource=officialPackages.has(pkg)||pulsePackages.has(pkg)?'override':'external';
      let failure=null;
      const onRuntimeError=event=>{if(event.filename===source)failure=event.error||Error(event.message);};
      const done=error=>{
        win.removeEventListener('error',onRuntimeError);
        script.remove();
        if(error)reject(error);else resolve(file);
      };
      script.onload=()=>done(failure);
      script.onerror=()=>done(Error(`原生插件脚本未载入：${file}`));
      win.addEventListener('error',onRuntimeError);
      try{document.head.appendChild(script);}catch(error){done(error);}
    });
  }
  async function choose(event){
    if(event?.type!=='click'||event.isTrusted!==true||event.currentTarget?.id!=='pluginManagerInstallBtn')return null;
    return invoke('plugin_zip_install');
  }
  async function algorithmCatalog(ref){
    const rows=await invoke('plugin_algorithm_manifest_catalog');
    if(!Array.isArray(rows)||rows.length>128||!win.DKDSAlgorithmPackageCatalog)throw Error('算法包目录不可用。');
    return win.DKDSAlgorithmPackageCatalog.catalog(rows,ref,rows.map(row=>row.manifest?.id).filter(Boolean));
  }
  async function exportZip(event,id){
    if(event?.type!=='click'||event.isTrusted!==true||!event.currentTarget?.classList?.contains('plugin-export-btn')||
       typeof id!=='string'||!segment.test(id)||id.endsWith('.')||id.length>96)return null;
    return invoke('plugin_zip_export',{id});
  }
  async function openFolder(event){
    if(event?.type!=='click'||event.isTrusted!==true||event.currentTarget?.id!=='pluginManagerOpenFolderBtn')return false;
    return (await invoke('plugin_zip_open_folder'))===true;
  }
  async function uninstall(event,id){
    if(event?.type!=='click'||event.isTrusted!==true||!event.currentTarget?.classList?.contains('plugin-uninstall-btn')||
       typeof id!=='string'||!segment.test(id)||id.endsWith('.'))return false;
    return id===dkts&&supportsDkts()?officialInvoke('restore'):invoke('plugin_zip_uninstall',{id});
  }
  async function finishInstall(event,core){
    return finishPackageInstall(await choose(event),core);
  }
  async function finishAuthoringInstall(token,core){
    if(typeof token!=='string'||!/^[a-f0-9]{48}$/.test(token))return null;
    return finishPackageInstall(await invoke('plugin_authoring_install',{token}),core);
  }
  async function finishPackageInstall(pkg,core){
    if(!pkg)return null;
    if(pkg.requiresRestart===true&&pkg.installationKind==='override'){
      if(!supportsDkts()||typeof pkg.pendingVersion!=='string'||!/^\d+\.\d+\.\d+$/.test(pkg.pendingVersion))throw Error('官方插件更新回复无效。');
      const def=core.definitionById(dkts);
      const current=def?core.pluginStateRow(def):{id:dkts,name:'DKTS 4200A',pluginType:'workbench',source:'builtin'};
      return {...current,pendingVersion:pkg.pendingVersion,requiresRestart:true,installationKind:'override'};
    }
    if(pkg.restartRequired===true&&pkg.id&&typeof core.stagePendingHotUpdate==='function')return /^[a-f0-9]{64}$/.test(pkg.packageDigest||'')?core.stagePendingHotUpdate(pkg.id,pkg.pendingVersion,pkg.packageDigest):core.stagePendingHotUpdate(pkg.id,pkg.pendingVersion);
    if(pkg.restartRequired===true)return {pendingVersion:pkg.pendingVersion,requiresRestart:true,installationKind:'external'};
    const id=pkg.manifest?.id;
    rememberExternal({packages:[pkg]});
    try{
      await core.loadExternalEntries();
      const def=core.externalPackages.has(id)?core.definitionById(id):await core.loadPackagedPlugin(pkg,'external',bridge);
      if(!def)throw Error('插件未注册。');
      if(core.isDefinitionEnabled(def)&&!core.active.has(id)){
        await core.activateDefinition(def,{restoreCurrentProject:true});
        if(!core.active.has(id))throw Error(core.disabled.get(id)||'插件未启用。');
      }
      core.chooseFallbackActivity();
      core.eventEmit('plugin:manager-changed',{plugins:core.listPluginStates()});
      return core.pluginStateRow(def);
    }catch(error){throw Error(`ZIP 已保存，但未能载入：${error.message||error}`);}
  }
  // Native binds trial authorization to one concrete document generation.
  // Never look up a newer generation for an existing transaction.
  const hotTokens=new Map();
  async function hotBegin(request){
    const documentToken=await invoke('plugin_hot_scope');
    if(typeof documentToken!=='string'||!documentToken)throw Error('插件热更新文档身份无效。');
    const result=await invoke('plugin_hot_begin',{...request,documentToken});
    if(typeof result?.ticket!=='string'||!result.ticket)throw Error('插件热更新凭证无效。');
    hotTokens.set(result.ticket,documentToken);
    return result;
  }
  async function hotFinish({ticket,keep}){
    const documentToken=hotTokens.get(ticket);
    if(!documentToken)return false;
    const result=await invoke('plugin_hot_finish',{ticket,keep,documentToken});
    if(result===true)hotTokens.delete(ticket);
    return result;
  }
  const bridge=Object.freeze({get officialDkts(){return supportsDkts()?officialDkts:null;},externalDktsFor,signedExternalTrial:pkg=>externalDktsTrials.has(pkg),settleExternalDkts,get signedPulse(){return pulse&&win.DKDS_BUILTIN_PLUGINS?.some(row=>(row?.id||row?.manifest?.id)===pulse)?signedPulse:null;},signedPulsePackageDigest:pkg=>pulsePackages.get(pkg)||null,isOfficialDktsPackage:pkg=>officialPackages.has(pkg),resourceStatus:()=>invoke('plugin_resource_status'),resourceRetry,hotBegin,hotFinish,choose,finishInstall,finishAuthoringInstall,uninstall,openFolder,exportZip,algorithmCatalog,preflight,loadScript,list:listExternal});
  Object.defineProperty(win,'DKDSTauriPluginStageHost',{value:bridge});
})();
