const assert=require('node:assert/strict');const {create}=require('../src/core/plugins/kernel/modules/dedicated-hot-update-contract');
function fixture(){
 const owner={pluginId:'dkts',ownerId:'own',projectId:'p',tabId:'t',activityId:'a',sessionId:'old',documentGeneration:'1',version:'1'};
 const newOwner={...owner,sessionId:'new',documentGeneration:'2',version:'2'},pending={version:'2',packageDigest:'a'.repeat(64)};
 let current=owner,busy=false,fail=false,commitLost=false,invalid=false,releaseFails=false,trace=[];
 const adapter={currentOwner:async()=>current,prepare:o=>{trace.push('prepare');return busy?{ready:false}:{ready:true,owner:invalid?newOwner:o,release:()=>{trace.push('release');if(releaseFails==='false')return false;if(releaseFails)throw Error('release failed');}};},checkpoint:async o=>{trace.push('checkpoint');return {owner:o,receipt:'x'};},stageCandidate:async()=>{trace.push('stage');return {owner:newOwner};},waitReady:async()=>{trace.push('ready');return {owner:newOwner,packageDigest:pending.packageDigest,checkpointReceipt:fail?'wrong':'x',restored:true};},commit:async()=>{trace.push('commit');current=newOwner;if(commitLost)throw Error('lost');return {owner:newOwner,packageDigest:pending.packageDigest};},discard:async()=>trace.push('discard')};
 return {owner,newOwner,pending,coordinator:create(adapter),trace,get current(){return current},busy:()=>busy=true,fail:()=>fail=true,commitLost:()=>commitLost=true,invalid:()=>invalid=true,releaseFails:v=>releaseFails=v};
}
async function run(){
 let f=fixture();f.busy();assert.equal((await f.coordinator.apply(f.owner,f.pending)).state,'deferred-active');assert.deepEqual(f.trace,['prepare']);
 f=fixture();f.fail();assert.equal((await f.coordinator.apply(f.owner,f.pending)).state,'rollback');assert.equal(f.current,f.owner);assert.deepEqual(f.trace,['prepare','checkpoint','stage','ready','discard','release']);
 f=fixture();assert.equal((await f.coordinator.apply(f.owner,f.pending)).state,'applied');assert.equal(f.current,f.newOwner);assert.deepEqual(f.trace,['prepare','checkpoint','stage','ready','commit','release']);
 f=fixture();f.commitLost();assert.equal((await f.coordinator.apply(f.owner,f.pending)).state,'applied');assert.equal(f.current,f.newOwner);assert.ok(!f.trace.includes('discard'));
 f=fixture();f.invalid();assert.equal((await f.coordinator.apply(f.owner,f.pending)).state,'deferred-active');assert.deepEqual(f.trace,['prepare','release']);
 f=fixture();f.releaseFails(true);assert.equal((await f.coordinator.apply(f.owner,f.pending)).state,'reconcile-required');assert.equal(f.current,f.newOwner);assert.equal((await f.coordinator.apply(f.owner,f.pending)).reason,'transaction-in-flight');assert.equal(f.coordinator.retryRelease({...f.owner,documentGeneration:'wrong'}),false);f.releaseFails(false);assert.equal(f.coordinator.retryRelease(f.owner),true);assert.equal(f.coordinator.retryRelease(f.owner),false);
 f=fixture();f.releaseFails('false');assert.equal((await f.coordinator.apply(f.owner,f.pending)).state,'reconcile-required');f.releaseFails(false);assert.equal(f.coordinator.retryRelease(f.owner),true);
}
run().then(()=>console.log('7 dedicated contract cases passed')).catch(e=>{console.error(e);process.exitCode=1});
