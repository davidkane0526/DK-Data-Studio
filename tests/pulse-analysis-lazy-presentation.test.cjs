'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('src/plugins/pulse-analysis/feature-runtime.js','utf8');
let feature;
vm.runInNewContext(source,{window:{DKDSPluginModules:{define(_id,key,module){if(key==='feature-runtime')feature=module;}}}});
async function setup(runtime={},files=[]){
  let mounts=0,disposed=0,renders=0,opens=0,restores=0,providers=0,activity,pageSpec,slice,top,blocked=false,binds=0;
  const state={files:[...files]},events=new Map(),page={id:'pulseAnalysisPage'},els=new Map();
  const ctx={runtime,ui:{dom:{
    query(selector){if(!els.has(selector))els.set(selector,{});return els.get(selector);},
    on(el,ev,fn){binds++;assert.equal(typeof fn,'function');},microtask(fn){fn();}
  },activities:{add(row){activity=row;}},pages:{add(row){pageSpec=row;return page;}},topWorkspace:{register(row){top=row;}},menus:{add(){}},scientificPlot:{}},
    workspace:{openPage(id){assert.equal(id,page.id);opens++;events.get('analysis:opened')?.({id});}},
    events:{on(name,handler){events.set(name,handler);}},
    project:{registerSlice(name,row){assert.equal(name,'workspace');slice=row;}},
    analysis:{providers:{register(id,row){assert.equal(id,'pulse-read');assert.equal(typeof row.analyze,'function');providers++;}}}
  };
  const P={hotUpdateAllowed:()=>!blocked,getState:()=>state,render:()=>renders++,serialize:()=>state,restore(saved){restores++;state.files=saved?.files||[];},reset(){state.files=[];},refreshSources:()=>state.files,analyzeProvider(){}};
  const view=await feature.mount(ctx,P,{pageHtml:()=>'',attach(_ctx,element){assert.equal(element,page);mounts++;return {dispose(){disposed++;}};}});
  const status=()=>({mounts,disposed,renders,opens,restores,providers,binds});
  return {status,view,state,activity,top,pageSpec,slice,events,block(){blocked=true;}};
}
test('empty inactive main registers real TOP and scientific slice without constructing hidden Units',async()=>{
  const f=await setup();
  assert.equal(f.activity.id,'pulse');assert.equal(f.top.activity,'pulse');assert.equal(f.pageSpec.pageId,'pulseAnalysisPage');
  assert.equal(f.status().providers,1);assert.equal(f.status().mounts,0);assert.equal(f.status().binds,0);
  assert.equal(f.slice.serialize().files.length,0);
  f.activity.onActivate();
  assert.equal(f.status().mounts,1);assert.equal(f.status().opens,1);assert.ok(f.status().binds>0);
  const bindings=f.status().binds;
  f.activity.onActivate();f.pageSpec.onOpen();f.view.ensurePresentation();
  assert.equal(f.status().mounts,1);assert.equal(f.status().binds,bindings);
  f.view.deactivate();assert.equal(f.status().disposed,1);
});
test('blank slice restore is eager in domain but not irrelevant presentation; real data resumes normal view',async()=>{
  const f=await setup();
  f.slice.restore(null);assert.equal(f.status().restores,1);assert.equal(f.status().mounts,0);
  const result={points:[{readCurrent:123}]};
  f.slice.restore({files:[{id:'one',result}]});
  assert.equal(f.status().restores,2);assert.equal(f.status().mounts,1);assert.equal(f.slice.serialize().files[0].result.points[0].readCurrent,123);
  f.events.get('data:artifacts-changed')();assert.equal(f.status().mounts,1);
});
test('new actual source, directly opened page, and explicit graphics access each mount at most once',async()=>{
  const source=await setup();source.state.files=[{id:'a'}];source.events.get('data:artifacts-changed')();assert.equal(source.status().mounts,1);
  const direct=await setup();direct.events.get('analysis:opened')({id:'pulseAnalysisPage'});assert.equal(direct.status().mounts,1);
  const graphics=await setup();graphics.view.ensurePresentation();assert.equal(graphics.status().mounts,1);
  const inactive=await setup();inactive.block();inactive.activity.onActivate();assert.equal(inactive.status().mounts,0);
});
test('auxiliary, hot staged, web and existing sources always preserve eager presentation',async()=>{
  for(const [runtime,files] of [[{isAuxiliaryWindow:true},[]],[{hotUpdateStaged:true},[]],[{isWebClient:true},[]],[{},[{id:'existing'}]]]){
    const f=await setup(runtime,files);assert.equal(f.status().mounts,1);assert.ok(f.status().binds>0);
  }
});
