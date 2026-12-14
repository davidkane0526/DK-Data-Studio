'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const vm=require('node:vm');

// Exercise the real shared facade and Host I/O. Only the renderer and the
// outermost save provider are fixtures; no canvas, native dialog or file I/O.
const plot={nodeType:1,id:'example'};
const calls=[],saves=[];
const bridge={
  saveBase64(payload){saves.push({...payload});return payload.defaultName;},
  saveText(payload){saves.push({...payload});return payload.content;}
};
const renderer={toImage(el,options){
  assert.equal(el,plot);
  calls.push({...options});
  return options.format==='svg'?'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E':'data:image/png;base64,QUJD';
}};
const ctx={console,document:{getElementById:id=>id===plot.id?plot:null,querySelector:()=>null},
  electronAPI:bridge,DKDSD3Renderer:renderer,DKDSStyleGate:{},DKDSTheme:{subscribeRevision(){}}};
ctx.window=ctx;vm.createContext(ctx);
for(const module of ['host/io-runtime','scientific/chart-export-runtime','scientific/chart-runtime']){
  const file=path.join(__dirname,'../src/core',module+'.js');
  vm.runInContext(fs.readFileSync(file,'utf8'),ctx,{filename:file});
}
const facade=ctx.DKDSCharts,scope=facade.createScope('test.export');
const send=options=>scope.saveImage('example','result','png',options);
const legacy={format:'png',width:undefined,height:undefined,scale:2};
const trap=()=>{throw new Error('an accessor was invoked');};

(async()=>{
  const explicit=Object.freeze({width:300,height:180});
  assert.equal(await send({pngSize:explicit}),'result.png');
  assert.deepEqual(calls.at(-1),{...legacy,...explicit});
  assert.equal(saves.at(-1).base64,'QUJD');
  assert.equal(saves.at(-1).source,'core.scientific-chart.image.png');
  assert.equal(saves.at(-1).mimeType,'image/png');
  assert.deepEqual(Object.keys(saves.at(-1)).sort(),['base64','defaultName','filters','mimeType','source']);
  for(const size of [{width:1,height:1,scale:1},{width:2048,height:512,scale:4},{width:4096,height:4096,scale:1},{width:320,height:100,scale:3}]){
    await facade.saveImage(plot,'valid','PNG',{pngSize:size,uiScale:1.25,devicePixelRatio:2,source:'other'});
    assert.deepEqual(calls.at(-1),{format:'png',...size});
    assert.equal(saves.at(-1).source,'core.scientific-chart.image.png');
  }
  for(const other of [null,undefined,{},Object.create({pngSize:explicit}),{width:90,height:50,scale:4},{get uiScale(){return trap();}}]){
    await send(other);assert.deepEqual(calls.at(-1),legacy);
  }
  assert.equal(await scope.saveImage(plot,'vector','svg',{get pngSize(){return trap();}}),'<svg/>');
  assert.deepEqual(calls.at(-1),{...legacy,format:'svg',scale:1});
  assert.equal(saves.at(-1).defaultName,'vector.svg');
  await facade.toImage(plot,{width:1500,height:950,scale:2});
  assert.deepEqual(calls.at(-1),{...legacy,width:1500,height:950});
  const before=calls.length,saved=saves.length;
  const invalid=[null,{},false,[],undefined,300,{width:300},{height:180},Object.create(explicit),
    ...[0,-1,1.1,'300',Infinity,NaN,Number.MAX_SAFE_INTEGER,4097].flatMap(value=>[
      {...explicit,width:value},{...explicit,height:value}]),
    ...[undefined,'2',true,0,1.25,-2,5,NaN].map(scale=>({...explicit,scale})),
    {...explicit,get width(){return trap();}},{...explicit,get scale(){return trap();}},
    {...explicit,uiScale:2},{...explicit,[Symbol('extra')]:1},
    {width:4096,height:4097,scale:1},{width:8192,height:2049,scale:1}];
  for(const pngSize of invalid)await assert.rejects(send({pngSize}),/PNG_EXPORT_SIZE/);
  await assert.rejects(send({get pngSize(){return trap();}}),/PNG_EXPORT_SIZE/);
  assert.equal(calls.length,before);assert.equal(saves.length,saved);
  const render=renderer.toImage;
  renderer.toImage=()=> 'data:,';
  await assert.rejects(send({pngSize:explicit}),/PNG_EXPORT_EMPTY/);
  assert.equal(saves.length,saved);
  renderer.toImage=render;
  bridge.saveBase64=()=>false;
  assert.equal(await send({pngSize:explicit}),false);
  bridge.saveBase64=()=>{throw new Error('fixture: save failed');};
  await assert.rejects(send({pngSize:explicit}),/fixture: save failed/);
  console.log('PNG save-size PASS: opt-in scoped transport, Host I/O, defaults, SVG, boundaries, no invalid save, cancellation and failure.');
})().catch(error=>{console.error(error);process.exitCode=1;});
