const fs = require('fs');
const vm = require('vm');
const path = require('path');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const store = new Map();
const localStorage = {
  getItem:key => store.has(key) ? store.get(key) : null,
  setItem:(key,value) => store.set(key,String(value)),
  removeItem:key => store.delete(key),
};

const sandbox = {
  console,
  localStorage,
  setTimeout,
  clearTimeout,
  CustomEvent: class CustomEvent { constructor(type, init={}) { this.type=type; this.detail=init.detail; } },
};
sandbox.DKDSPerformance={
  memoWeak(_namespace,_target,_key,compute){sandbox.performanceRuntimeCalls+=1;return compute();},
  memo(_namespace,_key,compute){sandbox.performanceRuntimeCalls+=1;return compute();},
  stage(_namespace,_revision,_key,compute){sandbox.performanceRuntimeCalls+=1;return compute();},
  measure(_namespace,compute){sandbox.performanceRuntimeCalls+=1;return compute();},
  trimPrefix(){return null;}
};
sandbox.performanceRuntimeCalls=0;
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.document = {
  querySelector:()=>null,
  querySelectorAll:()=>[],
  createElement:()=>{ throw new Error('DOM should not be needed in kernel lifecycle test'); },
  head:{ appendChild(){} }
};
sandbox.window.dispatchEvent=()=>{};

