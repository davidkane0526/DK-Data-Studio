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
