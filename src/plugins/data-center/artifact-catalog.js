(() => {
  // Detached Artifact catalogue views. No store access, mutations or UI effects.
  function artifactAssignments(a){return Array.isArray(a?.metadata?.dataAssignments)?a.metadata.dataAssignments.map(String):null;}
  function artifactOrigin(a){
    const parents=Array.isArray(a?.lineage?.parents)?a.lineage.parents.filter(Boolean):[];
    const imported=a?.metadata?.importedSource===true||(a?.provenance||[]).some(step=>String(step?.type||'').toLowerCase()==='import')||(a?.provenanceTypes||[]).some(type=>String(type||'').toLowerCase()==='import');
    return imported&&!parents.length?'raw':(parents.length||!imported?'derived':'raw');
  }
  function artifactFields(a){
    const rows=[];const add=value=>{const label=String(value||'').trim();if(label&&!rows.some(row=>row.toLocaleLowerCase()===label.toLocaleLowerCase()))rows.push(label);};
    if(a?.kind==='data.table')for(const c of a.columns||[]){if(String(c?.role||'')==='index')continue;add(c?.name||c?.key);}
    else if(['data.series','data.sweep','data.transform'].includes(a?.kind)){add(a.xName);add(a.yName);}
    else if(a?.kind==='result.matrix'){add(a.xName);add(a.yName);add(a.valueName);}
    return rows;
  }
  function availableArtifactFields(artifacts){const counts=new Map();for(const a of artifacts)for(const field of artifactFields(a)){const key=field.toLocaleLowerCase(),row=counts.get(key)||{field,count:0};row.count+=1;counts.set(key,row);}return [...counts.values()].sort((a,b)=>b.count-a.count||a.field.localeCompare(b.field,'zh-CN',{numeric:true,sensitivity:'base'}));}
  window.DKDSPluginModules.define('builtin.data-center','artifact-catalog',Object.freeze({artifactAssignments,artifactOrigin,artifactFields,availableArtifactFields}));
})();
