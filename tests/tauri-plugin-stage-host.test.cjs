'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'src/core/host/tauri-plugin-stage-host.js'),'utf8');
function fixture(main,result,catalog=[]){
  const calls=[];
  const window={DKDSNativeProductPolicy:require('../src/product/native-analysis-policy'),DKDS_BUILTIN_PLUGINS:catalog,...(main?{DKDSTauriProjectHost:{}}:{}),__TAURI__:{core:{invoke(...args){calls.push(args);return Promise.resolve(typeof result==='function'?result(...args):result);}}}};
  const added=[];
  window.addEventListener=window.removeEventListener=()=>{};
  window.DKDSPluginContract={validateManifest:()=>({ok:true})};
  const document={createElement:()=>({dataset:{},remove(){}}),head:{appendChild(script){added.push(script);script.onload();}}};
  vm.runInNewContext(source,{window,document});
  return {host:window.DKDSTauriPluginStageHost,calls,added};
}
const click={type:'click',currentTarget:{id:'pluginManagerInstallBtn'},isTrusted:true};

test('not present in the web client or a dedicated Tauri window',()=>{
  assert.equal(fixture(false,null).host,undefined);
});
test('a real plugin-manager button asks only for the native picker, not a path or bytes',async()=>{
  const selected={id:'com.example.test',version:'1.0.0',assets:1};
  const {host,calls}=fixture(true,selected);
  assert.equal(await host.choose(click),selected);
  assert.deepEqual(calls,[['plugin_zip_install']]);
});
test('cancel and synthetic requests do not start another path or install executable code',async()=>{
  const {host,calls}=fixture(true,null);
  assert.equal(await host.choose({...click,isTrusted:false}),null);
  assert.equal(await host.choose({...click,currentTarget:{id:'other'}}),null);
  assert.deepEqual(calls,[]);
  assert.equal(await host.choose(click),null);
  assert.deepEqual(calls,[['plugin_zip_install']]);
});


test('startup lists only native-installed packages, and loads only scripts addressed by the native scheme',async()=>{
  const {host,calls,added}=fixture(true,{packages:[],errors:[]});
  assert.deepEqual(await host.list(),{packages:[],errors:[]});
  assert.deepEqual(calls,[['plugin_zip_list']]);
  const scriptBase='http://dkds-plugin.localhost/'+ 'a'.repeat(48)+'/';
  const pkg={manifest:{id:'org.example.plugin'},files:{'entry.js':'never inline'},scriptBase};
  assert.doesNotThrow(()=>host.preflight(pkg,[],new Set()));
  assert.throws(()=>host.preflight({...pkg,scriptBase:'http://example.com/'},[],new Set()));
  assert.throws(()=>host.preflight(pkg,['ORG.EXAMPLE.PLUGIN'],new Set()));
  assert.throws(()=>host.loadScript(pkg,'../entry.js'));
  assert.throws(()=>host.loadScript(pkg,'else.js'));
  assert.equal(added.length,0);
  await host.loadScript(pkg,'entry.js');
  assert.equal(added.length,1);
  assert.equal(added[0].src,scriptBase+'entry.js');
  assert.equal(added[0].crossOrigin,'anonymous');
  assert.equal(added[0].textContent,undefined);
});

test('update pending does not load or activate new scripts in the existing renderer',async()=>{
  const {host,calls}=fixture(true,{restartRequired:true,pendingVersion:'1.1.0'});
  const row=await host.finishInstall(click,{loadExternalEntries(){assert.fail('loaded before restart');}});
  assert.equal(row.installationKind,'external');
  assert.equal(row.requiresRestart,true);
  assert.equal(row.pendingVersion,'1.1.0');
  assert.deepEqual(calls,[['plugin_zip_install']]);
});

test('native uninstall accepts a trusted manager click and sends the ID only',async()=>{
  const {host,calls}=fixture(true,true);
  const remove={type:'click',isTrusted:true,currentTarget:{classList:{contains:s=>s==='plugin-uninstall-btn'}}};
  assert.equal(await host.uninstall({...remove,isTrusted:false},'org.example'),false);
  assert.equal(await host.uninstall(remove,'../path'),false);
  assert.equal(await host.uninstall(click,'org.example'),false);
  assert.deepEqual(calls,[]);
  assert.equal(await host.uninstall(remove,'org.example'),true);
  assert.equal(calls[0][0],'plugin_zip_uninstall');
  assert.equal(JSON.stringify(calls[0][1]),'{"id":"org.example"}');
});

