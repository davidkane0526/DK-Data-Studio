'use strict';
// Real capability/command registries, Kernel, MCP JSON-RPC and Agent loop;
// plain print queue, no hardware, keys or remote calls.
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const Registry=require('../src/core/plugins/kernel/modules/commands/toolbar');
const commands={get:Registry.commandGet,list:Registry.commandList,run:Registry.runCommand,history:Registry.commandHistory,replay:Registry.replayCommand};
const store=new Map();
const ctx={console,structuredClone,performance,DKDSPlugins:{commands},localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)}};
ctx.window=global.window=ctx;
vm.createContext(ctx);
for(const file of ['host/capability-runtime','host/automation-data-policy','host/studio-kernel-runtime','services/mcp-runtime','services/connectivity-runtime'])
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../src/core',file+'.js'),'utf8'),ctx,{filename:file});
const {DKDSCapabilities:C,DKDSKernel:K,DKDSMcpRuntime:M,DKDSConnectivity:A}=ctx;
const rpc=async(method,params={})=>(await M.handle(JSON.stringify({jsonrpc:'2.0',id:1,method,params}))).result;
const call=(id,args)=>rpc('tools/call',{name:K.get(id).mcpName,arguments:args});
const run=payload=>call('commands.run',{id:'jobs.print',payload});
const owner='example.queue',id='example.printing';
const schema={type:'object',required:['copies','paper'],properties:{
  copies:{type:'integer',unit:'copy',minimum:1,maximum:5,default:1},
  paper:{type:'string',enum:['plain','photo']},quality:{type:'string',dependency:{paper:'photo'}},
  margins:{type:'array',items:{type:'number',minimum:0}}
},additionalProperties:false};
const input={copies:2,paper:'plain'};
let entries=0,printed=0,grant=false;
const handler=(args,context)=>{
  entries++;
  if(args.quality && args.paper!=='photo')throw Object.assign(Error('Photo paper required.'),
    {path:'$.quality',code:'PAPER_MISMATCH',suggestion:'Remove quality or use photo paper.'});
  if(!grant)throw Object.freeze(Object.assign(Error('No approval.'),{code:'APPROVAL_REQUIRED',path:'$.session',suggestion:'Request approval in the app.'}));
  printed+=args.copies;grant=false;
  return {source:context.source,printed};
};
const register=(owner,version='2')=>Registry.registerCommand(owner,'jobs.print',handler,{domainCommand:{
  domain:'printing',version,inputSchema:schema,destructive:true,replayable:false
}},'3.0.0');
const decl={schema:1,metadata:{queue:'local'},operations:[
  {id:'jobs.print',role:'start',metadata:{family:'paper'},inputSchema:{minimum:999},available:true},
  {id:'jobs.progress',role:'status'}
]};
const meta=()=>C.get(id).metadata.operationProvider;
const checkError=(result,code,path)=>{
  assert.equal(result.isError,true);const detail=result.structuredContent;
  assert.equal(detail.providerId,id);assert.equal(detail.commandId,'jobs.print');assert.equal(detail.role,'start');
  assert.equal(detail.canExecute,false);assert.equal(detail.code,code);assert.equal(detail.path,path);
  assert(detail.reason&&detail.suggestion);
};
async function agent(provider,accessMode){
  const claude=provider==='anthropic';
  let round=0,toolResult;
  ctx.electronAPI={agentGetSecret:()=> 'fixture',agentHttpJson:({body})=>{
    if(++round===1){
      const advertised=body.tools.map(t=>t.function||t);
      const list=advertised.find(t=>t.name===K.get('core.capabilities.list').mcpName);
      assert.equal((list.parameters||list.input_schema).properties.operationProvider.type,'boolean');
      const name=K.get('commands.run').mcpName,payload={id:'jobs.print',payload:{...input,copies:9}};
      assert.equal(advertised.some(t=>t.name===name),accessMode==='full');
      return {ok:true,body:claude?{content:[{type:'tool_use',id:'x',name,input:payload}]}:
        {choices:[{message:{role:'assistant',tool_calls:[{type:'function',id:'x',function:{name,arguments:JSON.stringify(payload)}}]}}]}};
    }
    assert.equal(round,2);
    const reply=claude?body.messages.at(-1).content[0]:body.messages.at(-1);
    toolResult=JSON.parse(reply.content);
    return {ok:true,body:claude?{content:[{type:'text',text:'done'}]}:{choices:[{message:{content:'done'}}]}};
  }};
  const result=await A.agent.run('Check a sample queue.',{provider,accessMode,endpoint:'offline:memory'});
  assert.equal(result.text,'done');assert.equal(toolResult.ok,false);
  if(accessMode==='read-only')assert.match(toolResult.error,/只读/);
  else checkError({isError:true,structuredContent:toolResult},'COMMAND_ARGUMENT_INVALID','$.copies');
}
(async()=>{
  const before=M.tools().map(t=>t.name);
  C.register('plain','ordinary',{kind:'ordinary',metadata:{sample:true}});
  assert.equal((await K.call('core.capabilities.list',{operationProvider:true})).length,0);
  for(const bad of [null,{}, {schema:2,operations:[]},{schema:1,operations:[]},
    {schema:1,operations:[{id:'job',role:'missing'}]}, {schema:1,operations:[...decl.operations,decl.operations[0]]}])
    assert.throws(()=>C.register(owner,id,{metadata:{operationProvider:bad}}),/operationProvider/);
  assert.equal(C.get(id),null);
  C.register(owner,id,{kind:'output',metadata:{operationProvider:decl}});
  assert.equal(meta().operations[0].available,false);
  const stopForeign=register('another.owner');
  assert.equal(meta().operations[0].error.code,'OPERATION_UNAVAILABLE');
  assert.equal(meta().operations[0].inputSchema,undefined);stopForeign();
  const off=register(owner);
  const uiOnly=Registry.registerCommand(owner,'jobs.progress',()=>{throw Error('No UI fallback');});
  const descriptor=meta();
  assert.deepEqual(structuredClone(descriptor.operations[0].inputSchema),schema);
  assert.equal(descriptor.operations[0].destructive,true);
  assert.equal(descriptor.operations[0].replayable,false);
  assert.equal(descriptor.operations[0].metadata.family,'paper');
  assert.equal(descriptor.operations[1].error.canExecute,false);
  descriptor.operations[0].inputSchema.properties.copies.minimum=777;
  assert.equal(meta().operations[0].inputSchema.properties.copies.minimum,1);
  const discover=await call('core.capabilities.list',{operationProvider:true});
  assert.equal(discover.structuredContent.length,1);assert.equal(discover.structuredContent[0].id,id);
  assert.deepEqual(structuredClone((await call('core.capabilities.get',{id})).structuredContent.metadata.operationProvider),structuredClone(meta()));
  const raw=JSON.parse((await rpc('resources/read',{uri:'dkds://capabilities'})).contents[0].text);
  assert.deepEqual(raw.find(row=>row.id===id).metadata.operationProvider,structuredClone(meta()));
  assert.deepEqual(M.tools().map(t=>t.name),before,'metadata cannot publish raw handlers or a second executor');
  assert.deepEqual(C.get(id).methods.length,0);assert.equal(entries,0);
  for(const [patch,field] of [[{copies:0},'copies'],[{copies:6},'copies'],[{copies:undefined},'copies'],[{copies:2.5},'copies'],
    [{paper:'unknown'},'paper'],[{unknown:true},'unknown'],[{margins:[1,-1]},'margins[1]']]){
    checkError(await run({...input,...patch}),'COMMAND_ARGUMENT_INVALID','$.'+field);
  }
  assert.equal(entries,0);assert.equal(grant,false);
  checkError(await run({...input,quality:'high'}),'PAPER_MISMATCH','$.quality');
  checkError(await run(input),'APPROVAL_REQUIRED','$.session');
  assert.equal(printed,0);
  grant=true;
  assert.deepEqual(structuredClone((await run(input)).structuredContent),{source:'mcp',printed:2});
  assert.equal(grant,false);
  await assert.rejects(commands.replay(commands.history({status:'completed'})[0].executionId),/not replayable/);
  assert.equal(printed,2);
  for(const provider of ['openai-compatible','anthropic'])for(const mode of ['full','read-only'])await agent(provider,mode);
  assert.equal(printed,2);assert.equal(entries,3);
  // The existing workflow route must still see the original guarded source.
  C.register(owner,'studio.workflow',{methods:{tools:()=>[{id:'jobs.print',readOnly:false,inputSchema:schema}]}});
  assert.equal(M.tools().some(t=>t.kernelId==='core.capabilities.invoke'),false);
  checkError(await call('jobs.print',input),'APPROVAL_REQUIRED','$.session');
  grant=true;
  const native=await call('jobs.print',input);
  assert.deepEqual(structuredClone(native.structuredContent),{source:'studio-mcp',printed:4});
  assert.equal(grant,false);assert.equal(entries,5);
  off();assert.equal(meta().operations[0].available,false);uiOnly();
  const updated=register(owner,'3');assert.equal(meta().operations[0].version,'3');
  C.removeOwner(owner);updated();assert.equal(C.get(id),null);
  assert.equal((await K.call('core.capabilities.list',{operationProvider:true})).length,0);
  assert.deepEqual(M.tools().map(t=>t.name),before);
  console.log('Operation providers PASS: shared registries, live schema, MCP + 2 offline agent loops, grant ownership, teardown.');
})().catch(err=>{console.error(err);process.exitCode=1;});
