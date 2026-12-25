// Hosted-only real generated pure-table Tool. Native ZIP approval uses the
// same trusted window input witness as the ordinary cooperative route.
(async()=>{
'use strict';
const id='generated.workflow.workflow.cooperative',activity='workflow-workflow-cooperative',main=location.pathname==='/src/index.html';
const pageId='dkdsGeneratedPage_workflow-workflow-cooperative',resultId=id+'.workflow-result-result';
const rawIds=['generated-proof-other','generated-proof-input'];const chosen=rawIds[1];
const bridge=window.DKDSTauriActivityHost,invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const channel=new BroadcastChannel('dkds-generated-route-fixture'),events=new Set();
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
const call=(name,args)=>window.DKDSKernel.call(name,args,{source:'view'});
const get=id=>call('data.artifacts.get',{id});
const serialized=async ids=>JSON.stringify(await Promise.all(ids.map(get)));
const rows=()=>window.DKDSTasks?.snapshot?.(id)?.recent;
const page=()=>document.getElementById(pageId);
function field(){const a=Array.from(page()?.querySelectorAll('select')||[]);return a.length===1&&Array.from(a[0].options).some(o=>o.value===chosen)?a[0]:null;}
function action(){const a=Array.from(page()?.querySelectorAll('button')||[]).filter(b=>!b.disabled&&b.textContent.trim()==='运行工作流');return a.length===1?a[0]:null;}
const resultCorrect=row=>row?.id===resultId&&row.kind==='data.table'&&row.lineage?.producer===id&&JSON.stringify(row.columns?.[0]?.values)===JSON.stringify([2,-1]);
try{
 if(main){
  const manager=()=>window.DKDSPlugins?.manager,state=()=>manager()?.get(id);
  const native=async()=> (await invoke('plugin_zip_list')).packages.find(row=>row.manifest.id===id);
  await wait('main registry and Core',()=>document.readyState==='complete'&&window.DKDSPluginManagerUI&&window.DKDSTauriPluginStageHost&&manager()?.list?.().length);
  if(state()||await native())throw Error('fresh isolated profile required');
  localStorage.setItem('dkds-route-qa-profile','main-only');
  window.DKDSPluginManagerUI.open();await select('old');
  await wait('main registration-only opener',()=>state()?.version==='1.0.0'&&state()?.registrationOnly===true&&state()?.active===true);
  if((await native())?.manifest.version!=='1.0.0'||page()||rows()?.length)throw Error('main factory executed or old package absent');
  const seed=(id,name,values)=>window.DKDSData.createTable({id,name,semanticType:'science.transport.iv',metadata:{synthetic:true},
      columns:[{id:'signal',key:'signal',name:'Signal',unit:'A',role:'y',values}]});
  await call('data.artifacts.upsert',{artifact:seed(rawIds[0],'other.csv',[4,5,6])});
  await call('data.artifacts.upsert',{artifact:seed(rawIds[1],'measurement.csv',[-1,-3,2])});
  const originalRaw=await serialized(rawIds);
  if(!rawIds.every(k=>originalRaw.includes(k)))throw Error('two exact synthetic sources not present');
  if(await window.DKDSPlugins.activities.set(activity)!=='window')throw Error('real generated dedicated tool did not open');
  await wait('old actual worker completed explicit action',()=>events.has('old-worker-completed'));
  const result=await wait('derived artifact synchronized to owning main',async()=>{const r=await get(resultId);return resultCorrect(r)?r:null;});
  if(await serialized(rawIds)!==originalRaw)throw Error('old generation modified original source rows');
  const preserved=await serialized([...rawIds,resultId]);
  if(!resultCorrect(result)||rows()?.length)throw Error('worker executed in wrong owner');
  window.DKDSPluginManagerUI.open();await select('bad');
  await wait('actual generated activation failure rolled back',()=>state()?.version==='1.0.0'&&state()?.hotUpdateState==='rollback');
  if((await native())?.manifest.version!=='1.0.0'||!bridge.hasSessions()||await serialized([...rawIds,resultId])!==preserved)throw Error('failed candidate changed original owner or rows');
  const retry=await manager().applyPendingUpdate(id);
  if(retry?.hotUpdateState!=='rollback'||(await native())?.manifest.version!=='1.0.0'||await serialized([...rawIds,resultId])!==preserved)throw Error('exact retry changed old data');
  await select('good');
  await wait('actual route metadata and native publication',()=>state()?.version==='1.2.0'&&state()?.workspaceVersion==='1.2.0'&&state()?.registrationOnly===true&&!state()?.pendingVersion);
  if((await native())?.manifest.version!=='1.2.0'||page()||rows()?.length||localStorage.getItem('dkds-route-qa-profile')!=='main-only')throw Error('native package, main route or profile publication incorrect');
  await wait('published generated child normal close/handback',()=>!bridge.hasSessions());
  if(await serialized([...rawIds,resultId])!==preserved)throw Error('published candidate or handback modified original or derived rows');
  await invoke('top_fixture_report',{passed:true,message:'PASS native generated cooperative worker hot update: actual native ZIP approval, old explicit WebView Worker result, failed candidate/retry, successful native publication with zero candidate tasks and unchanged raw and archived result.'});
 }else{
  await wait('dedicated child bootstrap',()=>bridge?.currentHotUpdateCandidate?.()||document.body?.dataset.dkdsNativeTopReady==='true');
  const candidate=bridge.currentHotUpdateCandidate?.();
  if(candidate){
    if(candidate.owner.version==='1.1.0')return;
    if(localStorage.getItem('dkds-route-qa-profile')!==null)throw Error('isolated candidate shared old persistent profile');
    await wait('published exact generated Tool',()=>bridge.isHotUpdateCandidatePublished()&&field()?.value===chosen&&action());
    if(!resultCorrect(await get(resultId))||!Array.isArray(rows())||rows().length)throw Error('candidate failed to restore archived result or reran task');
    await wait('original native owner retired',async()=>{try{await invoke('activity_hot_registry_event',{message:'product-owner-retired'});return true;}catch{return false;}});
    if(rows().length||!resultCorrect(await get(resultId)))throw Error('candidate caused an automatic task');
    await bridge.closeCurrentWindow();
  }else{
    const selector=await wait('old real source selector',field);
    await wait('old real generated action',action);
    if(!Array.isArray(rows())||rows().length)throw Error('task ran automatically on old activation');
    selector.value=chosen;selector.dispatchEvent(new Event('change',{bubbles:true}));
    if(selector.value!==chosen)throw Error('exact input source was not selected');
    // Disposable computational invocation only; never used for native approval.
    (await wait('live old generated action after source selection',action)).click();
    await wait('actual WebView Worker completed',()=>rows()?.some(r=>r.state==='running')&&rows()?.some(r=>r.state==='completed'));
    await wait('actual old archived derived result',async()=>resultCorrect(await get(resultId)));
    const complete=rows().filter(r=>r.state==='completed');
    if(complete.length!==1)throw Error('expected exactly one old worker completion');
    channel.postMessage('old-worker-completed');
  }
 }
}catch(error){if(main)await invoke('top_fixture_report',{passed:false,message:'Native generated worker route proof: '+(error?.message||error)});else console.error('Native generated worker child proof: '+(error?.message||error));}
})();
