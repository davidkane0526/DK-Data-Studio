'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..','src',name),'utf8');
function bind(location={protocol:'http:',hostname:'tauri.localhost',pathname:'/src/index.html'}){
  const calls=[],writes=[],toolCalls=[];
  let waiter,rejectWaiter,claim=true,running=false,remoteUrl;let presentation;
  const failures={};
  const invoke=async(name,args)=>{
    calls.push([name,args]);
    if(failures[name])throw failures[name];
    if(name==='mcp_bind')return {running:false};
    if(name==='mcp_next')return new Promise((resolve,reject)=>{waiter=resolve;rejectWaiter=reject;});
    if(name==='mcp_claim')return claim;
    if(name==='mcp_start'){running=true;remoteUrl=args.remoteUrl;return {running,hasToken:true,remoteUrl};}
    if(name==='mcp_stop'){running=false;return {running,hasToken:true};}
    if(name==='mcp_status')return {running,hasToken:true,remoteUrl};
    return {};
  };
  const window={__TAURI__:{core:{invoke}},navigator:{userAgent:'Windows'},location,DKDSPluginModules:{define(_id,_module,api){presentation=api.mcpPresentation;}}};
  const ctx=vm.createContext({window,TextEncoder,structuredClone,setTimeout,localStorage:{getItem:()=>null,setItem:(...args)=>writes.push(args)}});
  for(const name of ['core/host/tauri-mcp-host.js','core/services/connectivity-runtime.js','core/services/mcp-runtime.js','plugins/connectivity-center/agent-settings.js'])vm.runInContext(read(name),ctx);
  return {window,failures,calls,writes,toolCalls,presentation,deliver:payload=>{const next=waiter;waiter=null;rejectWaiter=null;next(payload);},failPoll:()=>{const fail=rejectWaiter;waiter=null;rejectWaiter=null;fail(Error('fixture native mailbox failed'));},revoke:()=>{claim=false;}};
}
test('MCP Tauri bridge is only in the bundled main window',()=>{
  for(const location of [
    {protocol:'http:',hostname:'tauri.localhost',pathname:'/src/plugin-window/index.html'},
    {protocol:'https:',hostname:'outside.test',pathname:'/src/index.html'},
  ])assert.equal(bind(location).window.DKDSTauriMcpHost,undefined);
});
test('native bridge claims each request before routing to the existing kernel, never stores the token in renderer',async()=>{
  const {window,calls,writes,toolCalls,deliver,revoke}=bind();
  const runtime=window.DKDSMcpRuntime;
  const kernel={list:()=>[],call:(...args)=>{toolCalls.push(args);return {ok:true};}};
  runtime.configure({kernel});
  runtime.configure({kernel});
  assert.equal(calls.filter(x=>x[0]==='mcp_bind').length,1);
  assert.ok(!calls.some(([name])=>name==='mcp_next'),'idle window has no pending poll');
  const mcp=window.DKDSConnectivity.mcp;
  assert.equal((await mcp.start('opaque-key')).running,true);
  const turn=()=>new Promise(resolve=>setImmediate(resolve));
  const body=JSON.stringify({jsonrpc:'2.0',id:91,method:'tools/call',params:{name:'kernel_call',arguments:{tool:'kernel.describe'}}});
  deliver({id:'native-ticket',body,protocolVersion:'2025-11-25'});
  await turn();
  assert.equal(toolCalls.length,1);
  assert.equal(toolCalls[0][0],'kernel.describe');
  assert.equal(toolCalls[0][2].source,'mcp');
  assert.equal(calls.find(([name])=>name==='mcp_respond')[1].value.id,91);
  revoke();
  deliver({id:'stale-ticket',body});
  await turn();
  assert.equal(toolCalls.length,1);
  assert.equal((await mcp.start('')).running,true);
  assert.equal((await mcp.stop()).running,false);
  deliver(null);
  await turn();
  assert.deepEqual(writes,[]);
});

test('the existing connectivity API forwards a private URL only on explicit start',async()=>{
  const {window,calls,writes,deliver}=bind();
  window.DKDSMcpRuntime.configure({kernel:{list:()=>[]}});
  const mcp=window.DKDSConnectivity.mcp;
  const remoteUrl='https://node.network.ts.net/mcp';
  assert.equal(mcp.privateServe,true);
  await mcp.start('0123456789ab0123456789ab0123456789ab',{remoteUrl});
  assert.equal(calls.find(([name])=>name==='mcp_start')[1].remoteUrl,remoteUrl);
  assert.equal(Object.hasOwn(calls.find(([name])=>name==='mcp_bind')[1]||{},'remoteUrl'),false);
  await mcp.stop();
  deliver(null);
  assert.deepEqual(writes,[]);
});

