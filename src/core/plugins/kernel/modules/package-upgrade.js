'use strict';

// An app-shipped ZIP replaces older external versions that cannot fetch it themselves.
// There is no online catalog, dynamic command name or implicit channel change.
function create({active,externalPackages,commandGet,runCommand,reserveUiCommand,validateGeneratedPluginPackage,installGeneratedPluginPackage}){
  const pending=new Map();
  const changed=()=>Error('插件已变更，请关闭插件窗口，重启应用后重新检查。');
  const unsupported=()=>Error('当前宿主不支持此升级。请先更新完整应用，再从插件管理中检查更新。');
  const invalid=()=>Error('升级包与发行记录不符，已停止安装。请重新检查或更新应用。');
  const current=id=>window.DKDSPlugins.manager.get(id);
  function match(plugin){
    if(!plugin?.active||!plugin.enabled||plugin.source!=='external'||window.electronAPI?.isWebClient)return;
    return window.DKDS_EXTERNAL_UPGRADES?.find(row=>row.appId===window.DKDSProduct?.appId&&
      row.id===plugin.id&&row.apiVersion===plugin.apiVersion&&row.packageFormat===2&&
      !window.DKDSPackageCheck.newerVersion(row.from,plugin.version)&&window.DKDSPackageCheck.newerVersion(row.version,plugin.version));
  }
  // Desktop normalizes omitted window.scripts to []; the mobile store preserves omission.
  async function fingerprint({schema,manifest,files}){
    const normalized=manifest.window?{...manifest,window:{...manifest.window,scripts:manifest.window.scripts??[]}}:manifest;
    const bytes=new TextEncoder().encode(JSON.stringify({schema,manifest:normalized,files}));
    return window.DKDSPackageCheck.sha256Hex(bytes);
  }
  function checkCapabilities(row,from){
    const host=window.electronAPI,api=window.DKDSPackageCheck,version=window.DKDS_BUILTIN_PLUGIN_INDEX_META?.appVersion;
    if(!host?.pluginInstallSupportsSnapshot||host.isWebClient||!(host.isElectronApp||host.isNativeClient)||
       !api?.newerVersion||!api?.sha256Hex||!api?.forPlugin||
       (host.isElectronApp?(!host.pluginApproveGeneratedPackage||!host.pluginCancelGeneratedPackage):!window.DKDSUI?.dialogs?.confirm)||
       !host.pluginExternalList||!host.pluginValidateGeneratedPackage||!host.pluginInstallGeneratedPackage||!host.pluginRestorePackage||
       !/^\d+\.\d+\.\d+$/.test(version)||api.newerVersion(row.minimumCore,version)||
       !api.newerVersion(row.version,row.from)||window.DKDSPluginContract?.API_VERSION!==row.apiVersion||
       !window.DKDSPluginContract?.validateManifest||typeof fetch!=='function')throw unsupported();
    const owned=(name,destructive)=>{
      const cmd=commandGet(row.domain+'.'+name);
      if(!cmd||cmd.pluginId!==row.id||cmd.pluginVersion!==from||cmd.domain!==row.domain||
         cmd.destructive!==destructive||cmd.replayable!==false||cmd.inputSchema?.type!=='object')throw unsupported();
      return cmd.inputSchema.properties;
    };
    owned('status',false);
    owned('plugin_install',true);
  }
  async function ready(ticket){
    const {row,instance,source}=ticket;
    function check(){
      if(active.get(row.id)!==instance||externalPackages.get(row.id)!==source||match(current(row.id))!==row)throw changed();
      checkCapabilities(row,ticket.from);
    }
    check();
    const state=await runCommand(row.domain+'.status',{},{source:'ui'});
    check();
    if(!state||!Object.entries(row.idle).every(([key,value])=>Object.hasOwn(state,key)&&state[key]===value))
      throw Error('请先结束任务、确认已安全停止并断开连接，再重新检查。若仍无法确认，请保存工程并重启应用。');
  }
  async function download(row){
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),30000);
    try{
      const response=await fetch(row.url,{signal:controller.signal,cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
      if(!response.ok||response.redirected||!response.body?.getReader)throw Error('下载失败，请检查网络后重试。');
      const reader=response.body.getReader(),bytes=new Uint8Array(row.bytes);
      let size=0;
      try{
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          if(value.byteLength>bytes.length-size){controller.abort();throw invalid();}
          bytes.set(value,size);size+=value.byteLength;
        }
      }finally{reader.releaseLock();}
      if(size!==row.bytes||await window.DKDSPackageCheck.sha256Hex(bytes)!==row.sha256)throw invalid();
      return bytes;
    }catch(error){
      if(error?.name==='AbortError'||error?.name==='TypeError')throw Error('下载中断，请检查网络后重试。');
      throw error;
    }finally{clearTimeout(timeout);}
  }
  async function migrate(row){
    const {id,version,apiVersion}=row,from=current(id)?.version;
    if(pending.has(id))throw Error('正在检查此插件，请稍候。');
    const ticket={row,from,instance:active.get(id),source:externalPackages.get(id)};
    pending.set(id,ticket);
    try{
      // A held transition has no install path. Never infer eligibility from an
      // empty active workspace: other or unopened projects can still be affected.
      if(row.availability!=='available'){
        const message='此版本暂缓升级，未下载或安装。'+(row.notice||'请保留旧版并等待兼容更新。');
        const dialogs=window.DKDSUI?.dialogs;
        if(!dialogs?.alert)throw Error(message);
        await dialogs.alert({tone:'warning',title:'已找到更新，暂缓安装',
          subtitle:'v'+from+' → v'+version,message,meta:[{label:'插件 ID',value:id}]});
        return {blocked:true,version};
      }
      checkCapabilities(row,ticket.from);
      ticket.reservation=reserveUiCommand(row.domain+'.plugin_install');
      if(!ticket.instance||!ticket.source||ticket.source.manifest?.version!==from)throw changed();
      ticket.sourceDigest=await fingerprint(ticket.source);
      await ready(ticket);
      const bytes=await download(row);
      const read=window.DKDSPackageCheck.forPlugin(id).readPackage;
      if(!read)throw unsupported();
      const pkg=await read(bytes,row);
      const m=pkg?.manifest;
      if(pkg?.schema!==1||m?.id!==id||m.version!==version||m.apiVersion!==apiVersion)throw invalid();
      if(!window.DKDSPluginContract.validateManifest(m).ok||
         (m.pluginDependencies||[]).some(dep=>!current(dep.id)?.active))throw unsupported();
      const plan=await validateGeneratedPluginPackage(pkg);
      if(plan.installationKind==='override'||plan.requiresRestart||
         (plan.previousVersion!==undefined&&plan.previousVersion!==from))throw changed();
      await ready(ticket);
      // Electron uses the exact native approval within the generated installer.
      // Other existing native clients retain their original review UI.
      if(!window.electronAPI.isElectronApp){
        const confirmed=await window.DKDSUI.dialogs.confirm({
          tone:'warning',title:'更新插件',subtitle:m.name+'  v'+from+' → v'+version,
          message:row.notice+' 插件包含可执行 JavaScript，可访问其声明的能力和工作区数据。请保存工程，仅在信任来源时安装。无需卸载旧版。',
          meta:[{label:'插件 ID',value:id},{label:'来源',value:new URL(row.url).hostname},{label:'SHA-256',value:row.sha256}],
          cancelLabel:'取消',confirmLabel:'安装更新'
        });
        if(confirmed!==true)return null;
        await ready(ticket);
      }
      ticket.candidate=JSON.stringify(pkg);
      ticket.normalized=JSON.stringify(plan.package||pkg);
      // Install the same verified in-memory model on both platforms. Older
      // plugin commands only accepted file text and cannot consume ZIP bytes.
      const result=await installGeneratedPluginPackage(pkg,{reviewNotice:row.notice});
      if(!result)return null;
      const after=current(id);
      if(result?.id!==id||result.version!==version||after?.source!=='external'||
         !after.active||after.version!==version)throw Error('未确认新版本已载入。请重启应用并核对插件版本。');
      return after;
    }finally{ticket.reservation?.release();pending.delete(id);}
  }
  function pendingFor(pkg){return pending.has(pkg?.manifest?.id);}
  async function beforeCommit(pkg,normalized){
    const id=pkg?.manifest?.id,ticket=pending.get(id);
    if(!ticket?.candidate||ticket.consumed||ticket.candidate!==JSON.stringify(pkg)||
       ticket.normalized!==JSON.stringify(normalized))throw changed();
    ticket.consumed=true;
    const previous=(await window.electronAPI.pluginExternalList())?.packages?.filter(row=>row.manifest?.id===id);
    if(previous?.length!==1||previous[0].installedAt!==ticket.source.installedAt||
       await fingerprint(previous[0])!==ticket.sourceDigest)throw changed();
    await ready(ticket);
    return {expectedPrevious:previous[0]};
  }
  function action(plugin){
    const row=match(plugin);
    return row?{id:'host.package-upgrade',label:'检查更新',title:row.availability==='available'?'升级到 v'+row.version+'，恢复插件自己的更新入口':'查看 v'+row.version+' 的兼容性说明（暂缓安装）',onInvoke:()=>migrate(row)}:null;
  }
  return Object.freeze({action,pendingFor,beforeCommit});
}

module.exports=Object.freeze({create});