const source = fs.readFileSync(path.join(__dirname,'..','src','generated','runtime','plugin-kernel.js'),'utf8');
const managerUi = fs.readFileSync(path.join(__dirname,'..','src','core','plugins','manager-ui.js'),'utf8');
assert(managerUi.includes("PLUGIN_TYPE_ORDER=['foundation','data','algorithm','workbench','task','tool','theme','extension','developer']"),'Plugin Manager must render explicit capability/domain sections instead of only builtin/user source groups.');
assert(!managerUi.includes("label:'系统插件'")&&!managerUi.includes("label:'用户插件'"),'Plugin Manager must not use source-only sections as its primary information architecture.');
assert(managerUi.includes('const groupId=pluginTypeMeta(plugin).id')&&!managerUi.includes("plugin.source==='builtin'?'system':'user'"),'Plugin cards must mount into the explicit pluginType section rather than the legacy source group.');
assert(managerUi.includes('resourceCards?.renderResourceStatus(resourceOwners,resourceGeneration)'),'The plugin manager must supply owning cards and the current generation to native resource rendering.');
// Exercise the actual manager's resource selection/deduplication and polling
// function against synthetic native status only; card painting is a recording
// seam, while the existing hosted browser fixture covers the DOM itself.
async function verifyResourceManager(){
  const resourceSource=fs.readFileSync(path.join(__dirname,'../src/core/plugins/manager-resource-cards.js'),'utf8');
  const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8');
  const moduleIndex=html.indexOf('core/plugins/manager-resource-cards.js');
  assert(moduleIndex>=0&&moduleIndex<html.indexOf('core/plugins/manager-ui.js'),'Resource module must load before the actual manager.');
  const start=resourceSource.indexOf('  const resourceLabels=Object.freeze(');
  const end=resourceSource.indexOf('  function begin(',start);
  assert(start>=0&&end>start,'Shared resource status runtime must be present.');
  let visible=true,reads=0,rows=[],deferred=false,waiters=[],timers=[];
  const state={resourceGeneration:1,resourceTimer:null,resourceRefresh:null,resourceRetrying:new Set(),resourceRetryCompleted:new Set(),busy:new Set()};
  const cards=new Map([['owner',{isConnected:true}],['other',{isConnected:true}],['detached',{isConnected:false}]]);
  const seen=[];
  const ctx={state,managerVisible:()=>visible,console,
    setTimeout:(callback,delay)=>{timers.push({callback,delay});return timers.length;},clearTimeout:()=>{},
    bridge:{read:()=>{reads++;return deferred?new Promise(resolve=>waiters.push(resolve)):Promise.resolve(rows);},retry:null},
    record:(card,id,states)=>seen.push({correct:cards.get(id)===card,id,states:Array.from(states)})};
  vm.runInNewContext(resourceSource.slice(start,end)+`
resourceBridge=()=>bridge;
paintResourceCard=(card,id,statuses)=>record(card,id,statuses);
globalThis.windowResource=renderResourceStatus;
globalThis.retryForResourceProof=canRetryResources;`,ctx);
  assert(ctx.retryForResourceProof(['installed','failed']),'A failed second recipe must remain manually retryable while the first is ready.');
  assert(ctx.retryForResourceProof(['installed','unavailable']),'Unavailable second recipe must remain retryable.');
  assert(!ctx.retryForResourceProof(['installed','installed']),'Ready resources must not be rerun.');
  assert(!ctx.retryForResourceProof(['failed','installing'])&&!ctx.retryForResourceProof(['unavailable','retrying']),'No extra retry during the active recipe install.');
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  rows=[{pluginId:'owner',state:'installed'},{pluginId:'owner',state:'installed'},{pluginId:'owner-extra',state:'failed'},{pluginId:'other',state:'constructor'},{pluginId:'detached',state:'failed'},null,{pluginId:123,state:'failed'}];
  ctx.windowResource(cards,1);await flush();
  assert(seen.length===1&&seen[0].correct&&seen[0].id==='owner'&&seen[0].states.join(',')==='installed','Native rows must resolve only the exact connected owner, deduplicate, and ignore unrecognized states.');
  assert(timers.length===0,'Terminal resource states must not schedule a scan.');
  seen.length=0;rows=[{pluginId:'other',state:'failed'}];await state.resourceRefresh();
  assert(seen.length===2&&seen.every(row=>row.correct)&&seen[0].id==='owner'&&!seen[0].states.length&&seen[1].id==='other'&&seen[1].states.join(',')==='failed','Resource removal must clear only previously painted owners, while replacement status remains bound to the correct card.');
  rows=[{pluginId:'other',state:'installing'}];await state.resourceRefresh();
  assert(timers.at(-1).delay===2000,'In-progress resources must retain prompt polling.');
  visible=false;const priorReads=reads;await timers.at(-1).callback();
  assert(reads===priorReads,'Hidden manager must not query native status.');
  visible=true;seen.length=0;deferred=true;
  const stale=state.resourceRefresh();state.resourceGeneration=2;ctx.windowResource(cards,2);await flush();
  assert(waiters.length===2,'Synthetic generations must both reach asynchronous status read.');
  waiters[0]([{pluginId:'owner',state:'installed'}]);await stale;await flush();
  assert(!seen.length,'Out-of-date resource reads must not paint any card.');
  waiters[1]([{pluginId:'other',state:'failed'}]);await flush();
  assert(seen.length===1&&seen[0].correct&&seen[0].id==='other','The current resource result must remain visible to its owning card.');
  // The real Core translation engine must translate every resource affordance.
  const tables=[];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/core/ui/language-en.js'),'utf8'),{window:{DKDSLanguage:{register:(_id,table)=>tables.push(table)}}});
  const translator=require('../src/core/ui/language-translate.js').create();translator.build(tables);
  for(const label of ['资源已就绪','资源等待空闲','资源等待插件','需在设备上安装','资源下载中','资源安装中','资源重试中','资源安装失败','资源不可用','重试资源','重新尝试安装此插件的配套资源','重试安装此插件的资源'])
    assert(!/[\u3400-\u9fff]/.test(translator.translate(label)),`Untranslated resource control: ${label}`);
}

assert(!/keithley|kxci|4200|\bdkts\b|\btest studio\b/i.test(managerUi),'The shared Plugin Manager must not contain product-specific resource presentation.');
vm.runInNewContext(source,sandbox,{filename:'plugin-kernel.js'});
const P=sandbox.DKDSPlugins;

let value=7;
let activations=0;
let performanceComputes=0;
const tab={pluginState:{}};