test('browsing requires a real manager click and sends no path, URL or shell command',async()=>{
  const {host,calls}=fixture(true,true);
  const event={type:'click',isTrusted:true,currentTarget:{id:'pluginManagerOpenFolderBtn'}};
  assert.equal(await host.openFolder({...event,isTrusted:false}),false);
  assert.equal(await host.openFolder(click),false);
  assert.deepEqual(calls,[]);
  assert.equal(await host.openFolder(event),true);
  assert.deepEqual(calls,[['plugin_zip_open_folder']]);
  const dedicated=JSON.parse(fs.readFileSync(path.join(root,'src-tauri/capabilities/dedicated-activity.json')));
  assert(!dedicated.permissions.includes('allow-plugin-zip-open-folder'));
});

test('plugin export passes only the visible card ID after a trusted click',async()=>{
  const {host,calls}=fixture(true,{id:'builtin.demo',version:'2.1.0'});
  const event={type:'click',isTrusted:true,currentTarget:{classList:{contains:s=>s==='plugin-export-btn'}}};
  assert.equal(await host.exportZip({...event,isTrusted:false},'builtin.demo'),null);
  assert.equal(await host.exportZip(event,'../../project.dkplugin'),null);
  assert.equal(await host.exportZip(click,'builtin.demo'),null);
  assert.deepEqual(calls,[]);
  assert.equal((await host.exportZip(event,'builtin.demo')).version,'2.1.0');
  assert.equal(calls[0][0],'plugin_zip_export');
  assert.equal(JSON.stringify(calls[0][1]),'{"id":"builtin.demo"}');
  const dedicated=JSON.parse(fs.readFileSync(path.join(root,'src-tauri/capabilities/dedicated-activity.json')));
  assert(!dedicated.permissions.includes('allow-plugin-zip-export'));
});

test('Tauri locates exact algorithm versions by querying native manifest-only inventory',async()=>{
  const catalog=require('../desktop/algorithm-package-catalog');
  const manifest=(id,dependencies=[])=>({id,name:id,version:'1.0.0',algorithmProvides:[
    {category:'peak',id:'measurement',version:'1.0.0',title:'Measure'}
  ],pluginDependencies:dependencies.map(id=>({id}))});
  const packages=[
    {source:'builtin',current:true,installed:true,manifest:manifest('builtin.peak')},
    {source:'external',current:true,installed:true,manifest:manifest('local.active',['builtin.peak'])},
    {source:'external',current:true,installed:true,manifest:manifest('local.unready',['missing.provider'])}
  ];
  const calls=[],window={DKDSNativeProductPolicy:require('../src/product/native-analysis-policy'),DKDSTauriProjectHost:{},DKDSAlgorithmPackageCatalog:catalog,__TAURI__:{core:{invoke(...args){calls.push(args);return packages;}}}};
  vm.runInNewContext(source,{window,document:{}});
  const host=window.DKDSTauriPluginStageHost,ref='peak/measurement@1.0.0';
  const result=await host.algorithmCatalog(ref);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),catalog.catalog(packages,ref,new Set(packages.map(row=>row.manifest.id))));
  assert.deepEqual(result.candidates.map(row=>[row.pluginId,row.ready]),[['local.active',true],['builtin.peak',true],['local.unready',false]]);
  assert.equal((await host.algorithmCatalog({category:'peak',algorithmId:'measurement',algorithmVersion:'9.9.9'})).count,0);
  assert.deepEqual(calls,[['plugin_algorithm_manifest_catalog'],['plugin_algorithm_manifest_catalog']]);
});

test('native reviewed pending package forwards exact SHA-256 identity to cooperative Core update',async()=>{
 const pkg={id:'external.tool',pendingVersion:'1.1.0',packageDigest:'a'.repeat(64),restartRequired:true};
 const {host,calls}=fixture(true,pkg);let seen;
 await host.finishInstall(click,{stagePendingHotUpdate(...args){seen=args;return {hotUpdateState:'pending'};}});
 assert.deepEqual(seen,[pkg.id,pkg.pendingVersion,pkg.packageDigest]);assert.deepEqual(calls,[['plugin_zip_install']]);
});

