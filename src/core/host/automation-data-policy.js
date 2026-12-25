(() => {
  'use strict';
  // Protected automation is a scoped app role, not an administrator/shell role.
  // Generic invocation must stay denied: its target can mutate data indirectly.
  const guardedProviderActions=new Set(['core.capabilities.invoke','plugin.uninstall','runtime.automation.run']);
  // These acquire or execute application-wide authority, not a table-local operation.
  const globalAuthority=new Set([...guardedProviderActions,'plugin.package.install','plugin.enable']);
  const allowsAutomation=(id,args)=>!(guardedProviderActions.has(id)||id==='plugin.enable'&&args?.enabled===false);
  const nonMutatingActions=new Set([
    'project.new','project.switch','plot.render'
  ]);
  const createsNewOnly=new Set(['data.clean.table','data.formula.derive','data.clean.replay']);
  function allows(name,args,tool,domainTool){
    if(name==='commands.run'||domainTool){
      const request=name==='commands.run'?String(args?.id||''):name;
      // Only domain operations attested by the active app-owned provider, routed through SDK validation.
      return Boolean(domainTool&&domainTool.id===request&&
        (domainTool.readOnly===true||domainTool.preservesExistingData===true));
    }
    if(createsNewOnly.has(name))return !String(args?.outputId??'').trim();
    return Boolean(tool?.readOnly===true||nonMutatingActions.has(name));
  }
  const active=proxy=>window.DKDSProduct?.protectExistingData===true||proxy?.protectExistingData?.()===true;
  function reject(message='不能用 AI 覆盖、删除已有数据或绕过数据保护。可读取或保存为新结果。'){
    throw Object.assign(new Error(message),{code:'EXISTING_DATA_PROTECTED'});
  }
  const affected=store=>store?.hasProtectedAcquisition?.()===true;
  function check(proxy,name,args,tool,domainTool,store,protectedProject=false){
    if(active(proxy)){if(!allows(name,args,tool,domainTool))reject();return;}
    if(protectedProject&&globalAuthority.has(name))reject();
    if(!affected(store))return;
    const target=name==='data.artifacts.remove'?args?.id:name==='data.artifacts.upsert'?args?.artifact?.id:null;
    if(typeof target==='string'&&target.trim()&&!store.hasProtectedAcquisition(target))return;
    if(!allows(name,args,tool,null))reject();
  }
  function beforePublish(proxy,store,id){
    if((active(proxy)||affected(store))&&store.get(id))reject('结果 ID 已存在，不能覆盖旧数据。');
  }
  function checkKernel(proxy,name,args,tool,host){
    const commandId=name==='commands.run'?String(args?.id||''):name;
    const domainTool=(proxy?.tools?.()||[]).find(item=>item.id===commandId);
    check(proxy,name,args,tool,domainTool,host.artifacts?.(),host.hasProtectedProject?.());
  }
  const beforeWorkflowPublish=(proxy,host)=>check(proxy,'workflow.run',null,null,null,host.artifacts?.());
  window.DKDSAutomationDataPolicy=Object.freeze({allows,allowsAutomation,check,checkKernel,beforePublish,beforeWorkflowPublish});
})();