test('failed mailbox reports degraded listener, hides copied address and only explicit restart heals',async()=>{
  const {window,calls,writes,presentation,deliver,failPoll,toolCalls}=bind();
  window.DKDSMcpRuntime.configure({kernel:{list:()=>[],call:(...args)=>{toolCalls.push(args);return {ok:true};}}});
  const mcp=window.DKDSConnectivity.mcp,turn=()=>new Promise(resolve=>setImmediate(resolve));
  const remoteUrl='https://node.network.ts.net/mcp';
  let status=await mcp.start('0123456789ab0123456789ab0123456789ab',{remoteUrl});
  assert.equal(status.mailboxAvailable,true);
  assert.equal(presentation(status).copyUrl,remoteUrl);
  failPoll(); await turn();
  status=await mcp.status();
  assert.equal(status.running,true,'native listener still exists until explicit stop');
  assert.equal(status.mailboxAvailable,false);
  assert.match(status.error,/fixture native mailbox failed/);
  assert.equal(presentation(status).degraded,true);
  assert.equal(presentation(status).copyUrl,'');
  assert.match(presentation(status).line,/重连/);
  assert.equal(calls.filter(([name])=>name==='mcp_start').length,1,'status read never grants or restarts');
  assert.equal(calls.filter(([name])=>name==='mcp_next').length,1,'no indefinite rejected polling');
  status=await mcp.stop();
  assert.equal(status.running,false);
  assert.equal(presentation(status).copyUrl,'');
  status=await mcp.start('',{remoteUrl});
  assert.equal(status.mailboxAvailable,true);
  assert.equal(presentation(status).copyUrl,remoteUrl);
  const body=JSON.stringify({jsonrpc:'2.0',id:99,method:'tools/call',params:{name:'kernel_call',arguments:{tool:'kernel.describe'}}});
  deliver({id:'fresh-native-ticket',body});
  await turn();
  assert.equal(toolCalls.length,1);
  assert.equal(toolCalls[0][2].source,'mcp');
  await mcp.stop();deliver(null);await turn();
  assert.deepEqual(writes,[]);
  assert.equal(presentation({running:true,lanUrl:'http://127.0.0.1:8766/mcp'}).copyUrl,'http://127.0.0.1:8766/mcp','Electron state has no mailbox flag');
});
test('late rejected long poll from previous explicit start cannot disable new listener state',async()=>{
  const {window,calls,failPoll,deliver,presentation}=bind();
  window.DKDSMcpRuntime.configure({kernel:{list:()=>[]}});
  const mcp=window.DKDSConnectivity.mcp,turn=()=>new Promise(resolve=>setImmediate(resolve));
  const remoteUrl='https://node.network.ts.net/mcp';
  await mcp.start('0123456789ab0123456789ab0123456789ab',{remoteUrl});
  await mcp.stop();
  await mcp.start('',{remoteUrl});
  failPoll();await turn();
  assert.equal((await mcp.status()).mailboxAvailable,true);
  assert.equal(presentation(await mcp.status()).copyUrl,remoteUrl);
  assert.equal(calls.filter(([name])=>name==='mcp_next').length,2);
  await mcp.stop();deliver(null);await turn();
});

test('a refused start or bind reports the native text and the next status or start binds again',async()=>{
  const {window,failures,calls,deliver}=bind();
  // Native commands reject with plain text, not an Error.
  failures.mcp_bind='Main hot staged owner has no native rights';
  window.DKDSMcpRuntime.configure({kernel:{list:()=>[]}});
  const mcp=window.DKDSConnectivity.mcp,binds=()=>calls.filter(([name])=>name==='mcp_bind').length;
  await assert.rejects(mcp.start('key'),error=>error.message==='Main hot staged owner has no native rights');
  assert.equal(calls.some(([name])=>name==='mcp_start'),false);
  delete failures.mcp_bind;
  const before=binds();
  assert.equal((await mcp.status()).error,undefined);
  assert.equal(binds(),before+1,'one new bind after the refusal');
  failures.mcp_start='MCP 端口 8766 已被占用。';
  await assert.rejects(mcp.start('key'),error=>error.message==='MCP 端口 8766 已被占用。');
  delete failures.mcp_start;
  assert.equal((await mcp.start('key')).running,true);
  assert.equal(binds(),before+1,'a successful bind is kept');
  await mcp.stop();deliver(null);
});
