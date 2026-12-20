'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'src/core/host/tauri-device-identity.js'),'utf8');
function mount({location={},ua='Windows',answers=[],result=null}={}){
  const calls=[],alerts=[];
  let click=null,shown=false;
  const button={classList:{remove:()=>{shown=true;}},addEventListener(type,handler){if(type==='click')click=handler;}};
  const window={navigator:{userAgent:ua},location:{hostname:'tauri.localhost',protocol:'http:',pathname:'/src/index.html',...location},
    __TAURI__:{core:{invoke:async(cmd,data)=>{calls.push(JSON.parse(JSON.stringify([cmd,data])));if(result instanceof Error)throw result;return result;}}},
    DKDSUI:{dialogs:{prompt:async()=>answers.shift(),alert:async message=>alerts.push(message)}}
  };
  const document={readyState:'complete',getElementById:()=>button};
  vm.runInNewContext(source,{window,document});
  return {shown,button,calls,alerts,click:(trusted=true)=>click?.({isTrusted:trusted,currentTarget:button})};
}
test('only bundled Windows main entry displays the operation and has permission',()=>{
  assert.equal(mount().shown,true);
  assert.equal(mount({ua:'Linux'}).shown,false);
  assert.equal(mount({location:{pathname:'/src/plugin-window/index.html'}}).shown,false);
  assert.equal(mount({location:{hostname:'example.com'}}).shown,false);
  const caps=name=>JSON.parse(fs.readFileSync(path.join(root,'src-tauri/capabilities',name+'.json'),'utf8')).permissions;
  assert.ok(caps('main-project').includes('allow-device-identify'));
  assert.ok(!caps('dedicated-activity').includes('allow-device-identify'));
});
test('nothing connects on startup, synthetic click or cancel; approved click sends endpoint only',async()=>{
  const p=mount({answers:[null,' 192.168.1.12:1225 '],result:{endpoint:'192.168.1.12:1225',model:'4200A-SCS',serial:'test-1',firmware:'V1.14'}});
  await p.click(false);await p.click();
  assert.deepEqual(p.calls,[]);
  await p.click();
  assert.deepEqual(p.calls,[['device_identify',{request:{endpoint:'192.168.1.12:1225'}}]]);
  assert.equal(p.alerts[0].title,'已识别设备');
  assert.equal(p.alerts[0].meta[1].value,'test-1');
  assert.equal(p.button.disabled,false);
});
test('native cancellation and native failures do not silently use another transport',async()=>{
  const cancelled=mount({answers:['10.0.0.4'],result:null});
  await cancelled.click();
  assert.equal(cancelled.calls.length,1);
  assert.equal(cancelled.alerts.length,0);
  const denied=mount({answers:['192.168.1.28'],result:new Error('host rejected identity')});
  await denied.click();
  assert.equal(denied.calls.length,1);
  assert.equal(denied.alerts[0].message,'host rejected identity');
});
