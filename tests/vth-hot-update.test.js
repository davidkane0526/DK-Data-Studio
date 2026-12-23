'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('Vth workbench waits for provider job and queued repaint, holds mutations, and retains uncheckpointed demo',async()=>{
  let manifest,activate,domain,provider,resolveJob,slice;
  const state={value:null,get(){return this.value;},set(v){this.value=v;},patch(v){this.value={...this.value,...v};},subscribe(){return()=>{};}};
  const defaults=()=>({method:'linear-window',branch:'auto',targetCurrent:1,lowCurrent:0,highCurrent:2,absoluteCurrent:true,logY:false,showAllCurves:false});
  const metrics={vth:{},branch:{},r2:{},n:{}};
  const ctx={runtime:{isAuxiliaryWindow:true},modules:{require(id){if(id==='analysis-runtime')return {finite:Number.isFinite,num:Number,clone:v=>v===undefined?undefined:JSON.parse(JSON.stringify(v)),defaults,pointsOfArtifact:()=>[]};if(id==='live-domain')return {create(s){domain=s;return {...s,notify(){}};}};return {mount(){return {workbench:{shell:{}},controls:{},metrics,createPlotSurface(){return {requestRender(){}};},tableSurface:{setData(){}}};}};}},tasks:{submit:()=>({promise:new Promise(r=>resolveJob=r)}),cancelAll(){}},ui:{dom:{microtask:queueMicrotask,on(){},html(){}},settings:{define:()=>({get:defaults,subscribe:()=>()=>{}})},interactionBehaviors:{create(){}},activities:{add(){}},pages:{add(){}},topWorkspace:{register(){}}},analysis:{algorithms:{register(i,v){provider=v;}}},data:{types:{register(){}},sources:{list:()=>[]},artifacts:{get(){}}},state:{create(v){state.value=v;return state;}},project:{registerSlice(i,v){slice=v;},capture(){}},commands:{register(){}},events:{on(){return()=>{};}},status:{set(){}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/plugins/transfer-vth-lab/plugin.js'),'utf8'),{DKDSPlugins:{define(m,f){manifest=m;activate=f;}}});
  const p=await activate(ctx),owner={pluginId:manifest.id,version:manifest.version};
  let running=provider.run({points:[]});assert.equal(p.prepareMainHotUpdate(owner).ready,false);resolveJob({ok:true});await running;
  const lease=p.prepareMainHotUpdate(owner);assert.equal(lease.ready,true);assert.throws(()=>domain.actions.setParameter({key:'targetCurrent',value:2}),/paused/);await assert.rejects(provider.run({points:[]}),/paused/);assert.equal(lease.release(),true);
  domain.actions.demo();assert.equal(p.prepareMainHotUpdate(owner).ready,false);
});
