'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const base='../src/plugins/connectivity-center/';
const owner={pluginId:'org.dkds.target',ownerId:'main',projectId:'p',tabId:'t',activityId:'a',sessionId:'s',documentGeneration:'g',version:'2'};
const provider={pluginId:'builtin.connectivity-center',version:'1.2.12'},request={...owner,...provider};
const counts={tcpSessions:0,tcpOperations:0,smbOperations:0,mcpServers:0,mcpClients:0,mcpRequests:0,aiRequests:0,other:0};
const witness={schema:1,owner,provider,leaseId:'native-idle',resourceEpoch:'epoch-1',counts};
const clone=x=>JSON.parse(JSON.stringify(x));
function node(className=''){const classes=new Set(className.split(' '));return {value:'',checked:false,disabled:false,dataset:{},selectedOptions:[],options:[],innerHTML:'',textContent:'',classList:{add(...args){args.forEach(v=>classes.add(v));},remove(...args){args.forEach(v=>classes.delete(v));},contains:v=>classes.has(v),toggle(v,on){if(on===undefined)on=!classes.has(v);if(on)classes.add(v);else classes.delete(v);return on;}},closest:()=>null,getClientRects:()=>[],replaceChildren(){},setAttribute(){},removeAttribute(){},focus(){},remove(){}};}
async function fixture({staged=false,autoMcp=false,journal=null}={}){
 const modules=new Map(),nodes=new Map(),registered=new Map(),commands=new Map(),events=new Map(),services=new Map(),handlers=new Map();let activate,manifest,receipt=null,interval,openResolve,openPending=false,session=false,mcpRunning=false,statusCalls=0,startCalls=0,stopCalls=0,closeCalls=0,nativeIdle=true;
 const window={crypto:require('node:crypto').webcrypto,DKDSPluginModules:{define(_owner,name,value){modules.set(name,value);}}},scope={window,DKDSPlugins:{define(m,f){manifest=m;activate=f;}},localStorage:{getItem:()=>null,setItem(){}},console,structuredClone};vm.createContext(scope);
 for(const file of ['hot-admission.js','interactive-tcp.js','interactive-tcp-panel.js','agent-message.js','agent-documents.js','agent-settings.js','smb-panel.js','plugin.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,base,file),'utf8'),scope,{filename:file});
 const query=key=>{if(!nodes.has(key))nodes.set(key,node());return nodes.get(key);};
 const dom={query,create:(_tag,opts={})=>node(opts.className),append(){},on(target,event,callback){handlers.set(target,(event==='click'||event==='dkds:project-changed')?callback:handlers.get(target));return()=>{};},frame:fn=>{fn();return 1;},microtask:fn=>{fn();return 1;},timeout:fn=>{fn();return 1;},interval:fn=>{interval=fn;return()=>{};}};
 const tcp={open:()=>{openPending=true;return new Promise(r=>{openResolve=()=>{openPending=false;session=true;r({sessionId:'fixture-session'});};});},close:async()=>{closeCalls++;session=false;return true;},exchange:async()=>({})};
 const connectivity={tcp,smb:{nativePicker:true},agent:{presets:()=>[{id:'openai',label:'OpenAI'}],loadSettings:()=>({}),hasSecret:async()=>false,captureProjectScope:journal?.capture||(()=>()=>true),chat:journal?.chat},mcp:{nativeCredentials:false,loadSettings:()=>autoMcp?{enabled:true,token:'fixture'}:{},status:async()=>{statusCalls++;return {running:mcpRunning};},start:async()=>{startCalls++;mcpRunning=true;},stop:async()=>{stopCalls++;mcpRunning=false;}}};
 const runtime={isAuxiliaryWindow:false,get hotUpdateStaged(){return staged;},get hotUpdateConnectivityReceipt(){return receipt;}};
 const ctx={runtime,modules:{require:id=>modules.get(id)},ui:{dom,layout:{move:()=>({clamp(){}})},statusBar:{add:()=>({update(){}})},menus:{add(){}}},services:{require:()=>connectivity,register:(id,value)=>services.set(id,value)},capabilities:{register:(id,value)=>registered.set(id,value.methods),invoke:async(id,method,...args)=>journal?.invoke(id,method,...args)??null},commands:{register:(id,fn)=>commands.set(id,fn)},events:{on:(id,fn)=>events.set(id,fn),emit(){}},io:{clipboard:{writeText:async()=>true}},status:{set(){}}};
 const plugin=await activate(ctx);await new Promise(setImmediate);await new Promise(setImmediate);
 const native={readIdle:()=>{const w=clone(witness);if(!nativeIdle||session||openPending||mcpRunning)w.counts.tcpSessions=1;return w;},verifyIdle:w=>nativeIdle&&!session&&!openPending&&!mcpRunning&&Object.values(w.counts).every(v=>v===0),canRelease:()=>true,canRetire:()=>false};
 return {plugin,manifest,query,commands,registered,services,handlers,events,native,projectChanged:()=>handlers.get(window)(),setStaged:v=>staged=v,grant:()=>receipt=native,revoke:()=>receipt=null,setNativeIdle:v=>nativeIdle=v,resolveOpen:()=>openResolve(),setMcp:v=>mcpRunning=v,refresh:async()=>{await interval();await new Promise(setImmediate);},counts:()=>({statusCalls,startCalls,stopCalls,closeCalls})};
}
test('actual connectivity foundation refuses active transport, MCP, visible SMB/chat and missing native receipt; idle lease blocks new work without closing resources',async()=>{
 const f=await fixture(),p=f.plugin,tcp=f.registered.get('network.tcp.interactive');assert.equal(f.manifest.id,provider.pluginId);
 assert.equal(p.prepareMainHotUpdate(request).ready,false);f.grant();const lease=p.prepareMainHotUpdate(request);assert.equal(lease.ready,true);assert.equal(lease.verify(),true);assert.equal(lease.connectivityWitness.leaseId,witness.leaseId);
 await assert.rejects(tcp.open({settings:{host:'fixture',port:1234},owner:owner.pluginId}),/paused|staged/);assert.throws(()=>f.services.get('communication.tcp').open({}),/paused/);assert.equal(f.counts().closeCalls,0);
 f.setNativeIdle(false);assert.equal(lease.verify(),false);assert.equal(lease.release(),true);f.setNativeIdle(true);
 const opening=tcp.open({settings:{host:'fixture',port:1234,networkMode:'auto',interfaceName:''},owner:owner.pluginId});await new Promise(setImmediate);assert.equal(p.prepareMainHotUpdate(request).ready,false);f.resolveOpen();await opening;assert.equal(p.prepareMainHotUpdate(request).ready,false);assert.equal(f.counts().closeCalls,0);
 await tcp.close({sessionId:'fixture-session',owner:owner.pluginId});assert.equal(f.counts().closeCalls,1);
 f.setMcp(true);await f.refresh();assert.equal(p.prepareMainHotUpdate(request).ready,false);assert.equal(f.counts().stopCalls,0);f.setMcp(false);await f.refresh();
 f.commands.get('connectivity.smb.open')();assert.equal(p.prepareMainHotUpdate(request).ready,false);f.handlers.get(f.query('#dksmbClose'))();
 f.commands.get('connectivity.ai.chat')();assert.equal(p.prepareMainHotUpdate(request).ready,false);f.handlers.get(f.query('#dkaiChatClose'))();await new Promise(setImmediate);await new Promise(setImmediate);
 const final=p.prepareMainHotUpdate(request);assert.equal(final.ready,true);assert.equal(final.release(),true);
});
test('actual staged connectivity foundation suppresses automatic status/MCP startup and device access until native publication',async()=>{
 const f=await fixture({staged:true,autoMcp:true});assert.deepEqual(f.counts(),{statusCalls:0,startCalls:0,stopCalls:0,closeCalls:0});
 await assert.rejects(f.registered.get('network.tcp.interactive').open({settings:{},owner:'fixture'}),/paused|staged/);assert.equal(f.plugin.prepareMainHotUpdate(request).ready,false);f.setStaged(false);await f.refresh();assert.equal(f.counts().statusCalls,1);assert.equal(f.counts().startCalls,0,'no automatic restart after local publication');
});

test('actual Core main lease requires native foundation idle witness, repeats exact resource proof, and never checkpoints it',()=>{
 const {state}=require('../src/core/plugins/kernel/modules/context'),{runtimeFacts}=require('../src/core/plugins/kernel/modules/host-facade');
 const {verifyConnectivityIdle}=require('../src/core/plugins/kernel/modules/hot-update-connection'),{create}=require('../src/core/plugins/kernel/modules/main-hot-update-owner');
 const {create:createAdmission}=require('../src/plugins/connectivity-center/hot-admission.js');
 let currentOwner=owner,wire=clone(witness),nativeVerified=true,localIdle=true,canRelease=true,seq=0;const prior=state.host;
 const native={readIdle:()=>wire,verifyIdle:()=>nativeVerified,canRelease:()=>canRelease,canRetire:()=>false};
 const host={readMainHotUpdateOwner:()=>currentOwner,readMainHotUpdateConnectivityReceipt:scope=>scope.owner.pluginId===owner.pluginId?native:null};state.host=host;
 try{
  const runtime=runtimeFacts(provider.pluginId,provider.version);assert.equal(runtimeFacts(owner.pluginId,owner.version).hotUpdateConnectivityReceipt,null);assert.equal(runtimeFacts(provider.pluginId,'wrong').hotUpdateConnectivityReceipt,null);assert.ok(runtime.hotUpdateConnectivityReceipt);
  const gate=createAdmission({native:()=>runtime.hotUpdateConnectivityReceipt,localIdle:()=>localIdle});
  const target={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,prepareHotUpdate:o=>({ready:true,owner:o,release:()=>true})};
  const connectivity={prepareMainHotUpdate:o=>gate.prepare(o)};
  const rows=[{definition:{},id:owner.pluginId,version:owner.version,activityId:owner.activityId,instance:target},{definition:{},id:provider.pluginId,version:provider.version,instance:connectivity}];
  const make=()=>create({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>()=>true,freeze:()=>()=>{},capture:()=>({snapshot:{tabs:[{data:[1,2]}]},verify:()=>true}),nonce:()=>String(++seq),verifyConnectivity:(o,p,w)=>verifyConnectivityIdle(host,o,p,w)});
  let ctl=make(),p=ctl.prepare(owner);assert.equal(p.ready,true);assert.equal(p.connectivityWitness,undefined);
  const cp=ctl.checkpoint({owner,leaseId:p.leaseId});assert.equal(JSON.stringify(cp).includes('native-idle'),false);assert.deepEqual(cp.snapshot,{tabs:[{data:[1,2]}]});const verify={owner,leaseId:p.leaseId,receipt:cp.receipt};
  assert.equal(ctl.verifyCheckpoint(verify),true);wire={...wire,resourceEpoch:'changed'};assert.equal(ctl.verifyCheckpoint(verify),false);assert.equal(ctl.release({owner,leaseId:p.leaseId}).state,'released');
  wire=clone(witness);wire.counts.tcpSessions=1;assert.equal(runtime.hotUpdateConnectivityReceipt,null);assert.equal(make().prepare(owner).ready,false);wire=clone(witness);
  localIdle=false;assert.equal(make().prepare(owner).ready,false);localIdle=true;nativeVerified=false;assert.equal(make().prepare(owner).ready,false);nativeVerified=true;
  rows[1].instance={prepareMainHotUpdate:o=>({ready:true,owner:o,release:()=>true,verify:()=>true})};assert.equal(make().prepare(owner).ready,false,'foundation no-op must not bypass native proof');
  currentOwner=null;assert.equal(runtime.hotUpdateConnectivityReceipt,null);
 }finally{state.host=prior;}
});

function journalFixture({modern=true,mode='success',afterAppend=false,lostAppend=false,lostSettle=false}={}){
 let project=0,resolveChat,started=0,settles=0;const entries=[],active=new Map(),calls=[];
 const token=()=> 'project-token-'+project;
 const api={capture:()=>{const current=project;return ()=>current===project;},
   async invoke(id,method,arg){
    if(id!=='studio.workflow')return null;
    calls.push({method,arg});
    if(method==='conversation')return {token:token(),turns:entries.filter(e=>e.token===token()).map(e=>e.row),context:{},...(modern?{journalTurnLifecycle:1}:{})};
    if(method==='appendTurn'){
     entries.push(arg);
     if(arg.row.role==='user'){if(modern)active.set(arg.turnId,arg.token);if(afterAppend)project++;if(lostAppend)throw Error('lost append acknowledgement');}
     else if(modern)active.delete(arg.turnId);
     return true;
    }
    if(method==='settleTurn'){if(active.get(arg.turnId)===arg.token)active.delete(arg.turnId);if(lostSettle&&++settles===1)throw Error('lost settle acknowledgement');return true;}
    return null;
   },
   chat:async()=>{started++;if(mode==='error')throw Error('actual request failure');if(mode==='wait')return new Promise(resolve=>resolveChat=resolve);return {text:'real answer'};},
   next:()=>project++,get started(){return started;},resolve:()=>resolveChat({text:'real answer'}),calls,entries,active};
 return api;
}
test('actual AI provider history-only restore remains passive; posted journal turn uses exact lifecycle and blocks until completion',async()=>{
 const j=journalFixture({mode:'wait'}),f=await fixture({journal:j});f.grant();
 f.projectChanged();await new Promise(setImmediate);await new Promise(setImmediate);
 assert.ok(j.calls.some(x=>x.method==='conversation'));assert.equal(j.active.size,0);assert.equal(j.entries.length,0);
 const idle=f.plugin.prepareMainHotUpdate(request);assert.equal(idle.ready,true);assert.equal(idle.release(),true);
 f.query('#dkaiInput').value='message';const posting=f.handlers.get(f.query('#dkaiSend'))();await new Promise(setImmediate);
 assert.equal(j.started,1);assert.equal(j.active.size,1);assert.equal(f.plugin.prepareMainHotUpdate(request).ready,false);
 const first=j.entries[0];assert.ok(first.turnId);assert.equal(first.row.role,'user');assert.equal(first.token,'project-token-0');
 j.resolve();await posting;
 const answer=j.entries[1];assert.equal(answer.row.role,'assistant');assert.equal(answer.turnId,first.turnId);assert.equal(answer.token,first.token);
 assert.deepEqual(j.calls.filter(x=>x.method==='settleTurn').map(x=>clone(x.arg)),[{token:first.token,turnId:first.turnId}]);
 assert.equal(j.active.size,0);assert.equal(j.entries.length,2);
});
test('actual AI provider settles old exact turn when post-append scope changes or running request is canceled by tab change; no fabricated reply',async()=>{
 for(const postAppend of [true,false]){
  const j=journalFixture({mode:'wait',afterAppend:postAppend}),f=await fixture({journal:j});
  f.query('#dkaiInput').value='message';const posting=f.handlers.get(f.query('#dkaiSend'))();await new Promise(setImmediate);
  if(!postAppend){assert.equal(j.started,1);assert.equal(j.active.size,1);j.next();f.projectChanged();j.resolve();}
  await posting;assert.equal(j.started,postAppend?0:1);
  assert.equal(j.entries.length,1);const first=j.entries[0];assert.equal(first.row.role,'user');
  assert.deepEqual(j.calls.filter(x=>x.method==='settleTurn').map(x=>clone(x.arg)),[{token:first.token,turnId:first.turnId}]);assert.equal(j.active.size,0);
 }
});
test('actual AI provider settles real failed request and preserves legacy append-only capability',async()=>{
 for(const modern of [true,false]){
  const j=journalFixture({modern,mode:'error'}),f=await fixture({journal:j});
  f.query('#dkaiInput').value='message';await f.handlers.get(f.query('#dkaiSend'))();
  assert.equal(j.started,1);assert.equal(j.entries.length,2);assert.equal(j.entries[1].row.error,true);
  if(modern){assert.ok(j.entries[0].turnId);assert.equal(j.entries[1].turnId,j.entries[0].turnId);assert.equal(j.calls.filter(x=>x.method==='settleTurn').length,1);assert.equal(j.active.size,0);}
  else {assert.ok(j.entries.every(x=>!Object.hasOwn(x,'turnId')));assert.equal(j.calls.some(x=>x.method==='settleTurn'),false);}
 }
});

test('actual AI provider settles an ambiguous append reply by exact grant; retries only same id on lost settle acknowledgement',async()=>{
 const j=journalFixture({lostAppend:true,lostSettle:true}),f=await fixture({journal:j});
 f.query('#dkaiInput').value='message';await f.handlers.get(f.query('#dkaiSend'))();
 assert.equal(j.started,0);assert.equal(j.entries.length,1);assert.equal(j.active.size,0);
 const first=j.entries[0],grant={token:first.token,turnId:first.turnId};
 assert.deepEqual(j.calls.filter(x=>x.method==='settleTurn').map(x=>clone(x.arg)),[grant,grant]);
});
