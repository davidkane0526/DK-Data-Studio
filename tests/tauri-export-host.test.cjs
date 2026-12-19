'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function fixture({tauri=true,fail=false}={}){
  const calls=[],listeners={},fallback=[];
  const window={electronAPI:{saveText:o=>{fallback.push(o);return 'web://old.csv';},
    saveBase64:o=>{fallback.push(o);return 'web://old.png';}}};
  if(tauri){
    window.DKDSTauriProjectHost={};
    window.__TAURI__={core:{invoke:async(name,args)=>{calls.push({name,args});if(fail)throw Error('destination already exists');return 'C:/tmp/result';}}};
  }
  const document={addEventListener:(type,callback)=>{listeners[type]=callback;}};
  const context=vm.createContext({window,document,console});
  for(const f of ['native-user-intent','tauri-export-host','io-runtime']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/core/host/',f+'.js'),'utf8'),context,{filename:f});
    if(f==='native-user-intent')window.DKDSNativeUserIntent=context.DKDSNativeUserIntent;
  }
  const click=(trusted=true)=>listeners.click?.({type:'click',isTrusted:trusted,target:{closest(selector){
    return selector==='[data-dkds-native-save]'?{dataset:{dkdsNativeSave:'export'},getAttribute:()=>null}:null;
  }}});
  return {io:window.DKDSIO,calls,fallback,click};
}
test('Tauri CSV reaches the native chooser only after a trusted, single-use export action',async()=>{
  const {io,calls,fallback,click}=fixture();
  assert.equal(await io.csv.save('x,y\n1,2','result.csv'),false);
  click(false);
  assert.equal(await io.csv.save('x,y\n1,2','result.csv'),false);
  click();
  assert.equal(await io.csv.save('x,y\n1,2','result.csv'),'C:/tmp/result');
  assert.equal(calls[0].name,'export_save');
  assert.equal(JSON.stringify(calls[0].args.request),JSON.stringify({defaultName:'result.csv',format:'text',content:'x,y\n1,2'}));
  assert.equal(await io.csv.save('x,y\n1,2','result.csv'),false);
  assert.equal(calls.length,1);
  assert.deepEqual(fallback,[]);
});
test('binary export uses Rust, and native failures do not retry via another host',async()=>{
  const {io,calls,fallback,click}=fixture({fail:true});
  click();
  await assert.rejects(io.saveBase64({defaultName:'plot.png',base64:'AQI='}),/destination already exists/);
  assert.equal(calls.length,1);
  assert.equal(calls[0].args.request.format,'base64');
  assert.deepEqual(fallback,[]);
});
test('the existing non-Tauri host follows its original bridge',async()=>{
  const {io,calls,fallback}=fixture({tauri:false});
  assert.equal(await io.csv.save('a,b','result.csv'),'web://old.csv');
  assert.deepEqual(calls,[]);
  assert.equal(fallback.length,1);
});