P.define({
  id:'test.stateful',pluginType:'extension',name:'Stateful',version:'1.0.0',enabled:true,apiVersion:'1.19.0'
},async ctx=>{
  activations++;
  if(activations===1){
    assert(ctx.performance.memo('undefined','key',()=>{performanceComputes+=1;return undefined;})===undefined,'memo must preserve undefined results.');
    assert(ctx.performance.memoWeak('null',{},'key',()=>{performanceComputes+=1;return null;})===null,'memoWeak must preserve null results.');
    assert(ctx.performance.stage('undefined-stage',1,'key',()=>{performanceComputes+=1;return undefined;})===undefined,'stage must preserve undefined results.');
    assert(ctx.performance.measure('undefined-measure',()=>{performanceComputes+=1;return undefined;})===undefined,'measure must preserve undefined results.');
  }
  ctx.project.registerSlice('settings',{
    serialize:()=>({schema:1,value}),
    restore:data=>{if(data&&Number.isFinite(data.value))value=data.value;},
    reset:()=>{value=-1;}
  });
  ctx.registry.add('analysis.providers','stateful',{id:'stateful'});
  return {};
});


let migrationMarker='stale';
P.define({
  id:'test.project-slice-reset',pluginType:'extension',name:'Project Slice Reset',version:'1.0.0',enabled:true,apiVersion:'1.19.0'
},async ctx=>{
  ctx.project.registerSlice('workspace',{
    serialize:()=>({marker:migrationMarker}),
    restore:data=>{migrationMarker=data?.marker||'empty-slice';},
    reset:()=>{migrationMarker='reset';}
  });
  return {};
});

P.define({
  id:'test.default-off',pluginType:'extension',name:'Default Off',version:'1.0.0',enabled:false,apiVersion:'1.19.0'
},async ctx=>{
  ctx.registry.add('analysis.providers','default-off',{id:'default-off'});
  return {};
});

P.define({
  id:'test.error',pluginType:'extension',name:'Broken',version:'1.0.0',enabled:false,apiVersion:'1.19.0'
},async ctx=>{
  ctx.registry.add('analysis.providers','broken-partial',{id:'broken-partial'});
  throw new Error('expected activation failure');
});


P.define({
  id:'test.system',name:'System Foundation',version:'1.0.0',enabled:true,apiVersion:'1.19.0',pluginType:'foundation',source:'builtin',systemCritical:true
},async()=>({}));

P.define({
  id:'test.windowed',name:'Windowed',version:'1.0.0',enabled:true,apiVersion:'1.19.0',pluginType:'task',
  window:{activity:'windowed',prewarm:false,reuse:true,persistence:'project'}
},async()=>({}));

P.define({
  id:'test.duplicate',pluginType:'extension',name:'Duplicate provider',version:'1.0.0',enabled:false,apiVersion:'1.19.0'
},async ctx=>{
  ctx.registry.add('analysis.providers','stateful',{id:'stateful'});
  return {};
});

P.configure({
  getActiveProjectTab:()=>tab,
  captureActiveProjectTab:()=>{tab.pluginState=P.project.serialize(tab.pluginState||{});},
  setStatus:()=>{}
});

