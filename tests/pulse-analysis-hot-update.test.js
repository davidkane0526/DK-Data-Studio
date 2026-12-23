'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('pulse analysis provider awaits actual in-flight task and preserves serialized result without a new staged task',async()=>{
 let module,resolveJob,submits=0,staged=false;
 const artifact={id:'pulse1',kind:'data.table',semanticType:'science.pulse.trace',source:{text:'t i\n1 2',name:'a'}};
 const science={inspectDataText:()=>({headers:['time','current'],rowCount:1}),defaultImportOptions:()=>({})};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/plugins/pulse-analysis/analysis-service.js'),'utf8'),{window:{DKDSPluginModules:{define(i,j,m){module=m;}}}});
 const rt=await module.create({science,hotUpdateStaged:()=>staged,artifacts:{list:()=>[artifact],get:()=>artifact},tasks:{submit(){submits++;return {promise:new Promise(r=>resolveJob=r)};}},scheduleSnapshot(){},setStatus(){}}),p=rt.service,owner={pluginId:'builtin.pulse-analysis',version:'x'};
 p.refreshSources();const running=p.analyzeCurrent();assert.equal(rt.prepareMainHotUpdate(owner).ready,false);resolveJob({points:[{index:1,readCurrent:5}]});await running;
 const lease=rt.prepareMainHotUpdate(owner);assert.equal(lease.ready,true);assert.throws(()=>p.setResultScope('active'),/paused/);const saved=p.serialize();assert.equal(saved.files[0].result.points[0].readCurrent,5);assert.equal(lease.release(),true);
 staged=true;p.restore(saved);assert.equal(p.serialize().files[0].result.points[0].readCurrent,5);assert.equal(submits,1);assert.throws(()=>p.analyzeProvider({},{}),/paused/);
});
