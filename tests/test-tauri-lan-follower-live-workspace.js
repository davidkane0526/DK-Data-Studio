'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../src-tauri/src/lan-current-project.js'),'utf8');
const {createOwnerProjection}=require('../src/app/modules/lan-owner-projection.js');
class El{
 constructor(tag){this.tag=tag;this.children=[];this.textContent='';}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.textContent='';this.children=nodes;}
 get text(){return this.textContent+this.children.map(n=>n.text).join(' ');}
}
const response=(status,data)=>({status,ok:status===200,headers:{get:()=>null},json:async()=>data});
const token='a'.repeat(48);
const flow=(revision,name,projectId='project-A',offset=0,nextOffset=null)=>({projectId,revision,offset,total:1,omitted:0,nextOffset,rows:[{workflowId:'routine',workflowName:name,test:{id:'test',name:'Pulse',testType:'smu-list-pulse'}}]});
const index=(revision,rowCount,projectId='project-A',name='Measured')=>({projectId,revision,total:1,offset:0,nextOffset:null,omittedTableCount:0,legacyTableCount:0,tables:[{id:'table',lifetime:'life',revision,rowCount,name,columns:[{name:'Id',unit:'A'}]}]});
const page=(revision,values)=>({artifactId:'table',revision,start:0,values});
async function harness(){
 let pending=[],timer=null,calls=[],max=0,active=0;
 const elements=new Map();
 const byId=id=>elements.get(id)||elements.set(id,new El(id)).get(id);
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 const enqueue=(...r)=>pending.push(...r);
 const run=async()=>{const cb=timer;assert.ok(cb);timer=null;cb();await flush();};
 const context={document:{getElementById:byId,createElement:tag=>new El(tag)},location:{hash:'#view='+token+'&mode=project',pathname:'/project',protocol:'http:'},history:{replaceState(){}},URLSearchParams,AbortSignal,setTimeout(fn,ms){assert.equal(ms,3500);timer=fn;return 1;},clearTimeout(){timer=null;},async fetch(url,opts){
   assert.equal(opts.headers['X-DKDS-Project-View'],token);assert.equal(opts.method,undefined);assert.equal(opts.cache,'no-store');
   active++;max=Math.max(max,active);calls.push(url);const i=pending.findIndex(item=>url.startsWith(item[0]));assert.notEqual(i,-1,'unexpected request '+url);const [item]=pending.splice(i,1);await Promise.resolve();active--;
   if(item[1] instanceof Error)throw item[1];return item[1];
 }};
 enqueue(['/api/desktop-project/workflows',response(200,flow(1,'Before'))],['/api/desktop-project/index',response(200,index(1,1))],['/api/desktop-project/rows',response(200,page(1,[[1]]))]);
 vm.runInNewContext(src,context);
 await flush();assert.equal(pending.length,0);
 return {byId,enqueue,run,calls,active:()=>max,timer:()=>timer};
}
(async()=>{
 const h=await harness(),{byId,enqueue,run,calls}=h;
 assert.match(byId('flows').text,/Before/);assert.match(byId('samples').text,/1/);
 // Rename a live workflow/test label without changing acquisition revision.
 const rowQueries=calls.filter(url=>url.startsWith('/api/desktop-project/rows')).length;
 const renderedRows=byId('samples').children[1];
 enqueue(['/api/desktop-project/workflows',response(200,flow(8,'Current name'))],['/api/desktop-project/index',response(200,index(1,1,'project-A','Current name · Pulse · 4200A'))]);
 await run();assert.match(byId('samples').text,/Current name · Pulse · 4200A/);assert.match(byId('samples').text,/1/);
 assert.equal(byId('samples').children[1],renderedRows,'original measurement rows stay mounted');
 assert.equal(calls.filter(url=>url.startsWith('/api/desktop-project/rows')).length,rowQueries);
 // A live unsaved rename must be seen even when the numerical index fails.
 enqueue(['/api/desktop-project/workflows',response(200,flow(2,'Unsaved rename'))],['/api/desktop-project/index',response(503)]);
 await run();assert.match(byId('flows').text,/Unsaved rename/,'table index failure must not prevent a live unsaved rename from appearing');assert.equal(byId('samples').text,'');assert.match(byId('table-status').text,/暂时不可用/);
 // Independent workflow fetch failure must not suppress an appended/revised table.
 enqueue(['/api/desktop-project/workflows',new Error('temporarily unavailable')],['/api/desktop-project/index',response(200,index(2,2))],['/api/desktop-project/rows',response(200,page(2,[[1],[2]]))]);
 await run();assert.match(byId('flows').text,/暂时不可用/);assert.match(byId('samples').text,/2/);assert.equal(byId('range').text,'1–2 / 2');
 // Row cursor conflict cannot clear freshly verified workflow metadata.
 enqueue(['/api/desktop-project/workflows',response(200,flow(3,'Another live edit'))],['/api/desktop-project/index',response(200,index(3,3))],['/api/desktop-project/rows',response(409)]);
 await run();assert.match(byId('flows').text,/Another live edit/);assert.equal(byId('samples').text,'');
 // Row transport failure must retain the fresh numerical directory as well.
 enqueue(['/api/desktop-project/workflows',response(200,flow(3,'Another live edit'))],['/api/desktop-project/index',response(200,index(3,3))],['/api/desktop-project/rows',new Error('row timeout')]);
 await run();assert.match(byId('flows').text,/Another live edit/);assert.equal(byId('samples').text,'');assert.match(byId('choose-table').text,/Measured/);
 // Owner revocation clears both and ends polling, even after the workflow response succeeded.
 enqueue(['/api/desktop-project/workflows',response(200,flow(4,'Before revoke'))],['/api/desktop-project/index',response(403)]);
 await run();assert.equal(byId('flows').text,'');assert.equal(byId('samples').text,'');assert.equal(h.timer(),null);assert.equal(h.active(),1);
 // A mismatched project response must fail closed before rendering and stop polling.
 const mismatch=await harness();
 mismatch.enqueue(['/api/desktop-project/workflows',response(200,flow(1,'Wrong project','project-B'))]);
 await mismatch.run();assert.equal(mismatch.byId('flows').text,'');assert.equal(mismatch.byId('samples').text,'');assert.equal(mismatch.timer(),null);
 // Owner projection is genuinely live but cannot be reused after tab/mount change.
 let scope={projectId:'project-A',tabId:'tab-A',mount:1},current=true;
 let settings={routines:[{id:'routine',name:'Before'}],pages:[{id:'test',name:'Pulse',template:'smu-list-pulse',routineId:'routine'}]};
 const owner=createOwnerProjection({readScope:()=>scope,current:()=>current,store:{},settings:()=>settings});
 const a=owner.workflowIndex();settings.routines[0].name='Unsaved rename';const b=owner.workflowIndex();
 assert.notEqual(a.revision,b.revision);assert.equal(b.rows[0].workflowName,'Unsaved rename');
 assert.equal(owner.workflowIndex({offset:1,revision:a.revision}),null);
 scope={...scope,tabId:'tab-B'};assert.equal(owner.workflowIndex(),null);
 scope={...scope,tabId:'tab-A',mount:2};assert.equal(owner.workflowIndex(),null);
 current=false;assert.equal(owner.workflowIndex(),null);
 console.log('PASS: independent live flows/table refresh, appended results, stale cursor, revoke, owner mismatch, tab/mount guard');
})().catch(e=>{console.error(e);process.exitCode=1;});