(async()=>{
  await verifyResourceManager();
  await P.activateAll();
  assert(sandbox.performanceRuntimeCalls===4,'Performance facade must call each Core method once.');
  assert(performanceComputes===4,'Nullish compute results must not cause a second execution.');
  assert(P.manager.get('test.stateful').active,'default-enabled plugin should activate');
  assert(!P.manager.get('test.default-off').active,'default-disabled plugin should stay inactive');
  P.project.restore({});
  assert(migrationMarker==='reset','activating into a brand-new tab with no slice must reset plugin memory instead of inheriting stale state.');
  P.project.restore({'test.project-slice-reset':{workspace:{marker:'canonical-slice'}}});
  assert(migrationMarker==='canonical-slice','runtime restore must consume the canonical namespaced plugin slice.');
  migrationMarker='stale-again';
  P.project.restore({});
  assert(migrationMarker==='reset','restoring a blank canonical project must reset all missing plugin slices.');

  value=23;
  await P.manager.disable('test.stateful');
  assert(!P.manager.get('test.stateful').enabled,'disable should persist desired state');
  assert(!P.manager.get('test.stateful').active,'disable should deactivate immediately');
  assert(tab.pluginState['test.stateful'].settings.value===23,'disable must capture plugin project state before cleanup');

  value=0;
  await P.manager.enable('test.stateful');
  assert(P.manager.get('test.stateful').active,'enable should reactivate immediately');
  assert(value===23,'enable should restore current project plugin state');
  assert(activations===2,'stateful plugin should have activated twice');

  await P.manager.reload('test.stateful');
  assert(P.manager.get('test.stateful').active,'reload should leave plugin active');
  assert(activations===3,'reload should reactivate plugin');

  await P.manager.enable('test.default-off');
  assert(P.manager.get('test.default-off').active,'user should be able to enable default-off plugin');

  let failed=false;
  try { await P.manager.enable('test.error'); } catch { failed=true; }
  assert(failed,'activation error should reject manager enable');
  assert(P.manager.get('test.error').status==='error','failed plugin should show error status');
  assert(P.manager.get('test.error').enabled,'failed enable remains desired enabled state for retry');
  const leaked=(P.diagnostics().registries['analysis.providers']||[]).some(row=>row.pluginId==='test.error');
  assert(!leaked,'failed activation must roll back partial contributions before retry');

  let duplicateFailed=false;
  try { await P.manager.enable('test.duplicate'); } catch (err) { duplicateFailed=/already owned by test\.stateful/.test(err.message); }
  assert(duplicateFailed,'globally addressed provider ids must be unique across plugins');
  const statefulProviders=(P.diagnostics().registries['analysis.providers']||[]).filter(row=>row.id==='stateful');
  assert(statefulProviders.length===1&&statefulProviders[0].pluginId==='test.stateful','duplicate provider activation must not replace the original owner');

  const system=P.manager.get('test.system');
  assert(system.systemLocked===true&&system.enabled===true,'built-in system/foundation plugins must be exposed as force-enabled system entries.');
  let systemDisableRejected=false;try{await P.manager.disable('test.system');}catch{systemDisableRejected=true;}
  assert(systemDisableRejected&&P.manager.get('test.system').enabled,'system functionality must retain a disabled-looking toggle contract but reject disable requests.');

  const windowed=P.manager.get('test.windowed');
  assert(windowed.pluginType==='task','plugin manager state must expose the SDK-declared pluginType category.');
  assert(P.manager.get('test.stateful').pluginType==='extension','plugin manager must expose the manifest-declared current pluginType.');
  assert(windowed.hasWindow,'windowed plugin should expose an independent-window state row');
  assert(windowed.prewarmDefault===false&&windowed.prewarmEnabled===false,'built-in/default prewarm=false should remain off until user opts in');
  P.manager.setPrewarm('test.windowed',true);
  assert(P.manager.get('test.windowed').prewarmEnabled===true,'user must be able to enable prewarm from plugin manager');
  assert(JSON.parse(store.get(P.manager.prewarmStorageKey))['test.windowed']===true,'prewarm preference should persist separately from enable/disable');
  P.manager.setPrewarm('test.windowed',false);
  assert(P.manager.get('test.windowed').prewarmEnabled===false,'user must be able to disable prewarm again');

  const saved=JSON.parse(store.get(P.manager.storageKey));
  assert(saved['test.stateful']===true,'enabled preference should persist to localStorage');
  assert(saved['test.default-off']===true,'default-off override should persist');

  await P.manager.resetPreferences();
  assert(P.manager.get('test.stateful').active,'reset should restore manifest default enabled state');
  assert(!P.manager.get('test.default-off').active,'reset should restore manifest default disabled state');
  assert(P.manager.get('test.windowed').prewarmEnabled===false,'reset should restore manifest default prewarm state');

  console.log('Plugin manager lifecycle/state-preservation tests passed.');
})().catch(err=>{console.error(err);process.exit(1);});
