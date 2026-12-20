'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'src/core/host/tauri-plugin-stage-host.js'),'utf8');
function fixture(main,result){
  const calls=[];
  const window={...(main?{DKDSTauriProjectHost:{}}:{}),__TAURI__:{core:{invoke(...args){calls.push(args);return Promise.resolve(result);}}}};
  vm.runInNewContext(source,{window});
  return {host:window.DKDSTauriPluginStageHost,calls};
}
const click={type:'click',currentTarget:{id:'pluginManagerInstallBtn'},isTrusted:true};

test('not present in the web client or a dedicated Tauri window',()=>{
  assert.equal(fixture(false,null).host,undefined);
});
test('a real plugin-manager button asks only for the native picker, not a path or bytes',async()=>{
  const selected={id:'com.example.test',version:'1.0.0',assets:1};
  const {host,calls}=fixture(true,selected);
  assert.equal(await host.choose(click),selected);
  assert.deepEqual(calls,[['plugin_zip_stage']]);
});
test('cancel and synthetic requests do not start another path or install executable code',async()=>{
  const {host,calls}=fixture(true,null);
  assert.equal(await host.choose({...click,isTrusted:false}),null);
  assert.equal(await host.choose({...click,currentTarget:{id:'other'}}),null);
  assert.deepEqual(calls,[]);
  assert.equal(await host.choose(click),null);
  assert.deepEqual(calls,[['plugin_zip_stage']]);
});
