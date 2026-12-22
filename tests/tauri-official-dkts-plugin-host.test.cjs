'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=leaf=>fs.readFileSync(path.join(__dirname,'..',leaf),'utf8');
const host=source('src/core/host/tauri-plugin-stage-host.js'),sdk=source('src/core/plugins/package-check-runtime.js');
const ID='com.dkts.keithley-4200';
const bundle=[{id:ID,manifest:{id:ID}}],scriptBase='http://dkds-plugin.localhost/'+'a'.repeat(48)+'/';
const pkg={manifest:{id:ID,version:'0.8.259'},scriptBase,files:{'plugin.js':'/* controlled */'}};
function setup(builtins=bundle){
 const calls=[];
 const window={DKDSTauriProjectHost:{},DKDS_BUILTIN_PLUGINS:builtins,
  DKDSPluginContract:{validateManifest:()=>({ok:true})},
  __TAURI__:{core:{invoke:async(command,args)=>{
   calls.push([command,args]);return args.request.operation==='list'?{packages:[pkg],trialIds:[ID]}:
    args.request.operation==='settle'?{ok:true,package:pkg}:{ok:true};
  }}}};
 const ctx=vm.createContext({window});vm.runInContext(host,ctx);vm.runInContext(sdk,ctx);
 return {window,calls,adapter:window.DKDSTauriPluginStageHost};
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
