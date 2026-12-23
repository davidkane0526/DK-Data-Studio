'use strict';
const {SettingsRegistry}=require('../dialog/settings');
const {preflight}=require('./interface-layout');

const same=(a,b)=>a.uiScale===b.uiScale&&a.density===b.density;
const normal=preflight().applicationDefaults;
const toForm=value=>({percent:Math.round(value.uiScale*100),density:value.density});
function fromForm({percent,density}){
  if(!Number.isInteger(percent))throw new RangeError('INTERFACE_SCALE_RANGE');
  return preflight({schema:1,uiScale:percent/100,density}).draft;
}
function describeError(error,en){
  const message=String(error?.message||error);
  if(message.includes('INTERFACE_WINDOW_TOO_SMALL')){
    const max=/INTERFACE_WINDOW_TOO_SMALL:(\d{3})/.exec(message)?.[1];
    if(max&&globalThis.__DKDS_HOST_KIND__!=='mobile')return en?`Open windows support up to ${max}%. Enlarge the smallest window or choose a lower scale.`:
      `已打开的窗口最高支持 ${max}%。请放大最小的窗口或调低缩放比例。`;
    if(max)return en?`This window supports up to ${max}%. Choose a lower scale or rotate the device.`:
      `当前窗口最高支持 ${max}%。请调低缩放比例或旋转设备。`;
    return en?'Enlarge the app windows or select a lower scale.':'窗口过小，请放大窗口或调低缩放比例。';
  }
  if(message.includes('INTERFACE_RESTORE_FAILED'))
    return en?'A window did not restore. Reopen the app.':'有窗口未恢复，请重新打开软件。';
  if(message.includes('INTERFACE_WINDOW_NOT_READY')||message.includes('INTERFACE_ZOOM_NOT_APPLIED'))
    return en?'Not all windows responded. Retry after they finish loading.':'部分窗口还未就绪，请稍后重试。';
  if(message.includes('无法保存'))return en?'Could not save. Check local storage.':message;
  return en?'Use a whole number from 80 to 150 and a listed density.':'请输入 80 到 150 之间的整数并选择有效密度。';
}

