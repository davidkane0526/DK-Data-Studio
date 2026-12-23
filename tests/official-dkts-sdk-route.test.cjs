'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('official signed SDK route belongs only to exact active DKTS main project and never passes package bytes or URL',async()=>{
 const id='com.dkts.keithley-4200',definition={manifest:{id,version:'0.8.264'}},calls=[],active=new Map(),definitions=[definition],state={host:{isAuxiliaryWindow:false,getActiveProjectTab:()=>({id:'tab',projectId:'project'})}};
 let supported=true;const original=Object.freeze({install:()=>{throw Error('unsigned installer not part of this route');}});
 const window={DKDSPackageCheck:{forPlugin:()=>original},electronAPI:{officialDktsUpdateAvailable:()=>supported,officialDktsUpdate:async args=>{calls.push(args);return {hotUpdate:true};}}};
 const m={exports:{}},source=fs.readFileSync(path.join(__dirname,'../src/core/plugins/kernel/modules/package-scope.js'),'utf8');
 vm.runInNewContext(source,{window,module:m,require:()=>({active,definitions,state,mobilePackageRecovery:null})});
 const api=m.exports.packagesFor(definition);assert.equal(api.officialDktsUpdate,null);active.set(id,{manifest:definition.manifest});
 const route=api.officialDktsUpdate;assert.ok(route);await route.check();await route.install({version:'0.8.265',sha256:'a'.repeat(64),url:'https://untrusted.invalid',bytes:'no'});
 assert.deepEqual(JSON.parse(JSON.stringify(calls)),[{operation:'check',scope:{pluginId:id,version:'0.8.264',activityId:'dkts-keithley-4200',projectId:'project',tabId:'tab'}},{operation:'install',scope:{pluginId:id,version:'0.8.264',activityId:'dkts-keithley-4200',projectId:'project',tabId:'tab'},version:'0.8.265',sha256:'a'.repeat(64)}]);
 active.delete(id);assert.throws(()=>route.check(),/owner unavailable/);assert.equal(api.officialDktsUpdate,null);
 active.set(id,{manifest:definition.manifest});supported=false;assert.equal(api.officialDktsUpdate,null);state.host.isAuxiliaryWindow=true;supported=true;assert.equal(api.officialDktsUpdate,null);
 const other={manifest:{id:'other',version:'1'}};assert.strictEqual(m.exports.packagesFor(other),original);
});
