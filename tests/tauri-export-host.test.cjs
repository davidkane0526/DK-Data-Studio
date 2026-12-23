'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createHash}=require('node:crypto');
const sdkVersion=require('../sdk/contract.json').sdkVersion;
const sdkName=`DKDS-SDK-${sdkVersion}.zip`;
const sdkButtonId='pluginManagerExportSdkBtn';

function fixture({tauri=true,fail=false,missingSdkBridge=false,sdkResult={name:sdkName,sdkVersion},child=false}={}){
  const calls=[],listeners={},fallback=[],statuses=[],controls=new Map();
  const window={electronAPI:{saveText:o=>{fallback.push(o);return 'web://old.csv';},
    saveBase64:o=>{fallback.push(o);return 'web://old.png';},
    exportSdkBundle:(...args)=>{assert.deepEqual(args,[]);fallback.push('sdk');return {name:sdkName,sdkVersion};}}};
  if(tauri){
    if(child)window.DKDSTauriActivityHost={child:true};else window.DKDSTauriProjectHost={};
    window.__TAURI__={core:{invoke:async(name,args)=>{
      calls.push({name,args});
      if(fail)throw Error('destination already exists');
      return name==='sdk_export'?sdkResult:'C:/tmp/result';
    }}};
  }
  function control(id){
    if(!controls.has(id))controls.set(id,{
      id,tagName:'BUTTON',dataset:{dkdsNativeSave:'export'},disabled:false,getAttribute:()=>null,
      closest(selector){return selector==='[data-dkds-native-save]'?this:null;}
    });
    return controls.get(id);
  }
  const document={
    addEventListener:(type,callback)=>{listeners[type]=callback;},
    querySelector:selector=>['#pluginManagerList','#pluginManagerPage'].includes(selector)?null:control(selector.slice(1))
  };
  const context=vm.createContext({window,document,console});
  function load(rel){
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/',rel+'.js'),'utf8'),context,{filename:rel});
  }
  load('core/host/native-user-intent');
  window.DKDSNativeUserIntent=context.DKDSNativeUserIntent;
  if(!missingSdkBridge)load('core/host/tauri-export-host');
  load('core/host/io-runtime');
  load('core/plugins/manager-ui');
  window.DKDSPluginManagerUI.configure({setStatus:value=>statuses.push(value)});
  const click=(trusted=true,target=control('another-export'),currentTarget=target)=>{
    const event={type:'click',isTrusted:trusted,target,currentTarget};
    listeners.click?.(event);
    return event;
  };
  return {io:window.DKDSIO,window,calls,fallback,statuses,click,sdkButton:control(sdkButtonId)};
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

test('the existing SDK export button calls a no-payload native command only on its own trusted click',async()=>{
  const {io,calls,fallback,click,sdkButton,statuses}=fixture();
  assert.equal(await sdkButton.onclick(click(false,sdkButton)),false);
  assert.equal(await sdkButton.onclick(click(true)),false);
  assert.equal(await sdkButton.onclick(click(true,undefined,sdkButton)),false);
  const pending=sdkButton.onclick(click(true,sdkButton));
  assert.equal(sdkButton.disabled,true);
  assert.equal(await pending,true);
  assert.equal(sdkButton.disabled,false);
  assert.deepEqual(calls,[{name:'sdk_export',args:undefined}]);
  assert.equal(await io.csv.save('a,b','result.csv'),false);
  assert.deepEqual(fallback,[]);
  assert.equal(statuses.at(-1),`SDK ${sdkVersion} 已导出：${sdkName}`);
});
test('Tauri SDK cancellation, native failure and a missing native bridge never download through Web',async()=>{
  for(const [options,lastStatus,nativeCalls] of [
    [{sdkResult:null},'已取消导出 SDK。',1],
    [{fail:true},'导出 SDK 失败：destination already exists',1],
    [{missingSdkBridge:true},'导出 SDK 失败：当前平台没有提供 SDK 导出能力。',0]
  ]){
    const {calls,fallback,click,sdkButton,statuses}=fixture(options);
    assert.equal(await sdkButton.onclick(click(true,sdkButton)),false);
    assert.equal(sdkButton.disabled,false);
    assert.equal(statuses.at(-1),lastStatus);
    assert.equal(calls.length,nativeCalls);
    assert.deepEqual(fallback,[]);
  }
});
test('the existing SDK export button still uses the existing non-Tauri implementation',async()=>{
  const {calls,fallback,click,sdkButton,statuses}=fixture({tauri:false});
  assert.equal(await sdkButton.onclick(click(true,sdkButton)),true);
  assert.deepEqual(fallback,['sdk']);
  assert.deepEqual(calls,[]);
  assert.equal(statuses.at(-1),`SDK ${sdkVersion} 已导出：${sdkName}`);
});

test('Tauri seals the canonical SDK ZIP without making it a renderer download',()=>{
  const dist=path.join(__dirname,'../dist');
  const zip=fs.readFileSync(path.join(__dirname,'../src/generated/dkds-sdk-export.zip'));
  assert.equal(
    fs.readFileSync(path.join(dist,'tauri-sdk-export.sha256'),'utf8').trim(),
    createHash('sha256').update(zip).digest('hex')
  );
  assert.equal(fs.existsSync(path.join(dist,'tauri-web/src/generated/dkds-sdk-export.zip')),false);
});

test('TOP chart/data export requires trusted single-use Unit action, never grants SDK export',async()=>{
  const f=fixture({child:true});
  assert.equal(await f.io.csv.save('Vd,Id\n1,-2','run.csv'),false);
  f.click(false);assert.equal(await f.io.csv.save('Vd,Id\n1,-2','run.csv'),false);
  f.click();assert.equal(await f.io.csv.save('Vd,Id\n1,-2','run.csv'),'C:/tmp/result');
  assert.equal(await f.io.csv.save('Vd,Id\n1,-2','run.csv'),false);
  f.click();assert.equal(await f.io.saveBase64({defaultName:'plot.png',base64:'AQI='}),'C:/tmp/result');
  assert.equal(f.window.DKDSTauriExportHost.exportSdkBundle,undefined);
  assert.deepEqual(f.calls.map(row=>row.name),['export_save','export_save']);
  assert.deepEqual(f.fallback,[]);
  const acl=JSON.parse(fs.readFileSync(path.join(__dirname,'../src-tauri/capabilities/dedicated-activity.json'),'utf8'));
  assert.ok(acl.permissions.includes('allow-export-save'));assert.ok(acl.permissions.includes('allow-clipboard-write-text'));
  assert.ok(!acl.permissions.includes('allow-sdk-export'));
});
