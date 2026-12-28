'use strict';const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');
test('closed capability witness yields only exact official local status and actual manifest version',()=>{
 const ctx=vm.createContext({window:{},structuredClone,console});vm.runInContext(read('src/core/host/capability-runtime.js'),ctx);const W=ctx.window,b=W.DKDSCapabilities,id='dkts.paired-status',owner='com.dkts.keithley-4200',f=W.__DKDSPairedStatusWitness;assert.equal(f(),null);
 const register=(o=owner,s={})=>b.register(o,id,{version:'0.8.259',remote:false,methods:{snapshot:()=>({connected:true})},...s});register();assert.equal(JSON.stringify(f()),'{"version":"0.8.259","connected":true}');register('wrong');assert.equal(f(),null);register(owner,{remote:true});assert.equal(f(),null);register(owner,{methods:{snapshot:()=>({connected:true,serial:'secret'})}});assert.equal(f(),null);register(owner,{methods:{snapshot:()=>({connected:true}),mutate:()=>{throw Error('never')}}});assert.equal(f(),null);register(owner,{version:'abc'});assert.equal(f(),null);register(owner,{methods:{snapshot:()=>({connected:false})}});assert.equal(JSON.stringify(f()),'{"version":"0.8.259","connected":false}');b.unregister(id);assert.equal(f(),null);assert.equal(Object.getOwnPropertyDescriptor(W,'__DKDSPairedStatusWitness').writable,false);
});
test('ordinary Electron settings neither bind native peer controls nor call peer RPC',async()=>{
 let mod;const ctx=vm.createContext({window:{DKDSPluginModules:{define:(_a,_b,m)=>{mod=m}}},console});
 vm.runInContext(read('src/plugins/connectivity-center/agent-settings.js'),ctx);
 assert(!/dkaiPeer|设备配对连接/.test(mod.privateMcpMarkup));assert.match(mod.privateMcpMarkup,/dkaiMcpPrivateUrl/);assert.match(mod.peerMarkup,/dkaiPeerState/);assert.equal(mod.mountPeer,undefined);
 const elements=new Map(),ids=[],calls=[],$=id=>{ids.push(id);assert(!id.startsWith('#dkaiPeer'));if(!elements.has(id))elements.set(id,{value:'',classList:{remove(){},toggle(){}},disabled:false});return elements.get(id)};
 const base={presetId:'openai',model:'fixture',endpoint:'https://example.invalid',accessMode:'full'};
 const connectivity={agent:{loadSettings:()=>base,getSecret:async()=>'',saveSettings:x=>(calls.push('save'),x),setSecret:async()=>{calls.push('secret');}},mcp:{privateServe:true,loadSettings:()=>({token:'fixture-token'}),pairedPeer:async()=>{throw Error('pairing RPC must never run')}}};
 const controller=mod.mount({$,dom:{on(){}},setText(){},setBusy:async(_id,fn)=>fn(),connectivity,presetById:()=>({id:'openai',provider:'openai'}),fillPreset(){},targetChanged(){},refreshMcp:async()=>{calls.push('mcp');},refreshAiStatus:async()=>{calls.push('ai');},resetHealth(){},copyText:async()=>{}});
 await controller.load();assert.equal($('#dkaiModel').value,'fixture');assert.equal($('#dkaiMcpToken').value,'fixture-token');assert.deepEqual(calls,['mcp']);
 await controller.save();assert.deepEqual(calls,['mcp','save','secret','ai']);assert(!ids.some(id=>id.startsWith('#dkaiPeer')));
});

test('paired current-test resource witness is distinct local-only exact projection, never a generic API',()=>{
 const ctx=vm.createContext({window:{},structuredClone,console});
 vm.runInContext(read('src/core/host/capability-runtime.js'),ctx);
 const W=ctx.window,b=W.DKDSCapabilities,owner='com.dkts.keithley-4200',id='dkts.paired-test-context',w=W.__DKDSPairedContextWitness;
 const current={schema:1,connection:'connected',selectedTestKind:'pmu-smu-timeline',
   activeRun:{state:'running',kind:'test',rows:42,points:100},shutdownUnknown:false};
 const set=(v=current,other={})=>b.register(owner,id,{version:'0.8.287',remote:false,methods:{snapshot:()=>v},...other});
 assert.equal(w(),null);
 // Existing connection status alone cannot satisfy the new witness.
 b.register(owner,'dkts.paired-status',{version:'0.8.287',remote:false,methods:{snapshot:()=>({connected:true})}});
 assert.equal(w(),null);
 set();assert.deepEqual(JSON.parse(JSON.stringify(w())),{...current,version:'0.8.287'});
 set({...current,activeRun:null,selectedTestKind:null,connection:'disconnected',shutdownUnknown:true});
 assert.deepEqual(JSON.parse(JSON.stringify(w())),{schema:1,version:'0.8.287',connection:'disconnected',selectedTestKind:null,activeRun:null,shutdownUnknown:true});
 for(const v of [
   {...current,serial:'secret'}, {...current,rawRows:[1]}, {...current,projectId:'secret'}, {...current,authorization:true},
   {...current,connection:'arbitrary'}, {...current,selectedTestKind:'user test name'}, {...current,shutdownUnknown:'false'},
   {...current,activeRun:{...current.activeRun,runId:'private'}}, {...current,activeRun:{...current.activeRun,error:'private'}},
   {...current,activeRun:{...current.activeRun,rows:-1}}, {...current,activeRun:{...current.activeRun,rows:9007199254740992}},
   {...current,activeRun:{...current.activeRun,points:'100'}}, {...current,activeRun:{...current.activeRun,kind:'other'}},
   {...current,activeRun:{...current.activeRun,state:'idle'}}, {...current,activeRun:undefined}
 ]){set(v);assert.equal(w(),null);}
 set({...current,activeRun:{...current.activeRun,points:null}});
 assert.equal(w().activeRun.points,null);
 set(current,{remote:true});assert.equal(w(),null);
 set(current,{version:'99999.0.0'});assert.equal(w(),null);
 set(current,{methods:{snapshot:()=>current,mutate:()=>{throw Error('Never invoke');}}});assert.equal(w(),null);
 b.register('wrong',id,{version:'0.8.287',remote:false,methods:{snapshot:()=>current}});
 assert.equal(w(),null);set();b.unregister(id);assert.equal(w(),null);
 const d=Object.getOwnPropertyDescriptor(W,'__DKDSPairedContextWitness');assert.equal(d.writable,false);assert.equal(d.configurable,false);
});
