// Hosted-only real generated pure-table Tool. Native ZIP approval uses the
// same trusted window input witness as the ordinary cooperative route.
(async()=>{
'use strict';
const id='generated.workflow.workflow.cooperative',activity='workflow-workflow-cooperative',main=location.pathname==='/src/index.html';
const pageId='dkdsGeneratedPage_workflow-workflow-cooperative',resultId=id+'.workflow-result-result.run-1',nextResultId=id+'.workflow-result-result.run-2';
let childStage='script';
const rawIds=['generated-proof-other','generated-proof-input'];const chosen=rawIds[1],nextChosen=rawIds[0];
const bridge=window.DKDSTauriActivityHost,invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const channel=new BroadcastChannel('dkds-generated-route-fixture'),events=new Set();
channel.onmessage=({data})=>{if(typeof data==='string')events.add(data);};
async function wait(label,fn,timeout=45000){
 const deadline=Date.now()+timeout;while(Date.now()<deadline){const value=await fn();if(value)return value;await sleep(100);}
 throw Error(label+' timed out');
}
async function openManager(){
  await wait('configured native plugin manager handler',()=>typeof document.getElementById('pluginManagerInstallBtn')?.onclick==='function'&&typeof window.DKDSPluginManagerUI?.open==='function');
  window.DKDSPluginManagerUI.open();
  await wait('configured native manager visible page',()=>{const page=document.getElementById('pluginManagerPage');return page?.isConnected&&!page.classList.contains('hidden')&&page.getClientRects().length>0;});
  const button=document.getElementById('pluginManagerInstallBtn');
  if(button?.isConnected){const r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(r.width>0&&r.height>0&&(x<0||x>=innerWidth||y<0||y>=innerHeight))button.scrollIntoView({block:'nearest',inline:'nearest'});}
}
async function select(stage){
 let trusted=false,lastState='',announced=false,reopened=false;
 const exactButton=()=>document.getElementById('pluginManagerInstallBtn');
 const knownNames=new Set(['安装本地插件 ZIP','安装 / 更新 ZIP','安装插件','Install local plugin ZIP','Install / Update ZIP','Install Plugin']);
 const accessible=button=>knownNames.has(String(button?.getAttribute('aria-label')||'').trim())||knownNames.has(String(button?.textContent||'').trim());
 async function report(state){if(lastState===state)return;lastState=state;await invoke('top_fixture_report',{passed:false,message:stage+':'+state,focusRole:'generated-install-state'});}
 const observe=event=>{
  if(!event.isTrusted)return;
  const button=event.target.closest?.('#pluginManagerInstallBtn');
  const hit=!!button&&button.tagName==='BUTTON'&&accessible(button)&&button.isConnected&&!button.disabled&&button===exactButton();
  if(hit)trusted=true;else{event.preventDefault();event.stopImmediatePropagation();}
  void invoke('top_fixture_report',{passed:false,message:stage+':'+(hit?'trusted-click':'other-click'),focusRole:'route-install-click'}).catch(()=>{});
 };
 document.addEventListener('click',observe,true);
 try{
  const measure=()=>{const button=exactButton();
   if(!button?.isConnected)return {state:'missing'};
   if(button.tagName!=='BUTTON')return {state:'wrong-role'};
   if(!accessible(button))return {state:'wrong-name'};
   if(button.disabled)return {state:'disabled'};
   const r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
   const panel=document.getElementById('pluginManagerPage');
   if(!panel?.isConnected||panel.classList.contains('hidden')||!panel.getClientRects().length)return {state:'manager-hidden'};
   if(!(r.width>20&&r.height>10))return {state:'collapsed'};
   if(!(x>0&&y>0&&x<innerWidth&&y<innerHeight))return {state:'offscreen'};
   if(!button.contains(document.elementFromPoint(x,y)))return {state:'covered'};
   return {state:'hit',geometry:{stage,x,y,width:innerWidth,height:innerHeight,scale:devicePixelRatio}};};
  const settled=(a,b)=>a&&b&&a.width===b.width&&a.height===b.height&&a.scale===b.scale&&Math.abs(a.x-b.x)<=1&&Math.abs(a.y-b.y)<=1;
  // Exact accessible button and two stable owned DOM hits. Native driver
  // separately verifies the foreground PID, client rectangle and DPI.
  const deadline=Date.now()+45000;
  while(!trusted&&Date.now()<deadline){
   const first=measure();await sleep(120);const next=measure();
   const stable=settled(first.geometry,next.geometry);
   await report(next.state==='hit'&&!stable?'moving':next.state);
   // A normal navigation may be superseded by a late startup/plugin state
   // paint. Reopen just once before any geometry was offered to the driver.
   if(next.state==='manager-hidden'&&!announced&&!reopened&&!trusted){reopened=true;await openManager();continue;}
   if(stable&&!trusted){announced=true;await invoke('top_fixture_report',{passed:false,message:JSON.stringify(next.geometry),focusRole:'hot-update-click'});}
   await sleep(200);
  }
  if(!trusted)throw Error('trusted native input '+stage+' timed out');
 }finally{document.removeEventListener('click',observe,true);}
}
const call=(name,args)=>window.DKDSKernel.call(name,args,{source:'view'});
const get=id=>call('data.artifacts.get',{id});
const serialized=async ids=>JSON.stringify(await Promise.all(ids.map(get)));
const rows=()=>window.DKDSTasks?.snapshot?.(id)?.recent;
const page=()=>document.getElementById(pageId);
function field(){if(!page())return null;const a=Array.from(document.querySelectorAll('select')).filter(el=>Array.from(el.options).some(o=>o.value===chosen));return a.length===1?a[0]:null;}
function action(){
 if(!page()||window.DKDSPlugins?.activities?.active?.()!==activity)return null;
 const bound=(window.DKDSUI?.actions?.list?.(activity)||[]).filter(row=>row.owner===id&&row.id==='run'&&row.label==='运行工作流'&&row.enabled!==false);
 const a=Array.from(document.querySelectorAll('#pluginWindowPluginActions > button[data-dkds-window-action-kind="plugin"][data-action-id="run"][aria-label="运行工作流"]')).filter(b=>!b.disabled&&b.getClientRects().length>0);
 return bound.length===1&&a.length===1?a[0]:null;
}
async function trustedWorkerAction(selected,afterUpdate=false){
 let trusted=false;
 const observe=event=>{
   if(!event.isTrusted)return;
   const button=action(),hit=!!button&&button.contains(event.target);
   if(hit)trusted=true;else{event.preventDefault();event.stopImmediatePropagation();}
   void trace((afterUpdate?'next-':'')+(hit?'task-trusted-click':'task-other-click')).catch(()=>{});
 };
 document.addEventListener('click',observe,true);
 try{
   const measure=()=>{const b=action();if(!b||field()?.value!==selected)return null;const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
     return r.width>12&&r.height>10&&x>0&&x<innerWidth&&y>0&&y<innerHeight&&b.contains(document.elementFromPoint(x,y))?{x,y,width:innerWidth,height:innerHeight,scale:devicePixelRatio}:null;};
   const same=(a,b)=>a&&b&&a.width===b.width&&a.height===b.height&&a.scale===b.scale&&Math.abs(a.x-b.x)<=1&&Math.abs(a.y-b.y)<=1;
   const deadline=Date.now()+30000;
   while(!trusted&&Date.now()<deadline){const a=measure();await sleep(120);const b=measure();if(same(a,b)&&!trusted)await invoke('activity_hot_registry_event',{message:(afterUpdate?'generated-next-run-geometry:':'generated-run-geometry:')+JSON.stringify(b)});await sleep(200);}
   if(!trusted)throw Error('Trusted generated Worker action timed out');
 }finally{document.removeEventListener('click',observe,true);}
}
async function trace(stage){childStage=stage;await invoke('activity_hot_registry_event',{message:'generated-stage:'+stage});}
const resultCorrect=(row,expectedId=resultId,parent=chosen,values=[2,-1])=>row?.id===expectedId&&row.kind==='data.table'&&row.lineage?.producer===id&&JSON.stringify(row.lineage.parents)===JSON.stringify([parent])&&JSON.stringify(row.columns?.[0]?.values)===JSON.stringify(values);
try{
 if(main){
  const manager=()=>window.DKDSPlugins?.manager,state=()=>manager()?.get(id);
  const native=async()=> (await invoke('plugin_zip_list')).packages.find(row=>row.manifest.id===id);
  await wait('main registry and Core',()=>document.readyState==='complete'&&window.DKDSPluginManagerUI&&window.DKDSTauriPluginStageHost&&manager()?.list?.().length&&typeof document.getElementById('pluginManagerInstallBtn')?.onclick==='function');
  // This durable native receipt is written by startup.js only AFTER
  // initial project mount, navigation, renderAll, app:ready and close guards.
  // Catalog/handler availability alone occurs earlier and is not readiness.
  await wait('native workspace-ready after initial project navigation',async()=>{try{const chrome=await window.DKDSTauriMainWindowChrome?.state?.();return typeof chrome?.workspaceMs==='number'&&Number.isFinite(chrome.workspaceMs)&&chrome.workspaceMs>=0;}catch{return false;}});
  await wait('mounted owning project',async()=>{const rows=await call('project.list',{});return Array.isArray(rows)&&rows.length===1&&rows[0]?.active===true;});
  if(state()||await native())throw Error('fresh isolated profile required');
  localStorage.setItem('dkds-route-qa-profile','main-only');
  await openManager();await select('old');
  await wait('main registration-only opener',()=>state()?.version==='1.0.0'&&state()?.registrationOnly===true&&state()?.active===true);
  if((await native())?.manifest.version!=='1.0.0'||page()||rows()?.length)throw Error('main factory executed or old package absent');
  const seed=(id,name,values)=>window.DKDSData.createTable({id,name,semanticType:'science.transport.iv',metadata:{synthetic:true,importedSource:true,dataAssignments:['*']},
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
  await openManager();await select('bad');
  await wait('actual generated activation failure rolled back',()=>state()?.version==='1.0.0'&&state()?.hotUpdateState==='rollback');
  if((await native())?.manifest.version!=='1.0.0'||!bridge.hasSessions()||await serialized([...rawIds,resultId])!==preserved)throw Error('failed candidate changed original owner or rows');
  const retry=await manager().applyPendingUpdate(id);
  if(retry?.hotUpdateState!=='rollback'||(await native())?.manifest.version!=='1.0.0'||await serialized([...rawIds,resultId])!==preserved)throw Error('exact retry changed old data');
  await openManager();await select('good');
  await wait('actual route metadata and native publication',()=>state()?.version==='1.2.0'&&state()?.workspaceVersion==='1.2.0'&&state()?.registrationOnly===true&&!state()?.pendingVersion);
  if((await native())?.manifest.version!=='1.2.0'||page()||rows()?.length||localStorage.getItem('dkds-route-qa-profile')!=='main-only')throw Error('native package, main route or profile publication incorrect');
  const second=await wait('new explicit post-update archive synchronized to owning main',async()=>{const r=await get(nextResultId);return resultCorrect(r,nextResultId,nextChosen,[1,1])?r:null;});
  if(!resultCorrect(second,nextResultId,nextChosen,[1,1])||await serialized([...rawIds,resultId])!==preserved)throw Error('new explicit archive or old rows differ');
  const complete=await serialized([...rawIds,resultId,nextResultId]);
  await wait('published generated child normal close/handback',()=>!bridge.hasSessions());
  if(await serialized([...rawIds,resultId,nextResultId])!==complete)throw Error('handback modified original or derived rows');
  await invoke('top_fixture_report',{passed:true,message:'PASS native generated cooperative worker hot update: actual native ZIP approval, old explicit WebView Worker result, failed candidate/retry, successful native publication with zero automatic tasks, separate trusted post-update action appended second archive with unchanged prior result and raw rows.'});
 }else{
  await trace('script');
  await wait('dedicated child bootstrap',()=>window.DKDSTauriActivityHost?.currentHotUpdateCandidate?.()||document.body?.dataset.dkdsNativeTopReady==='true');
  await trace('bootstrap');
  const childBridge=window.DKDSTauriActivityHost;
  const candidate=childBridge.currentHotUpdateCandidate?.();
  if(candidate){
    if(candidate.owner.version==='1.1.0')return;
    if(localStorage.getItem('dkds-route-qa-profile')!==null)throw Error('isolated candidate shared old persistent profile');
    await trace('candidate-ready-wait');
    await wait('published exact generated Tool',()=>childBridge.isHotUpdateCandidatePublished()&&field()?.value===chosen&&action());
    await trace('candidate-published');
    if(!Array.isArray(rows())||rows().length)throw Error('candidate reran task');
    await wait('original native owner retired',async()=>{try{await invoke('activity_hot_registry_event',{message:'product-owner-retired'});return true;}catch{return false;}});
    if(rows().length)throw Error('candidate caused an automatic task');
    const selector=await wait('published candidate real source selector',field);
    selector.value=nextChosen;selector.dispatchEvent(new Event('change',{bubbles:true}));
    if(selector.value!==nextChosen)throw Error('next exact source selection failed');
    await trace('next-task-click');
    await trustedWorkerAction(nextChosen,true);
    await wait('new actual WebView Worker admitted',()=>rows()?.some(r=>r.state==='running'||r.state==='failed'||r.state==='cancelled'));
    await trace('next-task-admitted');
    await wait('new actual WebView Worker completed',()=>{const history=rows()||[];if(history.some(r=>r.state==='failed'||r.state==='cancelled'))throw Error('New Worker terminal failure');return history.some(r=>r.state==='running')&&history.filter(r=>r.state==='completed').length===1;});
    await trace('next-task-completed');
    await wait('new archive acknowledged by native owner checkpoint',async()=>{try{await invoke('activity_hot_registry_event',{message:'generated-next-checkpoint-ack'});return true;}catch{return false;}});
    await childBridge.closeCurrentWindow();
  }else{
    await wait('old generated page',page);await trace('page');
    const selector=await wait('old real source selector',field);await trace('field');
    await wait('old real generated action',action);await trace('action');
    if(!Array.isArray(rows())||rows().length)throw Error('task ran automatically on old activation');
    selector.value=chosen;selector.dispatchEvent(new Event('change',{bubbles:true}));
    if(selector.value!==chosen)throw Error('exact input source was not selected');
    await trace('task-click');
    await trustedWorkerAction(chosen,false);
    await wait('actual WebView Worker admitted',()=>rows()?.some(r=>r.state==='running'||r.state==='failed'||r.state==='cancelled'));
    await trace('task-admitted');
    await wait('actual WebView Worker completed',()=>{const history=rows()||[];if(history.some(r=>r.state==='failed'||r.state==='cancelled'))throw Error('Worker terminal failure');return history.some(r=>r.state==='running')&&history.some(r=>r.state==='completed');});
    await trace('task-completed');
    const complete=rows().filter(r=>r.state==='completed');
    if(complete.length!==1)throw Error('expected exactly one old worker completion');
    channel.postMessage('old-worker-completed');
  }
 }
}catch(error){if(main)await invoke('top_fixture_report',{passed:false,message:'Native generated worker route proof: '+(error?.message||error)});else{try{await invoke('activity_hot_registry_event',{message:'generated-failure:'+childStage});}catch{}console.error('Native generated worker child proof: '+(error?.message||error));}}
})();
