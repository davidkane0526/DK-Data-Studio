'use strict';
// Renderer through the actual Electron provider transport. Network and keys
// are replaced at this process boundary only, not the request/response parser.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const {createProviderTransport}=require('../desktop/main-modules/agent-provider-transport');
const source=file=>fs.readFileSync(path.resolve(__dirname,'../'+file),'utf8');
const store=new Map(),events=new Set(),requests=[];
let epoch=1,projectId='project_A',response,secret='fixture-key',uploads=0,answer=null;
const transport=createProviderTransport({loadKey:id=>{assert.equal(id,'openai');return secret;}});
const ctx={structuredClone,URL,btoa,atob,Blob,crypto:webcrypto,performance,
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
  electronAPI:{agentGetSecret:async()=>secret,agentCancelPdf:id=>transport.cancel(id),
    agentProviderRequest:payload=>transport.request(payload,data=>events.forEach(fn=>fn(data))),
    onAgentEvent:fn=>{events.add(fn);return ()=>events.delete(fn);},
    agentPdfHttpJson:async payload=>{requests.push(payload);return {ok:true,body:response};}
  }};
ctx.window=ctx;vm.createContext(ctx);
for(const name of ['agent-provider','agent-provider-controls','connectivity-runtime']){
  vm.runInContext(source('src/core/services/'+name+'.js'),ctx,{filename:name});
}
const C=ctx.DKDSConnectivity,{agent}=C;
C.configure({captureProjectScope(){const start=epoch;return ()=>epoch===start;},projectId:()=>projectId,
  snapshot(){throw Error('No implicit project dump');}});
const configure=presetId=>{
  const {provider,models,endpoint}=agent.presets().find(x=>x.id===presetId);
  agent.saveSettings({provider,presetId,model:models[0]||'custom-model',endpoint:endpoint||'https://proxy.invalid/v1/chat/completions'});
};
const plain=obj=>structuredClone(obj);
const document=()=>agent.prepareDocument();
const file=(name,...parts)=>new File(parts,name);
const annotation={type:'container_file_citation',container_id:'cntr_1',file_id:'cfile_1',filename:'../output.csv'};
const cloud=(text='success',items=[],annotations=[])=>({status:'completed',id:'resp_42',model:'model-snapshot',usage:{input_tokens:8,output_tokens:4,total_tokens:12},
  output:[...items,{type:'message',role:'assistant',content:[{type:'output_text',text,annotations}]}]});
