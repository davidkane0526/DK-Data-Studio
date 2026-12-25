'use strict';

// Installed-package activation is separate from hydration. Electron may
// restore only the exact native receipt of an actual immediate install.
async function recoverActivation(host,pkg,id,oldPackage){
  if(host?.isElectronApp){
    if(!pkg.rollbackToken)return {restored:false,package:null};
    const result=await host.pluginRestorePackage({id,rollbackToken:pkg.rollbackToken});
    if(result?.ok!==true)throw Error('宿主拒绝恢复未确认的插件版本。');
    return {restored:true,package:result.package||null};
  }
  await host?.pluginRestorePackage?.({id,package:oldPackage||null});
  return {restored:true,package:oldPackage||null};
}
function finishActivation(host,pkg){
  if(host?.isElectronApp&&pkg.rollbackToken){
    try{void Promise.resolve(host.pluginFinishInstallRollback(pkg.rollbackToken)).catch(()=>{});}catch{}
  }
}
module.exports=Object.freeze({recoverActivation,finishActivation});
