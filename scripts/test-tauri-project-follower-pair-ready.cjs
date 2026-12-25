'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const {pairProbe}=require('../tests/fixtures/native-proofs/stage-tauri-project-follower-proof.cjs');
const PORT=52340, KEY='0123';
const settings={enabled:true,noKey:false,port:PORT,address:'127.0.0.1'};
const bound={running:true,noKey:false,port:PORT,bindAddress:'127.0.0.1',key:KEY};
test('ready waits for the visible panel native refresh and all outstanding settings loads',()=>{
 const p=pairProbe();
 // Startup already populated the selector but an init read can still be pending.
 p.beginLoad();p.beginPanel();p.beginLoad();
 assert.equal(p.prepare(PORT),false);
 p.endLoad();p.endPanel(true);
 assert.equal(p.prepare(PORT),false);
 p.endLoad();assert.equal(p.prepare(PORT),true);
 p.beginApply(settings);p.endApply(bound);
 assert.deepEqual(p.read(),{panel:'ready',loads:0,ready:true,prepared:true,applies:1,matched:true,apply:'bound'});
 assert.ok(!JSON.stringify(p.read()).includes(KEY));
});
test('a native Apply needs exact loopback, guarded port and a real paired-service result',()=>{
 const p=pairProbe();p.beginPanel();p.endPanel(true);p.prepare(PORT);
 for(const [options,result,outcome] of [
  [{...settings,enabled:false},bound,'wrong-binding'],
  [settings,{...bound,noKey:true},'wrong-binding'],
  [settings,{...bound,port:45910},'wrong-binding'],
  [settings,{...bound,bindAddress:'192.168.0.44'},'wrong-binding'],
  [settings,{...bound,key:'-----'},'wrong-binding'],
  [settings,{running:false},'stopped'],
  [settings,{error:'never print private errors'},'failed'],
 ]){p.beginApply(options);p.endApply(result);assert.equal(p.read().apply,outcome);}
 assert.ok(!JSON.stringify(p.read()).includes('private'));
});
test('reopen or failed panel refresh retires the prior configuration witness',()=>{
 const p=pairProbe();p.beginPanel();p.endPanel(true);assert.equal(p.prepare(PORT),true);
 p.beginPanel();assert.equal(p.read().prepared,false);p.endPanel(false);
 assert.equal(p.prepare(PORT),false);
});
