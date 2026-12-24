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
