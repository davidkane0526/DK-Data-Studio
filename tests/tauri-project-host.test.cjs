'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const base=path.join(__dirname,'../src');
const script=name=>fs.readFileSync(path.join(base,name),'utf8');
const pathName='C:\\Labs\\测量.dkds.json';
const project={format:'dk-data-studio-project',schemaVersion:3,dataModel:{schema:2,artifacts:[]},plugins:{},host:{}};
function fixture(protocol,hostname,answer){
  const calls=[];
  const window={location:{protocol,hostname},__TAURI__:{core:{invoke:async(name,args)=>{calls.push({name,args});return answer(name,args);}}}};
  const context=vm.createContext({window,atob,TextDecoder,Uint8Array,ArrayBuffer,structuredClone});
  for(const f of ['core/project/format.js','project-importers/compatibility-gateway.js','core/host/tauri-project-host.js'])
    vm.runInContext(script(f),context,{filename:f});
  return {window,calls,host:window.DKDSTauriProjectHost};
}
test('only an actual local Tauri origin installs the project bridge, never electronAPI',()=>{
  for(const [s,h] of [['https:','account.invalid'],['http:','localhost'],['https:','tauri.localhost.invalid']]){
    const f=fixture(s,h,()=>null);
    assert.equal(f.host,undefined);
    assert.deepEqual(f.calls,[]);
  }
  for(const [s,h] of [['http:','tauri.localhost'],['tauri:','localhost']]){
    const f=fixture(s,h,()=>null);
    assert.ok(Object.isFrozen(f.host));
    assert.equal(f.window.electronAPI,undefined);
  }
});
test('Rust open bytes pass through the existing UTF-16 decoding and project format',async()=>{
  const data=Buffer.concat([Buffer.from([255,254]),Buffer.from(JSON.stringify({...project,host:{title:'测量数据'}}),'utf16le')]);
  const {host,calls}=fixture('http:','tauri.localhost',()=>({path:pathName,base64:data.toString('base64')}));
  const out=await host.openProject();
  assert.equal(out.path,pathName);
  assert.equal(out.encoding,'utf-16le');
  assert.equal(out.project.host.title,'测量数据');
  assert.equal(calls[0].name,'project_open');
});
test('save passes an unchanged schema 3 payload and retains the native chooser/cancel result',async()=>{
  const {host,calls}=fixture('tauri:','localhost',()=>null);
  assert.equal(await host.saveProject({mode:'saveAs',path:'web://old',project}),null);
  const {request}=calls[0].args;
  assert.equal(calls[0].name,'project_save');
  assert.equal(request.mode,'saveAs');
  assert.equal(request.path,null);
  assert.deepEqual(JSON.parse(request.content),project);
  await assert.rejects(()=>host.saveProject({project:{notAProject:true}}));
  assert.equal(calls.length,1);
});
test('current native path and rejected native replacement have no renderer fallback',async()=>{
  const {host,calls}=fixture('tauri:','localhost',()=>{throw Error('Changed outside this window');});
  await assert.rejects(()=>host.saveProject({mode:'current',path:pathName,project}),/Changed outside/);
  assert.equal(calls.length,1);
  assert.equal(calls[0].args.request.path,pathName);
});
