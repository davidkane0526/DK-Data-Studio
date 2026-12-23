'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('TER pipeline computation and persisted maxima are not cancelled or deleted on main lease',async()=>{
 let module,pipeline,resolveJob,staged=false;
 const alg={id:'ter.high-low-ratio',version:'1.0.0',category:'ter-analysis',owner:'provider'};
 const algorithms={resolve:()=>alg,run:()=>new Promise(r=>resolveJob=r)};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/plugins/ter-analysis/analysis-service.js'),'utf8'),{window:{DKDSPluginModules:{define(i,j,m){module=m;}}}});
 const rt=await module.create({science:{},dataModel:{createMatrix:v=>v,transportDatasetsFromArtifacts:()=>[]},algorithms,pipeline:{register(i,v){pipeline=v;}},hotUpdateStaged:()=>staged,scheduleSnapshot(){},setStatus(){}});
 const p=rt.service,owner={pluginId:'builtin.ter-analysis',version:'x'};
 const running=pipeline.run([], {parameters:{}});assert.equal(rt.prepareMainHotUpdate(owner).ready,false);resolveJob({used:{},targets:[1],vgs:[2],matrix:[[3]]});await running;
 p.restore({result:{terMaxByVg:[{vg:2,terMax:3}],records:[]}});const lease=rt.prepareMainHotUpdate(owner);assert.equal(lease.ready,true);assert.throws(()=>p.resetDisplay(),/paused/);assert.throws(()=>pipeline.run([],{parameters:{}}),/paused/);const saved=p.serialize();assert.equal(saved.result.terMaxByVg[0].terMax,3);assert.equal(lease.release(),true);
 staged=true;p.restore(saved);assert.equal(p.serialize().result.terMaxByVg[0].terMax,3);assert.throws(()=>p.calculate(),/paused/);
});
