'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {followerBootProbe}=require('../tests/fixtures/native-proofs/prove-tauri-project-follower.cjs');
const origin='http://127.0.0.1:55123', expected='Fixture test 0 · smu-list-pulse';
function simulate({actualOrigin=origin, rows=[expected],status='已连接桌面端',fragment='',resource=[]}={}){
 const byId={'status':{textContent:status},'flows':{querySelectorAll:()=>rows.map(textContent=>({textContent})),querySelector:()=>null},
  'workflow-nav':{hidden:false},'choose-table':{options:[]}};
 return JSON.parse(JSON.stringify(vm.runInNewContext(followerBootProbe(origin,expected),{
  URL,document:{readyState:'complete',getElementById:(key)=>byId[key]},
  location:{origin:actualOrigin,pathname:'/desktop-project',hash:fragment},
  performance:{getEntriesByType:key=>key==='resource'?resource:[{responseStatus:200}]}
 })));
}
test('exact real workflow row, not substring or arbitrary status/body',()=>{
 assert.equal(simulate().fixtureWorkflowPresent,true);
 assert.equal(simulate({rows:['not '+expected],status:expected}).fixtureWorkflowPresent,false);
});
test('classifies rejected real endpoints and strips query, fragments and arbitrary values',()=>{
 const secret='untrusted_secret';
 const got=simulate({rows:[],status:'工程共享已停止或浏览器配对已失效。',fragment:'#'+secret,resource:[
  {name:origin+'/api/desktop-project/index?'+secret,responseStatus:403},
  {name:origin+'/desktop-project-view.js',responseStatus:200},
  {name:origin+'/api/unknown/'+secret,responseStatus:200},
  {name:'http://other.invalid/api/desktop-project/rows',responseStatus:200}
 ]});
 assert.deepEqual(got.requests,{index:{count:1,status:403},script:{count:1,status:200}});
 assert.equal(got.status,'revoked-or-unpaired');
 assert.equal(got.fragmentPresent,true);
 assert.equal(JSON.stringify(got).includes(secret),false);
});
test('ignores observation data from mismatched pages',()=>{
 assert.deepEqual(simulate({actualOrigin:'http://wrong.invalid'}),{route:false});
});
