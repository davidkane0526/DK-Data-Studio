'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('pulse sampler retains active result and async export/extraction without forced cancellation',async()=>{
  let manifest,activate,domain,resolveSave,resolveJob,sourceListener,registered;
  const live={create(spec){domain=spec;return {...spec,notify(){}};}};
  const ctx={runtime:{isAuxiliaryWindow:true},modules:{require(id){return id==='live-domain'?live:{mount(){return {controls:{},render(){}};}};}},project:{registerSlice(id,s){registered=s;}},status:{set(){}},data:{sources:{list:()=>[{artifactId:'a',name:'A'}]},artifacts:{get:()=>({})},model:{rows:()=>[{time:1,current:2}]}},ui:{activities:{add(){}},pages:{add:()=>({})},topWorkspace:{register(){}}},workspace:{openPage(){}},events:{on(i,f){sourceListener=f;return()=>{};}},io:{saveText:()=>new Promise(r=>resolveSave=r),clipboard:{writeText:()=>true}},tasks:{submit:()=>({promise:new Promise(r=>resolveJob=r)})}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/plugins/pulse-sampler-tool/plugin.js'),'utf8'),{DKDSPlugins:{define(m,f){manifest=m;activate=f;}}});
  const plugin=await activate(ctx),owner={pluginId:manifest.id,version:manifest.version};
  assert.equal(plugin.prepareMainHotUpdate({...owner,version:'bad'}).ready,false);
  const lease=plugin.prepareMainHotUpdate(owner);assert.equal(lease.ready,true);
  assert.throws(()=>domain.actions.setParameters({voltageMax:5}),/paused/);
  sourceListener({});assert.equal(lease.release(),true);
  const saving=domain.actions.exportWave();assert.equal(plugin.prepareMainHotUpdate(owner).ready,false);resolveSave(true);await saving;
  const running=domain.actions.extract({analysis:{timeKey:'time',currentKey:'current'}});assert.equal(plugin.prepareMainHotUpdate(owner).ready,false);
  resolveJob({matched:1,totalPulse:1,readCurrent:[2],pulseCurrent:[],readVoltage:[1],pulseVoltage:[]});await running;
  assert.equal(plugin.prepareMainHotUpdate(owner).ready,false,'unserialized active result must not disappear');
  registered.reset();assert.equal(plugin.prepareMainHotUpdate(owner).ready,true);
});
