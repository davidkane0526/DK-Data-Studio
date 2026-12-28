'use strict';
// Actual ordinary renderer, Unit CSS, Theme profiles and browser hit-testing.
// Native resource states are test doubles: no installed plugin, command,
// instrument, vendor directory or external network is accessed.
const assert=require('node:assert/strict');
module.exports=async function verify({evaluate,size,click}){
 const profiles=['builtin.default','com.dkds.theme.pixel:default'],samples=[];
 const setup=async host=>evaluate(async host=>{
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async(fn,message)=>{for(let i=0;i<250;i++){if(fn())return;await pause(20);}throw Error(message);};
  const first='builtin.data-center',second='builtin.pulse-analysis',third='builtin.connectivity-center';
  const row=(id,state)=>({pluginId:id,state,detail:'PRIVATE_RAW_DETAIL'});
  let requests=0,retries=0,deferred=false,pending=[],rows=[row(first,'installed'),row(first,'installed'),row(second,'waiting-idle'),row(third,'constructor'),row(first+'-unknown','failed')];
  const read=()=>{requests++;return deferred?new Promise(r=>pending.push(r)):Promise.resolve(rows);};
  const setResource=state=>{rows=[row(first,state),row(second,'waiting-idle')];};
  const retry=id=>{if(id!==first)throw Error('Wrong resource owner');retries++;setResource('retrying');return true;};
  const pa=document.querySelector('#pluginManagerPage'),box=document.querySelector('#pluginManagerSearch');
  const card=id=>pa.querySelector('.plugin-manager-card[data-plugin-id="'+id+'"]');
  const badges=id=>Array.from(card(id)?.querySelectorAll('.plugin-resource-status')||[]).map(e=>({state:e.dataset.resourceState,tone:e.dataset.status,identity:e.dataset.dkdsComponentIdentity}));
  const search=value=>{box.value=value;box.dispatchEvent(new Event('input',{bubbles:true}));};
  const savedElectron=window.electronAPI,savedTauri=window.DKDSTauriPluginStageHost;
  window.DKDSPluginManagerUI.open();
  await wait(()=>card(first)&&card(second)&&card(third)&&pa.getClientRects().length,'Real plugin catalogue not mounted');
  const before=pa.querySelector('#pluginManagerNote').textContent;
  if(host==='electron')window.electronAPI={...savedElectron,pluginResourceStatus:read,pluginResourceRetry:retry};
  else window.DKDSTauriPluginStageHost={...savedTauri,resourceStatus:read,resourceRetry:retry};
  window.__resourceProof={first,second,third,card,badges,search,wait,pause,pa,pending,count:()=>requests,retryCount:()=>retries,setResource,defer:value=>deferred=value,
   total:()=>pa.querySelectorAll('.plugin-resource-status').length,
   refresh:()=>window.DKDSPluginManagerUI.render(),
   restore(){window.electronAPI=savedElectron;window.DKDSTauriPluginStageHost=savedTauri;search('');window.DKDSPluginManagerUI.render();delete window.__resourceProof;},before};
  window.DKDSPluginManagerUI.render();
  await wait(()=>badges(first).length===1&&badges(second).length===1,'Resource status not painted in real catalogue');
  return {first:badges(first),second:badges(second),third:badges(third),global:pa.querySelector('#pluginManagerNote').textContent===before,raw:pa.textContent.includes('PRIVATE_RAW_DETAIL')};
 },host);
 for(const host of ['electron','tauri']){
  await size(1080,800);
  await evaluate(()=>window.DKDSTheme.setProfile('builtin.default',{persist:false,broadcast:false}));
  const initial=await setup(host);
  assert.deepEqual(initial,{first:[{state:'installed',tone:'success',identity:'chip'}],second:[{state:'waiting-idle',tone:'warning',identity:'chip'}],third:[],global:true,raw:false});
  try{
   const stale=await evaluate(async()=>{
    const p=window.__resourceProof;p.search(p.second);
    await p.wait(()=>p.card(p.second)&&!p.card(p.first)&&p.badges(p.second).length===1,'Search owner did not repaint');
    p.defer(true);p.search(p.first);await p.wait(()=>p.pending.length===1,'First resource read absent');
    p.search(p.second);await p.wait(()=>p.pending.length===2,'Second resource read absent');
    p.pending[1]([{pluginId:p.second,state:'failed'}]);await p.wait(()=>p.badges(p.second)[0]?.state==='failed','New result missing');
    p.pending[0]([{pluginId:p.first,state:'unavailable'},{pluginId:p.second,state:'installed'}]);await p.pause(60);
    if(p.total()!==1||p.badges(p.second)[0]?.state!=='failed')throw Error('Stale read painted a different generation');
    p.search('');await p.wait(()=>p.pending.length===3,'Hidden resource read absent');
    p.pa.classList.add('hidden');p.refresh();p.pending[2]([{pluginId:p.first,state:'installed'}]);await p.pause(60);
    if(p.total())throw Error('Hidden resource read altered cards');
    p.defer(false);p.pa.classList.remove('hidden');p.setResource('failed');p.search(p.first);p.refresh();
    await p.wait(()=>p.card(p.first)?.querySelector('.plugin-resource-retry-btn'),'Failed owner retry not restored');return true;
   });assert.equal(stale,true);
   for(const width of [860,390]){
    await size(width,800);
    for(const profile of profiles){
     const snap=await evaluate(async profile=>{
      const p=window.__resourceProof;window.DKDSTheme.setProfile(profile,{persist:false,broadcast:false});
      await p.wait(()=>p.card(p.first)?.querySelector('.plugin-resource-retry-btn'),'Theme omitted resource action');
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const card=p.card(p.first),retry=card.querySelector('.plugin-resource-retry-btn'),peer=card.querySelector('.plugin-details-btn');
      const describe=e=>{const c=getComputedStyle(e),r=e.getBoundingClientRect();return {id:e.dataset.dkdsComponentIdentity,rect:[r.left,r.top,r.right,r.bottom,r.height],paint:[c.backgroundColor,c.borderColor,c.borderRadius,c.boxShadow,c.color],padding:[c.paddingBlockStart,c.paddingBlockEnd,c.paddingInlineStart,c.paddingInlineEnd],font:c.fontSize,disabled:e.disabled};};
      const rect=card.getBoundingClientRect();return {retry:describe(retry),peer:describe(peer),card:[rect.left,rect.right],profile};
     },profile);
     const {retry,peer,card}=snap,near=(a,b)=>Math.abs(a-b)<=.8;
     assert.equal(retry.id,'toolbarAction','Resource retry must use the canonical action identity');
     assert.equal(peer.id,'toolbarAction','Adjacent plugin action must use the same semantic identity');
     assert(!retry.disabled&&!peer.disabled);
     assert(near(retry.rect[4],peer.rect[4]),'Retry and peer action heights diverge '+JSON.stringify(snap));
     assert.deepEqual(retry.padding,peer.padding,'Same semantic action padding diverges');
     assert.deepEqual(retry.paint,peer.paint,'Same semantic action paint diverges in '+profile);
     assert(retry.rect[0]>=card[0]-.8&&retry.rect[2]<=card[1]+.8,'Resource action clipped outside card');
     if(near(retry.rect[1],peer.rect[1]))assert(near(retry.rect[3],peer.rect[3]),'Same row controls have uneven baselines');
     samples.push({host,width,profile,height:retry.rect[4],paint:retry.paint});
    }
   }
   await size(860,800);
   const pt=await evaluate(async()=>{
    const p=window.__resourceProof,c=p.card(p.first),btn=c.querySelector('.plugin-resource-retry-btn');
    c.querySelector('.plugin-details-btn').click();btn.click();if(p.retryCount())throw Error('Synthetic click reached native fixture');
    btn.scrollIntoView({block:'center',inline:'center'});
    const r=btn.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
    if(!btn.contains(document.elementFromPoint(x,y)))throw Error('Resource retry is not actually hit-testable');
    window.__resourceCardBefore=c;return{x,y};
   });
   await click(pt.x,pt.y);
   const done=await evaluate(async()=>{
    const p=window.__resourceProof;await p.wait(()=>p.retryCount()===1&&p.badges(p.first)[0]?.state==='retrying','Trusted retry not accepted');
    if(p.card(p.first).querySelector('.plugin-resource-retry-btn'))throw Error('Busy retry remained actionable');
    p.setResource('installed');await p.wait(()=>p.badges(p.first)[0]?.state==='installed','Resource ready not refreshed');
    if(p.card(p.first)!==window.__resourceCardBefore||p.card(p.first).querySelector('.plugin-card-details').classList.contains('hidden'))throw Error('Resource refresh rebuilt/open state was lost');
    if(p.pa.textContent.includes('PRIVATE_RAW_DETAIL'))throw Error('Native details leaked to UI');
    const terminal=p.count();await p.pause(2200);if(p.count()!==terminal)throw Error('Terminal filtered card polled');
    p.pa.classList.add('hidden');const before=p.count();await p.pause(2200);
    if(p.count()!==before)throw Error('Hidden catalogue polled');
    p.pa.classList.remove('hidden');return {trusted:1,hiddenReads:0,retained:true};
   });assert.deepEqual(done,{trusted:1,hiddenReads:0,retained:true});
  }finally{await evaluate(()=>{const p=window.__resourceProof;if(p){p.pa.classList.remove('hidden');p.restore();}delete window.__resourceCardBefore;});}
 }
 for(const host of ['electron','tauri'])assert.notDeepEqual(samples.find(x=>x.host===host&&x.profile===profiles[0]).paint,samples.find(x=>x.host===host&&x.profile===profiles[1]).paint,'Actual theme profile did not alter action appearance');
 console.log('Resource cards: real renderer, both native bridge shapes, default/Pixel at 390/860, same-role computed paint/padding/height, stale/hidden polls, trusted single click and in-place recovery PASS '+JSON.stringify(samples));
};