// Browser zoom is the only magnification. Input, menus and overlays use CSS
// coordinates. Wait for the real viewport and breakpoint owner, not only the
// native getter: hidden windows often reflow later than the primary window.
function projectOnScreen(tableRows){
  const root=document.documentElement;
  let last=normal;
  return async ({phase,value,width,height})=>{
    const next=preflight(value).draft;
    if(phase==='prepare'){
      if(!same(next,normal)||!same(last,normal))root.dataset.dkdsInterfaceTransition='true';
      if(next.density==='default')delete root.dataset.dkdsInterfaceDensity;
      else root.dataset.dkdsInterfaceDensity=next.density;
      tableRows?.inherit?.(next.density);
      return true;
    }
    if(phase!=='settle')return false;
    const end=performance.now()+2600;
    do{
      const w=window.innerWidth,h=window.innerHeight,p=window.DKDSPlatform?.profile;
      if(Math.abs(w*next.uiScale-width)<=2&&Math.abs(h*next.uiScale-height)<=2&&
         (!p||(p.width===w&&p.height===h))){
        if(next.uiScale===1)delete root.dataset.dkdsInterfaceScale;
        else root.dataset.dkdsInterfaceScale=String(next.uiScale);
        delete root.dataset.dkdsInterfaceTransition;
        if(last.density!==next.density)window.dispatchEvent(new Event('resize'));
        last=next;
        return true;
      }
      await new Promise(resolve=>setTimeout(resolve,24));
    }while(performance.now()<end);
    return false;
  };
}
function installInterfaceAppearance(tableRows,register){
  const host=globalThis.__DKDS_HOST_KIND__,page=globalThis.window,bridge=page?.electronAPI?.interfaceLayout||page?.DKDSTauriInterfaceLayout;
  const mobile=host==='mobile'&&bridge?.coordinatedMobile===true&&typeof bridge.projectOnScreen==='function';
  const scale=!(mobile&&bridge.supportsScale===false);
  if((host!=='desktop'&&!mobile)||typeof bridge?.request!=='function'||typeof bridge?.listen!=='function'){
    return Object.freeze({available:false,reason:host==='mobile'?'native-webview-coordination':'host-zoom-unavailable'});
  }
  const registry=new SettingsRegistry({owner:'@core/interface'});
  const store=registry.define(mobile?'mobileAppearance':'desktopAppearance',{
    title:'界面管理 · 缩放与密度',description:'预览同步到主窗口和独立窗口。应用后保存在本机，不写入项目。',
    requirePersistence:true,replaceOnSave:true
  });
  function read(){
    try{
      const saved=preflight(store.read()).draft;
      return scale?saved:{...saved,uiScale:1};
    }catch{return normal;}
  }
  register?.(store,async()=>{
    const previous=read();
    if(same(previous,normal))return null;
    await bridge.request('project',normal);
    return ()=>bridge.request('project',previous);
  });
  bridge.listen(mobile?bridge.projectOnScreen:projectOnScreen(tableRows));
  const ready=bridge.request('register',read()).catch(error=>({primary:false,error}));
  let primary=false;
  ready.then(result=>{primary=result.primary;});
  function open(dialogOptions={}){
    if(!primary)return null;
    if(store.dialog?.isConnected)return store.dialog;
    const en=window.DKDSLanguage?.current?.()==='en',initial=read(),limits=preflight().limits;
    const options=limits.densities.map((value,i)=>({value,label:en?
      ['Standard (default)','Compact','Spacious'][i]:['标准（默认）','紧凑','宽松'][i]}));
    const profile=draft=>fromForm(scale?draft:{...draft,percent:100});
    function formValues(value){
      const fields=toForm(value);
      if(!scale)delete fields.percent;
      return fields;
    }
    let pending=Promise.resolve(),revision=0,projected=initial;
    function project(next){
      const id=++revision;
      const work=pending.then(async()=>{
        if(id!==revision||same(next,projected))return;
        await bridge.request('project',next);
        projected=next;
      });
      pending=work.catch(()=>{});
      return work;
    }
    const transfer={defaultName:'interface-appearance.json',maxBytes:262144,
      encode:draft=>JSON.stringify(profile(draft),null,2),
      decode(text){
        let imported;
        try{imported=preflight(JSON.parse(text.replace(/^\uFEFF/,''))).draft;}
        catch{throw new Error(en?'Invalid display profile or version.':'显示配置格式、版本或数值无效。');}
        if(!scale&&imported.uiScale!==1)throw new Error(en?'This host only supports 100% scale.':'此宿主只支持 100% 缩放。');
        return formValues(imported);
      }};
    if(mobile){
      store.spec.title=scale?(en?'Scale & density':'缩放与密度'):(en?'Interface · Density':'界面管理 · 控件密度');
      const current=bridge.limits?.(),max=Math.round((current?.maxScale||1.5)*100);
      store.spec.description=scale?(en?`Window limit \${max}% · Device only`:
        `窗口上限 \${max}% · 只在本机生效`):
        (en?'Scale is fixed at 100% on this device.':'当前设备的缩放固定为 100%。');
    }
    const fields=[{id:'density',label:en?'Control density':'控件密度',type:'select',options,
      description:mobile||dialogOptions.title?'':(en?'An explicit table row spacing takes priority.':'已单独设置的表格行距优先。')}];
    if(scale)fields.unshift({id:'percent',label:en?'UI scale (%)':'界面缩放 (%)',type:'number',min:80,max:150,step:1,
      presets:limits.presets.map(v=>({value:Math.round(v*100),label:Math.round(v*100)+'%'}))});
    return store.open({...dialogOptions,form:{
      profile:true,transfer,values:formValues(initial),defaults:formValues(normal),fields,
      async preview(draft){
        try{
          const next=profile(draft);
          await project(next);
          if(same(next,initial))return '';
          return en?'Preview only. Apply to save.':'正在预览，点击应用后保存。';
        }catch(error){throw new Error(describeError(error,en));}
      },
      async submit(draft){
        if(!same(read(),initial))throw new Error(en?'Settings changed. Reopen this panel.':'设置已变更，请重新打开。');
        try{
          const next=profile(draft);
          await project(next);
          if(same(next,normal))store.reset();else store.set(next);
        }catch(error){
          try{await project(read());}catch(failure){throw new Error(describeError(failure,en));}
          throw new Error(describeError(error,en));
        }
      },
      async cancel(){
        try{await project(read());}catch(error){throw new Error(describeError(error,en));}
      }
    }});
  }
  return Object.freeze({available:true,get canEdit(){return primary;},supportsScale:scale,ready,open});
}
module.exports=Object.freeze({installInterfaceAppearance});
