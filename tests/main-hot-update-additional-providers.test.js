'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
function load(folder){let manifest,activate;const DKDSPlugins={define(m,fn){manifest=m;activate=fn;}};vm.runInNewContext(read('src/plugins/'+folder+'/plugin.js'),{window:{DKDSPlugins},DKDSPlugins});return {manifest,activate};}
const scope=m=>({pluginId:m.id,version:m.version,ownerId:'main',projectId:'p',tabId:'t',activityId:'act',sessionId:'doc',documentGeneration:'g'});
test('algorithm providers defer queued/in-flight work and never cancel it for a lease',async()=>{
 for(const folder of ['resonance-detector-robust','standard-transport-algorithms']){
  const {manifest,activate}=load(folder),providers=new Map();let resolveTask,submits=0;
  const ctx={manifest,runtime:{hotUpdateStaged:false},science:{preset:()=>({})},modules:{require:()=>({detectPeaks(){},peakMetrics(){},computeTransformSweep:()=>({}),computeSweepScalarField:()=>({})})},
    tasks:{submit(){submits++;return {promise:new Promise(resolve=>resolveTask=resolve)};}},analysis:{algorithms:{register:(id,spec)=>providers.set(id,spec)}},data:{transforms:{register(){}}}};
  const instance=await activate(ctx),request=scope(manifest);
  const run=folder==='resonance-detector-robust'?()=>providers.get('baseline-fwhm-v1').run({peak:{},sweep:{}}):()=>providers.get('ter.high-low-ratio').run([]);
  const job=run();assert.equal(instance.prepareMainHotUpdate(request).ready,false);await Promise.resolve();assert.equal(submits,1);resolveTask(folder==='resonance-detector-robust'?[{}]:{});
  await job;await Promise.resolve();await Promise.resolve();
  const lease=instance.prepareMainHotUpdate(request);assert.equal(lease.ready,true);assert.throws(run,/HOT_UPDATE_PENDING/);assert.equal(submits,1);assert.equal(lease.release(),true);
  ctx.runtime.hotUpdateStaged=true;assert.throws(run,/HOT_UPDATE_PENDING/);
 }
});
test('stream importer lease remains closed until exact parser abort or finish, and import host aborts on read failure',async()=>{
 for(const folder of ['pulse-import','flexible-import']){
  const {manifest,activate}=load(folder),providers=new Map();let pushes=0;
  const parser={pushLines(){pushes++;},finish(){throw Error('synthetic finish failure');}};
  const ctx={manifest,runtime:{hotUpdateStaged:false},science:{defaultImportOptions:()=>({}),createNumericTableStream:()=>parser,createFlexibleDataStream:()=>parser},
    data:{model:{},importers:{register:(id,spec)=>providers.set(id,spec)}}};
  const instance=await activate(ctx),provider=[...providers.values()][0],request=scope(manifest);
  const stream=provider.createStreamParser({name:'file.txt',path:'file.txt'},{},{});
  assert.equal(instance.prepareMainHotUpdate(request).ready,false);stream.pushLines([],{});assert.equal(pushes,1);assert.equal(stream.abort(),true);assert.throws(()=>stream.pushLines([],{}),/closed/);
  const lease=instance.prepareMainHotUpdate(request);assert.equal(lease.ready,true);assert.throws(()=>provider.createStreamParser({name:'new.txt'},{}),/HOT_UPDATE_PENDING/);assert.equal(lease.release(),true);
  const module={exports:{}};
  vm.runInNewContext(read('src/app/modules/import-stream-runtime.js'),{module,window:{DKDSIO:{readDataLines:async()=>{throw Error('read failed');}}}});
  const item={name:'file.txt',path:'file.txt',settings:{},size:1};
  await assert.rejects(module.exports.parseItem({item,provider,readFull:()=>{throw Error('wrong fallback');}}),/read failed/);
  assert.equal(item.streaming,false);const after=instance.prepareMainHotUpdate(request);assert.equal(after.ready,true);after.release();
 }
});
test('recording plugin defers active recording without stopping and denies new control actions under exact lease',async()=>{
 const {manifest,activate}=load('screen-capture');let recording={state:'recording'},stops=0,starts=0,actions={};
 const capture={support:()=>({hostUnavailable:false}),recording:()=>recording,stopRecording(){stops++;return Promise.resolve();},startRecording(){starts++;return Promise.resolve(true);}};
 const ctx={manifest,runtime:{isAuxiliaryWindow:false,hotUpdateStaged:false},io:{capture},ui:{unitTemplates:{},statusBar:{add(spec){actions[spec.id]=spec;return {value:{},update(){}};}},menus:{add(){}}}};
 const instance=await activate(ctx),request=scope(manifest);
 assert.equal(instance.prepareMainHotUpdate(request).ready,false);assert.equal(stops,0);
 recording=null;const lease=instance.prepareMainHotUpdate(request);assert.equal(lease.ready,true);
 actions['capture-save'].onClick();actions['capture-abort'].onClick();actions['capture-pause'].onClick();
 assert.equal(stops,0);assert.equal(starts,0);assert.equal(lease.release(),true);
});

