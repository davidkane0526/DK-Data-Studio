'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('src/core/plugins/kernel/modules/contributions/ui.js','utf8');
function fixture(){
 const queued=[],active={activeActivityId:'pulse'},events=new Map(),mounts=new Map(),cleanup=[],counts={activity:0,sort:0,tool:0,export:0};
 function element(){const classes=new Set(),handlers=new Map();return {dataset:{},children:[],hidden:false,disabled:false,
  classList:{toggle(name,value){if(value)classes.add(name);else classes.delete(name)},contains(name){return classes.has(name)}},
  setAttribute(){},removeAttribute(){},addEventListener(n,fn){handlers.set(n,fn)},fire(n){handlers.get(n)?.({})},
  appendChild(node){this.children=this.children.filter(x=>x!==node);this.children.push(node);node.parent=this;},prepend(){},
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this)},closest(){return this;}}}
 const document={createElement:element,querySelector(selector){let match=selector.match(/^\[data-plugin-menu="(.*?)"\]$/);return match?mounts.get(match[1]):null;},
  querySelectorAll(selector){let m=selector.match(/^\[data-plugin-menu="(.*?)"\] .plugin-menu-item$/);return m?mounts.get(m[1])?.children||[]:[...mounts.values()].flatMap(x=>x.children)}};
 for(const name of ['export','tools'])mounts.set(name,element());
 const mods={
  '../context':{state:active,disabled:new Map()},
  '../bootstrap':{definitionById:()=>({manifest:{pluginType:'workbench'}}),defaultPluginIcon:()=>'',workspaceMeta:()=>({})},
  '../registry':{addCleanup(_id,fn){cleanup.push(fn)}},
  '../activity/shell':{renderActivityBar(){},sortContributions(){},sortButtons(){counts.sort++},refreshExportMenuPresentation(){counts.export++},refreshToolMenuPresentation(){counts.tool++},refreshActivityVisibility(){counts.activity++;events.get('activity:changed')?.()},chooseFallbackActivity(){}},
  '../events/history':{eventOn(n,fn){events.set(n,fn)}},
  '../commands/toolbar':{runCommand(){},registerContribution(){}},
  './typed':{registerTypedContribution(){}},
  '../shell/context-toolbar':{reflowContextToolbar(){}},
  '../manifest':{pluginTypeOf:m=>m.pluginType},
  '../host-facade':{pluginHostView:()=>({})}
 };
 const module={exports:{}};
 vm.runInNewContext(source,{document,module,require:n=>mods[n]||{},performance,console,queueMicrotask:fn=>queued.push(fn)});
 return {api:module.exports,active,events,mounts,cleanup,counts,flush(){let loops=0;while(queued.length){if(++loops>20)throw Error('Unexpected refresh loop');queued.shift()()}}};
}
test('many scoped menu registrations do not emit global activity updates or evaluate partial factories',()=>{
 const {api,counts,mounts,flush}=fixture();let scans=0,ready=false;
 for(let i=0;i<10;i++){
  const row=api.addMenuItem('pulse',{id:'export-'+i,menu:'export',activity:'pulse',availability(){assert.equal(ready,true);scans++;return {visible:true,enabled:i===0};}});
  assert.equal(row.classList.contains('plugin-activity-hidden'),false);
 }
 const hidden=api.addMenuItem('ter',{id:'ter-export',menu:'export',activity:'ter',availability(){assert.ok(ready);scans++;return true;}});
 assert.equal(hidden.classList.contains('plugin-activity-hidden'),true);assert.equal(scans,0);assert.equal(counts.activity,0);
 ready=true;flush();
 assert.equal(scans,11,'one complete availability scan coalesces all registrations');
 assert.equal(mounts.get('export').children[0].disabled,false);
 assert.equal(mounts.get('export').children[1].disabled,true);
});
test('real context events and menu opening still synchronously refresh, including exact hidden state',()=>{
 const {api,events,mounts,flush,active}=fixture();let allowed=false,checks=0;
 const row=api.addMenuItem('pulse',{id:'copy',menu:'tools',availability({activityId}){checks++;return {visible:allowed&&activityId==='pulse'};}});
 flush();assert.equal(row.hidden,true);
 allowed=true;events.get('data:artifacts-changed')();assert.equal(row.hidden,false);
 active.activeActivityId='ter';events.get('activity:changed')();assert.equal(row.hidden,true);
 active.activeActivityId='pulse';mounts.get('tools').fire('dkds:menu-will-open');assert.equal(row.hidden,false);
 assert.equal(checks,4);
});
