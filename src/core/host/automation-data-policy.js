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
  window.DKDSAutomationDataPolicy=Object.freeze({allows});
})();
