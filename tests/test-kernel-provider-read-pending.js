'use strict';
// Actual Kernel, MCP and both Agent loops; no native files, network or user data.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const storage=new Map(),io=[],ctx={console,structuredClone,performance,
  localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)}};
ctx.window=ctx;vm.createContext(ctx);
for(const file of ['data/model','host/automation-data-policy','host/studio-kernel-runtime','services/connectivity-runtime','services/mcp-runtime']){
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../src/core',file+'.js'),'utf8'),ctx,{filename:file});
}
const {DKDSKernel:K,DKDSConnectivity:C,DKDSMcpRuntime:M,DKDSData:D}=ctx;
const tool='filesystem.provider.read',row=K.get(tool),code='FILE_GRANT_PENDING',state='pending';
const token='synthetic-private-47',args={uri:'content://'+token,path:'nativefile://'+token,name:token+'.csv'};
const clean=entry=>assert(!JSON.stringify(entry).includes(token),'Refusal must not echo file arguments.');
const rpc=async(name,params)=>(await M.handle(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',
  params:{name,arguments:params}}))).result;
const store=D.createStore();
const checkFailure=e=>{
  clean({message:e.message,code:e.code,state:e.state});
  assert.equal(e.code,code);assert.equal(e.state,state);assert.equal(e.message,row.description);return true;
};
async function agent(provider,accessMode){
  // In-memory provider transcript. The offline fixture has no transport.
  const claude=provider==='anthropic',preview=K.get('data.artifacts.preview').mcpName;
  const requests=[{name:accessMode==='full'?tool:row.mcpName,input:args},{name:preview,input:{id:'orders',limit:1}}];
  let round=0,refusal,original,untouched,expected;
  ctx.electronAPI={agentGetSecret:()=> 'offline-fixture',agentHttpJson:({body})=>{
    if(++round===1){
      const tools=body.tools.map(t=>t.function||t);
      assert.equal(tools.find(t=>t.name===row.mcpName).description.includes(row.description),true);
      const content=requests.map(({name,input},i)=>({type:'tool_use',id:String(i),name,input}));
      const tool_calls=requests.map(({name,input},i)=>({type:'function',id:String(i),function:{name,arguments:JSON.stringify(input)}}));
      content.unshift({type:'text',text:'parallel sample'});
      original=claude?{role:'assistant',content}:{role:'assistant',content:'parallel sample',tool_calls};
      untouched=structuredClone(original);expected=structuredClone(original);
      if(claude)expected.content[1].input={};else expected.tool_calls[0].function.arguments='{}';
      return {ok:true,body:claude?{content:original.content}:{choices:[{message:original}]}};
    }
    assert.equal(round,2);
    const prior=body.messages.find(m=>m.role==='assistant');
    clean(prior);assert.deepEqual(structuredClone(prior),expected,'Preserve the envelope, tool IDs and parallel call.');
    assert.deepEqual(original,untouched,'The provider response must stay unchanged.');
    const replies=claude?body.messages.at(-1).content:body.messages.filter(m=>m.role==='tool');
    assert.equal(replies.length,2);clean(replies);
    assert.deepEqual(structuredClone(replies.map(r=>claude?r.tool_use_id:r.tool_call_id)),['0','1']);
    refusal=JSON.parse(replies[0].content);assert.match(replies[1].content,/01/);
    return {ok:true,body:claude?{content:[{type:'text',text:'done'}]}:{choices:[{message:{content:'done'}}]}};
  }};
  const result=await C.agent.run('Check the synthetic table.',{provider,accessMode,endpoint:'offline:memory'});
  assert.deepEqual(refusal,{ok:false,state,code,error:row.description});
  assert.equal(result.text,'done');clean(result);clean(C.agent.audit());
  const calls=structuredClone(C.agent.audit().filter(r=>r.tool).slice(-2));
  assert.equal(calls[0].tool,tool);assert.equal(calls[0].ok,false);assert.deepEqual(calls[0].args,{});
  assert.equal(calls[1].tool,'data.artifacts.preview');assert.equal(calls[1].ok,true);
  assert.deepEqual(calls[1].args,{id:'orders',limit:1},'Unrelated tool audit must be preserved.');
}
(async()=>{
  K.configure({files:()=>C.files,artifacts:()=>store});
  assert.equal(row.mcpName,'dkds_filesystem_provider_read');assert(row.readOnly&&row.filesystem);
  assert.deepEqual(structuredClone(row.inputSchema),{type:'object',properties:{uri:{type:'string'},path:{type:'string'},name:{type:'string'}},required:['uri'],additionalProperties:false});
  await assert.rejects(K.call(tool,args),checkFailure);
  assert.match(row.description,/pending/i);assert.match(row.description,/import.*data\.artifacts\.preview/i);
  const advertised=M.tools().find(t=>t.name===row.mcpName);
  assert.equal(advertised.description.includes(row.description),true);
  assert.deepEqual(advertised.inputSchema,row.inputSchema);
  // Neither a raw path nor a session handle carries project-scoped consent.
  const host=new Proxy({},{get:(_,key)=>()=>io.push(key)});
  K.configure({files:()=>{io.push('resolve');return host;}});
  for(const input of [args,{uri:'file://'+token},{uri:'webfile://'+token},{uri:token,path:token},
    {uri:token,projectId:'another-project'},{uri:token,permission:'write-only'},
    {path:token},{uri:''},{uri:token,[token]:token}]){
    for(const source of ['script','ai-agent','mcp'])await assert.rejects(K.call(tool,input,{source}),checkFailure);
    for(const result of [await rpc(row.mcpName,input),await rpc('kernel_call',{tool,args:input})]){
      clean(result);assert.equal(result.isError,true);assert.equal(result.content[0].text,row.description);
      assert.deepEqual(structuredClone(result.structuredContent),{state,code});
    }
  }
  // A stale project must still be rejected by the original, higher-priority caller guard.
  ctx.DKDSCapabilities={localProxy:id=>id==='studio.workflow'?{scopeMatches:t=>t==='active'}:null};
  await assert.rejects(K.call(tool,args,{source:'ai-agent',projectToken:'stale'}),e=>{
    clean(e.message);assert.match(e.message,/工程上下文/);return true;
  });
  await assert.rejects(K.call(tool,args,{source:'ai-agent',projectToken:'active'}),checkFailure);
  delete ctx.DKDSCapabilities;
  assert.deepEqual(io,[]);assert.deepEqual(structuredClone(await K.call('data.artifacts.list')),[]);
  store.upsert(D.createTable({id:'orders',columns:[{key:'store',dtype:'string',values:['01','02']}]}));
  for(const provider of ['openai-compatible','anthropic'])for(const mode of ['read-only','full'])await agent(provider,mode);
  assert.deepEqual(io,[]);
  // The four neighbouring filesystem operations retain their host boundary.
  for(const [id,input] of [['provider.select',{}],['provider.list',{uri:'fixture'}],
    ['save.text',{content:'test'}],['save.base64',{base64:'AA=='}]]){
    const name='filesystem.'+id;assert(K.get(name).filesystem);await K.call(name,input,{source:'mcp'});
  }
  assert.deepEqual(io,['resolve','openDirectory','resolve','listDirectory','resolve','saveText','resolve','saveBase64']);
  console.log('Provider read pending PASS: no filesystem calls, private arguments withheld, manual artifact preview and other file tools intact.');
})().catch(error=>{console.error(error);process.exitCode=1;});
