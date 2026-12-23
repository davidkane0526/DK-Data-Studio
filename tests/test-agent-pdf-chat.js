'use strict';
// Real service and reply formatter, synthetic data and transport. Never contact a provider.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {createAgentRuntime}=require('../desktop/main-modules/agent-runtime');
const {webcrypto}=require('node:crypto');
const read=file=>fs.readFileSync(path.resolve(__dirname,'../src',file),'utf8');
const storage=new Map(),calls=[],aborts=[];
let mount=0,reads=0,formatter;
const result={ok:true,body:{choices:[{message:{content:'## Result'}}]}};
const ctx={URL,btoa,crypto:webcrypto,structuredClone,
  localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
  electronAPI:{
    agentGetSecret:async()=> 'synthetic-placeholder',
    agentPdfHttpJson:async req=>{calls.push(req);return result;},
    agentCancelPdf:async id=>{aborts.push(id);return true;}
  },
  DKDSPluginModules:{define(id,key,value){
    assert.equal(id,'builtin.connectivity-center');assert.equal(key,'agentMessage');formatter=value;
  }}
};
ctx.window=ctx;vm.createContext(ctx);
vm.runInContext(read('core/services/agent-provider.js'),ctx);
vm.runInContext(read('core/services/connectivity-runtime.js'),ctx);
vm.runInContext(read('plugins/connectivity-center/agent-message.js'),ctx);
ctx.DKDSConnectivity.configure({
  captureProjectScope(){const selected=mount;return ()=>mount===selected;},
  snapshot(){throw Error('PDF must not use a project snapshot');}
});
const {agent}=ctx.DKDSConnectivity;
const {formatReply}=formatter;
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const render=s=>formatReply(s,escape);
const fileBytes=Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(49153,0xff),Buffer.from('\n%%EOF')]);
const file={name:'local-only.PDF',size:fileBytes.length,async arrayBuffer(){reads++;return Uint8Array.from(fileBytes).buffer;}};
const upload=req=>agent.preparePdf(req||file);
const configure=id=>{
  const {provider,models,endpoint}=agent.presets().find(p=>p.id===id);
  agent.saveSettings({provider,model:models[0],endpoint,presetId:id});
};
async function providerTests(){
  const removed=upload();removed.cancel();
  await assert.rejects(removed.send('ignored'),/取消/);
  assert.equal(reads,0);assert.equal(calls.length,0);
  const max=49999999;
  assert.throws(()=>upload({...file,name:'fake.txt'}),/PDF/);
  for(const size of [0,max+1])assert.throws(()=>upload({...file,size}),/49999999/);
  assert.equal(upload({...file,size:max}).size,max);
  const wrong=upload({...file,size:6,arrayBuffer:async()=>new ArrayBuffer(6)});
  await assert.rejects(wrong.send('test'),/文件头/);
  await assert.rejects(upload({...file,size:100}).send('test'),/已更改/);
  await assert.rejects(upload().send('  '),/问题/);
  const previous=upload();
  configure('deepseek');
  assert.throws(()=>upload(),/未适配/);
  configure('openai');agent.saveSettings({model:'other-model'});
  await assert.rejects(previous.send('test'),/设置已变更/);
  agent.saveSettings({endpoint:'http://provider.invalid/chat'});
  assert.throws(()=>upload(),/HTTPS/);
  configure('openai');
  const entered=upload();
  agent.saveSettings({endpoint:'https://other.invalid/v1/chat/completions'});
  await assert.rejects(entered.send('test'),/设置已变更/);
  configure('openai');
  const switched=upload();mount+=2;
  await assert.rejects(switched.send('test'),/取消/);
  const delayed=upload({...file,async arrayBuffer(){mount++;return file.arrayBuffer();}});
  await assert.rejects(delayed.send('test'),/取消/);
  assert.equal(calls.length,0);
  const single=upload();
  assert.equal(await single.send('question only'),'## Result');
  await assert.rejects(single.send('again'),/已使用/);
  const req=calls[0],part=req.body.messages.at(-1).content;
  assert.equal(req.headers.Authorization,'Bearer synthetic-placeholder');
  assert.equal(part[0].type,'file');assert.equal(part[0].file.filename,'document.pdf');
  assert.match(part[0].file.file_data,/^data:application\/pdf;base64,/);
  assert.deepEqual(Buffer.from(part[0].file.file_data.split(',')[1],'base64'),fileBytes);
  assert.equal(part[1].text,'question only');assert.equal(req.body.messages.length,2);
  assert.equal(req.body.tools,undefined);
  assert.doesNotMatch(JSON.stringify(req.body),/local-only|synthetic-placeholder/);
  assert.doesNotMatch(JSON.stringify([...storage]),/local-only|question only|base64|## Result/);
  configure('anthropic');
  ctx.electronAPI.agentPdfHttpJson=async req=>{
    calls.push(req);return {ok:true,body:{content:[{type:'text',text:'one'},{type:'tool_use',name:'ignored'},{type:'text',text:'two'}]}};
  };
  assert.equal(await upload().send('prompt'),'one\ntwo');
  const second=calls[1],parts=second.body.messages[0].content;
  assert.equal(second.headers['x-api-key'],'synthetic-placeholder');
  assert.equal(second.body.messages.length,1);assert.equal(parts[0].type,'document');
  assert.equal(parts[0].source.media_type,'application/pdf');
  assert.deepEqual(Buffer.from(parts[0].source.data,'base64'),fileBytes);
  assert.equal(parts[1].text,'prompt');
  let pending,release;
  ctx.electronAPI.agentPdfHttpJson=req=>new Promise(resolve=>{pending=req;release=resolve;});
  const cancelled=upload(),reply=cancelled.send('stop');
  await new Promise(resolve=>setImmediate(resolve));
  cancelled.cancel();release(result);
  await assert.rejects(reply,/取消/);assert.deepEqual(aborts,[pending.requestId]);
  const another=upload().send('late');
  await new Promise(resolve=>setImmediate(resolve));
  mount++;release(result);await assert.rejects(another,/取消/);
  ctx.electronAPI.agentPdfHttpJson=async()=>({ok:false,status:413,body:{error:'echo-secret'}});
  await assert.rejects(upload().send('failure'),err=>/413/.test(err.message)&&!/echo-secret/.test(err.message));
  ctx.electronAPI.isWebClient=true;
  await assert.rejects(upload().send('unsupported'),/客户端/);
}
async function desktopTests(){
  const runtime=createAgentRuntime({}),payload={endpoint:'https://synthetic.invalid/v1',body:{test:true}};
  const original=global.fetch;
  const id='pdf-'+webcrypto.randomUUID();
  try{
    global.fetch=async(_url,options)=>{
      assert.equal(options.redirect,'manual');
      return {ok:false,status:307,text:async()=>''};
    };
    assert.equal((await runtime.agentHttpJson(payload,id)).status,307);
    assert.equal(runtime.agentCancelPdf(id),false);
    global.fetch=(_url,options)=>new Promise((_,reject)=>{
      options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});
    });
    const pending=runtime.agentHttpJson(payload,id);
    assert.equal(runtime.agentCancelPdf(id),true);
    await assert.rejects(pending);
    assert.equal(runtime.agentCancelPdf(id),false);
  }finally{global.fetch=original;}
}
async function mobileTests(){
  // Use the shipped WebView bridge and React Native router. Only the final
  // native method is mocked; this is not a device or Kotlin build test.
  const {stripTypeScriptTypes}=require('node:module');
  const routerSource=stripTypeScriptTypes(read('../mobile/src/host/useNativeRequestRouter.ts'),{mode:'transform'})
    .replace(/^import .*$/gm,'').replace('export function ','function ');
  const nativeCalls=[];
  const nativeHost={
    agentPdfHttpJson:async(...args)=>{nativeCalls.push(args);return {ok:true,status:200,bodyJson:'{"mock":true}'};},
    agentCancelPdf:async id=>{nativeCalls.push([id]);return true;}
  };
  const hook=vm.runInNewContext(routerSource+'\nuseNativeRequestRouter',{useCallback:f=>f,nativeHost});
  const window={addEventListener(){}};
  const route=hook(()=>false,(...args)=>window.__DKDS_NATIVE_RESOLVE__(...args),{});
  window.ReactNativeWebView={postMessage:data=>void route({nativeEvent:{data}})};
  const context=vm.createContext({window,DKDSStyleGate:{},DKDSPlatformPresentationContract:require('../sdk/platform-presentation-contract'),
    document:{addEventListener(){},documentElement:{classList:{add(){}},dataset:{dkdsHost:'mobile'}}},
    location:{search:'?reactNative=1'},URLSearchParams,crypto:webcrypto,TextEncoder,TextDecoder,atob,setTimeout,clearTimeout,structuredClone});
  vm.runInContext(read('web-bridge.js'),context);
  const api=window.electronAPI,req=calls[1];
  assert.equal((await api.agentPdfHttpJson(req)).body.mock,true);
  assert.deepEqual(nativeCalls[0],[req.requestId,req.endpoint,JSON.stringify(req.headers),JSON.stringify(req.body),120000]);
  assert.equal(await api.agentCancelPdf(req.requestId),true);
  assert.deepEqual(nativeCalls[1],[req.requestId]);
  delete nativeHost.agentPdfHttpJson;
  await assert.rejects(api.agentPdfHttpJson(req),/更新安卓客户端/);
}
function markdownTests(){
  const body=render('## A\n**bold** *italic* \x60x<y\x60\n- one\n  - nested\n2. two\n> quote\n\x60\x60\x60js\n<script>bad()</script>\n\x60\x60\x60\n\n| A | B |\n| --- | ---: |\n| 1.0000000000000002 | 42 |');
  for(const tag of ['h2','strong','em','code','ul','ol','blockquote','pre','table','th','td'])assert(body.includes('<'+tag+'>')||body.includes('<'+tag+' '),tag);
  assert(body.includes('1.0000000000000002'));assert(!body.includes('<script>'));
  const html=render('<img src=x onerror=alert(1)> ![test](https://synthetic.invalid/)\n<svg/onload=alert(1)>\n<a href="javascript:alert(1)">');
  assert.doesNotMatch(html,/<(?:img|svg|a)\b/i);
  assert(render('**unterminated').includes('**unterminated'));
  assert(render('x'.repeat(150001)+'<a>').includes('&lt;a&gt;'));
}
(async()=>{
  markdownTests();await providerTests();await desktopTests();await mobileTests();
  console.log('AI PDF and Markdown PASS: inline bytes, provider and project binding, no replay, cancellation, desktop redirects, Android bridge, safe structured replies.');
})().catch(err=>{console.error(err);process.exitCode=1;});
