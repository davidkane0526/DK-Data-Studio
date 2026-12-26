// Disposable hosted-only real embedded-floor adoption and historical selector proof.
(async()=>{
'use strict';
const id='com.dkds.tools.pulse-sampler',activity='pulse-sampler-tool',digest='f9ff3f58cf96770e3d951d5ede9597a2c0d1dcb5906888927205d8a2393984bf';
const bridge=window.DKDSTauriActivityHost,invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(label,fn,ms=45000){const end=Date.now()+ms;while(Date.now()<end){const v=await fn();if(v)return v;await sleep(100);}throw Error(label+' timed out');}
const plugin=()=>DKDSPlugins.manager.get(id);
try{
 await wait('exact ordinary embedded Pulse factory',()=>document.readyState==='complete'&&plugin()?.active===true&&bridge?.main);
 if(plugin().version!=='1.9.34')throw Error('Embedded Pulse version mismatch '+plugin().version);
 const startup=await invoke('activity_signed_bundled_startup',{request:{operation:'list'}});
 if(startup.packages.length||startup.trialIds.length||startup.productAvailable!==true)throw Error('Absorbed historical update created duplicate override or disabled update channel');
 const scope=DKDSServices.createScope('hosted.pulse.floor-proof',{dependencies:[id]});
 const domain=scope.domain.connect(id+'/live');
 const saved=()=>JSON.stringify(DKDSPlugins.project.serialize({}, {onlyPlugin:id,strict:true})[id]?.['pulse-sampler-tool']?.channels?.Vd?.segments);
 const base={voltageMax:4,voltageStep:.5,voltageRead:0,pulseTime:.05,readTime:.05,timeShift:0,ratio:1};
 const legacy=await domain.invoke('generate',{channel:'Vd',parameters:{...base,cycle:4}});
 if(legacy.time.length!==241||!await domain.invoke('addSegment',{channel:'Vd'}))throw Error('Synthetic saved waveform unavailable');
 const before=saved(),rows=[];
 for(const [voltageMax,voltageStep,count,end] of [[4,.5,181,9.05],[-4,.5,181,9.05],[4,-.5,183,9.15],[-4,-.5,183,9.15]]){
   const result=await domain.invoke('generate',{channel:'Vd',parameters:{...base,voltageMax,voltageStep,cycle:3}});
   if(result.time.length!==count||result.voltage.length!==count||result.time.at(-1)!==end)throw Error('Wrong waveform on actual mounted Core domain');
   rows.push([result.typeSign,count,end]);
 }
 if(saved()!==before)throw Error('Stored synthetic data changed');
 scope.dispose();
 if(bridge.hasSessions())throw Error('Proof must begin without an opened owner');
 DKDSPluginManagerUI.open();
 const search=await wait('ordinary manager search',()=>document.querySelector('#pluginManagerSearch'));
 search.value=id;search.dispatchEvent(new Event('input',{bubbles:true}));
 await wait('sole real Pulse card',()=>{const cards=[...document.querySelectorAll('#pluginManagerList [data-plugin-id]')];return cards.length===1&&cards[0].dataset.pluginId===id;});
 let clicked=false,ui='';
 const trace=step=>invoke('top_fixture_report',{passed:false,message:'bad:'+step,focusRole:'signed-pulse-product-trace'});
 const selector='[data-plugin-id="'+id+'"] .plugin-signed-pulse-update-btn';
 document.addEventListener('click',event=>{if(!event.isTrusted)return;const b=event.target.closest?.(selector);clicked=!!b&&b===document.querySelector(selector)&&!b.disabled;void trace(clicked?'trusted-click':'other-click').catch(()=>{});},true);
 window.addEventListener('dkds:status-changed',event=>{const text=String(event.detail?.message||'');if(text==='插件已是最新版本。'){ui='current';void trace('ui-current').catch(()=>{});}else if(text.startsWith('检查插件更新失败：')){ui='failed';void trace('ui-failed').catch(()=>{});}});
 let prior=null,stable=0;
 await wait('actual stable Check button',async()=>{const b=document.querySelector(selector);if(!b||b.disabled||!b.isConnected){prior=null;return false;}
   const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(r.width<=20||r.height<=10||x<=0||y<=0||x>=innerWidth||y>=innerHeight||!b.contains(document.elementFromPoint(x,y))){b.scrollIntoView({block:'nearest',behavior:'instant'});prior=null;return false;}
   const geometry=JSON.stringify({stage:'bad',x,y,width:innerWidth,height:innerHeight,scale:devicePixelRatio});if(prior?.button!==b||prior?.geometry!==geometry){prior={button:b,geometry};stable=performance.now();return false;}if(performance.now()-stable<500)return false;
   await invoke('top_fixture_report',{passed:false,message:geometry,focusRole:'hot-update-click'});return true;
 });
 await wait('trusted current-version Check',()=>clicked,20000);await wait('ordinary current version result',()=>{if(ui==='failed')throw Error('Current version check failed');return ui==='current';},60000);
 const final=await invoke('activity_signed_bundled_startup',{request:{operation:'list'}});
 if(final.packages.length||final.trialIds.length||bridge.hasSessions()||plugin().version!=='1.9.34'||saved()!==before)throw Error('No-op check changed current product/data');
 if(await DKDSPlugins.activities.set(activity)!=='window')throw Error('Actual built-in Pulse child open failed');
 await wait('normal real Pulse dedicated owner',()=>bridge.hasSessions(),30000);
 await sleep(3000);
 await invoke('top_fixture_report',{passed:true,message:'PASS ACTUAL TAURI EMBEDDED PULSE34 signed historical selector retained, native Check current without dialog, ordinary owner and exact new waves '+JSON.stringify(rows)+'.'});
}catch(error){await invoke('top_fixture_report',{passed:false,message:'TAURI EMBEDDED PULSE34 FAILURE '+String(error)});}
})();
