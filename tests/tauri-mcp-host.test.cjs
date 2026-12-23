'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..','src',name),'utf8');
function bind(location={protocol:'http:',hostname:'tauri.localhost',pathname:'/src/index.html'}){
  const calls=[],writes=[],toolCalls=[];
  let waiter,claim=true;
  const invoke=async(name,args)=>{
    calls.push([name,args]);
    if(name==='mcp_bind')return {running:false};
    if(name==='mcp_next')return new Promise(resolve=>{waiter=resolve;});
    if(name==='mcp_claim')return claim;
    if(name==='mcp_start')return {running:true,hasToken:true};
    if(name==='mcp_stop')return {running:false,hasToken:true};
    return {};
  };
  const window={__TAURI__:{core:{invoke}},navigator:{userAgent:'Windows'},location};
  const ctx=vm.createContext({window,TextEncoder,structuredClone,localStorage:{getItem:()=>null,setItem:(...args)=>writes.push(args)}});
  for(const name of ['core/host/tauri-mcp-host.js','core/services/connectivity-runtime.js','core/services/mcp-runtime.js'])vm.runInContext(read(name),ctx);
  return {window,calls,writes,toolCalls,deliver:payload=>{const next=waiter;waiter=null;next(payload);},revoke:()=>{claim=false;}};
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
