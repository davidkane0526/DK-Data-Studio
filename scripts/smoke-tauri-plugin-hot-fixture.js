// Compiled only into top-ci. All package selection and approval remains native.
(async()=>{
  'use strict';
  const id='org.dkds.fixture.dormanthot';
  const invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
  const manager=()=>window.DKDSPlugins?.manager;
  const state=()=>manager()?.get(id);
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function wait(label,fn,timeout=45000){
    const end=Date.now()+timeout;
    while(Date.now()<end){const value=await fn();if(value)return value;await sleep(100);}
    throw Error(label+' timed out');
  }
  const native=async()=> (await invoke('plugin_zip_list')).packages.find(row=>row.manifest.id===id);
  async function select(stage){
    const button=document.querySelector('#pluginManagerInstallBtn');
    if(!button)throw Error('missing normal Install control');
    let trusted=false;
    button.addEventListener('click',event=>{trusted=event.isTrusted;},{once:true,capture:true});
    const location=await wait('visible Install control',()=>{
      const r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      if(button.disabled||r.width<20||r.height<10||!button.contains(document.elementFromPoint(x,y)))return null;
      return {stage,x,y,width:innerWidth,height:innerHeight,scale:devicePixelRatio};
    });
    await invoke('top_fixture_report',{passed:false,message:JSON.stringify(location),focusRole:'hot-update-click'});
    await wait('trusted native mouse click '+stage,()=>trusted);
  }
  try{
    await wait('core manager',()=>document.readyState==='complete'&&window.DKDSTauriPluginStageHost&&window.DKDSPluginManagerUI&&manager()?.list?.().length);
    if(state()||await native())throw Error('fresh isolated extension fixture required');
    window.DKDSPluginManagerUI.open();
    await select('old');
    await wait('original disabled registration',()=>state()?.version==='1.0.0'&&!state().active&&state().enabled===false);
    const old=await native();
    if(old?.manifest?.version!=='1.0.0'||!old.scriptBase)throw Error('old native selector missing');
    if(window.__dkdsHotProofActivation)throw Error('disabled original activated unexpectedly');
    await select('bad');
    await wait('failed candidate rollback',()=>state()?.version==='1.0.0'&&state()?.hotUpdateState==='rollback');
    const reverted=await native();
    if(reverted?.manifest?.version!=='1.0.0'||reverted.scriptBase!==old.scriptBase||state().active)
      throw Error('failed candidate changed original native version or activation');
    await select('good');
    await wait('new dormant registration',()=>state()?.version==='1.2.0'&&state()?.enabled===false&&!state()?.active&&!state()?.pendingVersion);
    const updated=await native();
    if(updated?.manifest?.version!=='1.2.0'||updated.scriptBase===old.scriptBase)throw Error('native commit did not publish new grant');
    if(window.__dkdsHotProofActivation)throw Error('candidate activated before explicit enable');
    await manager().setEnabled(id,true);
    await wait('new extension actually activates',()=>state()?.active===true&&window.__dkdsHotProofActivation==='1.2.0');
    await invoke('top_fixture_report',{passed:true,message:'PASS native dormant extension hot update: three trusted chooser approvals, failed candidate restored old registration and selector, good candidate committed and activated without document restart.'});
  }catch(error){await invoke('top_fixture_report',{passed:false,message:'Native dormant extension hot proof: '+(error?.message||error)});}
})();
