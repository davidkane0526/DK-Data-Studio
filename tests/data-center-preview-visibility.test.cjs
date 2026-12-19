'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../src/plugins/data-center/chart-runtime.js'),'utf8');
function rig({placed=false}={}){
 let mod;vm.runInNewContext(code,{window:{DKDSPluginModules:{define:(_owner,_name,v)=>mod=v}}});
 const frames=[],renders=[],saved=[],observers=new Map();let current=1,reads=0,visible=false;
 let host={isConnected:true,getClientRects:()=>visible?[{}]:[],checkVisibility:()=>visible,replaceChildren(){}};
 const provide={id:'xy-line',render:async({artifact})=>renders.push(artifact.id)};
 const ctx={data:{model:{}},charts:{register(){},list:()=>[provide]},ui:{dom:{frame:fn=>frames.push(fn),observe:(h,fn)=>{observers.set(h,fn);return()=>observers.delete(h);}},scientificPlot:{resize(){},purge(){},get(){},saveImage:(...a)=>{saved.push(a);return true;}}},status:{set(){}}};
 const state={chart:{parameters:{},provider:'xy-line'}};
 const provider={value:'xy-line'},presentation=placed?{get chart(){return host;},provider}:null;
 const r=mod.create(ctx,{presentation,query:id=>placed?null:id==='#dcChart'?host:id==='#dcChartProvider'?provider:null,getState:()=>state,currentOutputArtifact:()=>{reads++;return {id:'record-'+current,kind:'data.table'};},renewChartHost(){host={...host};}});
 return {r,renders,saved,observers,get host(){return host;},set visible(x){visible=x;},set current(x){current=x;},get reads(){return reads;},
 async idle(){for(let i=0;frames.length&&i<20;i++){const jobs=frames.splice(0);for(const fn of jobs)fn();await new Promise(done=>setImmediate(done));}},hostless(){host={replaceChildren(){}};}};
}
test('hidden automatic updates build zero point maps; latest only on visible, including detached/float host',async()=>{
 const f=rig();for(let i=0;i<20;i++){f.current=i;f.r.schedule('auto');}
 await f.idle();assert.equal(f.renders.length,0);assert.equal(f.reads,0);assert.equal(f.r.hasPreview(),false);assert.equal(f.r.canPrepare(),true);
 f.visible=true;f.observers.get(f.host)();f.r.reveal();await f.idle();assert.deepEqual(f.renders,['record-19']);assert.equal(f.r.hasPreview(),true);
 f.current=20;f.r.schedule('auto');await f.idle();assert.deepEqual(f.renders,['record-19','record-20']);
 f.host.isConnected=false;f.r.schedule('auto');await f.idle();assert.equal(f.renders.length,2);f.host.isConnected=true;f.r.resize();await f.idle();assert.equal(f.renders.length,3);
 f.r.dispose();assert.equal(f.observers.size,0);
});
test('explicit export can materialize hidden current data; reset/dispose retire parked callbacks and hostless providers remain usable',async()=>{
 const f=rig();f.r.schedule();await f.idle();assert.ok(await f.r.readyForExport());assert.deepEqual(f.renders,['record-1']);
 f.current=2;f.r.schedule();await f.idle();assert.ok(!f.r.hasPreview());f.r.resetProject();f.r.reveal();await f.idle();assert.deepEqual(f.renders,['record-1']);assert.equal(f.r.canPrepare(),false);
 f.current=3;f.r.schedule();await f.idle();f.visible=true;f.r.reveal();await f.idle();assert.deepEqual(f.renders,['record-1','record-3']);
 f.visible=false;f.r.schedule();await f.idle();f.r.dispose();f.visible=true;f.r.reveal();await f.idle();assert.equal(f.renders.length,2);
 const g=rig();g.hostless();g.r.schedule();await g.idle();assert.deepEqual(g.renders,['record-1']);
});

test('reparented PlotView keeps the owning scoped host for automatic and explicit PNG output',async()=>{
 const f=rig({placed:true});f.r.schedule();await f.idle();assert.equal(f.reads,0);
 assert.ok(await f.r.exportPng());assert.deepEqual(f.renders,['record-1']);
 assert.equal(f.saved[0][0],f.host);assert.deepEqual(f.saved[0].slice(1),['data_center_chart','png']);
 f.current=2;f.r.schedule();await f.idle();f.visible=true;f.observers.get(f.host)();await f.idle();
 assert.deepEqual(f.renders,['record-1','record-2']);assert.equal(f.r.exportPng(),true);
 f.r.resetProject();assert.equal(f.r.exportPng(),false,'an older project must not export');
});
