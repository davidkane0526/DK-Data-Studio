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

test('stock signed external route requires the exact native catalog package and active owner, never a supplied URL or bytes',async()=>{
 const old={manifest:{id:ID,version:'0.8.272'},scriptBase:'http://dkds-plugin.localhost/'+'b'.repeat(48)+'/',files:{'plugin.js':'/* old */'}};
 const approved={manifest:{id:ID,version:'0.8.273'},scriptBase:'http://dkds-plugin.localhost/'+'c'.repeat(48)+'/',files:{'plugin.js':'/* new */'}};
 const token='d'.repeat(48);
 const {window,adapter,calls}=setup([],async(command,args)=>{
  if(command==='plugin_zip_list')return {packages:[approved],trialIds:[ID]};
  if(command==='plugin_hot_scope')return token;
  if(args.request.operation==='externalSettle')return {ok:true,package:old};
  return {ok:true};
 });
 assert.equal(window.DKDSPackageCheck.forPlugin(ID,()=>({package:approved,active:true})).officialDktsUpdate,null);
 await adapter.list();
 let current=approved,enabled=true;
 const sdk=window.DKDSPackageCheck.forPlugin(ID,()=>({package:current,active:enabled}));
 assert.equal(window.DKDSPackageCheck.forPlugin('example.other',()=>({package:approved,active:true})).officialDktsUpdate,null);
 assert.equal(window.DKDSPackageCheck.forPlugin(ID,()=>({package:{...approved},active:true})).officialDktsUpdate,null);
 assert.equal(adapter.signedExternalTrial(approved),true);
 const external=sdk.officialDktsUpdate;assert.deepEqual(Object.keys(external),['check','install']);
 await external.check();assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))),['official_dkts_plugin',{request:{operation:'externalCheck',scriptBase:approved.scriptBase,loadedVersion:'0.8.273',documentToken:token}}]);
 enabled=false;assert.throws(()=>external.install({version:'0.8.274',sha256:'a'.repeat(64)}),/当前启用/);
 enabled=true;await external.install({version:'0.8.274',sha256:'a'.repeat(64),url:'https://example.invalid',package:pkg});
 assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))),['official_dkts_plugin',{request:{operation:'externalInstall',scriptBase:approved.scriptBase,loadedVersion:'0.8.273',documentToken:token,version:'0.8.274',sha256:'a'.repeat(64)}}]);
 const recovered=await adapter.settleExternalDkts(approved,false);
 assert.equal(recovered.package,old);assert.equal(adapter.signedExternalTrial(approved),false);
 await assert.rejects(adapter.settleExternalDkts(approved,false),/记录已变化/);
 current=old;assert.throws(()=>external.check(),/版本已变化/);
 assert(sdk.officialDktsUpdate);assert.equal(adapter.signedExternalTrial(old),false);
});

test('external native updater uses fixed public trust, verified sidecar and selected immutable revision under existing owner locks',()=>{
 const root=source('src-tauri/src/official_dkts_plugin.rs'),native=source('src-tauri/src/official_dkts_external.rs'),revision=source('src-tauri/src/external_dkts_revision.rs'),store=source('src-tauri/src/plugin_revision.rs'),key=source('src-tauri/src/dkts-external-signing-public-key.pub').trim();
 assert.equal(require('node:crypto').createHash('sha256').update(key).digest('hex'),'0b934e8cdf5b98d3700a95d0c67aed1d71ab3b4eb6b43e11bcfff7a8b0472a2e');
 assert.match(root,/Request::ExternalCheck[\s\S]*external_check/);
 assert.match(native,/EXTERNAL_HOST:&str="com\.dk\.datastudio\.tauripreview"/);
 assert.match(native,/latest\(&http,external_key\(\)\?\)\.await\?/);
 assert.match(native,/verify_zip\(&row,&bytes\)\?/);assert.match(native,/\.row\("SHA-256",row\.sha256\.clone\(\)\)/);
 assert.match(revision,/session\.document_token\.as_deref\(\)!=Some\(document_token\)/);
 assert.match(revision,/current\.selected_digest!=current\.loaded_digest/);
 assert.match(revision,/verify_external_receipt\(&record,&next\)\?[\s\S]*plugin_revision::retain\(&dir,&next,builtins\)\?[\s\S]*plugin_revision::write_external_receipt\(&dir,&record\)\?[\s\S]*plugin_revision::select\(&dir,Some\(&next\),builtins\)\?/);
 assert.match(store,/verify_external_receipt\(&record,&candidate\)\?/);
 assert.match(revision,/r\.selected_digest==current\.loaded_digest&&\s*r\.selected_digest==current\.selected_digest/);
 assert.match(revision,/locked_revision\(&dir,id,&receipt\.previous_digest,builtins\)\?[\s\S]*select\(&dir,Some\(&previous\),builtins\)\?/);
 assert.doesNotMatch(native,/shell|execute_command|run_command|ui_hot_key\(app\)/);
});

test('stock updater uses the exact selected production main owner route for check, install and restore',()=>{
 const external=source('src-tauri/src/official_dkts_external.rs');
 const shared=source('src-tauri/src/official_dkts_plugin.rs'),owner=source('src-tauri/src/lan_project_native.rs');
 const normal=external.slice(external.indexOf('fn external_document('),external.indexOf('type ExternalSetup'));
 const guard='native_owner_query_allowed(&url,crate::lan_project_native::selected())';
 assert.ok(/const TARGET:\s*&str\s*=\s*"http:\/\/tauri\.localhost\/src\/index\.html\?dkdsNativeOwner=1"/.test(owner));
 assert.ok(normal.includes('app.config().identifier!=EXTERNAL_HOST'));
 assert.ok(normal.includes('crate::local_main(window)?'));
 assert.ok(normal.includes('!'+guard));assert.ok(shared.includes('!'+guard));
 assert.ok(normal.includes('url.fragment().is_some()'));
 assert.ok(normal.includes('host_document_generation(app)!=Some(expected)'));
 assert.match(shared,/url\.query\(\)\.is_none\(\) \|\| \(owner_selected && url\.as_str\(\)==crate::lan_project_native::TARGET\)/);
 assert.doesNotMatch(normal,/query_pairs|starts_with\(|contains\("dkdsNativeOwner/);
});
