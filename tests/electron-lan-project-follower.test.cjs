'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),http=require('node:http'),vm=require('node:vm');
const {EventEmitter}=require('node:events'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),entry=path.join(root,'src','index.html');
const {create,sameEntry}=require('../desktop/main-modules/lan-project-owner');
const {install}=require('../src/app/modules/electron-lan-project-owner');
const {LanWebServer}=require('../desktop/lan-web-server');
const {projection}=require('../desktop/lan-project-follower');
const source=fs.readFileSync(path.join(root,'src/core/data/model.js'),'utf8');
function fake(){
 const page={location:{protocol:'file:',pathname:'/src/index.html'},electronAPI:{isElectronApp:true}};page.top=page;
 const context=vm.createContext({window:page,console,TextEncoder,queueMicrotask});
 vm.runInContext(fs.readFileSync(path.join(root,'src/core/data/table-owner-feed.js'),'utf8'),context);
 vm.runInContext(source,context);
 const data=page.DKDSData,store=data.createStore();
 const add=(id,values)=>store.publish(data.createTable({
  id,name:'PRIVATE_CAPTURED_NAME',semanticType:'science.transport.iv',
  metadata:{instrument:'KI4200A',rawInstrumentResponse:true,acquisition:{provenance:'source',runId:'one'},dktsRun:{provenance:'kxci-native-acquisition'},dktsScope:{pageId:'test',routineId:'flow'}},
  columns:[{id:'V',key:'drainVoltageV',name:'Vd',unit:'V',values},{id:'Raw',key:'rawKxci',name:'secret',values:[555555,555555]}]
 }),{},'dkts-kxci-publish');
 add('table',[1,2]);
 let scope={projectId:'live-project',tabId:'tab',mount:1},allowed=true,live=true,loading=false,hook=null;
 const settings={routines:[{id:'flow',name:'Original flow'}],pages:[{id:'test',routineId:'flow',name:'Original test',template:'smu-list-pulse'}]};
 assert.equal(install({win:page,readScope:()=>scope,current:()=>{const old=scope;return ()=>scope===old;},store:()=>store,settings:()=>settings}),true);
 assert.equal(install({win:page,readScope:()=>scope,current:()=>()=>true,store:()=>store,settings:()=>settings}),false);
 const frame={url:pathToFileURL(entry).href},wc=new EventEmitter(),win=new EventEmitter();
 wc.mainFrame=frame;wc.isDestroyed=()=>!live;wc.isLoadingMainFrame=()=>loading;wc.executeJavaScript=async js=>{const result=vm.runInContext(js,context);if(hook)await hook(js);return result;};
 win.webContents=wc;win.isDestroyed=()=>!live;
 const broker=create({primary:()=>win,accept:()=>{if(!allowed)throw Error('held');},entry,timeoutMs:100});
 return {win,wc,frame,broker,settings,store,add,scope:()=>scope,change:()=>{scope={...scope,mount:scope.mount+1};},setAllowed:v=>{allowed=v;},setLoading:v=>{loading=v;},setHook:fn=>{hook=fn;}};
}
const fetchIndex={kind:'index',cursor:{offset:0,revision:null}};
const fetchFlows={kind:'workflows',cursor:{offset:0,revision:null}};
test('exact Electron owner denies child/auxiliary/external/staged document and stale navigation',async()=>{
 const f=fake(),event={sender:f.wc,senderFrame:f.frame};
 assert.equal(f.broker.fromEvent(event),f.win);
 assert.equal(f.broker.fromEvent({sender:f.wc,senderFrame:{...f.frame}}),null);
 assert.equal(f.broker.fromEvent({sender:{},senderFrame:f.frame}),null);
 f.setAllowed(false);assert.equal(f.broker.fromEvent(event),null);assert.equal(await f.broker.capture(f.win),null);f.setAllowed(true);
 const oldUrl=f.frame.url;f.frame.url='http://127.0.0.1/src/index.html';assert.equal(await f.broker.capture(f.win),null);f.frame.url=oldUrl;
 const owner=await f.broker.capture(f.win);assert.ok(owner);
 assert.equal((await owner.read(fetchFlows)).status,200);
 f.wc.emit('did-start-navigation');f.setLoading(true);assert.equal(owner.live(),false);assert.equal((await owner.read(fetchIndex)).status,403);assert.equal(await f.broker.capture(f.win),null);
 f.setLoading(false);f.wc.emit('did-navigate');f.wc.emit('did-finish-load');
 const fresh=await f.broker.capture(f.win);assert.ok(fresh);f.change();
 assert.equal((await fresh.read(fetchIndex)).status,403);assert.equal(fresh.live(),false);
});
test('actual bounded Core projection cannot send stale in-flight rows after mount switch or malformed schema',async()=>{
 const f=fake(),owner=await f.broker.capture(f.win);
 const index=(await owner.read(fetchIndex)).payload,t=index.tables[0];
 assert.equal(t.name,'Original flow · Original test · 4200A');
 assert.deepEqual(t.columns.map(c=>c.id),['V']);
 assert.equal(t.omittedColumnCount,1);
 const q={kind:'rows',range:{artifactId:t.id,lifetime:t.lifetime,revision:t.revision,start:0,limit:100}};
 assert.deepEqual((await owner.read(q)).payload.values,[[1],[2]]);
 f.settings.pages[0].name='Renamed test';assert.equal((await owner.read(fetchFlows)).payload.rows[0].test.name,'Renamed test');
 assert.equal((await owner.read({...q,range:{...q.range,revision:t.revision+1}})).status,409);
 f.setHook(async js=>{if(js.includes('"kind":"rows"'))f.change();});
 assert.equal((await owner.read(q)).status,403);
 assert.equal(owner.live(),false);
 const remote={top:null,location:{protocol:'http:',pathname:'/src/index.html'},electronAPI:{isElectronApp:true}};remote.top=remote;
 assert.equal(install({win:remote}),false);assert.equal(remote.__DKDSElectronProjectProjection,undefined);
});
test('native paired owner supplies only exact post-validated header and retires on scope change',async()=>{
 const f=fake(),owner=await f.broker.capture(f.win);assert.equal(await owner.attest(),true);
 const table=(await owner.read(fetchIndex)).payload.tables[0];
 const q={kind:'rows',range:{artifactId:table.id,lifetime:table.lifetime,revision:table.revision,start:0,limit:100}};
 const http=await owner.read(q);assert.deepEqual(Object.keys(http).sort(),['payload','status']);
 const paired=await owner.readPaired(q);assert.deepEqual(paired.header,{...table,name:'4200A 数值表'});assert.deepEqual(paired.payload,http.payload);
 assert.doesNotMatch(JSON.stringify(paired),/PRIVATE_CAPTURED|555555/);
 f.setHook(async js=>{if(js.includes('"kind":"rows"'))f.change();});
 const revoked=await owner.readPaired(q);assert.equal(revoked.status,403);assert.equal(revoked.payload,undefined);assert.equal(revoked.header,undefined);
 assert.equal(await owner.attest(),false);assert.equal(owner.live(),false);
});
test('shared exact native document serializes overlapping local and paired projections and attestations',async()=>{
 const f=fake(),local=await f.broker.capture(f.win),paired=await f.broker.capture(f.win);
 assert.ok(local&&paired);
 let entered,release;const started=new Promise(resolve=>{entered=resolve;}),hold=new Promise(resolve=>{release=resolve;});
 let held=false,active=0,peak=0;
 f.setHook(async js=>{
  active++;peak=Math.max(peak,active);
  try{if(!held&&js.includes('"kind":"index"')){held=true;entered();await hold;}}
  finally{active--;}
 });
 const localRead=local.read(fetchIndex);await started;
 const pairedRead=paired.readPaired(fetchFlows);
 release();
 assert.equal((await localRead).status,200);assert.equal((await pairedRead).status,200);
 assert.equal(peak,1);assert.equal(local.live(),true);assert.equal(paired.live(),true);
 held=false;
 let enter2,release2;const started2=new Promise(resolve=>{enter2=resolve;}),hold2=new Promise(resolve=>{release2=resolve;});
 f.setHook(async js=>{if(!held&&js.includes('"kind":"index"')){held=true;enter2();await hold2;}});
 const reading=local.read(fetchIndex);await started2;
 const attesting=paired.attest();release2();
 assert.equal((await reading).status,200);assert.equal(await attesting,true);
});
test('bounded native document contention reports busy without invalidating a different exact lease',async()=>{
 const f=fake(),owners=[];
 for(let i=0;i<7;i++)owners.push(await f.broker.capture(f.win));
 assert.ok(owners.every(Boolean));
 let enter,release;const start=new Promise(resolve=>{enter=resolve;}),hold=new Promise(resolve=>{release=resolve;});let held=false;
 f.setHook(async js=>{if(!held&&js.includes('"kind":"index"')){held=true;enter();await hold;}});
 const original=owners[0].read(fetchIndex);await start;
 const waiting=owners.slice(1,6).map(owner=>owner.readPaired(fetchFlows));
 assert.equal((await waiting[4]).status,503);assert.equal(owners[5].live(),true);
 const timed=await Promise.all(waiting.slice(0,4));
 assert.deepEqual(timed.map(x=>x.status),[503,503,503,503]);
 assert.equal((await original).status,403);assert.equal(owners[0].live(),false);
 assert.ok(owners.slice(1).every(owner=>owner.live()));
 release();
 await new Promise(resolve=>setImmediate(resolve));
 f.setHook(null);
 assert.equal((await owners[5].readPaired(fetchFlows)).status,200);
 assert.equal(await owners[6].attest(),true);
});
test('native validation rejects extra/private response fields and wrong row shape',async()=>{
 const f=fake(),owner=await f.broker.capture(f.win);
 const original=f.wc.executeJavaScript;
 f.wc.executeJavaScript=async js=>{
  const value=await original(js);if(!value||!js.includes('"kind":"index"'))return value;
  const envelope=JSON.parse(value);envelope.payload.privateSettings='DO NOT SHARE';return JSON.stringify(envelope);
 };
 const result=await owner.read(fetchIndex);
 assert.equal(result.status,403);assert.equal(owner.live(),false);assert.equal(result.payload,undefined);
});
async function freePort(){
 const s=net.createServer();await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});
 const port=s.address().port;await new Promise(resolve=>s.close(resolve));return port;
}
test('actual paired localhost HTTP service defaults to current project, exact grants and committed data only',async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-electron-project-'));
 const app={getAppPath:()=>root,getPath:()=>tmp,getVersion:()=> 'proof'},service=new LanWebServer({app,BrowserWindow:{getAllWindows:()=>[]}});
 try{
  let discovery=0;service.discovery.start=async()=>{discovery++;};
  await service.setSettings({mode:'project',enabled:true,noKey:true,port:await freePort()});
  assert.equal(service.server.address().address,'127.0.0.1');assert.equal(discovery,0);
  const follower=service.projectFollower,origin=follower.origin,request=(route,options={})=>fetch(origin+route,{redirect:'manual',...options});
  assert.equal(service.getStatus().noKey,false);
  assert.equal((await request('/project-pair-ready')).status,303);
  assert.equal((await request('/api/desktop-project/workflows?offset=0')).status,403);
  const paired=await request('/api/pair',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:origin},body:'key='+follower.key});
  assert.equal(paired.status,303);assert.equal(paired.headers.get('location'),'/project-pair-ready');
  const raw=paired.headers.get('set-cookie');assert.match(raw,/HttpOnly; SameSite=Strict/);
  const Cookie=raw.split(';')[0],pairHeaders={Cookie};
  const ready=await request('/project-pair-ready',{headers:pairHeaders});assert.match(await ready.text(),/配对完成/);
  assert.equal((await request('/app/',{headers:pairHeaders})).status,404,'no wildcard static fallback on project service');
  assert.equal((await request('/api/desktop-project/index?offset=0',{headers:{...pairHeaders,'X-DKDS-Project-View':'f'.repeat(48)}})).status,403);
  assert.equal((await request('/?key='+follower.key)).status,409,'second browser cannot steal the existing pair');
  assert.equal((await request('/api/desktop-project/index?offset=0',{headers:{...pairHeaders,Origin:'http://unrelated.example'}})).status,403);
  const f=fake(),owner=await f.broker.capture(f.win),url=follower.grantTo(follower.paired(),owner);
  const view=new URLSearchParams(new URL(url).hash.slice(1)).get('view'),headers={Cookie,'X-DKDS-Project-View':view};
  assert.notEqual(view,Cookie.split('=')[1]);
  assert.equal((await request('/desktop-project',{headers:pairHeaders})).status,200);
  assert.equal((await request('/api/desktop-project/workflows?offset=0',{headers:{'X-DKDS-Project-View':view}})).status,403);
  const flow=await (await request('/api/desktop-project/workflows?offset=0',{headers})).json();
  assert.equal(flow.projectId,'live-project');assert.equal(flow.rows[0].test.testType,'smu-list-pulse');
  const data=await (await request('/api/desktop-project/index?offset=0',{headers})).json(),t=data.tables[0];
  const route='/api/desktop-project/rows?'+new URLSearchParams({id:t.id,lifetime:t.lifetime,revision:t.revision,start:0,limit:100});
  const values=await (await request(route,{headers})).json();
  assert.deepEqual(values.values,[[1],[2]]);assert.doesNotMatch(JSON.stringify({data,values}),/PRIVATE_CAPTURED|555555/);
  f.add('new-table',[3,4]);const advanced=await (await request('/api/desktop-project/index?offset=0',{headers})).json();
  assert.equal(advanced.total,2);assert.ok(advanced.revision>data.revision);
  assert.equal((await request('/api/desktop-project/index?offset=0&offset=0',{headers})).status,400);
  f.change();assert.equal((await request('/api/desktop-project/workflows?offset=0',{headers})).status,403);
  assert.equal((await request(route,{headers})).status,403);assert.equal(service.getStatus().sharingCurrentProject,false);
  service.regenerateKey();assert.equal((await request('/project-pair-ready',{headers:pairHeaders})).status,303);
  assert.equal((await request('/api/desktop-project/index?offset=0',{headers})).status,403);
 }finally{await service.stop();fs.rmSync(tmp,{recursive:true,force:true});}
});
test('strict read-only URL parser only accepts fixed positive bounded shape',()=>{
 for(const q of ['offset=0&offset=0','offset=8','offset=-1','offset=1&revision=9007199254740992','offset=0&secret=5'])assert.equal(projection('/api/desktop-project/index',q),null);
 assert.deepEqual(projection('/api/desktop-project/workflows','offset=32&revision=4202990926'),{kind:'workflows',cursor:{offset:32,revision:4202990926}});
 for(const q of ['id=a&lifetime=0&revision=1&start=0&limit=1','id=a&lifetime=1&revision=1&start=0&limit=101','id=a%0a&lifetime=1&revision=1&start=0&limit=1'])assert.equal(projection('/api/desktop-project/rows',q),null);
});

