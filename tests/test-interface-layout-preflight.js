'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const src=file=>fs.readFileSync(path.join(__dirname,'../src',file),'utf8');
const writes=[];
const win={innerWidth:1280,innerHeight:800,devicePixelRatio:1.25,
  __DKDS_HOST_KIND__:'desktop',addEventListener(){},
  matchMedia:()=>({matches:false}),
  visualViewport:{scale:1,offsetLeft:0,offsetTop:0,width:1280,height:800}};
global.window=win;
const guard=()=>{throw new Error('unexpected persistence');};
global.localStorage={getItem:guard,setItem:guard,removeItem:guard};
const ctx={window:win,document:{documentElement:{classList:{add(){},remove(){}}}},
  navigator:{userAgent:'fixture',maxTouchPoints:0},
  DKDSStyleGate:{setToken:(...args)=>writes.push(args)}};
vm.runInNewContext(src('core/host/platform.js'),ctx);
const initial=JSON.stringify(win.DKDSPlatform.profile);
assert.equal(win.DKDSPlatform.profile.size,'large');
assert.equal(writes.length,3);
const api=require('../src/core/ui/modules/host/interface-layout');
const profile=(uiScale=1,density='default')=>({schema:1,uiScale,density});
const probe=(uiScale,density)=>api.preflight(profile(uiScale,density));
assert.deepEqual(api.preflight().draft,profile());
assert.deepEqual(api.preflight().limits.presets,[0.8,0.9,1,1.1,1.25,1.5]);
assert.equal(api.preflight().unitExamples,null);
assert.deepEqual(probe(1).estimate,{width:1280,height:800,size:'large',orientation:'landscape'});
assert.equal(probe(1.1).estimate.size,'medium');
assert.equal(probe(1.25).estimate.width,1024);
assert.equal(probe(1.25).estimate.height,640);
assert.equal(probe(0.8).estimate.width,1600);
assert.equal(probe(1.07).estimate.width,1196);
assert.equal(probe(1,'compact').unitExamples.table.cellPadBlockPx,4);
assert.equal(probe(1,'compact').unitExamples.plotGroup.gapPx,10);
assert.equal(probe(1,'spacious').unitExamples.plotGroup.gapPx,14);
assert.equal(probe(1,'spacious').unitExamples.table,null);
assert.throws(()=>{probe(1,'compact').unitExamples.table.density='other';},TypeError);
for(const width of [719,720,1179,1180]){
  const {size,orientation}=win.DKDSPlatform.classifyViewport(width,720);
  assert.equal(size,width<720?'compact':width<1180?'medium':'large');
  assert.equal(orientation,width<720?'portrait':'landscape');
}
for(const host of ['desktop','mobile','web','future']){
  win.__DKDS_HOST_KIND__=host;
  for(const ratio of [1,1.25,1.5,2,3]){
    win.devicePixelRatio=ratio;
    for(const uiScale of api.preflight().limits.presets)for(const density of api.preflight().limits.densities){
      const row=probe(uiScale,density);
      assert.equal(row.mode,'preflight-only');
      assert.deepEqual(row.controls,{uiScale:false,density:false,apply:false});
      assert.ok(row.scaleBlockers.length&&row.densityBlockers.length);
      assert.deepEqual(row.applicationDefaults,profile());
      if(host==='future'){assert.equal(row.estimate,null);assert.equal(row.current.host,'unknown');}
      else assert.equal(row.estimate.width,Math.floor(1280*100/Math.round(uiScale*100)));
    }
  }
}
win.__DKDS_HOST_KIND__='web';
const draft=api.begin();
assert.equal(draft.preview(profile(1.25,'compact')).estimate.width,1024);
const mutable=profile(1.2);
draft.preview(mutable);mutable.uiScale=1;
for(const bad of [null,2,[],{},Object.create(profile()),{...profile(),schema:2},
  {...profile(),project:{data:[]}}, {...profile(),host:'desktop'}, {...profile(),apply:true},
  {...profile(),exportScale:3}, {...profile(),fontScale:1.25},
  Object.defineProperty(profile(),'density',{get:guard}),
  Object.defineProperty(profile(),'hidden',{value:'hidden'}),
  profile('1.1'),profile(true),profile(0.79),profile(1.51),profile(0.905),
  profile(NaN),profile(Infinity),profile(1,'regular'),profile(1,'__proto__')]){
  assert.throws(()=>draft.preview(bad),/INTERFACE_/);
}
assert.equal(draft.preview().draft.uiScale,1.2);
assert.deepEqual(draft.reset().draft,profile());
draft.preview(profile(1.5));
assert.deepEqual(draft.cancel().draft,profile());
assert.throws(()=>draft.preview(),/CLOSED/);
assert.equal(draft.apply,undefined);
assert.equal(api.apply,undefined);
const frame={kind:'full-viewport',cssWidth:1280,cssHeight:800,pixelWidth:1600,pixelHeight:1000};
assert.deepEqual(api.captureHealth(frame),{comparable:true,pixelsPerCssX:1.25,pixelsPerCssY:1.25});
assert.equal(api.captureHealth({...frame,pixelWidth:1599}).comparable,true);
for(const patch of [{kind:'crop'},{cssWidth:1279},{pixelWidth:0},{pixelWidth:1.5},{pixelHeight:NaN},{pixelHeight:1200}]){
  assert.equal(api.captureHealth({...frame,...patch}).comparable,false);
}
for(const change of [{scale:1.2},{offsetLeft:10},{offsetTop:11},{height:500},{width:1179}]){
  const before=win.visualViewport;win.visualViewport={...before,...change};
  assert.equal(api.captureHealth(frame).comparable,false);
  assert.equal(probe(1.1).estimate,null);win.visualViewport=before;
}
win.innerWidth=720;win.visualViewport.width=720;
assert.equal(api.captureHealth(frame).reason,'viewport-mismatch');
assert.equal(probe(1.5).estimate.size,'compact');
assert.equal(probe(1.5).estimate.orientation,'portrait');
win.innerWidth=0;assert.equal(probe(1).estimate,null);
assert.equal(JSON.stringify(win.DKDSPlatform.profile),initial);
assert.equal(writes.length,3);
assert.equal(api.begin().preview().draft.uiScale,1);
console.log('Interface layout PASS: 360 host/DPR/density/scale combinations; viewport, capture health, draft validation, reset/cancel, no live writes.');
