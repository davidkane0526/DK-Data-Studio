(() => {
  let host=null,refreshManager=async()=>true,state=null,adapter=null,generation=0;
  const $=s=>document.querySelector(s);
  const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  const location=row=>row?.cellIndex!==undefined?`Cell ${Number(row.cellIndex)+1} · 行 ${row.line||'?'}`:`行 ${row?.line||'?'}`;
  const selected=()=>{
    const workflow=state?.report?.sourceModel?.workflow||{};
    const blueprint=workflow.blueprint||null,composition=workflow.composition||null;
    if(blueprint&&state?.functionId===blueprint.candidateId)return {id:blueprint.candidateId,name:'Table Transform Workflow',workflowCandidate:true,multiAction:false,parameters:[],returnAnnotation:'',blueprint};
    if(composition&&state?.functionId===composition.candidateId)return {id:composition.candidateId,name:'Multi-action Workflow',workflowCandidate:true,multiAction:true,parameters:[],returnAnnotation:'',blueprint:composition};
    return state?.report?.sourceModel?.functions?.find(row=>row.id===state.functionId)||null;
  };

  const methods=['pluginAuthoringSelectSource','pluginAuthoringBuild','pluginAuthoringExport','pluginAuthoringInstall'];
  const complete=api=>methods.every(key=>typeof api?.[key]==='function');
  async function chooseHost(){
    const native=window.DKDSTauriPluginAuthoringHost;
    // If a native host is present, it owns availability. Never expose partial
    // or unverified operations or silently fall back to another runtime.
    if(native){
      if(!complete(native)||typeof native.preflight!=='function')return null;
      try{
        const readiness=await native.preflight();
        if(readiness?.available!==true||readiness?.resourceVerified!==true)return null;
        const verified={...native,automaticTableWorkflow:readiness.automaticTableWorkflow===true};
        if(readiness.explicitTableRoots!==true)delete verified.pluginAuthoringSelectRoots;
        return Object.freeze(verified);
      }catch{return null;}
    }
    return complete(window.electronAPI)?window.electronAPI:null;
  }
  async function bind(){
    const ticket=++generation;
    adapter=null;
    const button=$('#pluginManagerAuthorPythonBtn');
    const status=$('#pluginManagerAuthoringStatus');
    if(button){button.hidden=true;button.onclick=null;}
    if(status)status.hidden=true;
    const api=await chooseHost();
    if(ticket!==generation)return;
    adapter=api;
    if(button&&api){button.hidden=false;button.onclick=event=>void open(event);}
    if(status&&window.DKDSTauriPluginAuthoringHost&&!api)status.hidden=false;
    if(!api)close();
  }

  function render(){
    const panel=$('#pluginManagerAuthoringPanel');if(!panel)return;
    if(!state){panel.classList.add('hidden');panel.innerHTML='';return;}
    panel.classList.remove('hidden');
    if(state.error){panel.innerHTML=`<div class="plugin-manager-authoring-head"><strong>Python / Jupyter 插件生成器</strong><button data-authoring-close type="button">关闭</button></div><div>${esc(state.error)}</div>`;panel.querySelector('[data-authoring-close]').onclick=close;return;}
    const funcs=state.report?.sourceModel?.functions||[],fn=selected();
    const diagnostics=fn?.workflowCandidate?(fn.blueprint?.diagnostics||[]):(state.report?.diagnostics||[]).filter(row=>!row.functionId||row.functionId===fn?.id);
    const preview=fn?.blueprint?.preview||{};
    const workflow=state.report?.sourceModel?.workflow||{};
    const tablePlan=workflow.tableTransformPlan||{};
    const tableExecution=tablePlan.execution||{};
    const workflowSlice=tablePlan.workflowSlice||{};
    const sliceGraph=workflowSlice.dependencyGraph||{};

    const candidate=fn?.multiAction?(workflow.compositionCandidate||{}):(workflow.candidate||{});
    const hostCaps=(workflow.hostCapabilities||[]).join('、')||'无';
    const transforms=(workflow.transformFamilies||[]).join('、')||'无';
    const workflowDiagnostics=(workflow.diagnostics||[]);
    const sliceDiagnostics=(workflowSlice.diagnostics||[]).slice(0,12);
    const workflowIssues=sliceDiagnostics.length?`<div class="plugin-manager-authoring-workflow-issues">${sliceDiagnostics.map(item=>`<span><strong>${esc(item.code||'BLOCKER')}</strong> Cell ${esc(String(Number(item.cellIndex||0)+1))} · 行 ${esc(String(item.line||'?'))} · ${esc(item.call||item.message||'')}</span>`).join('')}</div>`:'';
    const rootCandidates=[...(workflowSlice.rootCandidates||[]),...(workflowSlice.stageBoundaryCandidates||[])];
    const selectedRootSet=new Set(workflowSlice.selectedRootIds||[]);
    const rootLabels=rootCandidates.filter(row=>selectedRootSet.has(row.id)).map(row=>`${row.symbol||'?'} (${row.valueKind||'value'})`).join('、')||'无';
    const prunedCellSet=new Set((workflowSlice.prunedCells||[]).map(Number));
    const prunedDiagnostics=workflowDiagnostics.filter(row=>prunedCellSet.has(Number(row.cellIndex))).length;
    const sliceSummary=workflowSlice.schema?`<div class="plugin-manager-authoring-ir"><strong>Dependency Slice</strong><span>模式：${workflowSlice.selectionMode==='explicit'?'显式 Root':'自动全部'}</span><span>Root：${esc(rootLabels)}</span><span>保留 Cell：${esc(String((workflowSlice.includedCells||[]).length))} · 裁剪 Cell：${esc(String((workflowSlice.prunedCells||[]).length))}</span><span>${sliceGraph.buildable?'选中依赖图已闭合':'选中依赖图有 blocker'}${prunedDiagnostics?` · ${esc(String(prunedDiagnostics))} 条完整 Notebook 诊断位于已裁剪 Cell`:''}</span></div>`:'';

    const workflowSummary=`<div class="plugin-manager-authoring-workflow"><strong>Source Workflow</strong><span>${esc(String(workflow.codeCellCount||0))} 个 code cell · ${esc(String(workflow.crossCellDependencyCount||0))} 条跨 Cell 依赖</span><span>Host 映射：${esc(hostCaps)}</span><span>待 lowering：${esc(transforms)}</span><span>状态：${esc(candidate.status||'—')}</span></div><div class="plugin-manager-authoring-ir"><strong>Table Transform IR</strong><span>${esc(String(tablePlan.lowerableStatementCount||0))} / ${esc(String(tablePlan.statementCount||0))} 条选中语句已结构化</span><span>覆盖率：${esc(String(Math.round(Number(tablePlan.coverage||0)*100)))}%</span><span>${tablePlan.buildable?'IR 已闭合':'仍有未 lowering 语句'}</span><span>${tableExecution.executable?'Core Task 可执行':'Core Task 尚有 blocker'}</span></div>${sliceSummary}${workflowIssues}`;
    const functionOptions=funcs.map(row=>`<option value="${esc(row.id)}" ${row.id===state.functionId?'selected':''}>${esc(row.name)} · ${esc(location(row))} · ${row.blueprint?.buildable?'可构建':'不可自动构建'}</option>`).join('');
    const workflowBlueprint=workflow.blueprint||null;
    const workflowOption=workflowBlueprint?`<option value="${esc(workflowBlueprint.candidateId)}" ${workflowBlueprint.candidateId===state.functionId?'selected':''}>Table Transform Workflow · 跨 Cell · ${workflowBlueprint.buildable?'可构建':'不可自动构建'}</option>`:'';
    const compositionBlueprint=workflow.composition||null;
    const compositionOption=compositionBlueprint?`<option value="${esc(compositionBlueprint.candidateId)}" ${compositionBlueprint.candidateId===state.functionId?'selected':''}>Multi-action Workflow · ${esc(String(compositionBlueprint.preview?.stageCount||0))} Actions · ${compositionBlueprint.buildable?'可构建':'不可自动构建'}</option>`:'';
    const options=functionOptions+workflowOption+compositionOption;
    const args=(fn?.parameters||[]).map(row=>`${row.name}${row.annotation?`: ${row.annotation}`:''}${row.defaultSource!==undefined?` = ${row.defaultSource}`:''}`).join(', ');
    const issues=diagnostics.length?diagnostics.map(row=>`<div class="plugin-manager-authoring-diagnostic"><strong>${esc(row.code||'DIAGNOSTIC')}</strong><span>${esc(location(row))} · ${esc(row.message||'')}</span></div>`).join(''):'<div>该函数通过当前 Portable 子集与 Blueprint 自动映射检查。</div>';
    const outputs=(preview.outputs||[]).map(row=>`${row.kind}:${row.label}`).join('、')||'无自动投影视图';
    const stagePreview=(preview.stages||[]).length?`<span>Actions：${esc((preview.stages||[]).map(row=>`${row.rootSymbol||row.rootId} → ${row.actionId}`).join('、'))}</span>`:'';
    const artifactEdges=(preview.stageDependencies||[]).filter(row=>row.mode==='artifact');
    const dependencyPreview=artifactEdges.length?`<span>Artifact 链：${esc(artifactEdges.map(row=>`${row.symbol||row.fromRootId} → ${(preview.stages||[]).find(stage=>stage.id===row.toStageId)?.rootSymbol||row.toRootId}`).join('、'))}</span>`:'';
    const rootPicker=fn?.workflowCandidate&&typeof adapter?.pluginAuthoringSelectRoots==='function'&&rootCandidates.length?`<div class="plugin-manager-authoring-roots"><strong>Workflow Root</strong><div class="plugin-manager-authoring-root-options">${rootCandidates.map(row=>`<label><input data-authoring-root type="checkbox" value="${esc(row.id)}" ${selectedRootSet.has(row.id)?'checked':''} ${state.rootPending?'disabled':''}><span>${esc(row.symbol||row.id)} · ${esc(row.valueKind||'value')} · ${row.boundaryOnly?'Stage Boundary · ':''}${esc((row.reasons||[]).join(' + ')||'result')}</span></label>`).join('')}</div><div class="plugin-manager-authoring-root-actions"><button data-authoring-roots-apply type="button" ${state.rootPending?'disabled':''}>应用 Root</button><button data-authoring-roots-auto type="button" ${state.rootPending||workflowSlice.selectionMode==='all-observable'?'disabled':''}>恢复自动全部</button><span>${esc(String(selectedRootSet.size))} / ${esc(String(rootCandidates.length))} 个 Root</span></div></div>`:'';
    panel.innerHTML=`<div class="plugin-manager-authoring-head"><div><strong>Python / Jupyter 插件生成器</strong><span>${esc(state.name)} · Python ${esc(state.python?.version||'?')} · 静态解析，不执行源码</span></div><button data-authoring-close type="button">关闭</button></div>
      ${workflowSummary}\n      <div class="plugin-manager-authoring-grid"><section><label>候选函数<select data-authoring-function ${state.rootPending?'disabled':''}>${options||'<option>未发现顶层函数</option>'}</select></label><div class="plugin-manager-authoring-signature"><strong>${fn?.workflowCandidate?'候选':'签名'}</strong><code>${esc(fn?.workflowCandidate?(fn.name||'Workflow'):fn?`${fn.name}(${args})${fn.returnAnnotation?` -> ${fn.returnAnnotation}`:''}`:'—')}</code></div>${rootPicker}<div class="plugin-manager-authoring-diagnostics">${issues}</div></section>
      <section><strong>Declarative Blueprint 预览</strong><div class="plugin-manager-authoring-preview"><span>参数：${esc((preview.parameters||[]).map(row=>row.label).join('、')||'无')}</span><span>数据输入：${esc((preview.artifactInputs||preview.sourceInputs||[]).join('、')||'无')}</span><span>输出：${esc((preview.resultSymbols||[]).join('、')||outputs)}</span>${stagePreview}${dependencyPreview}<span>Unit-first：${preview.unitFirst?'是':'—'} · 私有 CSS：${preview.privateCss?'是':'否'}</span></div><details><summary>查看 Blueprint JSON</summary><pre>${esc(JSON.stringify(fn?.blueprint?.spec||{},null,2))}</pre></details></section></div>
      <div class="plugin-manager-authoring-actions"><button data-authoring-build class="primary" type="button" ${fn?.blueprint?.buildable&&!state.rootPending?'':'disabled'}>Build + Validate</button><button data-authoring-export data-dkds-native-save="export" type="button" ${state.build?'':'disabled'}>导出 .dkplugin</button><button data-authoring-install type="button" ${state.build?'':'disabled'}>直接安装</button><span>${state.build?`已验证 ${esc(state.build.manifest?.id||'')}@${esc(state.build.manifest?.version||'')}`:'尚未构建'}</span></div>`;
    const select=panel.querySelector('[data-authoring-function]');if(select)select.onchange=()=>{if(state.rootPending)return;state.functionId=select.value;state.build=null;render();};
    panel.querySelector('[data-authoring-close]').onclick=close;
    const applyRoots=panel.querySelector('[data-authoring-roots-apply]');if(applyRoots)applyRoots.onclick=()=>void applyRootSelection();
    const autoRoots=panel.querySelector('[data-authoring-roots-auto]');if(autoRoots)autoRoots.onclick=()=>void applyRootSelection(null);
    const build=panel.querySelector('[data-authoring-build]');if(build)build.onclick=()=>void buildSelected();
    const exp=panel.querySelector('[data-authoring-export]');if(exp)exp.onclick=()=>void exportPackage();
    const install=panel.querySelector('[data-authoring-install]');if(install)install.onclick=()=>void installPackage();
  }
  function close(){state=null;render();}
  async function open(event){
    const api=adapter,ticket=generation;if(!api)return;
    host?.setStatus?.('正在静态分析 Python / Jupyter 源码…');
    let result;
    try{result=await (api.nativeInstallConsent?api.pluginAuthoringSelectSource(event):api.pluginAuthoringSelectSource());}catch{result={error:{message:'源码分析失败。'}};}
    if(ticket!==generation||result?.canceled)return;
    if(!result?.ok){state={error:result?.error?.message||'源码分析失败。'};render();host?.setStatus?.(state.error);return;}
    const originalWorkflow=result.report?.sourceModel?.workflow;
    const workflow=api.automaticTableWorkflow===true&&originalWorkflow?.blueprint?.candidateId==='workflow:table-transform'&&
      originalWorkflow.blueprint.buildable===true?{...originalWorkflow,composition:null,compositionCandidate:null}:null;
    const report=typeof api.pluginAuthoringSelectRoots==='function'?result.report:
      {...result.report,sourceModel:{...result.report?.sourceModel,workflow}};
    const funcs=report?.sourceModel?.functions||[],workflowBlueprint=report?.sourceModel?.workflow?.blueprint||null;
    const preferred=funcs.find(row=>row.blueprint?.buildable)||((workflowBlueprint?.buildable)?{id:workflowBlueprint.candidateId}:null)||funcs[0]||(workflowBlueprint?{id:workflowBlueprint.candidateId}:null);
    state={token:result.token,name:result.name,python:result.python,report,functionId:preferred?.id||'',build:null};render();
    host?.setStatus?.(`已分析 ${result.name}：${funcs.length} 个函数，${result.report?.buildableFunctionCount||0} 个函数可构建${workflowBlueprint?.buildable?'，Workflow 可构建':''}。`);
  }
  async function applyRootSelection(forced){
    if(!state?.token||state.rootPending||!['workflow:table-transform','workflow:multi-action'].includes(state.functionId)||typeof adapter?.pluginAuthoringSelectRoots!=='function')return;
    const current=state,currentAdapter=adapter;
    const rootIds=forced===null?null:Array.from(document.querySelectorAll('[data-authoring-root]:checked')).map(node=>node.value);
    if(rootIds!==null&&!rootIds.length){host?.setStatus?.('请至少选择一个 Workflow Root。');return;}
    // Native selection revokes any previous built artifact before analysis.
    // Keep the old report visible but disable competing actions while pending.
    current.rootPending=true;current.build=null;render();
    host?.setStatus?.(rootIds===null?'正在恢复全部可观察 Root…':'正在重新计算选中 Root 的依赖切片…');
    const requestToken=current.token;
    let result;
    try{result=await currentAdapter.pluginAuthoringSelectRoots({token:requestToken,rootIds});}
    catch(error){result={error:{message:String(error?.message||error||'Root 选择失败。')}};}
    if(state!==current||adapter!==currentAdapter||current.token!==requestToken)return;
    current.rootPending=false;
    if(!result?.ok){render();host?.setStatus?.(`Root 选择失败：${result?.error?.message||'未知错误'}`);return;}
    // Tauri rotates the native lease token after accepted root selection.
    // Electron keeps its existing token; the shared UI supports both.
    if(typeof result.token==='string'&&result.token)current.token=result.token;
    current.report=result.report;current.build=null;
    const nextWorkflow=current.report?.sourceModel?.workflow;
    if(current.functionId==='workflow:multi-action'&&!nextWorkflow?.composition)current.functionId=nextWorkflow?.blueprint?.candidateId||'';
    render();
    const slice=current.report?.sourceModel?.workflow?.tableTransformPlan?.workflowSlice||{};
    host?.setStatus?.(`Workflow Root 已更新：${(slice.selectedRootIds||[]).length} 个 Root，保留 ${(slice.includedCells||[]).length} 个 Cell。`);
  }
  async function buildSelected(){
    if(!adapter||!state?.token||!state.functionId||state.rootPending)return;host?.setStatus?.('正在生成、构建并执行生产插件合同验证…');
    const slice=state.report?.sourceModel?.workflow?.tableTransformPlan?.workflowSlice||{};
    const workflowCandidate=['workflow:table-transform','workflow:multi-action'].includes(state.functionId);
    const rootIds=workflowCandidate&&slice.selectionMode==='explicit'?slice.selectedRootIds:null;
    const current=state,currentAdapter=adapter,requestToken=state.token,requestFunction=state.functionId;
    let result;try{result=await currentAdapter.pluginAuthoringBuild({token:requestToken,functionId:requestFunction,rootIds});}catch{result={error:{message:'宿主未能完成构建。'}};}
    if(state!==current||adapter!==currentAdapter||current.token!==requestToken||current.functionId!==requestFunction||current.rootPending)return;
    if(!result?.ok){state.build=null;render();host?.setStatus?.(`构建失败：${result?.error?.message||'未知错误'}`);return;}
    state.build=result;render();host?.setStatus?.(`Build + Validate 通过：${result.manifest.id}@${result.manifest.version}`);
  }
  async function exportPackage(){
    if(!adapter||!state?.build||state.rootPending)return;try{const saved=await adapter.pluginAuthoringExport({token:state.token});if(saved)host?.setStatus?.(`已导出 ${saved.name}`);}catch(err){host?.setStatus?.(`导出失败：${err.message}`);}
  }
  async function installPackage(){
    if(!adapter||!state?.build||state.rootPending)return;const current=state,currentAdapter=adapter,manifest=state.build.manifest||{};
    const yes=currentAdapter.nativeInstallConsent===true||await window.DKDSUI?.dialogs?.confirm?.({title:'安装生成的插件',message:`安装 ${manifest.name||manifest.id} v${manifest.version||''}？该包已经通过生产 Plugin Manager 合同验证。`,cancelLabel:'取消',confirmLabel:'安装'});if(!yes||state!==current||adapter!==currentAdapter)return;
    const result=await currentAdapter.pluginAuthoringInstall({token:state.token});if(result?.canceled)return;if(!result?.ok){host?.setStatus?.(`安装失败：${result?.error?.message||'未知错误'}`);return;}
    await refreshManager({silent:true});window.DKDSPlugins?.activities?.refresh?.();host?.setStatus?.(result.requiresRestart?'插件已安装；重启后启用。':'插件已安装并载入。');
  }
  window.DKDSPluginAuthoringUI=Object.freeze({configure(options={}){host=options.host||host;refreshManager=options.refresh||refreshManager;const availability=bind();render();return availability;},open,render});
})();