test('Windows native file identity tolerates a drive spelling only, not unrelated local paths',()=>{
 const expected=new URL('file:///C:/Long%20Folder/src/index.html');
 assert.equal(sameEntry(expected,new URL('file:///c:/Long%20Folder/src/index.html'),'win32'),true);
 assert.equal(sameEntry(expected,new URL('https://localhost/C:/Long%20Folder/src/index.html'),'win32'),false);
 assert.equal(sameEntry(expected,new URL('file://foreign/C:/Long%20Folder/src/index.html'),'win32'),false);
 const real=p=>p.includes('LONGFO~1')?'C:\\Long Folder\\src\\index.html':p;
 assert.equal(sameEntry(expected,new URL('file:///C:/LONGFO~1/src/index.html'),'win32',real),true);
 assert.equal(sameEntry(expected,new URL('file:///C:/other/src/index.html'),'win32',real),false);
 assert.equal(sameEntry(expected,new URL('file:///C:/long%20folder/src/index.html'),'win32',real),false);
 assert.equal(sameEntry(expected,new URL('file:///C:/Long%20Folder/src/other.html'),'win32',()=>{throw Error('not present');}),false);
 assert.equal(sameEntry(expected,new URL('file:///c:/Long%20Folder/src/index.html'),'linux'),false);
});
