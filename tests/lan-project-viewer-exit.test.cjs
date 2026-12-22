'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const viewer=fs.readFileSync(path.join(__dirname,'../src-tauri/src/lan-current-project.js'),'utf8');
function setup(responses){
 const nodes=new Map(),calls=[],delays=[];
 const get=id=>{
  if(!nodes.has(id))nodes.set(id,{children:['fixture-data'],disabled:false,replaceChildren(...children){this.children=children;}});
  return nodes.get(id);
 };
 vm.runInNewContext(viewer,{
  document:{getElementById:get},location:{hash:'',pathname:'/desktop-project',protocol:'https:'},
  history:{replaceState(){}},AbortSignal,clearTimeout(){},setTimeout:(fn,ms)=>{delays.push(ms);fn();},
  fetch:async(url,init)=>{calls.push({url,init});return responses.shift()();}
 });
 get('samples').children=['private fixture'];
 return {get,calls,delays,exit:()=>get('leave').onclick()};
}
const response=(status,retry='')=>({status,headers:{get:()=>retry}});
test('clears before acknowledgement and only then says exited',async()=>{
 let ack;
 const ui=setup([()=>new Promise(resolve=>{ack=resolve;})]);
 const pending=ui.exit();
 assert.equal(ui.get('samples').children.length,0);
 assert.match(ui.get('status').textContent,/正在确认/);
 assert.equal(ui.calls[0].url,'/api/logout');
 assert.equal(ui.calls[0].init.redirect,'error');
 assert.deepEqual(Object.keys(ui.calls[0].init).sort(),['cache','credentials','method','redirect','signal']);
 ack(response(200));await pending;
 assert.match(ui.get('status').textContent,/已退出/);
});
test('retries explicit overload once; second overload does not claim exit',async()=>{
 const ui=setup([()=>response(503,'1'),()=>response(503,'1')]);
 await ui.exit();
 assert.equal(ui.calls.length,2);assert.deepEqual(ui.delays,[1000]);
 assert.match(ui.get('status').textContent,/服务器未确认退出/);
 assert.equal(ui.get('leave').disabled,false);
});
test('disconnect, redirects and unrecognized retries do not claim exit',async()=>{
 for(const send of [()=>{throw Error('network');},()=>response(302),()=>response(503,'60')]){
  const ui=setup([send]);await ui.exit();
  assert.equal(ui.calls.length,1);
  assert.match(ui.get('status').textContent,/服务器未确认退出/);
 }
});
