'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),src=fs.readFileSync(path.join(root,'src/core/host/tauri-tcp-host.js'),'utf8');
function mount(pathname,hostname='tauri.localhost',userAgent='Windows'){
  const calls=[];
  const window={location:{hostname,pathname,protocol:'http:'},navigator:{userAgent},
    __TAURI__:{core:{invoke:(op,payload)=>{calls.push([op,JSON.parse(JSON.stringify(payload))]);return Promise.resolve({op});}}}};
  vm.runInNewContext(src,{window});
  return {api:window.DKDSTauriTcpHost,calls};
}
test('main and dedicated Windows windows share exactly the old service shape',async()=>{
  for(const path of ['/src/index.html','/src/plugin-window/index.html']){
    const {api,calls}=mount(path);assert.equal(api.supportsRelay,true);
    const open={host:'10.0.0.12',port:1225,localAddress:'192.168.0.5',networkMode:'interface',interfaceName:'Ethernet'};
    const exchange={sessionId:'q',base64:'KklETj8A',responseTerminator:'nul',captureRejectedFrame:'rejected-prefix-v1',readTimeoutMs:750,maxBytes:1000};
    await api.open(open);await api.exchange(exchange);await api.close({sessionId:'q'});
    assert.deepEqual(calls,[['tcp_open',{request:open}],['tcp_exchange',{request:exchange}],['tcp_close',{request:{sessionId:'q'}}]]);
  }
});
test('no transport on remote, web-only, mobile, or other native pages',()=>{
  assert.equal(mount('/src/index.html','elsewhere').api,undefined);
  assert.equal(mount('/src/data/index.html').api,undefined);
  assert.equal(mount('/src/index.html','tauri.localhost','Android').api,undefined);
});
