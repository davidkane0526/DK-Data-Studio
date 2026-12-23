(() => {
  'use strict';
  // Protected automation is a scoped app role, not an administrator/shell role.
  // Generic invocation must stay denied: its target can mutate data indirectly.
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
  function check(proxy,name,args,tool,domainTool){
    if(active(proxy)&&!allows(name,args,tool,domainTool))reject();
  }
  function beforePublish(proxy,store,id){
    if(active(proxy)&&store.get(id))reject('结果 ID 已存在，不能覆盖旧数据。');
  }
  window.DKDSAutomationDataPolicy=Object.freeze({allows,check,beforePublish});
})();