test('signed Pulse startup admits only exact native package and receipt, never generic bundled override',async()=>{
 const id='com.dkds.tools.pulse-sampler',digest='d'.repeat(64),scriptBase='http://dkds-plugin.localhost/'+ 'a'.repeat(48)+'/';
 const pkg={manifest:{id,version:'2.0.0',scripts:['plugin.js']},files:{'plugin.js':'sealed'},scriptBase};
 const {host,calls,added}=fixture(true,{packages:[pkg],trialIds:[id],digest},[{id}]);
 assert.throws(()=>host.preflight(pkg,[id],new Set(),'override'));
 const result=await host.signedPulse.list();
 assert.equal(result.packages[0],pkg);assert.ok(Object.isFrozen(pkg.manifest)&&Object.isFrozen(pkg.files));
 assert.doesNotThrow(()=>host.preflight(pkg,[id],new Set(),'override'));
 assert.throws(()=>host.preflight({...pkg},[id],new Set(),'override'));
 assert.equal(host.signedPulsePackageDigest(pkg),digest);assert.equal(host.signedPulsePackageDigest({...pkg}),null);
 assert.throws(()=>host.preflight(pkg,[id],new Set(),'external'));
 await host.loadScript(pkg,'plugin.js');assert.equal(added[0].dataset.dkdsPackageSource,'override');
 await assert.rejects(host.signedPulse.settle('9.0.0',true),/receipt stale/);
 await host.signedPulse.settle('2.0.0',true);
 assert.deepEqual(JSON.parse(JSON.stringify(calls)),[
 ['activity_signed_bundled_startup',{request:{operation:'list'}}],
 ['activity_signed_bundled_startup',{request:{operation:'settle',version:'2.0.0',digest,scriptBase,keep:true}}]]);
});

test('product Pulse manager action stays dormant without compiled trust and stages only exact native approval',async()=>{
  const id='com.dkds.tools.pulse-sampler',digest='a'.repeat(64),v='1.9.34',seen=[];
  let enabled=false,answer={approved:true,version:v,sha256:digest};
  const {host,calls}=fixture(true,(_name,args)=>{
    switch(args.request.operation){
      case 'list':return {packages:[],trialIds:[],productAvailable:enabled};
      case 'check':return {available:true,version:v,sha256:digest};
      case 'install':return answer;
    }
  },[{id}]);
  const click={type:'click',isTrusted:true,currentTarget:{classList:{contains:x=>x==='plugin-signed-pulse-update-btn'}}};
  const core={stagePendingHotUpdate(...args){seen.push(args);return {hotUpdateState:'applied'};}};
  await host.signedPulse.list();
  assert.equal(host.signedPulse.productAvailable,false);
  assert.equal(await host.signedPulse.checkAndStage(click,core),null);assert.equal(calls.length,1);
  enabled=true;await host.signedPulse.list();
  assert.equal(await host.signedPulse.checkAndStage({...click,isTrusted:false},core),null);assert.equal(calls.length,2);
  answer={cancelled:true};assert.equal(await host.signedPulse.checkAndStage(click,core),null);assert.equal(seen.length,0);
  answer={approved:true,version:v,sha256:'b'.repeat(64)};
  await assert.rejects(host.signedPulse.checkAndStage(click,core),/授权身份不符/);assert.equal(seen.length,0);
  answer={approved:true,version:v,sha256:digest};
  assert.equal((await host.signedPulse.checkAndStage(click,core)).hotUpdateState,'applied');
  assert.deepEqual(seen,[[id,v,digest]]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1)[1])),{request:{operation:'install',version:v,sha256:digest}});
});

test('resource retry is absent without one exact trusted owning-card click and local activation',async()=>{
  const id='com.dkts.keithley-4200',calls=[];let capture;
  const document={addEventListener:(type,fn,capturePhase)=>{assert.equal(type,'click');assert.equal(capturePhase,true);capture=fn;}};
  const navigator={userActivation:{isActive:true}},window={document,navigator,DKDSTauriProjectHost:{},DKDS_BUILTIN_PLUGINS:[],
    __TAURI__:{core:{invoke:(...args)=>{calls.push(args);return Promise.resolve(true);}}}};
  vm.runInNewContext(source,{window});
  const host=window.DKDSTauriPluginStageHost;
  const card={dataset:{pluginId:id}},button={disabled:false,closest:()=>card},target={closest:()=>button};
  assert.equal(await host.resourceRetry(id),false);
  capture({isTrusted:false,target});assert.equal(await host.resourceRetry(id),false);
  capture({isTrusted:true,target});assert.equal(await host.resourceRetry('other'),false);assert.equal(await host.resourceRetry(id),false);
  capture({isTrusted:true,target});navigator.userActivation.isActive=false;assert.equal(await host.resourceRetry(id),false);
  navigator.userActivation.isActive=true;capture({isTrusted:true,target});assert.equal(await host.resourceRetry(id),true);assert.equal(await host.resourceRetry(id),false);
  assert.equal(calls.length,1);assert.equal(calls[0][0],'plugin_resource_retry');assert.equal(calls[0][1].pluginId,id);
  assert.equal(await fixture(true,null).host.resourceRetry(id),false);
});
