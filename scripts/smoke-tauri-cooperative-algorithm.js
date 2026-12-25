// Compiled only into top-ci. All package selection and approval remains native.
(async()=>{
  'use strict';
  const id='com.example.cooperative-algorithm-provider';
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
    const selector=stage==='retry'?'[data-plugin-id="com.example.cooperative-algorithm-provider"] .plugin-reload-btn':'#pluginManagerInstallBtn';
    // Startup or the preceding activation can legitimately restore another
    // normal workbench. Open the real manager only after the catalogue settled.
    await manager().refresh({includeExternal:true,reason:'algorithm-proof-current'});
    window.DKDSPluginManagerUI.open();
    let trusted=false;
    const listener=event=>{
      if(!event.isTrusted)return;
      const button=event.target?.closest?.(selector),hit=!!button&&button.isConnected&&!button.disabled&&button===document.querySelector(selector);
      if(hit)trusted=true;
      void invoke('top_fixture_report',{passed:false,message:stage+':'+(hit?'trusted-click':'other-click'),focusRole:'route-install-click'}).catch(()=>{});
    };
    document.addEventListener('click',listener,true);
    let previous=null,stableSince=0;
    const location=await wait('settled visible manager action',()=>{
      const button=document.querySelector(selector),page=document.querySelector('#pluginManagerPage');
      if(!button||!page||page.classList.contains('hidden')||window.DKDSPlugins.startupState().deferredPending){previous=null;return null;}
      if(stage==='retry')button.scrollIntoView({block:'center'});
      const r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      if(button.disabled||r.width<20||r.height<10||!button.contains(document.elementFromPoint(x,y))){previous=null;return null;}
      const point=JSON.stringify([x,y,innerWidth,innerHeight,devicePixelRatio]);
      if(!previous||previous.point!==point||previous.button!==button){previous={point,button};stableSince=Date.now();return null;}
      if(Date.now()-stableSince<350)return null;
      return {stage,x,y,width:innerWidth,height:innerHeight,scale:devicePixelRatio};
    });
    await invoke('top_fixture_report',{passed:false,message:JSON.stringify(location),focusRole:'hot-update-click'});
    let last='';
    await wait('trusted native mouse click '+stage,()=>{
      const current=document.querySelector(selector),r=current?.getBoundingClientRect();
      const label=stage==='retry'?current?.textContent?.trim()==='应用更新':current?.getAttribute('aria-label')==='安装本地插件 ZIP'&&current?.textContent?.trim()==='安装 / 更新 ZIP';
      const state=!current?.isConnected?'missing':current.disabled?'disabled':!r||r.width<20||r.height<10?'offscreen':!label?'other-label':!current.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))?'not-hit':'ready';
      if(last!==state){last=state;void invoke('top_fixture_report',{passed:false,message:stage+':'+state,focusRole:'algorithm-install-dom-state'}).catch(()=>{});}
      return trusted;
    });document.removeEventListener('click',listener,true);
  }
  try{
    await wait('core manager',()=>document.readyState==='complete'&&window.DKDSTauriPluginStageHost&&window.DKDSPluginManagerUI&&manager()?.list?.().length&&typeof window.DKDSPlugins.ensureReady==='function');
    await window.DKDSPlugins.ensureReady({includeExternal:true,reason:'algorithm-proof-startup'});
    await wait('complete deferred plugin startup',()=>!window.DKDSPlugins.startupState().deferredPending);
    await wait('actual initial project workspace mounted',()=>!!document.querySelector('#projectTabs [data-tab-id]')?.isConnected);
    if(state()||await native())throw Error('fresh isolated algorithm fixture required');
    await select('old');
    await wait('original active algorithm',()=>state()?.version==='1.0.0'&&state().active&&state().enabled===true);
    const old=await native(),R=window.DKDSScientificAlgorithms,C=window.DKDSCapabilities;
    const ref=version=>({category:'example-transform',id:'example.cooperative-scale-y',version});
    const cap=version=>'analysis.algorithm:example-transform:example.cooperative-scale-y@'+version;
    const source=Object.freeze([2,3]),originalSource=JSON.stringify(source);
    const result=Object.freeze({rows:R.run(ref('1.0.0'),source),provenance:R.provenance(ref('1.0.0'))});
    const saved=JSON.stringify(result),stale=C.localProxy(cap('1.0.0'));
    if(JSON.stringify(result.rows)!=='[4,6]'||old?.manifest.version!=='1.0.0'||!old.scriptBase||!stale)throw Error('old algorithm not active');
    const call=(name,args)=>DKDSKernel.call(name,args,{source:'view'}),rawId='cooperative-algorithm-proof-raw',resultId='cooperative-algorithm-proof-result';
    if(await call('data.artifacts.get',{id:rawId})||await call('data.artifacts.get',{id:resultId}))throw Error('Expected new synthetic artifacts only');
    const original=DKDSData.createTable({id:rawId,name:'Synthetic raw algorithm input',semanticType:'science.transport.iv',metadata:{synthetic:true},columns:[{id:'point',key:'point',name:'Point',values:[0,1]},{id:'value',key:'value',name:'Value',values:source}]});
    const savedResult=DKDSData.createSeries({id:resultId,name:'Synthetic saved algorithm result',x:[0,1],y:result.rows,metadata:{synthetic:true,algorithmRef:ref('1.0.0')},lineage:{parents:[rawId],role:'analysis',producer:id,operation:'synthetic-scale',parameters:{algorithmRef:ref('1.0.0')}}});
    await call('data.artifacts.upsert',{artifact:original,label:'Synthetic algorithm raw input'});
    await call('data.artifacts.upsert',{artifact:savedResult,label:'Synthetic algorithm saved result'});
    const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
    const projectRead=async()=>{
      const raw=await call('data.artifacts.get',{id:rawId}),result=await call('data.artifacts.get',{id:resultId});
      if(!raw||!result||JSON.stringify(Array.from(raw.columns[1].values))!=='[2,3]'||JSON.stringify(Array.from(result.y))!=='[4,6]'||result.metadata.algorithmRef?.version!=='1.0.0'||result.lineage.parameters.algorithmRef?.version!=='1.0.0'||!result.lineage.parents.includes(rawId))throw Error('Synthetic raw/result lineage unavailable');
      return JSON.stringify(canonical({raw,result,projects:await call('project.list',{})}));
    };
    const projectBefore=await projectRead();
    if(!projectBefore.includes(resultId))throw Error('Actual project result unavailable');
    await select('bad');
    await wait('failed candidate rollback',()=>state()?.version==='1.0.0'&&state()?.hotUpdateState==='rollback'&&state()?.active===true);
    const reverted=await native();
    if(reverted.scriptBase!==old.scriptBase||JSON.stringify(R.run(ref('1.0.0'),source))!=='[4,6]'||window.__dkdsAlgorithmRawLoads!==2)throw Error('rollback failed or replayed old raw script');
    if(await projectRead()!==projectBefore)throw Error('Actual project raw/result lineage changed after rollback');
    const inflight=R.run(ref('1.0.0'),{rows:source});
    await select('good');
    await wait('busy exact owner defers update',()=>state()?.version==='1.0.0'&&state()?.active===true&&state()?.hotUpdateState==='deferred-active');
    if((await native()).scriptBase!==old.scriptBase||window.__dkdsAlgorithmRawLoads!==2)throw Error('busy provider was replaced');
    if(await projectRead()!==projectBefore)throw Error('Actual project raw/result lineage changed while busy');
    window.__dkdsAlgorithmProofResolve();
    if(JSON.stringify(await inflight)!=='[4,6]')throw Error('busy old computation changed');
    await select('retry');
    await wait('new active algorithm',()=>state()?.version==='1.2.0'&&state()?.active===true&&!state()?.pendingVersion);
    const updated=await native(),value=await C.invoke(cap('1.2.0'),'run',source);
    if(updated?.manifest.version!=='1.2.0'||updated.scriptBase===old.scriptBase||JSON.stringify(value)!=='[6,9]'||JSON.stringify(R.run(ref('1.2.0'),source))!=='[6,9]'||
       R.diagnose(ref('1.0.0')).status!=='missing-version'||R.list({owner:id}).length!==1||C.list({owner:id}).length!==1||window.__dkdsAlgorithmRawLoads!==3)throw Error('new exact algorithm version not active');
    let refused=false;try{stale.run(source);}catch{refused=true;}
    if(!refused||JSON.stringify(source)!==originalSource||JSON.stringify(result)!==saved)throw Error('stale callback allowed or original result changed');
    if(await projectRead()!==projectBefore)throw Error('Actual project raw/result lineage changed after update');
    await invoke('top_fixture_report',{passed:true,message:'PASS native cooperative algorithm hot update: real SDK ZIP chooser approvals, busy provider deferred then one trusted retry, failed activation rollback without raw replay, new exact registry/RPC method and stale proxy denied, actual project raw/result lineage, old result/provenance and input unchanged.'});
  }catch(error){await invoke('top_fixture_report',{passed:false,message:'Native cooperative algorithm hot proof: '+(error?.message||error)});}
})();
