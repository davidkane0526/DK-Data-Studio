'use strict';
// Offline: run the shipped registry, connectivity adapter and MCP dispatcher.
// No settings, auth, filesystem, transport or project access is needed.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const ctx={structuredClone};ctx.window=ctx;ctx.globalThis=ctx;vm.createContext(ctx);
const touched=[];
for(const key of ['localStorage','sessionStorage','electronAPI','fetch','XMLHttpRequest','WebSocket','DKDSMobileHost']){
  Object.defineProperty(ctx,key,{get(){touched.push(key);throw new Error('Unexpected host access: '+key);}});
}
function load(file){
  const filename=path.resolve(__dirname,'../src/core',file+'.js');
  vm.runInContext(fs.readFileSync(filename,'utf8'),ctx,{filename});
}
load('host/studio-kernel-runtime');
const K=ctx.DKDSKernel,id='ai.provider.capabilities',plain=value=>structuredClone(value);
const agentCall=(args={})=>K.call(id,args,{source:'ai-agent'});
const unsupported=['imageInput','pdfInput','fileUpload','codeExecution','structuredOutput','streaming','fileDownload','sessionResume','taskResume'];
const all=['text','toolCalling',...unsupported];
(async()=>{
  const tool=K.get(id);
  assert(tool,'No offline AI provider capability preflight in the Kernel');
  assert(tool.readOnly&&!tool.destructive&&!tool.network&&!tool.filesystem);
  assert.equal(K.list({readOnly:true}).filter(t=>t.id===id).length,1);
  assert.equal((await agentCall()).status,'unavailable','A missing adapter must not be treated as a configured service.');
  load('services/agent-provider');load('services/connectivity-runtime');load('services/mcp-runtime');
  const {agent}=ctx.DKDSConnectivity;
  ctx.DKDSConnectivity.configure({snapshot(){touched.push('snapshot');throw new Error('No project access');}});
  const presets=plain(agent.presets()),catalog=plain(await agentCall());
  assert.equal(catalog.status,'catalog');assert.equal(catalog.scope,'local-adapter');
  assert.equal(catalog.serviceStatus,'unverified');
  assert.deepEqual(catalog.presets,presets.map(p=>({presetId:p.id,adapter:p.provider})));
  assert.deepEqual(catalog.features.sort(),all.slice().sort());
  assert.deepEqual([...new Set(presets.map(p=>p.provider))].sort(),['anthropic','openai-compatible']);
  for(const preset of presets){
    const args={presetId:preset.id,requires:['text','toolCalling']};
    const result=plain(await agentCall(args));
    assert.deepEqual(result,plain(agent.capabilities(args)));
    assert.equal(result.presetId,preset.id);assert.equal(result.adapter,preset.provider);
    assert.equal(result.status,'unverified','Static wiring does not certify an account, endpoint or model.');
    assert.equal(result.serviceStatus,'unverified');assert.equal(result.scope,'local-adapter');
    assert.equal(result.features.text,'implemented');assert.equal(result.features.toolCalling,'implemented');
    assert.deepEqual(result.unsupported,[]);
    const directPdf=['openai','anthropic'].includes(preset.id);
    const missing=preset.id==='openai'?[]:unsupported.filter(key=>!directPdf||!['pdfInput','imageInput'].includes(key));
    assert.equal(result.limits.maxUploadBytes,preset.id==='openai'?49999999:directPdf?24000000:null);
    assert.equal(result.limits.maxImageBytes,preset.id==='openai'?49999999:directPdf?7500000:null);
    assert.equal(result.limits.maxDownloadBytes,preset.id==='openai'?16*1024*1024:null);
    for(const key of ['cost','usage','remainingQuota'])assert.equal(result.limits[key],null);
    for(const key of all.filter(key=>!missing.includes(key)))assert.equal(result.features[key],'implemented');
    if(directPdf){
      assert.equal(result.features.pdfInput,'implemented');
      assert.equal((await agentCall({presetId:preset.id,requires:['pdfInput']})).status,'unverified');
    }
    for(const key of missing){
      assert.equal(result.features[key],'unsupported');
      const checked=plain(await agentCall({presetId:preset.id,requires:['text',key]}));
      assert.equal(checked.status,'unsupported');assert.deepEqual(checked.unsupported,[key]);
    }
    const allResult=plain(await agentCall({presetId:preset.id,requires:all}));
    assert.deepEqual(allResult.unsupported,missing);
    for(const value of [catalog,result,allResult])assert(!/endpoint|models|credential|token|secret|https?:|apiKey|projectId/.test(JSON.stringify(value)));
  }
  const dispatch=(method,params)=>ctx.DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:1,method,params}));
  const call=args=>dispatch('tools/call',{name:tool.mcpName,arguments:args});
  const response=await dispatch('tools/list');
  assert.equal(response.result.tools.filter(t=>t.name===tool.mcpName).length,1);
  const args={presetId:'custom',requires:['codeExecution','fileUpload','codeExecution']};
  const mcp=(await call(args)).result;
  assert.equal(mcp.isError,false);assert.equal(mcp.structuredContent.status,'unsupported');
  assert.deepEqual(plain(mcp.structuredContent.unsupported),['codeExecution','fileUpload']);
  assert.deepEqual(JSON.parse(mcp.content[0].text),plain(await agentCall(args)));
  const generic=await dispatch('tools/call',{name:'kernel_call',arguments:{tool:id,args}});
  assert.deepEqual(plain(generic.result.structuredContent),plain(mcp.structuredContent));
  const marker='synthetic-do-not-echo';
  for(const [request,expected] of [
    [{presetId:marker},'unknown-preset'],[{requires:['text']},'preset-required'],
    [{presetId:'openai',requires:'text'},'invalid-request'],[{presetId:'openai',requires:[marker]},'invalid-request'],
    [{presetId:'custom',requires:['__proto__']},'invalid-request'],[{presetId:'custom',requires:['constructor']},'invalid-request'],
    [{presetId:'custom',requires:[{}]},'invalid-request'],[{presetId:null},'invalid-request'],
    [{presetId:'custom',requires:Array(100).fill('text')},'invalid-request']
  ]){
    const value=await agentCall(request);
    assert.equal(value.status,expected);assert(!JSON.stringify(value).includes(marker));
  }
  await assert.rejects(agentCall({presetId:'custom',file:marker}),/unknown argument/);
  assert.equal(agent.capabilities({presetId:'custom',payload:marker}).status,'invalid-request');
  const snapshot=agent.capabilities({presetId:'openai'});
  snapshot.features.codeExecution='unsupported';snapshot.limits.maxUploadBytes=1;
  assert.equal((await agentCall({presetId:'openai',requires:['codeExecution']})).status,'unverified');
  assert.deepEqual(plain(agent.presets()),presets);
  ctx.DKDSCapabilities={localProxy:()=>({scopeMatches:()=>false,tools:()=>[]})};
  await assert.rejects(K.call(id,args,{source:'ai-agent',projectToken:'stale'}),/工程上下文/);
  assert.deepEqual(touched,[]);
  console.log('Provider capability discovery PASS: '+presets.length+' presets, adapter-only preflight, no credentials, network, settings or project access.');
})().catch(err=>{console.error(err);process.exitCode=1;});
