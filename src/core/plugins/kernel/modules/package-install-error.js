'use strict';
function pluginInstallRendererError(payload,fallback='插件安装失败。'){
  const row=payload&&typeof payload==='object'?payload:{message:String(payload||fallback)},error=new Error(String(row.message||fallback)),plugin=row.plugin||null,versionContext=row.versionContext||null;
  error.dkdsDialog={tone:'error',title:String(row.title||'插件安装失败'),message:String(row.message||fallback),meta:[plugin?.name?{label:'插件',value:`${plugin.name}${plugin.version?` v${plugin.version}`:''}`}:null,plugin?.id?{label:'插件 ID',value:plugin.id}:null,versionContext?.currentVersion?{label:'当前有效版本',value:versionContext.currentVersion}:null,versionContext?.bundledVersion?{label:'内置基线版本',value:versionContext.bundledVersion}:null].filter(Boolean),detail:String(row.code||''),detailLabel:'技术详情'};return error;
}

module.exports=pluginInstallRendererError;
