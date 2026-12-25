'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {create,sameOwner}=require('../desktop/main-modules/plugin-activation-rollback');
const {createOwnerIdentity}=require('../desktop/main-modules/plugin-hot-runtime');
const {recoverActivation,finishActivation}=require('../src/core/plugins/kernel/modules/package-activation-recovery');
const {writePluginPackage}=require('../desktop/plugin-package-reader');
const {minimal}=require('../tools/sdk/format2-lab/examples');
const pkg=(version,text,stamp)=>({...minimal,manifest:{...minimal.manifest,version},files:{'plugin.js':'/* '+text+' */'},installedAt:stamp,installedPath:'fixed'});
function fixture(){
 const wc=new EventEmitter();wc.isDestroyed=()=>false;wc.mainFrame={url:'file:///fixture/src/index.html'};
 const owner={sender:wc,senderFrame:wc.mainFrame},foreign={sender:{},senderFrame:{url:wc.mainFrame.url}};
 const identify=createOwnerIdentity({primary:()=>({webContents:wc}),expectedUrl:wc.mainFrame.url,revoke:()=>{}});
 const old=pkg('1.1.0','old','2026-01-01T00:00:00.000Z'),next=pkg('1.2.0','new','2026-01-01T00:00:01.000Z');
 let selected=next,writes=0,clock=0;
 const runtime=create({identify,lookup:()=>selected,encode:writePluginPackage,now:()=>clock,
   restore:(id,previous)=>{assert.equal(id,next.manifest.id);writes++;selected=previous;return {ok:true,package:previous};}});
 return {wc,owner,foreign,identify,runtime,old,next,get selected(){return selected;},set selected(v){selected=v;},get writes(){return writes;},set clock(v){clock=v;}};
}
const reject={code:'PLUGIN_ROLLBACK_NOT_APPROVED'};
test('untrusted/old document, raw package, replay, stale exact selected revision denied; approved previous restored once',()=>{
 const f=fixture(),id=f.next.manifest.id,issue=()=>f.runtime.attach(f.owner,{...f.next,installationKind:'external',previousPackage:f.old});
 assert.throws(()=>f.runtime.rollback(f.owner,{id,package:f.old}),reject);
 let approved=issue();assert.ok(approved.rollbackToken);
 assert.throws(()=>f.runtime.rollback(f.foreign,{id,rollbackToken:approved.rollbackToken}),reject);
 assert.equal(f.runtime.finish(f.foreign,approved.rollbackToken),false);
 assert.throws(()=>f.runtime.rollback(f.owner,{id,rollbackToken:approved.rollbackToken,package:f.old}),reject);
 assert.equal(f.writes,0);
 approved=issue();f.wc.emit('did-start-navigation');
 assert.throws(()=>f.runtime.rollback(f.owner,{id,rollbackToken:approved.rollbackToken}),reject);
 approved=issue();f.selected={...f.next,installedAt:'2026-01-01T00:00:02.000Z'};
 assert.throws(()=>f.runtime.rollback(f.owner,{id,rollbackToken:approved.rollbackToken}),reject);
 f.selected=f.next;approved=issue();f.selected={...f.next,files:{'plugin.js':'/* competing */'}};
 assert.throws(()=>f.runtime.rollback(f.owner,{id,rollbackToken:approved.rollbackToken}),reject);
 f.selected=f.next;approved=issue();f.clock=120001;
 assert.throws(()=>f.runtime.rollback(f.owner,{id,rollbackToken:approved.rollbackToken}),reject);
 approved=issue();assert.equal(f.runtime.finish(f.owner,approved.rollbackToken),true);
 assert.throws(()=>f.runtime.rollback(f.owner,{id,rollbackToken:approved.rollbackToken}),reject);
 assert.equal(f.writes,0);
 approved=issue();assert.deepEqual(f.runtime.rollback(f.owner,{id,rollbackToken:approved.rollbackToken}).package,f.old);
 assert.equal(f.writes,1);assert.deepEqual(f.selected,f.old);
 assert.throws(()=>f.runtime.rollback(f.owner,{id,rollbackToken:approved.rollbackToken}),reject);
});
test('new installation rollback removes only its exact candidate; no receipt for an override or hydration',()=>{
 const f=fixture(),id=f.next.manifest.id;
 assert.equal(f.runtime.attach(f.owner,{...f.next,installationKind:'override'}).rollbackToken,undefined);
 assert.equal(f.runtime.attach(f.foreign,{...f.next,installationKind:'external'}).rollbackToken,undefined);
 const receipt=f.runtime.attach(f.owner,{...f.next,installationKind:'external',previousPackage:null});
 assert.equal(f.runtime.rollback(f.owner,{id,rollbackToken:receipt.rollbackToken}).package,null);
 assert.equal(f.selected,null);assert.equal(f.writes,1);
});
test('real renderer activation recovery submits only native receipt, does not erase existing hydration, preserves Android',async()=>{
 const id='approved',pkg={rollbackToken:'native-receipt'},old={manifest:{id,version:'old'}},log=[];
 const host={isElectronApp:true,pluginRestorePackage:async payload=>{log.push(payload);return {ok:true,package:old};},
  pluginFinishInstallRollback:token=>{log.push(token);return Promise.resolve(true);}};
 assert.deepEqual(await recoverActivation(host,pkg,id,{untrusted:'must not send'}),{restored:true,package:old});
 assert.deepEqual(log,[{id,rollbackToken:'native-receipt'}]);
 assert.deepEqual(await recoverActivation(host,{},id,old),{restored:false,package:null});
 assert.equal(log.length,1);finishActivation(host,pkg);assert.equal(log[1],'native-receipt');
 assert.deepEqual(await recoverActivation({...host,isElectronApp:false},{},id,old),{restored:true,package:old});
 assert.deepEqual(log[2],{id,package:old});
});
