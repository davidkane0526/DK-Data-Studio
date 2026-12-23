'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),test=require('node:test');
const read=name=>fs.readFileSync(path.join(__dirname,'..','src',name),'utf8');
const bind=(location={protocol:'http:',hostname:'tauri.localhost',pathname:'/src/index.html'})=>{
  const calls=[],received=[];
  const invoke=async(command,args)=>{
    calls.push([command,args]);
    if(command==='agent_secret_status')return args.endpoint==='https://api.openai.com/v1/chat/completions';
    if(command==='agent_request'){
      const {request,events}=args;
      if(events)setTimeout(()=>{
        events.onmessage({requestId:'unrelated',delta:'discard'});
        events.onmessage({requestId:request.requestId,type:'response.output_text.delta',delta:'中'});
        events.onmessage({transportEnd:true});
      },10);
      return {ok:true,body:{choices:[{message:{content:'OK'}}]}};
    }
    return true;
  };
  class Channel{constructor(cb){this.onmessage=cb;}}
  const window={location,navigator:{userAgent:'Windows'},__TAURI__:{core:{Channel,invoke}},electronAPI:{isWebClient:true}};
  const state=new Map();
  const ctx=vm.createContext({window,crypto:{randomUUID:()=> '00000000-0000-0000-0000-000000000000'},setTimeout,clearTimeout,
    localStorage:{getItem:key=>state.get(key),setItem:(key,value)=>state.set(key,value)}});
  vm.runInContext(read('core/host/tauri-agent-host.js'),ctx);
  vm.runInContext(read('core/services/connectivity-runtime.js'),ctx);
  return {window,calls,received};
};
test('permission: only native Windows bundled main exposes AI and never returns a secret',async()=>{
  for(const location of [
    {protocol:'http:',hostname:'localhost',pathname:'/src/index.html'},
    {protocol:'http:',hostname:'tauri.localhost',pathname:'/src/plugin-window/index.html'},
    {protocol:'https:',hostname:'external.test',pathname:'/src/index.html'}
  ])assert.equal(bind(location).window.DKDSTauriAgentHost,undefined);
  const {window,calls}=bind(),agent=window.DKDSConnectivity.agent;
  assert.equal(agent.nativeCredentials,true);
  assert.equal(agent.getSecret('openai'),null);
  assert.equal(await agent.test(),true);
  assert.equal(calls.map(([kind])=>kind).join(','),'agent_secret_status,agent_request');
  assert.equal(calls[1][1].request.preset,'openai');
  assert.equal(calls[1][1].request.headers,undefined);
  assert.equal(calls[1][1].events,undefined);
});
test('a response waits for ordered channel delivery; detach and cancellation are scoped to the request',async()=>{
  const {window,calls,received}=bind(),host=window.DKDSTauriAgentHost;
  const off=host.onAgentEvent(event=>received.push(event.delta));
  await host.agentProviderRequest({operation:'respond',requestId:'pdf-fixture',body:{stream:true}});
  assert.deepEqual(received,['中']);
  off();
  await host.agentProviderRequest({operation:'respond',requestId:'pdf-followup',body:{stream:true}});
  assert.deepEqual(received,['中']);
  assert.equal(await host.agentCancelPdf('pdf-fixture'),true);
  assert.equal(calls.at(-1)[0],'agent_cancel');
  assert.equal(calls.at(-1)[1].requestId,'pdf-fixture');
});
