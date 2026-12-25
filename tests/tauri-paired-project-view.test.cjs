'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createPairedProjectSession}=require('../src/app/modules/paired-project-session');
const {mountPairedProjectView,createAvailabilityRetry}=require('../src/app/modules/paired-project-view');
function fixture(){
  const calls=[],renders=[],errors=[];
  let projectId='current',revision=2,lifetime=1,fail=false;
  const header=()=>({id:'iv',name:'Current IV',classification:'dkts-committed',lifetime,revision,rowCount:2,omittedColumnCount:0,columns:[{id:'v',name:'Voltage',unit:'V'}]});
  const invoke=async request=>{
    calls.push({...request});if(fail)throw Error('revoked');
    if(request.action==='read_index')return {projectId,revision,total:1,offset:request.offset,nextOffset:null,omittedTableCount:0,legacyTableCount:0,tables:[header()]};
    if(request.action==='read_workflows')return {projectId,revision:5,total:1,offset:request.offset,nextOffset:null,omitted:0,rows:[{workflowId:'flow',workflowName:'Current workflow',test:{id:'test',name:'Current test',testType:'dc'}}]};
    if(request.action==='select_table'){assert.equal(request.artifact_id,'iv');assert.equal(request.lifetime,lifetime);assert.equal(request.revision,revision);return {selected:true};}
    if(request.action==='read_rows')return {artifactId:'iv',revision,start:request.start,values:[[revision],[-3.5]].slice(request.start,request.start+request.limit)};
    throw Error('unexpected native request');
  };
  return {calls,renders,errors,session:createPairedProjectSession({invoke,render:v=>renders.push(v),report:(...args)=>errors.push(args)}),
    setRevision:v=>{revision=v;},setLifetime:v=>{lifetime=v;},setFail:v=>{fail=v;},setProject:v=>{projectId=v;}};
}
test('actual controller follows workflow/test and exact committed row revision without duplicate row reads',async()=>{
  const f=fixture();f.session.start(true);
  assert.equal(await f.session.refresh(),true);
  assert.deepEqual(f.calls.map(x=>x.action),['read_index','read_workflows','select_table','read_rows']);
  let view=f.renders.at(-1);
  assert.equal(view.workflows.rows[0].test.name,'Current test');assert.deepEqual(view.rows.values,[[2],[-3.5]]);
  f.calls.length=0;assert.equal(await f.session.refresh(),true);
  assert.deepEqual(f.calls.map(x=>x.action),['read_index','read_workflows']);
  f.setRevision(3);f.calls.length=0;assert.equal(await f.session.refresh(),true);
  assert.equal(f.calls[2].revision,3);assert.deepEqual(f.renders.at(-1).rows.values,[[3],[-3.5]]);
  f.setLifetime(2);f.calls.length=0;assert.equal(await f.session.refresh(),true);
  assert.deepEqual(f.calls.map(x=>x.action),['read_index','read_workflows']);
  assert.equal(f.renders.at(-1).rows,null);assert.equal(f.renders.at(-1).selected,null);
  assert.equal(f.session.select(0),true);assert.equal(await f.session.refresh(),true);
  assert.equal(f.calls.find(x=>x.action==='select_table').lifetime,2);
});
test('revoked or mismatched view clears all prior visible project data, stale response never repaints',async()=>{
  const f=fixture();f.session.start(true);await f.session.refresh();
  f.setFail(true);assert.equal(await f.session.refresh(),false);assert.equal(f.renders.at(-1),null);assert.equal(f.session.snapshot(),null);
  f.setFail(false);f.setProject('other');assert.equal(await f.session.refresh(),false);assert.equal(f.renders.at(-1),null);
  let finish;const rendered=[];
  const session=createPairedProjectSession({invoke:()=>new Promise(resolve=>{finish=resolve}),render:value=>rendered.push(value)});
  session.start(true);const pending=session.refresh();session.pause();
  finish({projectId:'obsolete',revision:2,total:0,offset:0,nextOffset:null,tables:[]});
  assert.equal(await pending,false);assert.equal(rendered.at(-1),null);
  assert.equal(rendered.some(value=>value?.index?.projectId==='obsolete'),false);
});
test('Tauri project bridge admits only fixed actions and exact trusted share/receive local activation',async()=>{
  class Event{constructor(target,trusted){this.currentTarget=target;this.isTrusted=trusted;}}
  const controls={pairedProjectShare:{},pairedProjectReceive:{}},calls=[];
  const window={location:{protocol:'https:',hostname:'tauri.localhost',pathname:'/src/index.html'},__TAURI__:{core:{invoke:async(name,args)=>{calls.push({name,args});return {supported:true};}}}};
  vm.runInNewContext(fs.readFileSync('src/core/host/tauri-lan-web-host.js','utf8'),{window,Event,document:{getElementById:id=>controls[id]},Promise,Error});
  const api=window.DKDSTauriLanWebHost;
  await assert.rejects(api.pairedProject({action:'shell'}));
  await assert.rejects(api.pairedProject({action:'share'},new Event(controls.pairedProjectShare,false)));
  await assert.rejects(api.pairedProject({action:'receive'},new Event(controls.pairedProjectShare,true)));
  assert.equal(calls.length,0);
  await api.pairedProject({action:'share'},new Event(controls.pairedProjectShare,true));
  await api.pairedProject({action:'read_index',offset:0});
  assert.deepEqual(calls.map(c=>c.name),['paired_project','paired_project']);
});
test('unsupported host never invokes native pairing or mounts an independent workspace',async()=>{
  let calls=0;const doc={getElementById:()=>({})};
  const view=mountPairedProjectView({doc,peerApi:{pairedPeer:()=>{calls++;throw Error();}}});
  assert.equal(await view.refreshAvailability(),false);assert.equal(calls,0);
  const html=fs.readFileSync('src/index.html','utf8');
  assert.match(html,/id="lanProjectPeerBtn"[^>]*class="hidden"/);
  assert.match(html,/id="pairedProjectPanel"[^>]*hidden/);
  assert.match(html,/id="pairedProjectWorkflowBody"/);assert.match(html,/id="pairedProjectDataBody"/);
  const source=fs.readFileSync('src/app/modules/paired-project-view.js','utf8')+fs.readFileSync('src/app/modules/paired-project-session.js','utf8');
  assert.doesNotMatch(source,/createProjectTab|mountProjectTab|restoreStore|fetch\(|location\.href|innerHTML|\.publish\(/);
  const comp=JSON.parse(fs.readFileSync('src/app/composition.json','utf8'));
  assert(comp.importableModules.some(m=>m.id==='app/paired-project-view'));
  assert(comp.importableModules.some(m=>m.id==='app/paired-project-session'));
});

test('actual Tauri ACL grants the fixed paired project command to the main owner only',()=>{
 const build=fs.readFileSync('src-tauri/build.rs','utf8');
 assert.equal((build.match(/"paired_project"/g)||[]).length,1);
 const main=JSON.parse(fs.readFileSync('src-tauri/capabilities/main-project.json','utf8'));
 assert.deepEqual(main.windows,['main']);
 assert.equal(main.permissions.filter(x=>x==='allow-paired-project').length,1);
 for(const file of fs.readdirSync('src-tauri/capabilities').filter(x=>x.endsWith('.json')&&x!=='main-project.json')){
  const other=JSON.parse(fs.readFileSync('src-tauri/capabilities/'+file,'utf8'));
  assert.equal(other.permissions.includes('allow-paired-project'),false,file);
 }
 const native=fs.readFileSync('src-tauri/src/mcp_peer_ipc.rs','utf8');
 assert.match(native,/pub async fn paired_project[\s\S]*?crate::local_main\(&window\)\?/);
});

test('availability retries are bounded and cancel on close or settled status',()=>{
 const scheduled=new Map(),delays=[],cleared=[];let next=0,probes=0;
 const retry=createAvailabilityRetry(()=>{probes++;},{setTimer:(callback,delay)=>{const id=++next;scheduled.set(id,callback);delays.push(delay);return id;},clearTimer:id=>{cleared.push(id);scheduled.delete(id);}});
 retry.failed();assert.equal(scheduled.size,0);assert.equal(probes,0);
 retry.setVisible(true);assert.equal(probes,1);
 for(const delay of [200,500,1000,2000,4000]){
  retry.failed();retry.failed();assert.equal(scheduled.size,1);assert.equal(delays.at(-1),delay);
  const [id,callback]=scheduled.entries().next().value;scheduled.delete(id);callback();
 }
 assert.equal(probes,6);retry.failed();assert.equal(scheduled.size,0);
 retry.setVisible(false);retry.setVisible(true);retry.failed();assert.equal(scheduled.size,1);retry.settled();assert.equal(scheduled.size,0);
 retry.failed();assert.equal(scheduled.size,1);retry.close();assert.equal(scheduled.size,0);retry.setVisible(true);retry.failed();assert.equal(scheduled.size,0);assert.ok(cleared.length>=2);
});
function availabilityFixture(invoke){
 const nodes=new Map();let changed=null,pagehide=null,peerCalls=0;
 const element=()=>{const classes=new Set(['hidden']);return {children:[],replaceChildren(...rows){this.children=rows;},append(...rows){this.children.push(...rows);},classList:{contains:k=>classes.has(k),add:k=>classes.add(k),remove:k=>classes.delete(k),toggle:(k,v)=>{if(v)classes.add(k);else classes.delete(k);}}};};
 const get=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);};
 const doc={getElementById:get,createElement:element,defaultView:{MutationObserver:class{constructor(cb){changed=cb;}observe(){}disconnect(){}},addEventListener:(name,cb)=>{if(name==='pagehide')pagehide=cb;}}};
 const view=mountPairedProjectView({doc,api:{pairedProject:invoke},peerApi:{pairedPeer:async()=>{peerCalls++;throw Error('Unexpected peer call');}}});
 return {view,get,open:()=>{get('lanWebPanel').classList.remove('hidden');changed();},close:()=>{get('lanWebPanel').classList.add('hidden');changed();},pagehide:()=>pagehide(),peerCalls:()=>peerCalls};
}
async function waitFor(predicate){
 const until=Date.now()+2000;while(!predicate()&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,20));
 assert.ok(predicate(),'bounded availability witness did not settle');
}
test('cold owner rejection retries status while LAN open and reveals native button without peer action',async()=>{
 let calls=0;
 const f=availabilityFixture(request=>{assert.deepEqual(request,{action:'status'});calls++;if(calls===1)throw Error('transient main load');return Promise.resolve({supported:true});});
 assert.equal(calls,0);f.open();
 try{await waitFor(()=>calls===2&&!f.get('lanProjectPeerBtn').classList.contains('hidden'));assert.equal(f.peerCalls(),0);}finally{f.pagehide();}
});
test('explicit unsupported response does not repeatedly probe or initialize account',async()=>{
 let calls=0;
 const f=availabilityFixture(async request=>{assert.deepEqual(request,{action:'status'});calls++;return {supported:false};});
 f.open();try{await waitFor(()=>calls===1);await f.view.refreshAvailability();f.close();f.open();await f.view.refreshAvailability();assert.equal(calls,1);assert.equal(f.peerCalls(),0);assert.ok(f.get('lanProjectPeerBtn').classList.contains('hidden'));}finally{f.pagehide();}
});
