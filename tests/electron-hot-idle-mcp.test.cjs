'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path');
const {rendererAccepts}=require('../desktop/main-modules/main-hot-product-bindings');
const win={webContents:{id:1,mainFrame:{}}};
test('MCP requests reach a live page and are refused while an update holds or stages it',()=>{
 assert.doesNotThrow(()=>rendererAccepts(null,win));
 for(const state of ['ordinary','live','held','staged','denied']){
  let seen=null;const runtime={mode:event=>{seen=event;return state;}},send=()=>rendererAccepts(runtime,win);
  if(['ordinary','live'].includes(state))assert.doesNotThrow(send);else assert.throws(send,/插件正在更新/);
  assert.equal(seen.sender,win.webContents);assert.equal(seen.senderFrame,win.webContents.mainFrame);
 }
});
test('the refusal comes before a request is queued; an idle MCP server is not busy work but its requests are',()=>{
 const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8'),main=read('desktop/main.js'),bindings=read('desktop/main-modules/main-hot-product-bindings.js');
 const dispatch=main.slice(main.indexOf('function dispatchMcpToRenderer('),main.indexOf('function createWindow('));
 assert.ok(dispatch.indexOf('rendererAccepts(mainHotProduct,win)')>0&&dispatch.indexOf('rendererAccepts(mainHotProduct,win)')<dispatch.indexOf('pendingMcpRequests.set'));
 assert.match(bindings,/mcpServers:0,/);assert.match(bindings,/mcpRequests:\(c\.mcpRequests\|\|0\)\+pendingMcpRequests\.size/);
});

test('restart into an update: only an agreed close selects it and starts again',async()=>{
 const {createShutdownRuntime}=require('../desktop/main-modules/shutdown-runtime');
 for(const agreed of [false,true]){
  const calls=[],runtime=createShutdownRuntime({app:{exit:()=>calls.push('exit')},prepareToQuit:()=>{calls.push('ask');return agreed;},relaunch:()=>calls.push('relaunch'),logger:null});
  assert.equal(await runtime.requestRestart('official-plugin-update',()=>calls.push('select')),agreed);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,agreed?['ask','select','relaunch','exit']:['ask']);
 }
});
test('a refused restart does not turn a later ordinary quit into a restart',async()=>{
 const {createShutdownRuntime}=require('../desktop/main-modules/shutdown-runtime');
 let agreed=false;const calls=[],runtime=createShutdownRuntime({app:{exit:()=>calls.push('exit')},prepareToQuit:()=>agreed,relaunch:()=>calls.push('relaunch'),logger:null});
 assert.equal(await runtime.requestRestart('official-plugin-update',()=>calls.push('select')),false);
 agreed=true;await runtime.requestQuit('quit');await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(calls,['exit']);
});
