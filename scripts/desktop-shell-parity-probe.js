(async (stage)=>{
  'use strict';
  const selectors={
    caption:'.topbar',brand:'.topbar .brand',projectTabs:'#projectTabs',save:'#saveProjectBtn',
    minimize:'#windowMinimizeBtn',maximize:'#windowMaximizeBtn',close:'#windowCloseBtn',
    workspace:'#primaryActivityBar',dataCenter:'#dataCenterSystemBtn',status:'#statusBar',
    manage:'#manageMenuBtn',manageMenu:'#manageMenu',pluginManager:'#pluginManagerBtn',
    dataBody:'.data-center-body',artifacts:'#dcArtifactList',sample:'.dc-artifact-item[data-artifact-id="parity-iv"]',
    selected:'#dcActiveName',table:'#dcTablePreview',formula:'#dcFormulaTab',workflow:'#dcWorkflowTab',
    workflowBody:'#dcWorkflowPane',provenance:'#dcProvenanceTab',
    analysis:'#resonanceDedicatedPage .resonance-parity-host',analysisPanel:'#resonanceDedicatedPage .respar-inspector-section'
  };
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const el=name=>document.querySelector(selectors[name]);
  function read(node){
    if(!node)return {visible:false};
    const {x,y,width,height}=node.getBoundingClientRect(),css=getComputedStyle(node);
    if(width===0||height===0||css.visibility==='hidden'||node.closest('[hidden],.hidden'))return {visible:false};
    return {visible:true,box:[x,y,width,height].map(n=>Math.round(n*10)/10),
      label:(node.getAttribute('aria-label')||node.innerText||'').replace(/\s+/g,' ').trim().slice(0,320),
      color:css.color,background:css.backgroundColor,disabled:!!node.disabled};
  }
  async function until(test,label){
    for(let i=0;i<160;i++){if(test())return;await pause(50);}
    throw Error('Desktop visual fixture timed out: '+label);
  }
  await until(()=>document.querySelector('#projectTabs .project-tab.selected')&&read(el('close')).visible,'project and custom controls');
  // Startup intentionally paints before deferred bundled workspaces finish.
  // Measure both hosts after the same activation milestone, not at first paint.
  await until(()=>window.DKDSPlugins?.startupState?.().deferredPending===false,'deferred startup completion');
  const pluginState=window.DKDSPlugins.startupState();
  if(!pluginState.active.includes('builtin.connectivity-center'))
    throw Error('Connectivity failed to activate: '+JSON.stringify(pluginState.errors));
  await until(()=>innerWidth===1200&&innerHeight===760,'1200x760 comparison viewport');
  if(stage==='manage'){
    el('manage').click();
    await until(()=>read(el('manageMenu')).visible,'software management menu');
    if(!/TCP\/IP/.test(el('manageMenu').innerText)||!el('manageMenu').innerText.includes('AI Agent / MCP'))
      throw Error('Connectivity commands missing from the management menu.');
  }else if(stage==='data-center'||stage==='workbench'){
    if(read(el('manageMenu')).visible)el('manage').click();
    const call=(id,args={})=>window.DKDSKernel.call(id,args,{source:'view'});
    const id='parity-iv',name='Synthetic IV';
    if(stage==='data-center'){
      const values=[[-2,-1,0,1,2],[-4,-2,0,2,4]];
      await call('data.artifacts.upsert',{artifact:window.DKDSData.createTable({
        id,name,semanticType:'science.transport.iv',metadata:{synthetic:true},
        columns:[{id:'vd',name:'Vd',unit:'V',role:'x',values:values[0]},
          {id:'id',name:'Id',unit:'A',role:'y',values:values[1]}]
      })});
      await call('ui.activity.activate',{id:'data-center'});
      await until(()=>read(el('dataBody')).visible&&read(el('sample')).visible,'embedded Data Center synthetic row');
      el('sample').click();
      await until(()=>el('selected')?.textContent===name&&
        el('table')?.querySelectorAll('tbody tr').length===5,'data-center table preview');
      const cells=Array.from(el('table').querySelectorAll('tbody tr')).map(row=>row.innerText.trim().split(/\s+/));
      if(JSON.stringify(cells)!==JSON.stringify(values[0].map((value,i)=>[i+1,value,values[1][i]].map(String))))
        throw Error('Synthetic Data Center displayed different values: '+JSON.stringify(cells));
      el('workflow').click();
      await until(()=>read(el('workflowBody')).visible,'workflow tab');
    }else{
      await call('ui.activity.activate',{id:'resonance'});
      await until(()=>read(el('analysis')).visible&&!read(el('dataBody')).visible,'embedded resonance workbench');
      const stored=await call('data.artifacts.get',{id});
      if(stored?.rowCount!==5||stored?.columns?.[1]?.values?.[4]!==4)
        throw Error('Changing workbench mutated the synthetic project artifact.');
    }
  }else if(stage!=='shell')throw Error('Unknown desktop visual fixture stage.');
  await document.fonts.ready;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  return {stage,viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,lang:document.documentElement.lang,
    darkSystem:matchMedia('(prefers-color-scheme: dark)').matches,
    controls:Object.fromEntries(Object.entries(selectors).map(([name,sel])=>[name,read(document.querySelector(sel))]))};
})