test('native capture default is a supported rate, closing untouched panel remains idle; selected rate and active capture defer',async()=>{
 for(const [rates,expected] of [[[4,8],8],[undefined,30]]){
  const {manifest,activate}=load('screen-capture'),request=scope(manifest);let menu,close,recording=null,stops=0,starts=0,fields={};
  const node=()=>({classList:{toggle(){},contains(){return false;}},dataset:{},setAttribute(){},getBoundingClientRect(){return {left:0,bottom:0};}});
  const capture={support:()=>({recordingFrameRates:rates,directory:false}),recording:()=>recording,stopRecording(){stops++;return Promise.resolve();},startRecording(){starts++;return Promise.resolve(true);}};
  const units={popover:{detached(spec){close=spec.onClose;return {element:node(),body:node(),header:{element:node(),actionHost:node()},reposition(){}};}},movableWindow:{adopt(){return {clamp(){},dispose(){}};}},layout:{create:node,apply(){}},action:{create(){return {button:node()};}},panel:{create(){return {body:node()};}},field:{create(_host,spec){fields[spec.id]=spec;}},note:{create:node}};
  const ctx={manifest,runtime:{isAuxiliaryWindow:false,hotUpdateStaged:false},io:{capture},ui:{unitTemplates:units,dom:{create:node,append(){},query(){return null;}},statusBar:{add(spec){return {value:spec,update(){}};}},menus:{add(spec){menu=spec.onClick;}}}};
  const instance=await activate(ctx);const initial=instance.prepareMainHotUpdate(request);assert.equal(initial.ready,true);assert.equal(initial.release(),true);
  function open(){menu({currentTarget:node()});assert.equal(instance.prepareMainHotUpdate(request).ready,false,'open panel remains a live UI owner');}
  open();assert.equal(fields.screenCaptureFrameRate.value,String(expected));close();
  const idle=instance.prepareMainHotUpdate(request);assert.equal(idle.ready,true,'closing untouched panel must not create phantom edit');assert.equal(idle.release(),true);
  open();fields.screenCaptureFrameRate.onChange({target:{value:String(rates?.[0]||15)}});close();
  assert.equal(instance.prepareMainHotUpdate(request).ready,false,'non-default user edit still requires preservation');
  open();fields.screenCaptureFrameRate.onChange({target:{value:String(expected)}});close();
  recording={state:'recording'};assert.equal(instance.prepareMainHotUpdate(request).ready,false);assert.equal(stops,0);assert.equal(starts,0);
  recording=null;const ready=instance.prepareMainHotUpdate(request);assert.equal(ready.ready,true);assert.equal(ready.release(),true);
 }
});
