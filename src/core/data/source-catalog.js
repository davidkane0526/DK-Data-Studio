(() => {
  // Shared detached project-source descriptors. This helper has no host effects:
  // the caller supplies its already-owned project store and acquisition metadata.
  const assignmentsFor=value=>value?.metadata&&Object.prototype.hasOwnProperty.call(value.metadata,'dataAssignments')?(Array.isArray(value.metadata.dataAssignments)?value.metadata.dataAssignments.map(String).filter(Boolean):[]):['*'];
  const matchesConsumer=(value,consumer)=>{const id=String(consumer||'').trim();if(!id)return true;const rows=assignmentsFor(value);return rows.includes('*')||rows.includes(id);};
  function createReadOnly({storeFor,acquisitionFor,owner='',includeTransient=true,metadataOnly=false}){
    const scoped=String(owner||'').trim();
    const visible=(row,consumer)=>row?.metadata?.importedSource===true&&(includeTransient||row.transient!==true)&&matchesConsumer(row,consumer);
    const descriptor=(artifact,acquisition=acquisitionFor(artifact))=>({path:String(artifact?.metadata?.seriesPath||artifact.id),name:String(artifact.name||artifact.id),sourcePath:String(artifact?.source?.path||''),sourceName:String(artifact?.source?.name||artifact.name||''),vg:Number.isFinite(Number(artifact?.metadata?.vg))?Number(artifact.metadata.vg):null,points:Number(artifact?.rowCount||artifact?.length)||0,excluded:artifact?.metadata?.excluded===true,assignments:assignmentsFor(artifact),semanticType:String(artifact?.semanticType||artifact?.metadata?.dataType||''),kind:String(artifact.kind||''),importerId:String(artifact?.metadata?.importerId||''),artifactId:String(artifact.id),...(Object.keys(acquisition).length?{acquisition:{...acquisition}}:{})});
    function list(options={}){
      const consumer=scoped||options?.consumer||options?.pluginId,store=storeFor();
      const catalog=store?.listMetadata?.({includeTransient});
      if(!Array.isArray(catalog))return metadataOnly?[]:(store?.list?.({includeTransient})||[]).filter(row=>visible(row,consumer)).map(row=>descriptor(row));
      return catalog.filter(row=>visible(row,consumer)).map(row=>{
        const counted=Object.hasOwn(row,'rowCount')||Object.hasOwn(row,'length');
        return counted||metadataOnly?descriptor(row,{...row.acquisition}):descriptor(store.get?.(row.id)||row);
      });
    }
    function acquisitionOrder(options={}){
      const store=storeFor(),requested=Array.isArray(options?.artifactIds)?new Set(options.artifactIds.map(String).filter(Boolean)):null;
      const catalog=store?.listMetadata?.({includeTransient});
      const sources=Array.isArray(catalog)?catalog:metadataOnly?[]:(store?.list?.({includeTransient})||[]);
      const rows=sources.filter(row=>visible(row,scoped)&&(!requested||requested.has(String(row.id)))).map(row=>{
        const acquisition=Array.isArray(catalog)?{...row.acquisition}:acquisitionFor(row),sequenceIndex=Number.isInteger(acquisition.sequenceIndex)?acquisition.sequenceIndex:null,parentSequenceIndex=Number.isInteger(acquisition.parentSequenceIndex)?acquisition.parentSequenceIndex:null;
        const provenance=['source','import-batch','unknown'].includes(acquisition.provenance)?acquisition.provenance:(sequenceIndex===null?'unknown':'source');
        return {artifactId:String(row.id),runId:String(acquisition.runId||''),sequenceIndex,timestamp:String(acquisition.timestamp||''),...(parentSequenceIndex===null?{}:{parentSequenceIndex}),provenance};
      });
      const time=value=>{const n=Date.parse(String(value||''));return Number.isFinite(n)?n:Number.POSITIVE_INFINITY;};
      rows.sort((a,b)=>String(a.runId).localeCompare(String(b.runId))||((a.sequenceIndex??Number.POSITIVE_INFINITY)-(b.sequenceIndex??Number.POSITIVE_INFINITY))||(time(a.timestamp)-time(b.timestamp))||String(a.artifactId).localeCompare(String(b.artifactId)));
      return rows;
    }
    return Object.freeze({list,acquisitionOrder});
  }
  window.DKDSSourceCatalog=Object.freeze({createReadOnly,assignmentsFor});
})();
