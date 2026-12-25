// Product-owned fixed renderer routing policy, not a capability grant.
// Native approval and owner/ZIP identity checks remain authoritative.
(function(root){
  'use strict';
  const signedBundledTool=Object.freeze({pluginId:'com.dkds.tools.pulse-sampler',activity:'pulse-sampler-tool',updateLabel:'检查脉冲与采样处理更新'});
  const nativeTopPresentation=Object.freeze({activity:'data-center',owner:'builtin.data-center',id:'data-center.selection.multi',items:Object.freeze(['enable','disable']),domId:'dcMultiSelectBtn'});
  // Closed roster for bounded diagnostics only; never a registry of permissions.
  const diagnosticOwners=new Set(['com.dkts.keithley-4200','builtin.connectivity-center','builtin.status-monitor','builtin.data-center','builtin.workspace-safeguards','builtin.shell-navigation','builtin.scientific-data-contracts','com.dkds.theme.aurora-pop','com.dkds.theme.liquid-glass','builtin.flexible-import','builtin.pulse-import','builtin.resonance-detector-robust','builtin.standard-transport-algorithms','builtin.resonance-workbench','builtin.ter-analysis','builtin.pulse-analysis','com.dkds.tools.pulse-sampler','com.dkds.transfer-vth-lab']);
  const policy=Object.freeze({
    signedBundledTool,nativeTopPresentation,
    isSignedBundledTool:id=>typeof id==='string'&&id===signedBundledTool.pluginId,
    isHotDiagnosticOwner:id=>typeof id==='string'&&diagnosticOwners.has(id)
  });
  if(typeof module==='object'&&module.exports)module.exports=policy;
  else Object.defineProperty(root,'DKDSNativeProductPolicy',{value:policy,writable:false,configurable:false});
})(typeof window==='object'?window:globalThis);
