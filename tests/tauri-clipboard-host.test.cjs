'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const file=name=>fs.readFileSync(path.join(__dirname,'../src/core/host/',name+'.js'),'utf8');
function fixture({tauri=true,fail=false,bridge=true,child=false}={}){
  const calls=[],fallback=[],platformFallback=[],events=new Map();
  const document={addEventListener:(name,fn)=>events.set(name,fn)};
  const window={electronAPI:{copyText:async value=>{fallback.push(value);return true;}}};
  if(tauri){
    if(child)window.DKDSTauriActivityHost={child:true};else window.DKDSTauriProjectHost={};
    window.__TAURI__={core:{invoke:async(name,args)=>{calls.push({name,args});if(fail)throw Error('system clipboard locked');return true;}}};
  }
  const ctx=vm.createContext({window,document,navigator:{clipboard:{writeText:value=>platformFallback.push(value)}},console});
  const run=(name)=>vm.runInContext(file(name),ctx,{filename:name});
  run('native-user-intent');window.DKDSNativeUserIntent=ctx.DKDSNativeUserIntent;
  if(bridge)run('tauri-clipboard-host');
  run('io-runtime');
  function click(isTrusted=true,nativeCopy=true){
    events.get('click')?.({type:'click',isTrusted,target:{closest:selector=>nativeCopy&&selector==='[data-dkds-native-copy="clipboard"]'?{dataset:{},getAttribute:()=>null}:null}});
  }
  return {io:window.DKDSIO,window,calls,fallback,platformFallback,click};
}

test('Tauri text copy requires a single trusted copy action; ordinary and synthetic clicks do not authorize it',async()=>{
  const {io,window,calls,fallback,platformFallback,click}=fixture();
  const text='电流\t+2 nA\r\n电压\t0.1 V';
  assert.equal(await io.clipboard.writeText(text),false);
  click(false);assert.equal(await io.clipboard.writeText(text),false);
  click(true,false);assert.equal(await io.clipboard.writeText(text),false);
  click();assert.equal(await io.clipboard.writeText(text),true);
  assert.equal(await io.clipboard.writeText(text),false);
  assert.equal(calls[0].name,'clipboard_write_text');
  assert.equal(calls[0].args.text,text);
  assert.equal(calls.length,1);
  assert.deepEqual(Object.keys(window.DKDSTauriClipboardHost),['writeText']);
  assert.deepEqual(fallback,[]);assert.deepEqual(platformFallback,[]);
});

test('Tauri native clipboard errors and a missing adapter do not fall back to browser I/O',async()=>{
  const unavailable=fixture({bridge:false});
  assert.equal(await unavailable.io.clipboard.writeText('data'),false);
  assert.deepEqual(unavailable.fallback,[]);
  const failed=fixture({fail:true});
  failed.click();await assert.rejects(failed.io.clipboard.writeText('data'),/locked/);
  assert.equal(await failed.io.clipboard.writeText('data'),false);
  assert.deepEqual(failed.fallback,[]);assert.deepEqual(failed.platformFallback,[]);
});

test('the existing Electron/browser-compatible bridge is unchanged when Tauri is absent',async()=>{
  const {io,calls,fallback}=fixture({tauri:false});
  assert.equal(await io.clipboard.writeText('desktop'),true);
  assert.deepEqual(calls,[]);assert.deepEqual(fallback,['desktop']);
});

test('TOP clipboard uses the same single-use trusted Unit intent with no electron/browser fallback',async()=>{
  const f=fixture({child:true});
  assert.equal(await f.io.clipboard.writeText('data'),false);
  f.click(false);assert.equal(await f.io.clipboard.writeText('data'),false);
  f.click();assert.equal(await f.io.clipboard.writeText('Vd,Id\n1,-2'),true);
  assert.equal(await f.io.clipboard.writeText('repeat'),false);
  assert.deepEqual(f.calls.map(row=>JSON.parse(JSON.stringify(row))),[{name:'clipboard_write_text',args:{text:'Vd,Id\n1,-2'}}]);
  assert.deepEqual(f.fallback,[]);assert.deepEqual(f.platformFallback,[]);
  const missing=fixture({child:true,bridge:false});assert.equal(await missing.io.clipboard.writeText('data'),false);
  assert.deepEqual(missing.fallback,[]);
});
