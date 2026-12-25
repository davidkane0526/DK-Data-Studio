'use strict';
// Full current Electron product, exact hosted synthetic profile. Real manager
// clicks, real Windows ZIP chooser, real renderer confirmation and native IPC.
const {app,BrowserWindow,dialog}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{spawn}=require('node:child_process');
const {writePluginPackage,readValidatedPluginPackageBytes}=require('../../desktop/plugin-package-reader'),{generation}=require('../../desktop/main-modules/plugin-hot-runtime');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||app.isPackaged)throw Error('Hosted unpackaged Electron product proof only.');
const root=path.resolve(__dirname,'../..'),profile=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-electron-main-product-')),zipDir=path.join(process.env.RUNNER_TEMP,'dkds-hot-proof-'+randomUUID().replaceAll('-',''));
fs.mkdirSync(zipDir);app.setPath('userData',profile);app.setAppPath(root);app.commandLine.appendSwitch('force-renderer-accessibility');
const base=require('../../sdk/templates/cooperative-algorithm-provider/plugin.json'),id=base.id,ref={category:'example-transform',id:'example.cooperative-scale-y',version:'1.0.0'};
const paths=new Map(),title='DKDS Disposable Electron Algorithm Witness';
function packageFor(stage,version){
 const manifest={...base,name:'Cooperative Algorithm QA',version,algorithmProvides:[{...base.algorithmProvides[0],version}]};
 const a=manifest.algorithmProvides[0],factor=stage==='good'?3:2;
 const body='globalThis.__algorithmProofRaw=(globalThis.__algorithmProofRaw||0)+1;DKDSPlugins.define('+JSON.stringify(manifest)+',ctx=>{ctx.analysis.algorithms.register('+JSON.stringify(stage==='bad'?'wrong.algorithm':a.id)+',{version:'+JSON.stringify(version)+',category:'+JSON.stringify(a.category)+',title:"Scale Y",run:input=>Array.isArray(input)?input.map(v=>v*'+factor+'):new Promise(resolve=>{globalThis.__algorithmProofResolve=()=>resolve(input.rows.map(v=>v*'+factor+'));})});});';
 const file=path.join(zipDir,stage+'.dkplugin');fs.writeFileSync(file,writePluginPackage({schema:1,manifest,files:{'plugin.js':body}}),{flag:'wx'});paths.set(stage,file);
 return readValidatedPluginPackageBytes(fs.readFileSync(file));
}
const old=packageFor('old','1.0.0'),bad=packageFor('bad','1.1.0'),good=packageFor('good','1.2.0');
let currentStage=null,lastChoice=null;
const originalChooser=dialog.showOpenDialog.bind(dialog);
// Observe only the original physical chooser's returned synthetic identity;
// never change or fabricate its result, path, cancellation or approval.
dialog.showOpenDialog=async(...args)=>{
 const result=await originalChooser(...args),options=args.at(-1);
 if(options?.title==='选择 DK Data Studio 插件'){
  const selected=result.filePaths||[],expected=paths.get(currentStage);
  const resolveExact=file=>{try{return fs.realpathSync(file).toLowerCase();}catch{return '';}};
  lastChoice={stage:currentStage,canceled:result.canceled===true,count:Math.min(selected.length,3),exact:!!expected&&selected.length===1&&resolveExact(selected[0])===resolveExact(expected)};
  console.log('DKDS_ELECTRON_REAL_PICKER '+JSON.stringify(lastChoice));
 }
 return result;
};
const product=require('../../desktop/main').enableOfflineMainHotProof(new Set([old,bad,good].map(generation)),{targetId:id});
product.install(old);
const sentinel=path.join(profile,'synthetic-existing.json'),sentinelBytes='{"rows":[-7,29],"protected":true}';fs.writeFileSync(sentinel,sentinelBytes,{flag:'wx'});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,ms=45000){let last;const end=Date.now()+ms;while(Date.now()<end){try{const r=await fn();if(r)return r;}catch(e){last=e;}await sleep(120);}throw Error(label+' timed out '+String(last||''));}
async function native(action,stage){
 const args=['-NoLogo','-NoProfile','-File',path.join(__dirname,'electron-algorithm-native-input.ps1'),'-OwnerPid',String(process.pid),'-Action',action,'-Stage',stage];
 if(action==='PickHotZip')args.push('-Profile',paths.get(stage));
 await new Promise((resolve,reject)=>{
  const child=spawn('pwsh',args,{stdio:['ignore','pipe','pipe']});const timer=setTimeout(()=>{child.kill();reject(Error('Native input timed out '+action));},30000);
  child.stdout.on('data',data=>process.stdout.write(data));child.stderr.on('data',data=>process.stderr.write(data));child.on('error',e=>{clearTimeout(timer);reject(e);});child.on('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('Exact native input failed '+action+' '+stage));});
 });
}
let finished=false;const fail=e=>{console.error('REAL ELECTRON ALGORITHM PRODUCT PROOF FAILURE',e);process.exitCode=1;app.exit(1);};
const timeout=setTimeout(()=>fail(Error('Electron algorithm product proof timeout')),170000);
process.on('unhandledRejection',fail);process.on('uncaughtException',fail);
app.whenReady().then(async()=>{
 const main=await wait('actual primary BrowserWindow',()=>product.primary()),wc=main.webContents;
 app.setAccessibilitySupportEnabled(true);
 wc.on('console-message',(_e,details)=>{if(details?.level==='error'&&/algorithm|plugin|update/i.test(details.message||''))console.error('renderer:',String(details.message).slice(0,220));});
 const evaluate=source=>wc.executeJavaScript(source);
 const nativePkg=async()=> (await evaluate('electronAPI.pluginExternalList()')).packages.find(row=>row.manifest.id===id);
 const state=()=>evaluate('DKDSPlugins.manager.get('+JSON.stringify(id)+')');
 await wait('actual plugin manager and active imported SDK',()=>evaluate('!!window.DKDSPluginManagerUI&&!!DKDSPlugins.manager.get('+JSON.stringify(id)+')?.active&&!DKDSPlugins.startupState().deferredPending'));
 await evaluate(`(async()=>{for(const row of DKDSPlugins.manager.list())if(row.window?.activity)await DKDSPlugins.manager.setPrewarm(row.id,false);return true;})()`);
 await wait('only actual primary after prewarm reconciliation',()=>BrowserWindow.getAllWindows().length===1);
 main.setTitle(title);main.show();main.focus();
 await evaluate(`(()=>{window.__algorithmClicks=[];document.addEventListener('click',event=>{
  if(!event.isTrusted)return;
  const hit=event.target.closest?.('#pluginManagerInstallBtn')?'install':event.target.closest?.('.dkds-dialog [data-dialog-action="confirm"]')?'confirm':event.target.closest?.('[data-plugin-id="${id}"] .plugin-reload-btn')?'retry':null;
  if(hit)window.__algorithmClicks.push(hit);
 },true);window.DKDSPluginManagerUI.open();return true;})()`);
 const initial=await nativePkg();assert.equal(initial.manifest.version,'1.0.0');
 const saved=await evaluate(`(()=>{window.__r=${JSON.stringify(ref)};window.__source=Object.freeze([2,3]);window.__saved=Object.freeze({rows:DKDSScientificAlgorithms.run(__r,__source),provenance:DKDSScientificAlgorithms.provenance(__r)});window.__stale=DKDSCapabilities.localProxy('analysis.algorithm:example-transform:example.cooperative-scale-y@1.0.0');return __saved;})()`);
 assert.deepEqual(saved.rows,[4,6]);
 const projectBefore=await evaluate(`(async()=>{
  const call=(name,args)=>DKDSKernel.call(name,args,{source:'view'}),rawId='cooperative-algorithm-proof-raw',resultId='cooperative-algorithm-proof-result';
  if(await call('data.artifacts.get',{id:rawId})||await call('data.artifacts.get',{id:resultId}))throw Error('Expected new synthetic artifacts only');
  const raw=DKDSData.createTable({id:rawId,name:'Synthetic raw algorithm input',semanticType:'science.transport.iv',metadata:{synthetic:true},columns:[{id:'point',key:'point',name:'Point',values:[0,1]},{id:'value',key:'value',name:'Value',values:__source}]});
  const result=DKDSData.createSeries({id:resultId,name:'Synthetic saved algorithm result',x:[0,1],y:__saved.rows,metadata:{synthetic:true,algorithmRef:__r},lineage:{parents:[rawId],role:'analysis',producer:${JSON.stringify(id)},operation:'synthetic-scale',parameters:{algorithmRef:__r}}});
  await call('data.artifacts.upsert',{artifact:raw,label:'Synthetic algorithm raw input'});
  await call('data.artifacts.upsert',{artifact:result,label:'Synthetic algorithm saved result'});
  window.__projectAlgorithmProofRead=async()=>{
   const raw=await call('data.artifacts.get',{id:rawId}),result=await call('data.artifacts.get',{id:resultId});
   if(!raw||!result||JSON.stringify(Array.from(raw.columns[1].values))!=='[2,3]'||JSON.stringify(Array.from(result.y))!=='[4,6]'||result.metadata.algorithmRef?.version!=='1.0.0'||result.lineage.parameters.algorithmRef?.version!=='1.0.0'||!result.lineage.parents.includes(rawId))throw Error('Synthetic raw/result lineage unavailable');
   const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
   return JSON.stringify(canonical({raw,result,projects:await call('project.list',{})}));
  };return await window.__projectAlgorithmProofRead();
 })()`);
 assert.ok(projectBefore.includes('cooperative-algorithm-proof-result'));
 async function click(action,stage,count){
  main.setTitle(title);main.focus();
  if(action==='Retry')await evaluate('(async()=>{await DKDSPlugins.manager.refresh({includeExternal:true,reason:"algorithm-proof-retry"});DKDSPluginManagerUI.open();return true;})()');
  if(action==='Retry')await wait('actual visible manager refresh settled',()=>evaluate('!document.querySelector("#pluginManagerSummaryRefreshBtn")?.disabled'));
  const selector=action==='Install'?'#pluginManagerInstallBtn':action==='Confirm'?'.dkds-dialog [data-dialog-action="confirm"]':'[data-plugin-id="'+id+'"] .plugin-reload-btn',label=action==='Install'?'安装插件':action==='Confirm'?'更新插件':'应用更新';
  let last='',stable='',since=0;
  await wait('settled visible exact DOM '+action,async()=>{
   const shape=await evaluate(`(()=>{const nodes=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(n=>n.isConnected&&n.getClientRects().length);if(nodes.length!==1)return {count:nodes.length,enabled:false,label:false,hit:false,point:''};const b=nodes[0];if(${action==='Retry'})b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect(),label=b.textContent.trim()===${JSON.stringify(label)},hit=r.width>12&&r.height>10&&b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));return {count:1,enabled:!b.disabled,label,hit,point:hit?JSON.stringify([r.left+r.width/2,r.top+r.height/2]):''};})()`);
   const diagnostic=JSON.stringify({count:shape.count,enabled:shape.enabled,label:shape.label,hit:shape.hit});if(diagnostic!==last){last=diagnostic;console.log('DKDS_ELECTRON_ACTION_DOM '+action+' '+diagnostic);}
   if(shape.count!==1||!shape.enabled||!shape.label||!shape.hit){stable='';return false;}
   if(shape.point!==stable){stable=shape.point;since=Date.now();return false;}
   return Date.now()-since>=350;
  });
  await native(action,stage);
  const name=action.toLowerCase();await wait('actual trusted DOM '+action,()=>evaluate('window.__algorithmClicks.filter(x=>x==='+JSON.stringify(name)+').length==='+count));
 }
 async function update(stage,version,count){
  currentStage=stage;lastChoice=null;
  await click('Install',stage,count);await native('PickHotZip',stage);
  await wait('actual original native picker returned',()=>lastChoice?.stage===stage);
  assert.equal(lastChoice.canceled,false);assert.equal(lastChoice.exact,true);assert.equal(lastChoice.count,1);
  let last='';
  await wait('actual exact ZIP confirmation',async()=>{
   const shape=await evaluate(`(()=>{const out={visible:0,title:0,name:0,id:0,exact:0,error:0,code:''};for(const d of document.querySelectorAll('.dkds-dialog')){if(!d.getClientRects().length)continue;out.visible++;const title=d.querySelector('.dkds-dialog-title')?.textContent?.trim(),values=[...d.querySelectorAll('.dkds-dialog-meta dd')].map(n=>n.textContent.trim()),name=values.includes('Cooperative Algorithm QA v${version}'),id=values.includes(${JSON.stringify(id)}),correct=title==='更新插件';if(correct)out.title++;if(name)out.name++;if(id)out.id++;if(correct&&name&&id&&d.querySelector('[data-dialog-action="confirm"]'))out.exact++;if(d.classList.contains('dkds-dialog-error')){out.error++;const code=d.querySelector('.dkds-dialog-details pre')?.textContent?.trim();if(['PLUGIN_PACKAGE_INVALID','PLUGIN_INSTALL_FAILED','PLUGIN_INSTALL_STATE_CHANGED','PLUGIN_VERSION_NOT_NEWER','PLUGIN_DEPENDENCY_MISSING'].includes(code))out.code=code;}}return out;})()`);
   const encoded=JSON.stringify(shape);if(encoded!==last){last=encoded;console.log('DKDS_ELECTRON_CONFIRM_SHAPE '+stage+' '+encoded);}
   if(shape.exact>1)throw Error('Ambiguous exact synthetic ZIP confirmation');
   return shape.exact===1;
  });
  await click('Confirm',stage,count);
 }
 await update('bad','1.1.0',1);
 await wait('actual old active rollback',async()=>{const r=await state();return r?.version==='1.0.0'&&r.active&&r.hotUpdateState==='rollback';});
 assert.equal((await nativePkg()).packageGeneration,initial.packageGeneration);assert.equal(await evaluate('window.__algorithmProofRaw'),2);assert.deepEqual(await evaluate('DKDSScientificAlgorithms.run(__r,__source)'),[4,6]);
 assert.equal(await evaluate('window.__projectAlgorithmProofRead()'),projectBefore,'actual project raw/result/lineage after failed candidate');
 await evaluate('(()=>{window.__oldPromise=DKDSScientificAlgorithms.run(__r,{rows:__source});return true})()');
 await update('good','1.2.0',2);
 await wait('active run held staged candidate',async()=>{const r=await state();return r?.version==='1.0.0'&&r.active&&r.hotUpdateState==='deferred-active';});
 assert.equal((await nativePkg()).packageGeneration,initial.packageGeneration);assert.equal(await evaluate('window.__algorithmProofRaw'),2);
 assert.equal(await evaluate('window.__projectAlgorithmProofRead()'),projectBefore,'actual project raw/result/lineage while old computation runs');
 assert.deepEqual(await evaluate('(async()=>{window.__algorithmProofResolve();return await window.__oldPromise})()'),[4,6]);
 await click('Retry','good',1);
 await wait('real approved pending action committed',async()=>{const r=await state();return r?.version==='1.2.0'&&r.active&&!r.pendingVersion;});
 const next=await nativePkg();assert.equal(next.packageGeneration,generation(good));assert.equal(main.webContents,wc);assert.equal(await evaluate('window.__algorithmProofRaw'),3);
 const result=await evaluate(`(async()=>{let refused=false;try{__stale.run(__source);}catch{refused=true;}const next={...__r,version:'1.2.0'};return {refused,rows:DKDSScientificAlgorithms.run(next,__source),rpc:await DKDSCapabilities.invoke('analysis.algorithm:example-transform:example.cooperative-scale-y@1.2.0','run',__source),oldStatus:DKDSScientificAlgorithms.diagnose(__r).status,saved:__saved,source:__source,clicks:window.__algorithmClicks};})()`);
 assert.equal(result.refused,true);assert.deepEqual(result.rows,[6,9]);assert.deepEqual(result.rpc,[6,9]);assert.equal(result.oldStatus,'missing-version');assert.deepEqual(result.saved,saved);assert.deepEqual(result.source,[2,3]);assert.deepEqual(result.clicks,['install','confirm','install','confirm','retry']);
 assert.equal(fs.readFileSync(sentinel,'utf8'),sentinelBytes);
 assert.equal(await evaluate('window.__projectAlgorithmProofRead()'),projectBefore,'actual project raw/result/lineage after committed candidate');
 console.log('WINDOWS ELECTRON REAL USER ALGORITHM HOT PROOF PASS: physical manager/chooser/confirmation and one physical pending retry, exact native ZIP generation, old callback rollback and actual project raw/result lineage unchanged, active registry/RPC output.');
 finished=true;clearTimeout(timeout);app.exit(0);
}).catch(fail);
app.on('will-quit',()=>{for(const dir of [profile,zipDir])try{fs.rmSync(dir,{recursive:true,force:true});}catch{}});