const execution={type:'code_interpreter_call',id:'ci_1',code:'print(2+2)',container_id:'cntr_1',status:'completed',outputs:[{type:'logs',logs:'4'}]};
let network;
const originalFetch=global.fetch;
function install(){
  global.fetch=async(url,options)=>{
    assert(url.startsWith('https://api.openai.com/v1/'));assert.equal(options.redirect,'manual');
    assert.equal(options.headers.Authorization,'Bearer fixture-key');
    const path=url.slice('https://api.openai.com/v1'.length);
    const body=typeof options.body==='string'?JSON.parse(options.body):options.body;
    requests.push({path,method:options.method,body});
    if(network)return network({path,body,options});
    if(path==='/files'){
      uploads++;
      assert(body instanceof FormData);assert.equal(body.get('purpose'),'user_data');
      assert.equal(body.get('expires_after[seconds]'),'3600');assert.equal(body.get('expires_after[anchor]'),'created_at');
      const selected=body.get('file');
      assert.match(selected.name,/^document\.(pdf|png|csv|txt|jpg|webp)$/);
      return Response.json({bytes:selected.size,id:'file-uploaded',expires_at:1900000000});
    }
    if(path==='/containers/cntr_1/files/cfile_1/content')return new Response('x,y\n1,2\n');
    return Response.json(response);
  };
}
async function attachments(){
  const img=file('personal.png',Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(5));
  response={id:'chatcmpl_1',choices:[{message:{content:'answer'}}],usage:{prompt_tokens:5,completion_tokens:8}};
  assert.equal(await agent.prepareAttachment(img).send('current question',{onResult:r=>answer=r}),'answer');
  let sent=requests.at(-1).body;
  assert.equal(sent.messages.at(-1).content[0].type,'image_url');
  assert.equal(sent.tools,undefined);assert(!JSON.stringify(sent).includes('personal'));
  assert.equal(answer.usage.total,13);assert.equal(answer.cost,null);
  configure('anthropic');response={content:[{type:'text',text:'answer'}]};
  assert.equal(await agent.prepareAttachment(img).send('question'),'answer');
  sent=requests.at(-1).body;assert.equal(sent.messages[0].content[0].source.media_type,'image/png');
  assert.equal(sent.messages[0].content[0].type,'image');
  await assert.rejects(agent.prepareAttachment(file('wrong.png','<svg>')).send('test'),/文件头/);
  assert.throws(()=>agent.prepareAttachment(file('wrong.csv','q,x')),/未适配/);
  await assert.rejects(document().send('test',{compute:true}),/仅适配/);
  configure('deepseek');
  response={choices:[{message:{content:'text'}}]};
  assert.equal(await document().send('only these words',{onResult:r=>answer=r}),'text');
  assert.equal(answer.usage,null);
  sent=requests.at(-1).body;
  assert.equal(sent.messages.length,2);assert.equal(sent.messages.at(-1).content,'only these words');assert(!sent.tools);
  assert.throws(()=>agent.prepareAttachment(img),/未适配/);
  await assert.rejects(document().send('test',{schema:true}),/仅适配/);
  configure('openai');agent.saveSettings({endpoint:'https://proxy.invalid/v1/chat/completions'});
  await assert.rejects(document().send('test',{stream:true}),/仅适配/);
  configure('openai');
  const prior=document();agent.saveSettings({model:'other'});assert.equal(prior.current(),false);
  await assert.rejects(prior.send('test'),/设置已变更/);configure('openai');
  const before=requests.length;
  secret='';await assert.rejects(document().send('test',{compute:true}),/API Key/);secret='fixture-key';
  await assert.rejects(document().send('test',{maxOutputTokens:1000000}),/输出上限/);
  await assert.rejects(document().send('test',{stream:true,background:true}),/选择一种/);
  assert.equal(before,requests.length);
}
async function largeFiles(){
  const original=Buffer.alloc(8*1024*1024+321,9);original.write('%PDF-1.7');original.write('%%EOF',original.length-5);
  const pdf=file('selected-private.pdf',original),handle=agent.preparePdf(pdf),timeline=[];
  assert.equal(uploads,0);assert.equal(handle.size,original.length);
  response=cloud('pdf read');
  assert.equal(await handle.send('which page?',{onEvent:e=>timeline.push(e),onResult:r=>answer=r}),'pdf read');
  assert.equal(uploads,1);assert(timeline.filter(e=>e.type==='upload.staged').length>20);
  const sent=Buffer.from(await requests.at(-2).body.get('file').arrayBuffer());
  assert.deepEqual(sent,original);assert.equal(answer.uploaded.size,pdf.size);
  const body=requests.at(-1).body;
  assert.equal(body.input[0].content[0].type,'input_file');assert.equal(body.input[0].content[0].file_id,'file-uploaded');
  assert.equal(body.store,false);assert.equal(body.tools,undefined);assert.deepEqual(Object.keys(body).sort(),['input','instructions','max_output_tokens','model','store']);
  assert.doesNotMatch(JSON.stringify(body),/base64|selected-private|fixture-key/);
  const csv=file('lab.csv','x,y\n1,2\n');
  const uploaded=await agent.prepareAttachment(csv).upload();
  assert.match(await document().send('csv preview',{uploaded,onResult:r=>answer=r}),/1,000/);
  assert.equal(answer.coverage.maxRows,1000);assert.equal(requests.at(-1).body.metadata.dkds_csv_scope,'preview');
  const prior=uploads;
  assert.equal(uploaded.mime,'text/csv');assert.equal(uploaded.expiresAt,1900000000);
  await document().send('continue',{uploaded,compute:true});
  assert.equal(uploads,prior);assert.deepEqual(requests.at(-1).body.tools[0].container.file_ids,['file-uploaded']);
  assert.equal(requests.at(-1).body.input[0].content.length,1);
  await assert.rejects(document().send('forged',{uploaded:{...uploaded}}),/引用已失效/);
  epoch++;await assert.rejects(document().send('another',{uploaded}),/引用已失效/);
  const before=requests.length;
  await assert.rejects(agent.prepareAttachment(csv).send('revision',{validate:()=>{throw Error('revision changed');}}),/revision changed/);
  await assert.rejects(document().send('revision',{validate:async()=>{throw Error('revision changed');}}),/revision changed/);
  assert.equal(requests.length,before);
  const interrupted=agent.prepareAttachment(csv);
  await assert.rejects(interrupted.send('question',{onEvent:evt=>{if(evt.type==='upload.staged')interrupted.cancel();}}),/已取消/);
  assert.equal(uploads,prior);
  const stale=agent.prepareAttachment(csv);
  await assert.rejects(stale.send('question',{onEvent:e=>{if(e.type==='upload.completed')epoch++;}}),/已取消/);
  assert.equal(requests.at(-1).path,'/files');
}
async function evidence(){
  response=cloud('I ran code and got 4.');
  let text=await document().send('compute',{compute:true,onResult:r=>answer=r});
  assert.match(text,/未收到可核验/);assert.equal(answer.compute.verified,false);
  const payload=requests.at(-1).body;
  assert.equal(payload.tools[0].type,'code_interpreter');assert.equal(payload.tool_choice,'required');
  assert.deepEqual(payload.include,['code_interpreter_call.outputs']);
  response=cloud('not proof',[{...execution,status:'failed'}]);
  await document().send('compute',{compute:true,onResult:r=>answer=r});assert.equal(answer.compute.verified,false);
  const table={summary:'ok',columns:['bias (V)','current (A)'],rows:[[1.0000000000000002,null],[2,1e-13]]};
  response=cloud(JSON.stringify(table),[execution],[annotation,{...annotation},{...annotation,container_id:'../other'}]);
  text=await document().send('compute',{compute:true,schema:true,onResult:r=>answer=r});
  assert.equal(text,JSON.stringify(table));
  assert.equal(requests.at(-1).body.text.format.type,'json_schema');assert.equal(requests.at(-1).body.text.format.strict,true);
  assert.deepEqual(plain(answer.structured),table);assert.equal(answer.files.length,1);
  assert(answer.compute.verified);assert.equal(answer.compute.calls[0].outputs[0].logs,'4');assert.equal(answer.compute.calls[0].code,'print(2+2)');
  assert.equal(answer.usage.total,12);assert.equal(answer.actualModel,'model-snapshot');
  const citation=answer.files[0];assert.equal(citation.name,'output.csv');
  await assert.rejects(document().download({...citation}),/引用已失效/);
  const data=await document().download(citation);
  assert.equal(requests.at(-1).method,'GET');assert.equal(Buffer.from(data.base64,'base64').toString(),'x,y\n1,2\n');
  epoch++;await assert.rejects(document().download(citation),/引用已失效/);
  response=cloud('{"summary":"x","columns":["a"],"rows":[[1,2]]}');
  await assert.rejects(document().send('parse',{schema:true}),/列数/);
  response=cloud('not-json');await assert.rejects(document().send('parse',{schema:true}),/结构化/);
}
async function tasks(){
  response={id:'resp_queued',status:'queued',output:[]};
  const pending=await document().send('async',{background:true,compute:true,onResult:r=>answer=r});
  assert.match(pending,/已提交/);
  const resume=plain(answer.resume);
  assert.equal(resume.responseId,'resp_queued');assert.equal(resume.projectId,projectId);
  assert.equal(requests.at(-1).body.store,true);
  assert.doesNotMatch(JSON.stringify(resume),/fixture-key|prompt|input|attachment/);
  response={...cloud('done',[execution]),id:'resp_queued'};
  epoch++;
  const got=await document().retrieve(resume);assert.equal(got.status,'completed');assert(got.compute.verified);
  assert.equal(requests.at(-1).method,'GET');assert.match(requests.at(-1).path,/^\/responses\/resp_queued\?/);
  response=cloud('continued');
  await document().send('next',{resume});
  assert.equal(requests.at(-1).body.previous_response_id,'resp_queued');
  assert.equal(requests.at(-1).body.store,false);
  response={id:'resp_queued',status:'cancelled',output:[]};
  assert.equal((await document().cancelRemote(resume)).status,'cancelled');
  assert.equal(requests.at(-1).path,'/responses/resp_queued/cancel');
  projectId='project_B';await assert.rejects(document().retrieve(resume),/不属于/);projectId='project_A';
  configure('anthropic');await assert.rejects(document().retrieve(resume),/不属于/);configure('openai');
  await assert.rejects(document().retrieve({...resume,responseId:'../../server'}),/不属于/);
  await assert.rejects(document().retrieve({...resume,responseId:'resp_bad'}),/不匹配/);
}
async function streaming(){
  const piece={type:'response.output_text.delta',delta:'流式🙂'},done={type:'response.completed',response:cloud('流式🙂')};
  const sse=events=>new Response(new ReadableStream({start(controller){
    const bytes=Buffer.from(events.map(event=>'event: '+event.type+'\r\ndata: '+JSON.stringify(event)+'\r\n\r\n').join(''));
    for(let i=0;i<bytes.length;i+=3)controller.enqueue(bytes.slice(i,i+3));
    controller.close();
  }}));
  network=()=>sse([piece,done]);
  const updates=[];assert.equal(await document().send('stream',{stream:true,onEvent:e=>updates.push(e)}),'流式🙂');
  assert.equal(updates.find(e=>e.type===piece.type).delta,piece.delta);assert.equal(events.size,0);
  assert.equal(requests.at(-1).body.stream,true);
  network=()=>sse([piece]);
  await assert.rejects(document().send('incomplete',{stream:true}),/未完成/);
  assert.equal(events.size,0);
  network=()=>sse([{type:'response.incomplete',response:{...cloud(),status:'incomplete'}}]);
  await assert.rejects(document().send('incomplete',{stream:true}),/incomplete/);
  network=()=>new Response('private-value',{status:429});
  await assert.rejects(document().send('limited',{compute:true}),error=>/429/.test(error.message)&&!/private-value/.test(error.message));
  const handle=document();let start;
  const started=new Promise(resolve=>{start=resolve;});
  network=({options})=>new Promise((_,reject)=>{
    start();options.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});
  });
  const waiting=handle.send('cancel',{stream:true});
  await started;handle.cancel();await assert.rejects(waiting,/已取消/);assert.equal(events.size,0);
  network=null;
}
async function imageReceipt(){
  const bytes=Buffer.from('89504e470d0a1a0a','hex');
  const file={base64:bytes.toString('base64'),size:bytes.length};
  let closed=false;
  ctx.createImageBitmap=async blob=>{
    assert.equal(blob.type,'image/png');assert.deepEqual(Buffer.from(await blob.arrayBuffer()),bytes);
    return {width:2,height:3,close(){closed=true;}};
  };
  const api=ctx.DKDSAgentProvider;
  const got=await api.inspectImage(file,'image/png');
  assert.equal(got.width,2);assert.equal(got.height,3);assert.equal(got.channels,4);
  assert.equal(got.base64,file.base64);assert.equal(got.sha256,require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
  assert(closed);await assert.rejects(api.inspectImage(file,'image/jpeg'),/文件头/);
  await assert.rejects(api.inspectImage({...file,size:1},'image/png'),/图片大小/);
  ctx.createImageBitmap=async()=>{throw Error('decode failure');};
  await assert.rejects(api.inspectImage(file,'image/png'),/无法解码/);
}
async function chatScope(){
  // Simulate a deferred tool call without any optional workflow plugin.
  const tool={id:'data.artifacts.upsert',mcpName:'fake_upsert'};
  let writes=0,context;
  ctx.DKDSKernel={list:()=>[tool],call:async(_id,_args,c)=>{writes++;context=c;return {ok:true};}};
  const next={id:'tool1',type:'function',function:{name:'fake_upsert',arguments:'{}'}};
  const one={ok:true,body:{choices:[{message:{tool_calls:[next]}}],usage:{prompt_tokens:2,completion_tokens:4}}};
  const two={ok:true,body:{choices:[{message:{content:'ok'}}],usage:{prompt_tokens:6,completion_tokens:3}}};
  ctx.electronAPI.agentHttpJson=async()=>{epoch++;return one;};
  await assert.rejects(agent.run('delayed'),e=>e.code==='WORKFLOW_PROJECT_CHANGED');
  assert.equal(writes,0);
  let count=0;
  ctx.electronAPI.agentHttpJson=async ({body})=>{
    assert(!Object.hasOwn(body,'temperature'),'Null sampling settings must not become temperature=0');
    return ++count===1?one:two;
  };
  const metered=await agent.run('two rounds');
  assert.equal(writes,1);assert.equal(context.provider,'openai');assert.equal(context.model,agent.loadSettings().model);
  assert(context.current());assert.deepEqual(plain(metered.usage),{input:8,output:7,total:15});
  count=0;delete two.body.usage;
  assert.equal((await agent.run('unknown usage')).usage,null);
  ctx.electronAPI.agentHttpJson=async ({body})=>{
    assert(body.max_completion_tokens>0);assert(!Object.hasOwn(body,'max_tokens'));return two;
  };
  assert.equal(await agent.test(),true);
  configure('anthropic');
  ctx.electronAPI.agentHttpJson=async()=>{epoch++;return {ok:true,body:{content:[{type:'tool_use',id:'t',name:'fake_upsert',input:{}}]}};};
  await assert.rejects(agent.run('late second adapter'),e=>e.code==='WORKFLOW_PROJECT_CHANGED');
  assert.equal(writes,2);
  configure('openai');
}
async function mobile(){
  // Actual Android web bridge and React Native router, mock only the final
  // Kotlin method. This is not an APK build or physical device test.
  const {stripTypeScriptTypes}=require('node:module');
  const src=stripTypeScriptTypes(source('mobile/src/host/useNativeRequestRouter.ts'),{mode:'transform'})
    .replace(/^import .*$/gm,'').replace('export function ','function ');
  const nativeCalls=[],listeners=new Map();
  const nativeHost={
    agentProviderRequest:async payload=>{nativeCalls.push(JSON.parse(payload));return {ok:true,status:200,bodyJson:JSON.stringify(cloud('bridge'))};},
    agentCancelPdf:async id=>{nativeCalls.push(id);return true;}
  };
  const hook=vm.runInNewContext(src+'\nuseNativeRequestRouter',{useCallback:f=>f,nativeHost});
  const window={addEventListener(name,fn){listeners.set(name,fn);},removeEventListener(name){listeners.delete(name);}};
  const route=hook(()=>false,(...args)=>window.__DKDS_NATIVE_RESOLVE__(...args),{});
  window.ReactNativeWebView={postMessage:data=>void route({nativeEvent:{data}})};
  const context=vm.createContext({window,DKDSStyleGate:{},DKDSPlatformPresentationContract:require('../sdk/platform-presentation-contract'),
    document:{addEventListener(){},documentElement:{classList:{add(){}},dataset:{dkdsHost:'mobile'}}},
    location:{search:'?reactNative=1'},URLSearchParams,crypto:webcrypto,TextEncoder,TextDecoder,atob,setTimeout,clearTimeout,structuredClone});
  vm.runInContext(source('src/web-bridge.js'),context);
  const api=window.electronAPI,payload={requestId:'pdf-'+webcrypto.randomUUID(),operation:'respond',body:{stream:true}};
  let delta='';
  const unsubscribe=api.onAgentEvent(e=>{delta+=e.delta;});
  listeners.get('dkds:native-event')({detail:{event:'agentEvent',payload:{delta:'progress'}}});
  assert.equal(delta,'progress');unsubscribe();assert.equal(listeners.has('dkds:native-event'),false);
  assert.equal((await api.agentProviderRequest(payload)).body.output[0].content[0].text,'bridge');
  assert.deepEqual(nativeCalls[0],payload);
  delete nativeHost.agentProviderRequest;
  await assert.rejects(api.agentProviderRequest(payload),/更新安卓客户端/);
  assert.equal(nativeCalls[1],payload.requestId);
}
(async()=>{
  install();
  try{
    await attachments();await largeFiles();await evidence();await tasks();await streaming();await chatScope();await imageReceipt();await mobile();
    assert.doesNotMatch(JSON.stringify([...store]),/fixture-key|selected-private|file-uploaded|print\(2\+2\)|question only/);
    console.log('Provider operations PASS: scoped images, >8 MiB exact PDF + Files, cancellation, compute evidence, structured table, SSE, remote task retrieval/continuation, file citations and RN routing (mock provider).');
  }finally{global.fetch=originalFetch;}
})().catch(err=>{console.error(err);process.exitCode=1;});
