'use strict';
const {pluginInstallRendererError}=require('./package-script-helpers');

// Electron's generated arbitrary-code route requires a single native
// package review. Android keeps its existing separately implemented bridge.
async function installReviewedGenerated(host,packageModel,notice,beforeCommit){
  let token;
  if(host.isElectronApp){
    if(!host.pluginApproveGeneratedPackage||!host.pluginCancelGeneratedPackage)throw Error('原生生成插件确认不可用。');
    const review=await host.pluginApproveGeneratedPackage({package:packageModel,notice});
    if(!review?.ok)throw pluginInstallRendererError(review?.error,'生成插件确认失败。');
    if(review.canceled)return null;
    token=review.token;
    if(typeof token!=='string'||!token)throw Error('生成插件确认已失效。');
  }
  try{
    const guard=await beforeCommit();
    return await host.pluginInstallGeneratedPackage({package:packageModel,...(token?{token}:{}),source:'studio-kernel',...guard});
  }finally{
    if(token)await Promise.resolve(host.pluginCancelGeneratedPackage(token)).catch(()=>{});
  }
}
async function installGenerated(deps,pkg,{enable=true,reviewNotice}={}){
  const {host,validateGeneratedPluginPackage,runInstall,assertHotUnlocked,upgrades,stagedOverrideState,replaceExternalPluginPackage,setPluginEnabled}=deps;
  if(!host?.pluginInstallGeneratedPackage)throw Error('当前运行环境不支持安装生成插件。');
  const validated=await validateGeneratedPluginPackage(pkg),packageModel=validated.package||pkg,id=packageModel?.manifest?.id;
  return runInstall(id,null,async()=>{
    assertHotUnlocked(id);
    const committed=await installReviewedGenerated(host,packageModel,reviewNotice,async()=>{
      assertHotUnlocked(id);
      return upgrades.pendingFor(pkg)?upgrades.beforeCommit(pkg,packageModel):{};
    });
    if(!committed)return null;
    if(!committed.ok)throw pluginInstallRendererError(committed.error,'生成插件安装失败。');
    const installedPackage=committed.package;
    if(committed.requiresRestart||installedPackage?.requiresRestart||committed.installationKind==='override'||installedPackage?.installationKind==='override')
      return stagedOverrideState(installedPackage,'内置插件生成更新已安装');
    const installedState=await replaceExternalPluginPackage(installedPackage,{statusPrefix:'已安装生成插件'});
    if(enable===false&&installedState?.id)await setPluginEnabled(installedState.id,false);
    return installedState;
  });
}
module.exports=Object.freeze({installReviewedGenerated,installGenerated});
