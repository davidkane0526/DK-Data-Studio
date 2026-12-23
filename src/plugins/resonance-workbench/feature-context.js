(() => {
  // Explicit live context for Resonance feature sub-runtimes.
  // Mutable values remain owned by their responsibility runtime; extracted modules
  // observe current cross-cutting state through live getters instead of shared lexical scope.
  function create({live={},services={},actions={},utils={}}={}){
    const liveView={};
    for(const name of [
      'workspace','project','datasets','analysisDatasets','sweeps','selectedPeakId','selectedSweepId','selectedRange','interactionRuntime','interactionSelection','workspaceNavigator',
      'sharedController','algorithmRuntime','pipelineRuntime','reactiveRuntime',
      'uiRuntime','workspaceRuntime','peakMetricRevision','peakMetricSettledRevision','hotBlocked','hotHeld'
    ]){
      const getter=typeof live[name]==='function'?live[name]:()=>live[name];
      Object.defineProperty(liveView,name,{enumerable:true,get:getter});
    }
    return Object.freeze({
      live:Object.freeze(liveView),
      services:Object.freeze({...services}),
      actions:Object.freeze({...actions}),
      utils:Object.freeze({...utils})
    });
  }
  function createHotAdmission(staged=()=>false){
    let lease=null,operations=0,queued=0;
    const blocked=()=>!!lease||staged();
    const held=()=>!!lease;
    const operation=fn=>function(...args){if(blocked())throw new Error('Resonance workbench is paused for a plugin update.');operations++;let out;try{out=fn.apply(this,args);}catch(e){operations--;throw e;}if(out&&typeof out.then==='function')return Promise.resolve(out).finally(()=>operations--);operations--;return out;};
    const guardedDom=source=>{if(!source)return source;return new Proxy({}, {get(_target,key){const target=source,fn=target[key];if(typeof fn!=='function')return fn;
      if(key==='on')return (node,event,callback,...args)=>fn.call(target,node,event,function(...values){if(!blocked())return operation(callback).apply(this,values);},...args);
      if(key==='frame'||key==='microtask')return (callback,...args)=>{if(blocked())return 0;queued++;try{return fn.call(target,(...values)=>{try{if(!blocked())return callback(...values);}finally{queued--; }},...args);}catch(e){queued--;throw e;}};
      return fn.bind(target);
    }});};
    const acquire=(owner,eligible)=>{if(blocked()||operations||queued||!eligible())return {ready:false};const token=lease={};return {ready:true,owner,release(){if(lease!==token)return false;lease=null;return true;}};};
    return Object.freeze({blocked,held,operation,guardedDom,acquire,debug:()=>({operations,queued})});
  }
  function createDerivedArtifactSync({artifacts,D,blocked,getWorkspace,getSweeps,directionName}){
    let derivedArtifactsSignature='';
      function currentDerivedArtifactsSignature(){
        const sweepKey=getSweeps().map(sw=>`${String(sw?.id||'')}:${Number(sw?.points?.length)||0}`).join('|');
        let peakKey='';try{peakKey=JSON.stringify(getWorkspace().peaks||[]);}catch{peakKey=String((getWorkspace().peaks||[]).length);}
        return `${sweepKey}::${String(getWorkspace().activeDetector||'')}::${String(getWorkspace().activeMetricAlgorithm||'')}::${peakKey}`;
      }
      function syncDerivedArtifacts({force=false}={}){if(blocked())return false;
        if(!artifacts?.publish||!D?.createSweep||!D?.createPeakSet)return false;
        const signature=currentDerivedArtifactsSignature();if(!force&&signature===derivedArtifactsSignature)return false;
        const sourceRows=artifacts.list?.({kind:'data.table',includeTransient:true})||[],rawByPath=new Map(sourceRows.filter(a=>a?.kind==='data.table'&&String(a?.semanticType||'')==='science.transport.iv').map(a=>[String(a?.metadata?.seriesPath||a.id),a.id]));
        const publishAll=api=>{for(const sw of getSweeps()){const parentId=rawByPath.get(String(sw.datasetPath||''))||'';api.publish(D.createSweep({id:String(sw.id),name:`${sw.datasetName||'Sweep'} · ${directionName(sw.direction)}`,x:(sw.points||[]).map(p=>p.v),y:(sw.points||[]).map(p=>p.i),xName:'Vd',yName:'Id',xUnit:'V',yUnit:'A',direction:sw.direction,scanAxis:'Vd',transient:true,metadata:{datasetPath:sw.datasetPath,vg:sw.vg},lineage:{parents:parentId?[parentId]:[],role:'sweep',producer:'builtin.resonance-workbench',operation:'split-sweep'}}));const peaks=(getWorkspace().peaks||[]).filter(p=>String(p.sweepId)===String(sw.id));api.publish(D.createPeakSet({id:`resonance.peaks:${sw.id}`,name:`${sw.datasetName||'Sweep'} · 峰`,peaks,transient:true,metadata:{sweepId:sw.id,datasetPath:sw.datasetPath,vg:sw.vg,direction:sw.direction,algorithmRef:getWorkspace().activeDetector||'',metricAlgorithmRef:getWorkspace().activeMetricAlgorithm||''},lineage:{parents:[String(sw.id)],role:'analysis',producer:'builtin.resonance-workbench',operation:'peak-detection',parameters:{algorithmRef:getWorkspace().activeDetector||'',settings:getWorkspace().detectorSettings?.[getWorkspace().activeDetector]||getWorkspace().algorithms||{},metricAlgorithmRef:getWorkspace().activeMetricAlgorithm||''}}}));}};
        if(artifacts.batch)artifacts.batch(publishAll);else publishAll(artifacts);derivedArtifactsSignature=signature;return true;
      }

    return syncDerivedArtifacts;
  }
  window.DKDSPluginModules.define('builtin.resonance-workbench','feature-context',Object.freeze({create,createHotAdmission,createDerivedArtifactSync}));
})();
