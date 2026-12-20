(async (stage)=>{
  'use strict';
  const selectors={
    caption:'.topbar',brand:'.topbar .brand',projectTabs:'#projectTabs',save:'#saveProjectBtn',
    minimize:'#windowMinimizeBtn',maximize:'#windowMaximizeBtn',close:'#windowCloseBtn',
    workspace:'#primaryActivityBar',dataCenter:'#dataCenterSystemBtn',status:'#statusBar',
    manage:'#manageMenuBtn',manageMenu:'#manageMenu',pluginManager:'#pluginManagerBtn'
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
  }else if(stage!=='shell')throw Error('Unknown desktop visual fixture stage.');
  await document.fonts.ready;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  return {stage,viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,lang:document.documentElement.lang,
    darkSystem:matchMedia('(prefers-color-scheme: dark)').matches,
    controls:Object.fromEntries(Object.entries(selectors).map(([name,sel])=>[name,read(document.querySelector(sel))]))};
})
