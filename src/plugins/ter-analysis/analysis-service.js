(() => {
  function finite(value){return value!==null&&value!==undefined&&String(value).trim()!==''&&Number.isFinite(Number(value));}
  function numOrNull(value){if(!finite(value))return null;return Number(value);}
  function csvCell(value){const s=String(value??'');return /[",\r\n]/.test(s)?`"${s.replace(/"/g,'""')}"`:s;}

  function cloneSerializable(value){
    if(value===null||value===undefined)return value;
    try{return structuredClone(value);}catch{return JSON.parse(JSON.stringify(value));}
  }

  window.DKDSPluginModules.define('builtin.ter-analysis','analysis-service',{
    async create({project:initialProject,bootstrap,setStatus,copyTextToClipboard,saveChartImage,scheduleSnapshot,artifacts,science=null,dataModel=null,io=null,dom=null,performance=null,pipeline=null,transforms=null,algorithms=null,reactive=null,hotUpdateStaged=()=>false}){
      const A=science,D=dataModel;
      if(!A)throw new Error('TER science runtime is unavailable. Inject ctx.science.');
      if(!D)throw new Error('TER data model is unavailable. Inject ctx.data.model.');
      const $=s=>dom?.query?.(s)||null;
      let project=initialProject||{};
      let settings={};
      let display={};
      let transform={type:'didv',direction:1};
      const DEFAULT_TER_ALGORITHM=Object.freeze({category:'ter-analysis',id:'ter.high-low-ratio',version:'1.0.0'});
      let terAlgorithmRef={...DEFAULT_TER_ALGORITHM};
      const normalizeAlgorithmRef=value=>{if(!value)return {...DEFAULT_TER_ALGORITHM};if(typeof value==='string'){const text=String(value||''),at=text.lastIndexOf('@');return {category:'ter-analysis',id:at>0?text.slice(0,at):text,version:at>0?text.slice(at+1):''};}return {category:String(value.category||'ter-analysis'),id:String(value.id||value.algorithmId||DEFAULT_TER_ALGORITHM.id),version:String(value.version||value.algorithmVersion||'')};};
      const algorithmApi=()=>algorithms||null;
      const listTerAlgorithms=()=>{const api=algorithmApi();return api?.list?.({category:'ter-analysis'})||[];};
      const resolveTerAlgorithm=(ref=terAlgorithmRef)=>{const api=algorithmApi(),wanted=normalizeAlgorithmRef(ref);if(!api)return listTerAlgorithms()[0]||null;if(wanted.version)return api.resolve?.(wanted,{category:'ter-analysis'})||null;const row=api.resolve?.(wanted,{category:'ter-analysis'})||listTerAlgorithms()[0]||null;if(row)terAlgorithmRef=api.lock?.({category:'ter-analysis',id:row.id,version:row.version})||{category:'ter-analysis',id:row.id,version:row.version};return row;};
      const algorithmProvenance=row=>row?{pluginId:row.owner,algorithmId:row.id,algorithmVersion:row.version,category:row.category,title:row.title}:null;
      async function runTerAlgorithm(source,algorithmRef,algorithmSettings){const api=algorithmApi(),row=resolveTerAlgorithm(algorithmRef);if(!row&&api?.diagnose){const d=api.diagnose(algorithmRef,{category:'ter-analysis'});if(d.status==='missing-version')throw new Error(`工程锁定的 TER 算法版本缺失：${d.requested.id}@${d.requested.version}；可用版本：${d.alternatives.map(x=>x.version).join('、')||'无'}`);}if(row&&api?.run){const value=await api.run({id:row.id,version:row.version,category:'ter-analysis'},source,{category:'ter-analysis',parameters:{settings:{...algorithmSettings},executionKey:'ter-workbench'}});return {...value,algorithm:algorithmProvenance(row)};}throw new Error('当前没有可用的 TER Algorithm Provider。');}
      const fallbackTransformIds=new Set(['raw','detrend','didv','d2idv2','dlog','dvdi','resistance']);
      function normalizeTransformType(value){const id=String(value||'didv');const row=transforms?.resolve?.(id)||transforms?.get?.(id);return row?.supportsScalarField!==false&&row?.id?row.id:(fallbackTransformIds.has(id)?id:'didv');}
      function transformDefinition(value=transform.type){return transforms?.resolve?.(value)||transforms?.get?.(value)||null;}
      let result=null,hotLease=null,inFlight=0;
      const blocked=()=>!!hotLease||hotUpdateStaged();
      const admit=()=>{if(blocked())throw new Error('TER analysis is paused for a plugin update.');};
      const operation=fn=>function(...args){admit();inFlight++;let out;try{out=fn.apply(this,args);}catch(e){inFlight--;throw e;}if(out&&typeof out.then==='function')return Promise.resolve(out).finally(()=>inFlight--);inFlight--;return out;};
      const schedule=()=>{if(!blocked())scheduleSnapshot();};
      function prepareMainHotUpdate(owner){
        const drafts=[['terVmin',settings.vmin],['terVmax',settings.vmax],['terVstep',settings.vstep],['terTolerance',settings.tolerance],['terCurrentFloor',settings.currentFloor],['terColorMin',display.zmin],['terColorMax',display.zmax],['terColorTick',display.colorDtick],['terXTick',display.xDtick],['terYTick',display.yDtick]].some(([id,value])=>$('#'+id)&&String($('#'+id).value)!==fmtNum(value));
        const select=$('#terColorScale'), visible=$('#terOnlyFullyVisible');
        if(blocked()||inFlight||drafts||select&&select.value!==display.colorscale||visible&&visible.checked!==!!settings.onlyFullyVisible||owner?.pluginId!=='builtin.ter-analysis')return {ready:false};
        const token=hotLease={};return {ready:true,owner,release(){if(hotLease!==token)return false;hotLease=null;return true;}};
      }
      let projectEpoch=0;
      function invalidateComputeCaches(){performance?.trimAll?.({targetEntries:0,dropWeak:true,reason:'ter-project-change'});}

      function applyProject(next){
        project=next||{};projectEpoch+=1;invalidateComputeCaches();
        settings={vmin:null,vmax:null,vstep:null,tolerance:null,currentFloor:1e-15,onlyFullyVisible:false};
        display={colorscale:'Viridis',zmin:null,zmax:null,colorDtick:null,xDtick:null,yDtick:null};
        transform={type:'didv',direction:1};
        terAlgorithmRef={...DEFAULT_TER_ALGORITHM};
        result=null;
      }
      applyProject(project);

      function inputCacheKey(){
        const tableRevision=Number(artifacts?.revision?.('data.table'))||0;
        return `${projectEpoch}|table:${tableRevision}|complete:${settings.onlyFullyVisible?1:0}`;
      }
      function datasets(){
        const revision=inputCacheKey();
        const compute=()=>{
          const rows=artifacts?.list?.({kind:'data.table',includeTransient:true})||[];
          let next=(D?.transportDatasetsFromArtifacts?.(rows,{consumer:'builtin.ter-analysis'})||[]).filter(dataset=>dataset?.excluded!==true);
          if(settings.onlyFullyVisible)next=next.filter(ds=>{const sweeps=A.buildSweeps?.(ds)||[];return sweeps.some(sw=>Number(sw.direction)>0)&&sweeps.some(sw=>Number(sw.direction)<0);});
          return next;
        };
        return performance?.stage?.('datasets',revision,'artifact-transport-view',compute,{limit:4})||compute();
      }

      function allSweeps(){
        if(typeof A?.buildSweeps!=='function')return [];
        const revision=inputCacheKey();
        const compute=()=>datasets().flatMap(ds=>A.buildSweeps(ds)||[]);
        return performance?.stage?.('sweeps',revision,'buildSweeps',compute,{limit:4})||compute();
      }
      function sourceArtifacts(){
        return (artifacts?.list?.({kind:'data.table',includeTransient:true})||[]).filter(artifact=>String(artifact?.semanticType||'')==='science.transport.iv');
      }
      function sourceFileByVg(){
        const out={};if(!result)return out;
        for(const vg of result.vgs||[]){
          const row=(result.records||[]).find(item=>Number(item?.vg)===Number(vg)&&String(item?.sourceFile||''));
          if(row)out[String(vg)]=String(row.sourceFile||'');
        }
        return out;
      }
      function sourceScanReference(vg,sourceFile='',direction=1){
        const targetVg=Number(vg),targetDirection=Number(direction)<0?-1:1;if(!Number.isFinite(targetVg))return null;
        let candidates=allSweeps().filter(sweep=>Number(sweep?.direction)===targetDirection&&Number.isFinite(Number(sweep?.vg))&&Math.abs(Number(sweep.vg)-targetVg)<=Math.max(1e-10,Math.abs(targetVg)*1e-9));
        const preferred=String(sourceFile||'');if(preferred){const exact=candidates.filter(sweep=>String(sweep?.datasetName||'')===preferred);if(exact.length)candidates=exact;}
        const sweep=candidates[0]||null;if(!sweep?.id)return null;
        const dataset=datasets().find(row=>String(row?.path||'')===String(sweep.datasetPath||''))||datasets().find(row=>String(row?.name||'')===String(sweep.datasetName||''));
        const artifactId=String(dataset?.artifactId||'').trim();if(!artifactId)return null;
        return {artifactId,seriesId:String(sweep.id)};
      }
      function transformMatrix({publish=false}={}){
        if(!result||typeof A?.computeSweepScalarField!=='function')return null;
        const parameters={type:transform.type,direction:transform.direction,tolerance:result.used?.tolerance,targets:result.targets||[],vgs:result.vgs||[],sourceFileByVg:sourceFileByVg()};
        if(pipeline?.runSync&&transforms?.fieldStageId){
          const stageId=transforms.fieldStageId(transform.type);
          const executed=pipeline.runSync(stageId,sourceArtifacts(),{parameters,publish:!!publish,revision:inputCacheKey()});
          return executed?.value||null;
        }
        const parameterKey=[transform.type,transform.direction,result.used?.tolerance??'',JSON.stringify(result.targets||[]),JSON.stringify(result.vgs||[]),JSON.stringify(sourceFileByVg())].join('::');
        const compute=()=>transforms?.runScalarField?.(transform.type,allSweeps(),parameters)||A.computeSweepScalarField(allSweeps(),result.targets||[],result.vgs||[],parameters);
        return performance?.stage?.('transform-matrix',inputCacheKey(),parameterKey,compute,{limit:6})||compute();
      }
      function transformCsv(){
        const matrix=transformMatrix();if(!matrix)return '';
        const rows=[['Vg_V',...matrix.targets].join(',')];
        matrix.vgs.forEach((vg,i)=>rows.push([vg,...matrix.matrix[i].map(v=>Number.isFinite(v)?v:'')].join(',')));
        return rows.join('\n');
      }
      function sourceArtifactIds(){
        const ids=[];for(const artifact of sourceArtifacts())if(artifact?.id)ids.push(String(artifact.id));return ids;
      }
      function publishDerivedArtifacts(){
        if(!result||!D||!artifacts)return false;
        const parents=sourceArtifactIds(),publish=api=>{
          if(!pipeline?.runSync){
            const matrix=D.createMatrix({id:'ter.matrix:main',name:'TER(Vd,Vg)',x:result.targets,y:result.vgs,z:result.matrix,xName:'Vd',yName:'Vg',valueName:'TER',xUnit:'V',yUnit:'V',valueUnit:'%',parameters:{...(result.used||{})},lineage:{parents,role:'analysis',producer:'builtin.ter-analysis',operation:'computeTerMatrix',parameters:{...(result.used||{})}}});
            (api.publish?.(matrix)||api.upsert?.(matrix));
          }
          const tm=transformMatrix({publish:true});if(tm&&!pipeline?.runSync){const transformed=D.createMatrix({id:`ter.transform:${tm.type}:${tm.direction}`,name:`${tm.label||tm.type} · ${Number(tm.direction)<0?'反扫':'正扫'}`,x:tm.targets,y:tm.vgs,z:tm.matrix,xName:'Vd',yName:'Vg',valueName:tm.label||tm.type,xUnit:'V',yUnit:'V',valueUnit:tm.unit||'',parameters:{type:tm.type,direction:tm.direction,tolerance:result.used?.tolerance},lineage:{parents,role:'transform',producer:'builtin.ter-analysis',operation:'computeSweepScalarField',parameters:{type:tm.type,direction:tm.direction,tolerance:result.used?.tolerance}}});(api.publish?.(transformed)||api.upsert?.(transformed));}
          const maxima=D.createAnalysisResult({id:'ter.analysis:maxima',name:'TER Maxima',summary:{vgCount:result.vgs?.length||0,vdCount:result.targets?.length||0,missing:result.missing||0},payload:{terMaxByVg:result.terMaxByVg||[],terMaxByVd:result.terMaxByVd||[]},lineage:{parents:['ter.matrix:main'],role:'analysis',producer:'builtin.ter-analysis',operation:'reduceTerMax',parameters:{axes:['Vg','Vd']}}});(api.publish?.(maxima)||api.upsert?.(maxima));
        };
        if(artifacts.batch)artifacts.batch(publish);else publish(artifacts);return true;
      }
      function setTransformSettings(next={}){
        const type=normalizeTransformType(next.type??transform.type??'didv'),direction=Number(next.direction??transform.direction)<0?-1:1;
        transform={type,direction};invalidateComputeCaches({inputs:false});
        if(result)publishDerivedArtifacts();
        schedule();
        return cloneSerializable(transform);
      }

      function fmtNum(value){return value===null||value===undefined||!Number.isFinite(Number(value))?'':String(Number(Number(value).toPrecision(12)));}
      function setInput(id,value){
        const el=$('#'+id);if(!el)return;
        el.value=fmtNum(value);
      }
      function readNum(id,current){const el=$('#'+id);if(!el)return current;return el.value===fmtNum(current)&&finite(current)?Number(current):numOrNull(el.value);}
      function syncTerAlgorithmControl(){
        const select=$('#terAlgorithmSelect');if(!select)return;
        const rows=listTerAlgorithms(),resolved=resolveTerAlgorithm(terAlgorithmRef),api=algorithmApi(),diagnostic=api?.diagnose?.(terAlgorithmRef,{category:'ter-analysis'});
        const missing=diagnostic?.status==='missing-version'||diagnostic?.status==='missing-algorithm';
        dom.html(select,(missing?`<option value="${String(terAlgorithmRef.id)}@${String(terAlgorithmRef.version)}">缺失版本 · ${String(terAlgorithmRef.id)}@${String(terAlgorithmRef.version)}</option>`:'')+rows.map(row=>`<option value="${String(row.id)}@${String(row.version)}">${String(row.title||row.id)} · ${String(row.id)}@${String(row.version)}</option>`).join(''));
        if(resolved){terAlgorithmRef=api?.lock?.({category:'ter-analysis',id:resolved.id,version:resolved.version})||{category:'ter-analysis',id:resolved.id,version:resolved.version};select.value=`${resolved.id}@${resolved.version}`;}else if(missing)select.value=`${terAlgorithmRef.id}@${terAlgorithmRef.version}`;
        const recover=$('#terRecoverAlgorithmBtn');if(recover){recover.classList.toggle('hidden',!missing||typeof api?.recover!=='function');recover.disabled=false;if(recover.dataset.terRecoverBound!=='1'){recover.dataset.terRecoverBound='1';dom.on(recover,'click',operation(async()=>{recover.disabled=true;try{const catalog=await api.locate?.(terAlgorithmRef);const ready=(catalog?.candidates||[]).filter(row=>row.ready&&row.recoverable);if(!ready.length){const found=(catalog?.candidates||[]).length;setStatus(found?`已定位到 ${found} 个包含该 TER 算法的包，但缺少当前合同要求的插件依赖。`:`未在当前已安装插件包中找到 ${terAlgorithmRef.id}@${terAlgorithmRef.version}。`);return;}const restored=await api.recover(terAlgorithmRef,ready[0]);setStatus(`已恢复 TER 算法 ${restored.id}@${restored.version}。`);syncTerAlgorithmControl();render();}catch(err){setStatus(`恢复 TER 算法失败：${err.message}`);}finally{recover.disabled=false;}}));}}
        if(select.dataset.terAlgorithmBound!=='1'){select.dataset.terAlgorithmBound='1';dom.on(select,'change',()=>{admit();const next=normalizeAlgorithmRef(select.value);const row=resolveTerAlgorithm(next);if(!row)return;const changed=terAlgorithmRef.id!==row.id||terAlgorithmRef.version!==row.version;terAlgorithmRef={category:'ter-analysis',id:row.id,version:row.version};if(changed){result=null;invalidateComputeCaches();reactive?.touch?.('ter.result',{reason:'algorithm-change'});render();schedule();setStatus(`TER 算法已切换为 ${row.id}@${row.version}，请重新计算。`);}});}
      }
      function syncInputs(){
        setInput('terVmin',settings.vmin);setInput('terVmax',settings.vmax);
        setInput('terVstep',settings.vstep);setInput('terTolerance',settings.tolerance);
        if($('#terCurrentFloor'))$('#terCurrentFloor').value=String(settings.currentFloor??1e-15);
        if($('#terOnlyFullyVisible'))$('#terOnlyFullyVisible').checked=!!settings.onlyFullyVisible;
        syncTerAlgorithmControl();
      }
      function readInputs(){
        const read=readNum;
        const visibleControl=$('#terOnlyFullyVisible');
        settings={
          vmin:read('terVmin',settings.vmin),vmax:read('terVmax',settings.vmax),vstep:read('terVstep',settings.vstep),
          tolerance:read('terTolerance',settings.tolerance),currentFloor:read('terCurrentFloor',settings.currentFloor)??1e-15,
          onlyFullyVisible:visibleControl?!!visibleControl.checked:!!settings.onlyFullyVisible
        };
        schedule();
        return settings;
      }

      function syncDisplay(){
        if($('#terColorScale'))$('#terColorScale').value=display.colorscale||'Viridis';
        setInput('terColorMin',display.zmin);setInput('terColorMax',display.zmax);
        setInput('terColorTick',display.colorDtick);setInput('terXTick',display.xDtick);setInput('terYTick',display.yDtick);
      }
      function readDisplay(){
        display={
          colorscale:$('#terColorScale')?.value||'Viridis',
          zmin:readNum('terColorMin',display.zmin),
          zmax:readNum('terColorMax',display.zmax),
          colorDtick:readNum('terColorTick',display.colorDtick),
          xDtick:readNum('terXTick',display.xDtick),
          yDtick:readNum('terYTick',display.yDtick)
        };
        for(const key of ['colorDtick','xDtick','yDtick'])if(!(display[key]>0))display[key]=null;
        if(finite(display.zmin)&&finite(display.zmax)&&display.zmax<=display.zmin){
          [display.zmin,display.zmax]=[display.zmax,display.zmin];
        }
        schedule();
      }

      function autoParameters(){
        try{
          const d=A.detectTerVoltageParameters(datasets());
          settings.vmin=d.vmin;settings.vmax=d.vmax;settings.vstep=d.vstep;
          settings.tolerance=d.vstep/20;settings.currentFloor=settings.currentFloor||1e-15;
          syncInputs();schedule();
          setStatus(`TER 参数已自动检测：Vds ${fmtNum(d.vmin)} ~ ${fmtNum(d.vmax)} V，step=${fmtNum(d.vstep)} V。`);
          return true;
        }catch(err){setStatus(`TER 参数检测失败：${err.message}`);return false;}
      }

      async function calculate(){
        readInputs();invalidateComputeCaches({inputs:false});
        try{
          if(pipeline?.run){
            const executed=await pipeline.run('ter-matrix',sourceArtifacts(),{parameters:{settings:{...settings},algorithmRef:{...terAlgorithmRef}},publish:true,revision:`${inputCacheKey()}|ter:${terAlgorithmRef.id}@${terAlgorithmRef.version}`});
            result=executed?.value||null;
          }else result=await runTerAlgorithm(datasets(),terAlgorithmRef,settings);
          if(!result)throw new Error('TER pipeline did not return a result.');
          settings={...settings,vmin:result.used.vmin,vmax:result.used.vmax,vstep:result.used.vstep,tolerance:result.used.tolerance,currentFloor:result.used.currentFloor};
          syncInputs();renderResult();publishDerivedArtifacts();reactive?.touch?.('ter.result',{reason:'calculate'});schedule();setStatus(`TER 热图计算完成：${result.vgs.length} 个 Vg × ${result.targets.length} 个 Vd。`);return result;
        }catch(err){result=null;reactive?.touch?.('ter.result',{reason:'calculate-failed'});if($('#terSummary'))dom.html($('#terSummary'),`<span class="dkds-summary-chip dkds-chip danger">计算失败：${String(err.message||err)}</span>`);setStatus(`TER_max 计算失败：${err.message||err}`);return null;}
      }

      function renderResult(){
        if(!result)return;
        const r=result;
        if($('#terSummary'))dom.html($('#terSummary'),[
          `Vg 数：${r.vgs.length}`,`Vds 点：${r.targets.length}`,`缺失 TER：${r.missing}`,
          `Vds：${fmtNum(r.used.vmin)} ~ ${fmtNum(r.used.vmax)} V`,`step=${fmtNum(r.used.vstep)} V`,
          `tolerance=${fmtNum(r.used.tolerance)} V`,`current floor=${fmtNum(r.used.currentFloor)} A`,
          `算法：${r.algorithm?.algorithmId||terAlgorithmRef.id}@${r.algorithm?.algorithmVersion||terAlgorithmRef.version}`
        ].map(t=>`<span class="dkds-summary-chip dkds-chip quiet">${t}</span>`).join(''));
        const maxVg=r.terMaxByVg||[],maxVd=r.terMaxByVd||[];
        if($('#terMaxVgTable'))dom.html($('#terMaxVgTable'),`
          <thead><tr><th>Vg (V)</th><th>TER_Max–Vg (%)</th><th>Vd@max (V)</th><th>I_up (A)</th><th>I_down (A)</th><th>R_up (Ω)</th><th>R_down (Ω)</th></tr></thead>
          <tbody>${maxVg.map(d=>`<tr><td>${d.vg}</td><td>${Number(d.terMax).toPrecision(7)}</td><td>${d.vdsAtMax}</td><td>${Number(d.iUp).toExponential(6)}</td><td>${Number(d.iDown).toExponential(6)}</td><td>${Number(d.rUp).toExponential(6)}</td><td>${Number(d.rDown).toExponential(6)}</td></tr>`).join('')}</tbody>`);
        if($('#terMaxVdTable'))dom.html($('#terMaxVdTable'),`
          <thead><tr><th>Vd (V)</th><th>TER_Max–Vd (%)</th><th>Vg@max (V)</th><th>I_up (A)</th><th>I_down (A)</th><th>R_up (Ω)</th><th>R_down (Ω)</th></tr></thead>
          <tbody>${maxVd.map(d=>`<tr><td>${d.vds}</td><td>${Number(d.terMax).toPrecision(7)}</td><td>${d.vgAtMax}</td><td>${Number(d.iUp).toExponential(6)}</td><td>${Number(d.iDown).toExponential(6)}</td><td>${Number(d.rUp).toExponential(6)}</td><td>${Number(d.rDown).toExponential(6)}</td></tr>`).join('')}</tbody>`);
      }

      function render(){if(hotLease)return;
        syncInputs();syncDisplay();
        if(result)renderResult();
        else{
          if($('#terSummary'))dom.html($('#terSummary'),'<span class="dkds-summary-chip dkds-chip quiet">尚未计算 TER_max</span>');
          if($('#terMaxVgTable'))dom.html($('#terMaxVgTable'),'');
          if($('#terMaxVdTable'))dom.html($('#terMaxVdTable'),'');
        }
      }

      function longCsv(){
        if(!result)return '';
        const rows=['Vg_V,Vds_V,I_up_A,I_down_A,R_up_ohm,R_down_ohm,TER_percent,source_file'];
        for(const d of result.records)rows.push([d.vg,d.vds,d.iUp,d.iDown,d.rUp,d.rDown,d.ter,csvCell(d.sourceFile)].join(','));
        return rows.join('\n');
      }
      function matrixCsv(){
        if(!result)return '';
        const rows=[['Vg_V',...result.targets].join(',')];
        result.vgs.forEach((vg,i)=>rows.push([vg,...result.matrix[i].map(v=>Number.isFinite(v)?v:'')].join(',')));
        return rows.join('\n');
      }
      function maxVgCsv(){
        if(!result)return '';
        const rows=['Vg_V,TER_Max_Vg_percent,Vd_at_max_V,I_up_A,I_down_A,R_up_ohm,R_down_ohm,source_file'];
        for(const d of (result.terMaxByVg||[]))rows.push([d.vg,d.terMax,d.vdsAtMax,d.iUp,d.iDown,d.rUp,d.rDown,csvCell(d.sourceFile)].join(','));
        return rows.join('\n');
      }
      function maxVdCsv(){
        if(!result)return '';
        const rows=['Vd_V,TER_Max_Vd_percent,Vg_at_max_V,I_up_A,I_down_A,R_up_ohm,R_down_ohm,source_file'];
        for(const d of (result.terMaxByVd||[]))rows.push([d.vds,d.terMax,d.vgAtMax,d.iUp,d.iDown,d.rUp,d.rDown,csvCell(d.sourceFile)].join(','));
        return rows.join('\n');
      }
      async function saveCsv(name,content){if(!content)return false;return io.saveCsv(content,name);}

      if(pipeline?.register){
        pipeline.register('ter-matrix',{
          title:'TER matrix',kind:'analysis',inputTypes:['science.transport.iv','data.table'],outputTypes:['science.ter.matrix'],allowEmptyInput:true,cacheLimit:4,
          execution:'async',
          run:operation(async(input,{parameters})=>{
            const canonical=D?.transportDatasetsFromArtifacts?.(Array.isArray(input)?input:[],{consumer:'builtin.ter-analysis'})||[];
            const source=canonical.length?canonical:datasets();
            const algorithmRef=normalizeAlgorithmRef(parameters?.algorithmRef||terAlgorithmRef);
            const computed=await runTerAlgorithm(source,algorithmRef,parameters?.settings||settings);
            const matrix=D.createMatrix({id:'ter.matrix:main',name:'TER(Vd,Vg)',x:computed.targets,y:computed.vgs,z:computed.matrix,xName:'Vd',yName:'Vg',valueName:'TER',xUnit:'V',yUnit:'V',valueUnit:'%',parameters:{...(computed.used||{}),algorithmRef},metadata:{algorithm:computed.algorithm||null}});
            return {artifacts:[matrix],value:computed};
          }),
          selection:({artifacts,value})=>artifacts[0]?[{type:'ter.matrix-result',id:artifacts[0].id,ref:{artifactId:artifacts[0].id},meta:{rows:value?.vgs?.length||0,cols:value?.targets?.length||0}}]:[],
          project:({value})=>({kind:'heatmap',traces:[{x:value?.targets||[],y:value?.vgs||[],z:value?.matrix||[],type:'heatmap',hovertemplate:'Vg=%{y}<br>Vds=%{x}<br>TER=%{z:.4g}%<extra></extra>'}],axes:{x:{name:'Vd',unit:'V'},y:{name:'Vg',unit:'V'},z:{name:'TER',unit:'%'}}})
        });

      }

      const service={
        serialize:()=>({schema:3,settings:cloneSerializable(settings),display:cloneSerializable(display),transform:cloneSerializable(transform),algorithmRef:cloneSerializable(terAlgorithmRef),result:result?cloneSerializable(result):null}),
        restore(data){if(hotLease)return false;
          const source=data&&typeof data==='object'?data:null;
          if(!source)return;
          settings={vmin:null,vmax:null,vstep:null,tolerance:null,currentFloor:1e-15,onlyFullyVisible:false,...(source.settings||{})};
          display={colorscale:'Viridis',zmin:null,zmax:null,colorDtick:null,xDtick:null,yDtick:null,...(source.display||{})};
          transform={type:'didv',direction:1,...(source.transform||{})};
          terAlgorithmRef=normalizeAlgorithmRef(source.algorithmRef||DEFAULT_TER_ALGORITHM);
          transform.type=normalizeTransformType(transform.type);
          transform.direction=Number(transform.direction)<0?-1:1;
          result=source.result?cloneSerializable(source.result):null;invalidateComputeCaches();reactive?.touch?.('ter.result',{reason:'restore'});
          if($('#terSummary'))render();
        },
        reset(){
          if(hotLease)return false;          settings={vmin:null,vmax:null,vstep:null,tolerance:null,currentFloor:1e-15,onlyFullyVisible:false};
          display={colorscale:'Viridis',zmin:null,zmax:null,colorDtick:null,xDtick:null,yDtick:null};
          transform={type:'didv',direction:1};
          terAlgorithmRef={...DEFAULT_TER_ALGORITHM};
          result=null;invalidateComputeCaches();reactive?.touch?.('ter.result',{reason:'reset'});
          if($('#terSummary'))render();
          schedule();
        },
        render,getState:()=>({settings,display,transform,algorithmRef:cloneSerializable(terAlgorithmRef),result}),autoParameters,calculate,listTerAlgorithms,getTerAlgorithmRef:()=>cloneSerializable(terAlgorithmRef),
        getTransformSettings:()=>cloneSerializable(transform),getTransformDefinition:()=>cloneSerializable(transformDefinition()),listTransforms:()=>transforms?.list?.({supportsScalarField:true})||[],setTransformSettings,getTransformMatrix:transformMatrix,sourceScanReference,transformCsv,
        applyDisplay(){readDisplay();if(result)renderResult();reactive?.touch?.('ter.view.request',{reason:'display'});setStatus('TER 热图显示范围/刻度已应用。');},
        resetDisplay(){
          display={colorscale:'Viridis',zmin:null,zmax:null,colorDtick:null,xDtick:null,yDtick:null};
          syncDisplay();if(result)renderResult();reactive?.touch?.('ter.view.request',{reason:'display-reset'});schedule();setStatus('TER 热图色阶和坐标刻度已恢复自动。');
        },
        setOnlyFullyVisible(value){settings.onlyFullyVisible=!!value;invalidateComputeCaches();autoParameters();},
        exportLong:()=>saveCsv('TER_long.csv',longCsv()),
        copyLong:()=>copyTextToClipboard(longCsv(),'TER_long CSV'),
        exportMatrix:()=>saveCsv('TER_matrix.csv',matrixCsv()),
        copyMatrix:()=>copyTextToClipboard(matrixCsv(),'TER_matrix CSV'),
        exportHeatmapSvg:()=>result&&saveChartImage('terHeatmapPlot','TER_heatmap','svg'),
        exportHeatmapPng:()=>result&&saveChartImage('terHeatmapPlot','TER_heatmap','png'),
        exportMaxVg:()=>saveCsv('TER_Max-Vg.csv',maxVgCsv()),
        copyMaxVg:()=>copyTextToClipboard(maxVgCsv(),'TER_Max–Vg CSV'),
        exportMaxVgSvg:()=>result&&saveChartImage('terMaxVgPlot','TER_Max-Vg','svg'),
        exportMaxVgPng:()=>result&&saveChartImage('terMaxVgPlot','TER_Max-Vg','png'),
        exportMaxVd:()=>saveCsv('TER_Max-Vd.csv',maxVdCsv()),
        copyMaxVd:()=>copyTextToClipboard(maxVdCsv(),'TER_Max–Vd CSV'),
        exportMaxVdSvg:()=>result&&saveChartImage('terMaxVdPlot','TER_Max-Vd','svg'),
        exportMaxVdPng:()=>result&&saveChartImage('terMaxVdPlot','TER_Max-Vd','png')
      };

      for(const key of ['autoParameters','calculate','setTransformSettings','applyDisplay','resetDisplay','setOnlyFullyVisible','exportLong','copyLong','exportMatrix','copyMatrix','exportHeatmapSvg','exportHeatmapPng','exportMaxVg','copyMaxVg','exportMaxVgSvg','exportMaxVgPng','exportMaxVd','copyMaxVd','exportMaxVdSvg','exportMaxVdPng'])service[key]=operation(service[key]);
      const originalMatrix=service.getTransformMatrix;service.getTransformMatrix=opts=>{if(opts?.publish)admit();return originalMatrix(opts);};
      service.hotUpdateAllowed=()=>!blocked();
      return {
        prepareMainHotUpdate,serviceName:'builtin.ter-analysis.runtime',service,render,
        setProject(next){if(hotLease)return false;applyProject(next);if($('#terSummary'))render();},
        syncProject(target){
          target.plugins=target.plugins&&typeof target.plugins==='object'?target.plugins:{};
          const plugin=target.plugins['builtin.ter-analysis']&&typeof target.plugins['builtin.ter-analysis']==='object'?target.plugins['builtin.ter-analysis']:{};
          plugin.workspace=service.serialize();
          target.plugins['builtin.ter-analysis']=plugin;
        },
        getState:()=>({settings,display,transform,algorithmRef:cloneSerializable(terAlgorithmRef),result})
      };
    }
  });
})();
