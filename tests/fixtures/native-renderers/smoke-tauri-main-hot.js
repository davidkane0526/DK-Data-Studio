// Disposable native main-window proof; executed only by the top-ci native host.
(async()=>{
'use strict';
const id='org.dkds.fixture.mainhot',activity='fixture-main-hot',bridge=window.DKDSTauriMainHotUpdateHost;
const invoke=(c,a)=>window.__TAURI__.core.invoke(c,a);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,ms=30000){const until=Date.now()+ms;while(Date.now()<until){const v=await fn();if(v)return v;await sleep(100);}throw Error(label+' timed out');}
const tabs=()=>[...document.querySelectorAll('#projectTabs [data-tab-id]')];
try{
 void invoke('main_hot_fixture_rpc',{op:'trace',request:{stage:'smoke-script-start'}}).catch(()=>{});
 const reloaded=new URLSearchParams(location.search).has('dkdsMainHot');
 const fixture=await wait('active exact fixture package',()=>window.DKDSPlugins?.manager?.get(id)?.active&&window.__dkdsMainFixture);
 bridge?.trace?.('fixture-active',fixture.read().version);
 if(!reloaded){
   await wait('old main project mount',()=>fixture.read()?.projectId&&tabs().length===1);
   const superScope=await window.DKDSPlugins.workspace.setSuper(id);bridge?.trace?.('super-active',superScope?.activityId||'missing');
   if(superScope?.pluginId!==id||superScope.activityId!==activity||superScope.available!==true)throw Error('Synthetic plugin not actual main SUPER');
   if(fixture.read().version!=='1.0.0')throw Error('Wrong original plugin version');
   fixture.seed(31,false);
   const first=fixture.read();if(first.reading!==31)throw Error('First raw row missing');
   document.querySelector('#newProjectTabBtn').click();
   await wait('second actual project tab',()=>tabs().length===2&&fixture.read()?.tabId!==first.tabId);
   fixture.seed(41,true);
   const second=fixture.read();
   if(second.reading!==41||second.projectId===first.projectId)throw Error('Second transient row missing');
   sessionStorage.setItem('dkds-main-hot-fixture-tabs',JSON.stringify([first,second]));
   await bridge.runFixture({projectId:second.projectId,tabId:second.tabId,activityId:activity});
   return;
 }
 await wait('exact native publication acknowledgement',()=>bridge.isMainHotUpdatePublished()&&document.body.inert===false);
 const superScope=window.DKDSPlugins.workspace.super();
 if(superScope?.pluginId!==id||superScope.activityId!==activity||superScope.available!==true)throw Error('Restored synthetic SUPER not active in main');
 const rollback=new URLSearchParams(location.search).get('rollback')==='1',version=rollback?'1.0.0':'1.1.0';
 const saved=JSON.parse(sessionStorage.getItem('dkds-main-hot-fixture-tabs')||'null');
 if(saved?.length!==2||fixture.read().version!==version||tabs().length!==2)throw Error('All-tab reload identity/version not restored');
 function compare(expected){
    const actual=fixture.read();
    if(actual.tabId!==expected.tabId||actual.projectId!==expected.projectId||actual.reading!==expected.reading||actual.value!==expected.value||actual.transient!==expected.transient||actual.version!==version)throw Error('Restored tab data differs '+JSON.stringify({expected,actual}));
 }
 compare(saved[1]);
 tabs().find(el=>el.dataset.tabId===saved[0].tabId)?.click();
 await wait('first original project selected',()=>fixture.read().tabId===saved[0].tabId);
 compare(saved[0]);
 tabs().find(el=>el.dataset.tabId===saved[1].tabId)?.click();
 await wait('second original project selected',()=>fixture.read().tabId===saved[1].tabId);
 compare(saved[1]);
 if(bridge.hasFixtureConnection?.()){
   if(!fixture.read().connectionAdopted||await bridge.probeFixtureConnection?.()!==true)throw Error('Private native connection adoption proof failed');
 }
 await invoke('top_fixture_report',{passed:true,message:rollback?'PASS native same-main rollback: failed candidate publication reverted exact selector, reloaded original version and all tabs under fresh native generation, rights denied through original-version ACK.':'PASS native same-main hot update: isolated preview; exact all-tab raw/transient restore in same app process; old package retained until verified successor; staged native TCP denied; exact publication ACK.'});
}catch(error){
 try{await invoke('main_hot_fixture_rpc',{op:'failure',request:{message:String(error?.stack||error)}});}
 catch{try{await invoke('top_fixture_report',{passed:false,message:'FAIL main fixture startup '+String(error?.message||error)});}catch{}}
}
})();
