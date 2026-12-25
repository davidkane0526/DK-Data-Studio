'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=leaf=>fs.readFileSync(path.join(__dirname,'..',leaf),'utf8');
const host=source('src/core/host/tauri-plugin-stage-host.js'),sdk=source('src/core/plugins/package-check-runtime.js');
const ID='com.dkts.keithley-4200';
const bundle=[{id:ID,manifest:{id:ID}}],scriptBase='http://dkds-plugin.localhost/'+'a'.repeat(48)+'/';
const pkg={manifest:{id:ID,version:'0.8.259'},scriptBase,files:{'plugin.js':'/* controlled */'}};
function setup(builtins=bundle,handler=null){
 const calls=[],delays=[];
 const window={DKDSNativeProductPolicy:require('../src/product/native-analysis-policy'),DKDSTauriProjectHost:{},DKDS_BUILTIN_PLUGINS:builtins,
  DKDSPluginContract:{validateManifest:()=>({ok:true})},
  __TAURI__:{core:{invoke:async(command,args)=>{
   calls.push([command,args]);if(handler)return handler(command,args);return args.request.operation==='list'?{packages:[pkg],trialIds:[ID]}:
    args.request.operation==='settle'?{ok:true,package:pkg}:{ok:true};
  }}}};
 const ctx=vm.createContext({window,setTimeout:(resolve,delay)=>{delays.push(delay);resolve();}});vm.runInContext(host,ctx);vm.runInContext(sdk,ctx);
 return {window,calls,delays,adapter:window.DKDSTauriPluginStageHost};
}
test('platform and plugin identity expose official path without exposing bytes, URL or general install',async()=>{
 const {window,calls}=setup();
 assert.equal(window.DKDSPackageCheck.forPlugin('example.other').officialDktsUpdate,null);
 assert.equal(setup([]).window.DKDSPackageCheck.forPlugin(ID).officialDktsUpdate,null);
 const api=window.DKDSPackageCheck.forPlugin(ID).officialDktsUpdate;
 assert.deepEqual(Object.keys(api),['check','install']);
 await api.check();
 await api.install({version:'0.8.259',sha256:'a'.repeat(64),url:'https://example.invalid',package:pkg});
 assert.equal(calls[0][0],'official_dkts_plugin');
 assert.deepEqual(Object.keys(calls[1][1].request),['operation','version','sha256']);
});
test('only the exact native package object can shadow the one bundled DKTS ID',async()=>{
 const {adapter}=setup();
 assert.throws(()=>adapter.preflight(pkg,[ID],new Set(),'override'),/不能替换内置/);
 await adapter.officialDkts.list();
 assert.doesNotThrow(()=>adapter.preflight(pkg,[ID],new Set(),'override'));
 assert.throws(()=>adapter.preflight(pkg,[ID],new Set(),'external'),/不能替换内置/);
 assert.throws(()=>adapter.preflight({...pkg},[ID],new Set(),'override'),/不能替换内置/);
 await adapter.officialDkts.settle('0.8.259',false);
 assert.doesNotThrow(()=>adapter.preflight(pkg,[ID],new Set(),'override'));
});

test('startup override list waits only for native document readiness, then trusts the exact native object',async()=>{
 const pending='没有可用的 DKTS 主窗口。';
 // Lock the transient retry to the native pre-dispatch readiness rejection.
 const native=source('src-tauri/src/official_dkts_plugin.rs');
 assert.ok(native.includes('host_document_generation(&app).ok_or("'+pending+'")?;'));
 let n=0;
 const {adapter,calls,delays}=setup(bundle,async(_command,args)=>{
  assert.equal(args.request.operation,'list');
  if(n++===0)throw pending;
  if(n===2)throw Error(pending);
  return {packages:[pkg],trialIds:[ID]};
 });
 const result=await adapter.officialDkts.list();
 assert.deepEqual(result.trialIds,[ID]);
 assert.deepEqual(delays,[50,100]);
 assert.equal(calls.length,3);
 assert.doesNotThrow(()=>adapter.preflight(pkg,[ID],new Set(),'override'));
});
test('unready list is bounded; other native errors and all mutating calls are never retried',async()=>{
 const pending='没有可用的 DKTS 主窗口。';
 const always=setup(bundle,async()=>{throw pending;});
 await assert.rejects(always.adapter.officialDkts.list(),/没有可用的 DKTS 主窗口/);
 assert.deepEqual(always.delays,[50,100,200,400,800,1000,1000,1000]);
 assert.equal(always.calls.length,9);
 const denied=setup(bundle,async()=>{throw Error('DKTS 主窗口已变化，请重新检查插件更新。');});
 await assert.rejects(denied.adapter.officialDkts.list(),/主窗口已变化/);
 assert.equal(denied.calls.length,1);
 assert.deepEqual(denied.delays,[]);
 const ops=setup(bundle,async()=>{throw pending;});
 for(const call of [()=>ops.adapter.officialDkts.check(),()=>ops.adapter.officialDkts.install({version:'0.8.260',sha256:'a'.repeat(64)}),()=>ops.adapter.officialDkts.settle('0.8.260',true)]){
  await assert.rejects(call(),error=>error===pending);
 }
 assert.equal(ops.calls.length,3);
 assert.deepEqual(ops.delays,[]);
});


test('trusted native ZIP picker reports official update pending without activating scripts',async()=>{
 const click={type:'click',currentTarget:{id:'pluginManagerInstallBtn'},isTrusted:true};
 const result={pendingVersion:'0.8.259',requiresRestart:true,installationKind:'override'};
 const existing={id:ID,name:'4200A',pluginType:'workbench',version:'0.8.258'};
 const core={definitionById(id){assert.equal(id,ID);return existing;},pluginStateRow(def){return def;},
   loadExternalEntries(){assert.fail('must not load official update before restart');}};
 const {adapter,calls}=setup(bundle,async(command,args)=>{
   assert.equal(command,'plugin_zip_install');assert.equal(args,undefined);return result;
 });
 assert.equal(await adapter.finishInstall({...click,isTrusted:false},core),null);
 assert.deepEqual(calls,[]);
 const pending=await adapter.finishInstall(click,core);
 assert.equal(pending.id,ID);assert.equal(pending.version,'0.8.258');
 assert.equal(pending.pendingVersion,result.pendingVersion);assert.equal(pending.requiresRestart,true);
 assert.equal(pending.installationKind,'override');
 assert.equal(calls.length,1);
 const separate=setup([],async()=>result);
 await assert.rejects(separate.adapter.finishInstall(click,core),/官方插件更新回复无效/);
 const cancelled=setup(bundle,async()=>null);
 assert.equal(await cancelled.adapter.finishInstall(click,core),null);
});
