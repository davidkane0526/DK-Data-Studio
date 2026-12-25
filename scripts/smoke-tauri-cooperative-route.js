// Hosted-only real SDK Artifact Counter TOP. Installation uses actual native
// chooser and approval driven by the independent Windows input witness.
(async()=>{
'use strict';
const id='com.example.cooperative-route-tool',activity='sdk-cooperative-route-tool',main=location.pathname==='/src/index.html';
const automatic=globalThis.__DKDS_ROUTE_AUTO===true,reopen=globalThis.__DKDS_ROUTE_REOPEN===true;
const bridge=window.DKDSTauriActivityHost,invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const channel=new BroadcastChannel('dkds-product-route-fixture'),events=new Set();
channel.onmessage=({data})=>{if(typeof data==='string')events.add(data);};
async function wait(label,fn,timeout=45000){
 const deadline=Date.now()+timeout;while(Date.now()<deadline){const value=await fn();if(value)return value;await sleep(100);}
 throw Error(label+' timed out');
}
async function select(stage){
 let trusted=false;
 const observe=event=>{
  if(!event.isTrusted)return;
  const button=event.target.closest?.('#pluginManagerInstallBtn');
  const hit=!!button&&button.isConnected&&!button.disabled&&button===document.querySelector('#pluginManagerInstallBtn');
  if(hit)trusted=true;
  void invoke('top_fixture_report',{passed:false,message:stage+':'+(hit?'trusted-click':'other-click'),focusRole:'route-install-click'}).catch(()=>{});
 };
 document.addEventListener('click',observe,true);
 try{
  const geometry=await wait('visible Install control',()=>{const button=document.querySelector('#pluginManagerInstallBtn');
   if(!button?.isConnected||button.disabled)return null;
   const r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
   return r.width>20&&r.height>10&&x>0&&y>0&&x<innerWidth&&y<innerHeight&&button.contains(document.elementFromPoint(x,y))?{stage,x,y,width:innerWidth,height:innerHeight,scale:devicePixelRatio}:null;});
  await invoke('top_fixture_report',{passed:false,message:JSON.stringify(geometry),focusRole:'hot-update-click'});
  await wait('trusted native input '+stage,()=>trusted);
 }finally{document.removeEventListener('click',observe,true);}
}
try{
 if(main){
  const manager=()=>window.DKDSPlugins?.manager,state=()=>manager()?.get(id);
  const native=async()=> (await invoke('plugin_zip_list')).packages.find(row=>row.manifest.id===id);
  await wait('main registry and Core',()=>document.readyState==='complete'&&window.DKDSPluginManagerUI&&window.DKDSTauriPluginStageHost&&manager()?.list?.().length);
  if(reopen){
   await wait('durable selected ordinary route after restart',()=>state()?.version==='1.2.0'&&state()?.registrationOnly===true&&state()?.active===true);
   if((await native())?.manifest.version!=='1.2.0'||bridge.hasSessions())throw Error('durable selected native ZIP or restart owner mismatch');
   if(await window.DKDSPlugins.activities.set(activity)!=='window')throw Error('selected ordinary route failed normal open after restart');
   await wait('selected ordinary child physically opened after restart',()=>events.has('reopen-ready'));
   await wait('selected ordinary child normal close after restart',()=>!bridge.hasSessions());
   await invoke('top_fixture_report',{passed:true,message:'PASS actual ordinary route restart selected exact new ZIP and normal child open/close.'});
   return;
  }
  if(state()||await native())throw Error('fresh isolated profile required');
  localStorage.setItem('dkds-route-qa-profile','main-only');
  window.DKDSPluginManagerUI.open();await select('old');
  await wait('main registration-only opener',()=>state()?.version==='1.0.0'&&state()?.registrationOnly===true&&state()?.active===true);
  const old=await native();if(old?.manifest.version!=='1.0.0'||document.querySelector('#sdkCooperativeRouteToolPage'))throw Error('main factory executed or old package absent');
  const call=(name,args)=>window.DKDSKernel.call(name,args,{source:'view'});
  const seed=(id,values)=>window.DKDSData.createTable({id,name:id,semanticType:'science.transport.iv',metadata:{synthetic:true},
      columns:[{id:'Vd',key:'Vd',name:'Vd',unit:'V',role:'x',values:[0,1,2]},{id:'Id',key:'Id',name:'Id',unit:'A',role:'y',values}]});
  await call('data.artifacts.upsert',{artifact:seed('cooperative-prior',[1,3,5])});
  const beforeActivity=window.DKDSPlugins.activities.active();
  if(!automatic){
   if(await window.DKDSPlugins.activities.set(activity)!=='window')throw Error('real dedicated tool did not open');
   await wait('old actual artifact counter',()=>events.has('old-ready'));
  }
  await call('data.artifacts.upsert',{artifact:seed('cooperative-later',[21,22,23])});
  if(automatic){if(bridge.hasSessions())throw Error('unopened proof unexpectedly has a window');}
  else await wait('old live owner append acknowledged',()=>events.has('old-appended'));
  window.DKDSPluginManagerUI.open();await select('bad');
  await wait('actual candidate activation failure rolled back',()=>state()?.version==='1.0.0'&&state()?.hotUpdateState==='rollback');
  if(automatic)await wait('failed automatic transient retired',()=>!bridge.hasSessions());
  if((await native())?.manifest.version!=='1.0.0'||(!automatic&&!bridge.hasSessions()))throw Error('failed candidate replaced original owner');
  const retry=await manager().applyPendingUpdate(id);
  if(retry?.hotUpdateState!=='rollback'||(await native())?.manifest.version!=='1.0.0')throw Error('exact approved retry did not preserve old version');
  if(automatic)await wait('retried automatic transient retired',()=>!bridge.hasSessions());
  await select('good');
  await wait('actual route metadata and native publication',()=>state()?.version==='1.2.0'&&state()?.workspaceVersion==='1.2.0'&&state()?.registrationOnly===true&&!state()?.pendingVersion);
  if((await native())?.manifest.version!=='1.2.0'||document.querySelector('#sdkCooperativeRouteToolPage')||localStorage.getItem('dkds-route-qa-profile')!=='main-only')throw Error('native package, main route or profile publication incorrect');
  await wait('published child normal close/handback',()=>!bridge.hasSessions());
  for(const [key,expected] of [['cooperative-prior',[1,3,5]],['cooperative-later',[21,22,23]]]){
    const row=await call('data.artifacts.get',{id:key});
    if(JSON.stringify(row?.columns?.find(c=>c.id==='Id')?.values)!==JSON.stringify(expected))throw Error('original synthetic row changed: '+key);
  }
  if(automatic&&window.DKDSPlugins.activities.active()!==beforeActivity)throw Error('automatic update changed main activity');
  await invoke('top_fixture_report',{passed:true,message:automatic?'PASS native cooperative unopened hot update: real SDK tool, actual approved failure/retry, automatic hidden owner publication and retirement, preserved main activity and synthetic rows.':'PASS native cooperative route hot update: real SDK tool, native reviewed failed candidate and same approved retry, successful native isolated owner publication, preserved two actual synthetic rows and registration-only main route.'});
 }else{
  const current=await wait('dedicated child bootstrap',()=>bridge?.currentHotUpdateCandidate?.()||document.body?.dataset.dkdsNativeTopReady==='true');
  const candidate=bridge.currentHotUpdateCandidate?.();
  const text=()=>document.querySelector('#sdkCooperativeRouteToolPage')?.textContent||'';
  if(reopen){
    if(candidate)throw Error('normal restart owner is not a candidate');
    await wait('normal restarted selected tool presentation',()=>document.querySelector('#sdkCooperativeRouteToolPage'));
    channel.postMessage('reopen-ready');await bridge.closeCurrentWindow();return;
  }
  if(candidate){
    if(candidate.owner.version==='1.1.0')return; // intentionally failed activation; native rollback owns cleanup
    if(localStorage.getItem('dkds-route-qa-profile')!==null)throw Error('isolated candidate shared old persistent profile');
    let denied=false;try{await invoke('tcp_open',{request:{host:'127.0.0.1',port:1,localAddress:'127.0.0.1',connectTimeoutMs:50}});}catch(error){denied=String(error?.message||error).includes('TOP staged or retired owner has no TCP rights');}
    if(!denied)throw Error('isolated candidate obtained native TCP rights');
    await wait('published exact Artifact Counter',()=>bridge.isHotUpdateCandidatePublished()&&text().includes('可见数据：2 组'));
    if(!automatic){
     await wait('original native owner retired',async()=>{try{await invoke('activity_hot_registry_event',{message:'product-owner-retired'});return true;}catch{return false;}});
     await bridge.closeCurrentWindow();
    }
  }else if(automatic){
    await wait('automatic original kept exact artifact count',()=>text().includes('可见数据：2 组'));
  }else{
    await wait('old artifact counter',()=>text().includes('可见数据：1 组'));channel.postMessage('old-ready');
    await wait('old appended artifact count',()=>text().includes('可见数据：2 组'));channel.postMessage('old-appended');
  }
 }
}catch(error){if(main)await invoke('top_fixture_report',{passed:false,message:'Native cooperative route proof: '+(error?.message||error)});else console.error('Native cooperative route child proof: '+(error?.message||error));}
})();
