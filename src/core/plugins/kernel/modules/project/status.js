'use strict';
const {state, disabled, projectSlices}=require('../context');
const {assertId,addCleanup,listContributions}=require('../registry');
const {statusModel,policyFor,allowedFields,resolveStatus,preferences}=require('./status-preferences');
const {eventEmit}=require('../events/history');
const {sortContributions}=require('../activity/shell');
const {registerContribution}=require('../commands/toolbar');
const {restorePluginProjectState}=require('../lifecycle');
const {pluginHostView}=require('../host-facade');
  function statusBarZone(side='right') {
    const normalized=String(side||'right').toLowerCase()==='left'?'left':'right';
    return document.querySelector(normalized==='left'?'#statusBarPluginLeft':'#statusBarPluginRight');
  }
  function statusBarItems(){
    return listContributions('ui.statusItems').map(({pluginId,id,value})=>({pluginId,id,value:value?.[statusModel]?.presented()||value?.value||{}}));
  }
  const statusBar=Object.freeze({
    list:statusBarItems,
    preferences,
    invoke(pluginId,id,event){
      const row=listContributions('ui.statusItems').find(item=>item.pluginId===String(pluginId)&&item.id===String(id));
      return row?.value?.invoke?.(event)===true;
    }
  });
  function statusRegistrar(definition){
    return (pluginId,spec)=>addStatusBarItem(pluginId,spec,definition);
  }
  function addStatusBarItem(pluginId,spec={},definition) {
    const id=String(spec.id||'').trim();
    assertId(id,'status item id');
    const key=pluginId+'/'+id,policy=policyFor(spec,key,definition);
    let choice=policy?preferences.read().items[key]:undefined,disposed=false;
    let runtime={order:100,side:'right',icon:'',label:'',title:'',state:'',colorPolicy:'theme',hidden:false,disabled:false,className:'',...spec,id};
    let current=runtime;
    const button=document.createElement('button');
    button.type='button';
    button.className='plugin-status-item quiet';
    button.dataset.pluginId=pluginId;
    button.dataset.pluginStatusId=id;
    const icon=document.createElement('span');
    icon.className='plugin-status-icon';
    icon.setAttribute('aria-hidden','true');
    const label=document.createElement('span');
    label.className='plugin-status-label';
    button.append(icon,label);
    let clickHandler=typeof current.onClick==='function'?current.onClick:null;
    const moveToZone=()=>{
      if(current.presentationOnly===true){button.remove();return true;}
      const zone=statusBarZone(current.side);
      if(!zone)return false;
      if(button.parentElement!==zone)zone.appendChild(button);
      sortContributions(zone,'.plugin-status-item');
      return true;
    };
    const apply=patch=>{
      if(disposed)return controller;
      if(patch&&typeof patch==='object')runtime={...runtime,...patch,id};
      current=resolveStatus(runtime,policy,choice);
      clickHandler=typeof current.onClick==='function'?current.onClick:null;
      button.dataset.pluginOrder=String(Number(current.order)||100);
      button.dataset.state=String(current.state||'');
      if(policy&&!runtime.hidden&&allowedFields(policy,runtime).some(field=>field==='visible'||field==='order'))button.dataset.dkdsStatusEditable='true';
      else delete button.dataset.dkdsStatusEditable;
      button.dataset.colorPolicy=String(current.colorPolicy||'theme').toLowerCase()==='semantic'?'semantic':'theme';
      button.className=`plugin-status-item quiet ${current.className||''} ${clickHandler?'':'passive'}`.trim();
      const iconOnly=!!current.iconName&&!current.label;
      button.classList.toggle('dkds-status-icon-only',iconOnly);
      button.toggleAttribute('data-dkds-tooltip-from-label',iconOnly&&!!clickHandler);
      button.classList.toggle('hidden',!!current.hidden);
      button.disabled=!!current.disabled;
      button.removeAttribute?.('title');
      delete button.dataset.dkdsTooltip;
      const accessibleName=String(current.title||current.label||'').trim();if(accessibleName)button.setAttribute('aria-label',accessibleName);else button.removeAttribute('aria-label');
      icon.textContent=current.iconName?'':String(current.icon||'');
      icon.dataset.dkdsCommandIcon=String(current.iconName||'');
      icon.classList.toggle('hidden',!current.iconName&&!current.icon);
      label.textContent=String(current.label??'');
      label.classList.toggle('hidden',current.label===undefined||current.label===null||String(current.label)==='');
      moveToZone();
      queueMicrotask(()=>{if(!disposed)eventEmit('status:changed',{pluginId,id,value:{...current}});});
      return controller;
    };
    const controller={
      id,pluginId,element:button,
      update:patch=>apply(patch),
      invoke:event=>{
        if(disposed||button.disabled||typeof clickHandler!=='function')return false;
        try{
          const supplied=event&&typeof event==='object'&&event.anchorRect&&typeof event.anchorRect==='object'?event.anchorRect:null;
          const measured=!supplied&&button?.getBoundingClientRect?button.getBoundingClientRect():null;
          const anchorRect=supplied||measured?Object.freeze({
            x:Number(supplied?.x??(measured?measured.left+measured.width/2:NaN)),
            y:Number(supplied?.y??(measured?measured.top+measured.height/2:NaN)),
            left:Number(supplied?.left??measured?.left??NaN),right:Number(supplied?.right??measured?.right??NaN),
            top:Number(supplied?.top??measured?.top??NaN),bottom:Number(supplied?.bottom??measured?.bottom??NaN),
            width:Number(supplied?.width??measured?.width??0),height:Number(supplied?.height??measured?.height??0)
          }):null;
          clickHandler({event,eventSource:'presentation',anchorRect,element:button,pluginId,id,host:pluginHostView()});return true;
        }
        catch(err){console.error(`[DKDS status bar:${pluginId}/${id}]`,err);return false;}
      },
      remove:()=>{
        if(disposed)return;
        disposed=true;unregister();button.remove();eventEmit('status:changed',{pluginId,id,removed:true});
      },
      // A plugin always reads its own live spec, never user layout overrides.
      get value(){return {...runtime};},
      [statusModel]:{
        key,
        presented:()=>({...current}),
        defaults:()=>({visible:true,side:runtime.side==='left'?'left':'right',order:Number(runtime.order)||100}),
        describe:()=>({
          key,pluginId,id,name:policy?.name||String(runtime.label||runtime.title||id),nameEn:policy?.nameEn||'',
          managed:!!policy,label:String(runtime.label||''),allowed:[...allowedFields(policy,runtime)],available:!runtime.hidden,
          visible:!current.hidden,side:current.side,order:current.order,disabled:!!current.disabled
        }),
        refresh:next=>{
          if(!policy||disposed||['visible','side','order'].every(k=>choice?.[k]===next?.[k]))return;
          choice=next;apply();
        }
      }
    };
    button.addEventListener('click',event=>controller.invoke(event));
    const unregister=registerContribution(pluginId,'ui.statusItems',id,controller);
    addCleanup(pluginId,controller.remove);
    apply();
    return controller;
  }
  function registerProjectSlice(pluginId, key, hooks) {
    assertId(key, 'project slice key');
    if (!projectSlices.has(pluginId)) projectSlices.set(pluginId, new Map());
    const map = projectSlices.get(pluginId);
    map.set(key, hooks || {});
    return addCleanup(pluginId, () => map.delete(key));
  }
  function serializeProject(base={}, {onlyPlugin,strict=false}={}) {
    let out = {};
    try { out = JSON.parse(JSON.stringify(base || {})); } catch (error) { if(strict)throw error;out={}; }
    for (const [pluginId, slices] of projectSlices) {
      if(onlyPlugin&&pluginId!==onlyPlugin)continue;
      const pluginData = {};
      for (const [key, hooks] of slices) {
        if (typeof hooks.serialize !== 'function') continue;
        try { pluginData[key] = hooks.serialize(); }
        catch (err) { if(strict)throw err;console.error(`[DKDS plugin project serialize:${pluginId}/${key}]`, err); }
      }
      if (Object.keys(pluginData).length) out[pluginId] = pluginData;
    }
    return out;
  }
  function restoreProject(data={},options={}) {
    // Project-format migration resolves historical root fields before the plugin
    // kernel sees a project. Runtime restoration therefore consumes namespaced
    // plugin slices only; a missing slice is a fresh/reset state.
    for (const pluginId of projectSlices.keys()){
      const restored=restorePluginProjectState(pluginId,data,options);
      if(options.strict&&restored!==true)throw Error('Strict project slice restore incomplete: '+pluginId);
    }
    eventEmit('project:restored', { data });
    return true;
  }
  function resetProjectSlices() {
    for (const [pluginId, slices] of projectSlices) {
      for (const [key, hooks] of slices) {
        if (typeof hooks.reset !== 'function') continue;
        try { hooks.reset(); }
        catch (err) { console.error(`[DKDS plugin project reset:${pluginId}/${key}]`, err); }
      }
    }
  }
  function projectApi(pluginId){
    return {
        registerSlice: (key, hooks) => registerProjectSlice(pluginId, key, hooks),
        current:()=>state.host?.getActiveProjectTab?.()||null,
        restoreIdentity:(id,tabId)=>state.host?.restoreProjectIdentity?.(id,tabId)===true,
        withRestoredIdentity:(id,tabId,commit)=>state.host?.withRestoredProjectIdentity?.(id,tabId,commit)===true,
        create:()=>state.host?.makeProject?.()||{},
        capture:()=>state.host?.captureActiveProjectTab?.()
    };
  }
module.exports=Object.freeze({projectApi, statusBarZone, statusBar, statusRegistrar, addStatusBarItem, registerProjectSlice, serializeProject, restoreProject, resetProjectSlices});
