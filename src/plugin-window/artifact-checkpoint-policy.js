/* Native detached owner checkpoint policy. This is a pure eligibility
 * predicate, never an artifact grant; existing native protected/locked IDs,
 * exact append receipts and owner witness remain authoritative. */
(function(root,factory){
  'use strict';
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else Object.defineProperty(root,'DKDSTopArtifactCheckpointPolicy',{value:api,writable:false,configurable:false});
})(typeof globalThis==='object'?globalThis:this,()=>{
  'use strict';
  function finalizedGeneratedResult(spec,snapshot,row){
    const m=spec?.packageManifest,owner=spec?.pluginId,slice=snapshot?.pluginState?.['generated-pure-table'];
    if(spec?.source!=='external'||typeof owner!=='string'||!owner.startsWith('generated.workflow.')||!owner.endsWith('.cooperative')||
       m?.id!==owner||m.version!==spec.version||m.pluginType!=='tool'||m.workspace?.role!=='top'||m.workspace?.routeOnly!==true||
       m.workspace.activity!==spec.activity||m.window?.activity!==spec.activity||spec.persistence!=='project'||spec.artifactHydration!=='live'||
       !Array.isArray(m.capabilities)||!m.capabilities.includes('top.cooperative-pure-table.v1')||
       !Array.isArray(m.tasks)||m.tasks.length!==1||m.tasks[0]?.id!=='run-workflow'||m.tasks[0]?.entry!=='generated-table-transform-run-workflow.js'||m.tasks[0]?.imports?.length||
       !row||row.kind!=='data.table'||row.transient===true||row.metadata?.importedSource===true||row.semanticType!=='generated.table-transform'||
       typeof row.id!=='string'||!row.id.startsWith(owner+'.')||row.lineage?.producer!==owner||row.lineage?.role!=='analysis'||row.lineage?.operation!=='run-workflow'||
       slice?.schema!=='dkds.generated-pure-table.v1'||slice.resultId!==row.id||!slice.sources||typeof slice.sources!=='object'||Array.isArray(slice.sources))return false;
    const selected=Object.values(slice.sources);
    if(!selected.length||selected.some(id=>typeof id!=='string'||!id||id===row.id)||!Array.isArray(row.lineage.parents))return false;
    const expected=[...new Set(selected)].sort(),actual=[...new Set(row.lineage.parents)].sort();
    return expected.length===actual.length&&expected.every((id,i)=>id===actual[i]);
  }
  return Object.freeze({finalizedGeneratedResult});
});
