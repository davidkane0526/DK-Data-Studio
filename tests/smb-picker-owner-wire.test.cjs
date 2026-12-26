'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{spawn}=require('node:child_process'),{once,EventEmitter}=require('node:events');
const {openOwnerWire}=require('../desktop/main-modules/smb-picker-owner-wire');
const {create:createClient}=require('../desktop/main-modules/smb-picker-owner-client');
const {install}=require('../desktop/main-modules/smb-picker-native-bindings');
const {createSmbPickerBridge}=require('../desktop/preload-modules/smb-picker-intent');
const peer=path.join(__dirname,'fixtures','smb-picker-owner-synthetic-peer.cjs'),CREATED='0123456789abcdef';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const active=child=>child.exitCode===null&&child.signalCode===null&&!child.killed;
function childPeer(mode){
 const child=spawn(process.execPath,[peer,mode],{stdio:['pipe','pipe','pipe'],windowsHide:true,shell:false,detached:false});
 child.on('error',()=>{});
 let markResolve;const marked=new Promise(resolve=>{markResolve=resolve;});
 child.stderr.on('data',bytes=>{if(String(bytes).includes('synthetic-pick-received'))markResolve(true);});
 return {child,marked};
}
async function exited(child,ms=3500){
 if(child.exitCode!==null||child.signalCode!==null)return true;
 let timer;const wait=once(child,'exit').then(()=>true,()=>false);
 try{return await Promise.race([wait,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),ms);})]);}finally{clearTimeout(timer);}
}
async function cleanup(child){
 try{child.stdin.end();}catch{}
 if(!await exited(child,300)){try{if(child.exitCode===null&&child.signalCode===null)child.kill();}catch{}}
 assert.equal(await exited(child),true,'Exact synthetic direct child should exit.');
}
async function wireFor(child,ownerLive=()=>true,fields={}){
 return openOwnerWire({child,parentPid:process.pid,parentCreated:CREATED,windowHandle:1234,childCurrent:()=>active(child),ownerCurrent:ownerLive,...fields});
}
const identity={server:'NAS',share:'Data',folder:'实验'};
test('actual child pipe witness, one-shot native selection, scoped relative list/read and cancel preserve the private grant',async()=>{
 const {child}=childPeer('normal');let wire;
 try{
  wire=await wireFor(child);await assert.rejects(wire.list(''),/先选取/);
  assert.deepEqual(await wire.pick(),identity);await assert.rejects(wire.list('../outside'),/当前 SMB/);
  await assert.rejects(wire.list('Z:\\outside'),/当前 SMB/);
  await assert.rejects(wire.list('unlisted'),/当前 SMB/);
  let rows=await wire.list('');assert.deepEqual(rows.map(x=>x.path),['Sub','sample.csv']);
  await assert.rejects(wire.read(['other.csv']),/当前 SMB/);
  await assert.rejects(wire.read(['sample.csv','sample.csv']),/当前 SMB/);
  assert.deepEqual(await wire.read(['sample.csv']),[{name:'sample.csv',base64:'YWJjZA=='}]);
  rows=await wire.list('Sub');assert.equal(rows[0].path,'Sub/read.txt');
  await assert.rejects(wire.read(['sample.csv']),/当前 SMB/);
  assert.deepEqual(await wire.read(['Sub/read.txt']),[{name:'Sub/read.txt',base64:'YWJjZA=='}]);
  assert.equal(await wire.pick(),null);assert.deepEqual(await wire.read(['Sub/read.txt']),[{name:'Sub/read.txt',base64:'YWJjZA=='}]);
  assert.deepEqual(await wire.pick(),{...identity,folder:'New'});
  await assert.rejects(wire.read(['Sub/read.txt']),/当前 SMB/);
  await wire.list('');assert.equal(await wire.revoke(),true);await assert.rejects(wire.list(''),/先选取/);
  assert.equal(await wire.finish(),true);assert.equal(await exited(child),true);
 }finally{wire?.close();await cleanup(child);}
});
test('exact parent and child witness rejects forged parent or creation/owner HWND',async()=>{
 for(const [mode,fields] of [['bad-witness',{}],['normal',{parentCreated:'1123456789abcdef'}],['normal',{windowHandle:0}]]){
  const {child}=childPeer(mode);
  try{await assert.rejects(wireFor(child,()=>true,fields));}finally{await cleanup(child);}
 }
});
test('malformed, oversized, replay/pipelined, and wrong nonce or sequence replies fail closed',async()=>{
 for(const mode of ['bad-nonce','bad-seq','duplicate','oversize','pipeline']){
  const {child}=childPeer(mode);let wire;
  try{wire=await wireFor(child);await assert.rejects(wire.pick());assert.equal(wire.current(),false);}finally{wire?.close();await cleanup(child);}
 }
});
test('unsolicited frame after valid reply retires that session before a later command',async()=>{
 const {child}=childPeer('unsolicited');let wire;
 try{wire=await wireFor(child);await wire.pick();await Promise.race([wire.done,sleep(1000)]);assert.equal(wire.current(),false);await assert.rejects(wire.list(''));}finally{wire?.close();await cleanup(child);}
});
test('only exact fixed native list rows and requested equal-order read results are released',async()=>{
 for(const mode of ['bad-list','bad-read']){
  const {child}=childPeer(mode);let wire;
  try{
   wire=await wireFor(child);await wire.pick();
   if(mode==='bad-list')await assert.rejects(wire.list(''));
   else{await wire.list('');await assert.rejects(wire.read(['sample.csv']));}
   assert.equal(wire.current(),false);
  }finally{wire?.close();await cleanup(child);}
 }
});
test('owner generation invalidates an outstanding picker reply and closes its direct child',async()=>{
 const {child}=childPeer('late');let wire,owner=true;
 try{
  wire=await wireFor(child,()=>owner);
  const pending=assert.rejects(wire.pick());await sleep(80);owner=false;
  await pending;assert.equal(wire.current(),false);assert.equal(await exited(child),true);
 }finally{wire?.close();await cleanup(child);}
});
function ownedClient(){
 const peers=[];let mode='normal';
 const client=createClient({supported:()=>true,launch:async(owner,{fresh,attach})=>{
  if(!fresh())throw Error('stale');
  const p=childPeer(mode);peers.push(p);let wire=null;
  if(!attach(p.child,()=>wire?.close())){await cleanup(p.child);throw Error('stale');}
  wire=await wireFor(p.child,()=>fresh()&&owner.live());return wire;
 }});
 const cleanupAll=async()=>{for(const p of peers)await cleanup(p.child);};
 return {client,peers,mode:value=>{mode=value;},cleanupAll};
}
function owner(document){let current=true;return {window:{},frame:{},document,live:()=>current,revoke:()=>{current=false;}};}
async function waitFor(test){for(let i=0;i<200;i++){if(test())return;await sleep(20);}throw Error('Synthetic peer did not launch.');}
test('owner client launches only on explicit pick, rejects foreign document, and retires exact child at navigation',async()=>{
 const f=ownedClient(),a=owner('one'),b=owner('two');
 try{
  assert.equal(f.client.supported(),true);assert.equal(f.peers.length,0);assert.throws(()=>f.client.list(a,''),/当前窗口/);
  const first=await f.client.pick(a);assert.deepEqual(first,identity);await f.client.list(a,'');
  assert.throws(()=>f.client.list(b,''),/当前窗口/);assert.equal(await f.client.revokeOwner(b),true);
  assert.deepEqual(await f.client.read(a,['sample.csv']),[{name:'sample.csv',base64:'YWJjZA=='}]);assert.equal(f.peers.length,1);
  a.revoke();assert.equal(await f.client.revokeOwner(a),true);assert.equal(await exited(f.peers[0].child),true);
  assert.deepEqual(await f.client.pick(b),identity);assert.equal(f.peers.length,2);
  assert.equal(await f.client.close(b),true);assert.equal(await exited(f.peers[1].child),true);
 }finally{await f.client.stopForQuit();await f.cleanupAll();}
});
test('two simultaneous trusted owner requests never launch a second helper; stale owner cannot retire a replacement',async()=>{
 const f=ownedClient(),a=owner('one'),b=owner('two');
 try{
  const results=await Promise.allSettled([f.client.pick(a),f.client.pick(a)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.peers.length,1);
  a.revoke();await f.client.revokeOwner(a);assert.equal(await exited(f.peers[0].child),true);
  assert.deepEqual(await f.client.pick(b),identity);await f.client.revokeOwner(a);assert.equal(f.peers.length,2);assert.equal(active(f.peers[1].child),true);
 }finally{await f.client.stopForQuit();await f.cleanupAll();}
});
test('update drain cancels a stuck chooser, waits for exact owned child exit, and only exact token permits relaunch',async()=>{
 const f=ownedClient(),a=owner('one');f.mode('stall');
 try{
  const pending=assert.rejects(f.client.pick(a));await waitFor(()=>f.peers.length===1);await Promise.race([f.peers[0].marked,sleep(1500)]);
  const start=Date.now(),drain=await f.client.beginUpdateDrain();await pending;
  assert.equal(drain.drained,true);assert.equal(await exited(f.peers[0].child),true);assert.ok(Date.now()-start<3000);
  assert.equal(f.client.failedUpdate(drain.token+1),false);await assert.rejects(f.client.pick(a));assert.equal(f.peers.length,1);
  assert.equal(f.client.failedUpdate(drain.token),true);f.mode('normal');assert.deepEqual(await f.client.pick(a),identity);assert.equal(f.peers.length,2);
 }finally{await f.client.stopForQuit();await f.cleanupAll();}
});
test('scope revocation during held launch prevents any stale child spawn',async()=>{
 const a=owner('one');let finish,launches=0;
 const client=createClient({supported:()=>true,launch:async(_owner,{fresh})=>{
  await new Promise(resolve=>{finish=resolve;});if(!fresh())throw Error('stale');launches++;throw Error('unexpected');
 }});
 try{
  const pending=assert.rejects(client.pick(a));await waitFor(()=>typeof finish==='function');
  a.revoke();assert.equal(await client.revokeOwner(a),true);finish();await pending;assert.equal(launches,0);
 }finally{await client.stopForQuit();}
});
function nativeBindingFixture(){
 const callbacks=new Map(),calls=[],wc=new EventEmitter(),win=new EventEmitter();win.webContents=wc;
 let frame={},primary=true;wc.mainFrame=frame;
 const events=()=>({sender:wc,senderFrame:wc.mainFrame});
 const pending={};
 const host={supported:()=>true,pick:owner=>{calls.push(['pick',owner]);return new Promise(resolve=>{pending.pick=resolve;});},
  list:async(owner,relative)=>{calls.push(['list',owner,relative]);return [];},read:async(owner,paths)=>{calls.push(['read',owner,paths]);return [];},
  revoke:async owner=>{calls.push(['revoke',owner]);return true;},close:async owner=>{calls.push(['close',owner]);return true;},
  revokeOwner:async owner=>{calls.push(['retired',owner]);return true;}};
 const fromEvent=event=>primary&&event.sender===wc&&event.senderFrame===wc.mainFrame?win:null;
 install({ipcMain:{handle:(name,fn)=>callbacks.set(name,fn)},fromEvent,host});
 return {calls,events,wc,win,pending,invoke:(name,...args)=>callbacks.get('smb:picker'+name)(...args),replace:()=>{wc.mainFrame={};},unset:()=>{primary=false;}};
}
test('main bindings attest primary top-level frame, reject unknown payload keys, and discard late result from old document',async()=>{
 const f=nativeBindingFixture();
 assert.throws(()=>f.invoke('Status',{sender:{},senderFrame:{}}));
 assert.throws(()=>f.invoke('Status',{sender:f.wc,senderFrame:{}}));
 assert.equal(f.invoke('Status',f.events()),true);assert.deepEqual(f.calls,[]);
 assert.throws(()=>f.invoke('Pick',f.events(),{path:'Z:\\Data'}));
 assert.throws(()=>f.invoke('List',f.events(),{relative:'',scope:[1]}));
 assert.throws(()=>f.invoke('Read',f.events(),{paths:['file.csv'],password:'no'}));
 const old=f.events(),pending=assert.rejects(f.invoke('Pick',old));
 await waitFor(()=>f.pending.pick);const captured=f.calls.find(x=>x[0]==='pick')[1];
 f.wc.emit('did-start-navigation',{},'file:///other',false,true);f.replace();
 assert.equal(captured.live(),false);f.pending.pick(identity);await pending;
 assert.ok(f.calls.some(x=>x[0]==='retired'&&x[1]===captured));
 await f.invoke('List',f.events(),{relative:''});const next=f.calls.find(x=>x[0]==='list')[1];assert.notEqual(next.document,captured.document);assert.equal(next.live(),true);
 f.unset();assert.throws(()=>f.invoke('Status',f.events()));assert.equal(next.live(),false);
});
test('isolated preload trusted exact Browse intent is one-use, expires, never forwards paths/credentials or other windows',async()=>{
 const invocations=[],handlers=[];let now=1000;
 const document={addEventListener:(name,callback,capture)=>{assert.equal(name,'click');assert.equal(capture,true);handlers.push(callback);}};
 const ipcRenderer={invoke:(...args)=>{invocations.push(args);return Promise.resolve(true);}};
 const click=(id,trusted,disabled=false)=>handlers[0]({isTrusted:trusted,target:{closest:()=>({id,disabled})}});
 assert.deepEqual(createSmbPickerBridge({ipcRenderer,document,eligible:false}),{});assert.equal(handlers.length,0);
 const {smbPicker}=createSmbPickerBridge({ipcRenderer,document,eligible:true,now:()=>now});
 click('dksmbNativeBrowse',false);await assert.rejects(smbPicker.pick());click('dksmbNativeBrowse',true,true);await assert.rejects(smbPicker.pick());
 click('dksmbNativeBrowse',true);await assert.rejects(smbPicker.pick({path:'Z:\\Data'}));await assert.rejects(smbPicker.pick());
 click('dksmbNativeBrowse',true);now+=1600;await assert.rejects(smbPicker.pick());
 click('dksmbNativeBrowse',true);click('other',true);await assert.rejects(smbPicker.pick());
 click('dksmbNativeBrowse',true);await smbPicker.pick();await assert.rejects(smbPicker.pick());
 assert.deepEqual(invocations,[['smb:pickerPick']]);
 await smbPicker.status();await smbPicker.list('Sub');await smbPicker.read(['Sub/read.txt']);await smbPicker.revoke();await smbPicker.close();
 assert.deepEqual(invocations.slice(1),[['smb:pickerStatus'],['smb:pickerList',{relative:'Sub'}],['smb:pickerRead',{paths:['Sub/read.txt']}],['smb:pickerRevoke'],['smb:pickerClose']]);
});
