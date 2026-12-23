'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {create,workspaceDigest}=require('../desktop/main-modules/main-hot-update-native');
const {sameOwner}=require('../desktop/main-modules/auxiliary-hot-owner-transport');
function fixture({busy=false,badPreview=false,failPublish=false,changed=false,failLive=false,connected=false,globalPublish=false,failGlobalBegin=false,id='org.dkds.synthetic-main',reserved=false,preflight=false,preflightBusy=false}={}){
 const root=process.cwd(),entry=path.join(root,'tests/fixtures/main.html'),old={pluginId:id,ownerId:'owner',projectId:'A',tabId:'a',activityId:'top',sessionId:'old',documentGeneration:'old-doc',version:'1.0.0'};
 const snapshot={schema:1,activeTabId:'a',activityId:'top',tabs:[
  {id:'a',projectId:'A',title:'A',dirty:true,host:{projectId:'A'},artifactRevision:1,dataModel:{artifacts:[{id:'raw',rows:[1]},{id:'transient',transient:true}]},pluginState:{[id]:{settings:1}}},
  {id:'b',projectId:'B',title:'B',dirty:false,host:{projectId:'B'},artifactRevision:2,dataModel:{artifacts:[{id:'raw-b',rows:[2]}]},pluginState:{[id]:{settings:2}}}
 ]},checkpoint={owner:old,leaseId:'lease',receipt:'receipt',snapshot};
 let globalCalls=[],connectedCalls=[],preflightCalls=[],localPreflight=false,nativeHeld=false,selected=old,phase='published',selectedInfo=null,releases=0,held=false,loads=0,previewDestroyed=0,winSeq=0;
 class W extends EventEmitter{
  constructor(){super();this.destroyed=false;this.loads=0;this.webContents=new EventEmitter();this.webContents.id=++winSeq;this.webContents.mainFrame={url:pathToFileURL(entry).href};
   this.webContents.session={webRequest:{onBeforeRequest(){}},setPermissionRequestHandler(){},setPermissionCheckHandler(){}};this.webContents.setWindowOpenHandler=()=>{};}
  isDestroyed(){return this.destroyed;}loadURL(href){this.loads++;loads++;this.webContents.emit('did-start-navigation');const url=new URL(href);assert.equal(url.pathname,pathToFileURL(entry).pathname);assert.equal(url.protocol,'file:');assert.ok(url.searchParams.get('dkdsMainHotTicket'));assert.equal(href.includes('\\'),false);this.webContents.mainFrame={url:url.href};return Promise.resolve();}
  destroy(){this.destroyed=true;previewDestroyed++;this.emit('closed');}
 }
 const main=new W(),packages={a:{manifest:{id,version:'1.0.0'},files:{}},b:{manifest:{id,version:'2.0.0'},files:{}}};
 const oldDigest='a'.repeat(64),newDigest='b'.repeat(64);
 const registry={currentOwner:()=>selected,readPackageByDigest:d=>packages[d[0]],recover:()=>({record:{phase:'published',packageDigest:oldDigest,publicationId:'baseline'}}),
 reserve:(a,b,info)=>{if(!sameOwner(a,selected))return false;selected=b;phase='reserved';selectedInfo=info;return true;},
 arm:()=>{phase='armed';return true;},finalize:()=>{phase='published';return true;},
 authorityAllows:(o,p)=>phase==='published'&&sameOwner(selected,o)&&p===(selectedInfo?.publicationId||'baseline'),
 beginMainRollback:(failed,fresh,_failedInfo,recoveryInfo)=>{if(!sameOwner(failed,selected))return false;selected=fresh;phase='reserved';selectedInfo=recoveryInfo;return true;}};
 const oldTransport={owner:()=>old,status:()=>preflight?{reserved:nativeHeld,localPending:localPreflight,requestPending:false,phase:nativeHeld?'leased':localPreflight?'local-release-ready':'idle'}:{reserved},
  localPending:()=>localPreflight,reserved:()=>nativeHeld,leaseFor:()=>nativeHeld?'lease':null,
  restoreOrdinary:(_w,identity)=>{assert.equal(identity.preflightId,'preflight');assert.equal(identity.leaseId,'lease');assert.equal(nativeHeld,true);nativeHeld=false;preflightCalls.push('ordinary');return true;},
  call:async(_w,method,args)=>{
   if(method==='preflight'){preflightCalls.push('preflight');if(preflightBusy)return {ready:false,reason:'deferred-active',targetReason:'RUNTIME_BUSY'};localPreflight=true;return {ready:true,owner:old,preflightId:'preflight'};}
   if(method==='prepare'){if(preflight){assert.equal(localPreflight,true);assert.equal(args.preflightId,'preflight');nativeHeld=true;preflightCalls.push('native-hold');}if(busy)return typeof busy==='object'?busy:{ready:false};held=true;return {ready:true,owner:old,leaseId:'lease',...(connected?{connectionAdoption:{native:'private'},connectivityAdoption:{provider:'private'}}:{})};}
   if(method==='checkpoint')return checkpoint;if(method==='verifyCheckpoint')return !changed;
   if(method==='release'){if(preflight){assert.equal(nativeHeld,false);assert.equal(localPreflight,true);localPreflight=false;preflightCalls.push('local-release');}releases++;held=false;return {state:'released'};}
  }};
 const svc=create({BrowserWindow:W,mainWindow:main,entry,preload:'restricted',appRoot:root,ownerTransport:oldTransport,registry,requiresLocalPreflight:preflight,allowSynthetic:m=>m.id===id,timeoutMs:15,...(globalPublish?{publicationHooks:{begin:c=>{globalCalls.push('begin');assert.equal(c.authorization,'source-checkpoint');assert.equal(phase,'published');return !failGlobalBegin;},arm:c=>{globalCalls.push('arm:'+c.descriptor.phase);assert.equal(phase,'armed');return true;},finalize:c=>{globalCalls.push('finalize:'+c.descriptor.phase);assert.equal(phase,'published');return true;},authorityAllows:()=>true,acknowledgeLive:c=>{globalCalls.push('live:'+c.descriptor.phase);return true;},cancelOld:()=>true,acknowledgeOld:()=>true}}:{}),...(connected?{connectionHooks:{bindLease:lease=>{assert.ok(lease.connectionAdoption&&lease.connectivityAdoption);connectedCalls.push('bind');return {connectionLeaseId:'connection',connectivityLeaseId:'provider'};},reserve:d=>{connectedCalls.push('reserve');return true;},privateReceipts:d=>({target:{private:true},foundation:{private:true}}),verifyReady:r=>r?.sessionId==='tcp',acknowledgeProvider:r=>{connectedCalls.push('ack');return r.sessionId==='tcp';},publishProvider:(r,d)=>{connectedCalls.push('publish');assert.equal(phase,'published');return r.sessionId==='tcp';},abortOld:()=>{if(preflight)preflightCalls.push('native-abort');return true;}}}:{}),
 bootDocument:async(win,phase)=>{
  const event={sender:win.webContents,senderFrame:win.webContents.mainFrame};assert.equal(svc.nativeBootstrap({...event,senderFrame:{url:pathToFileURL(entry).href}}),null);const d=svc.nativeBootstrap(event);
  assert.ok(d);assert.equal(svc.canWrite(event),false);
  let restored=JSON.parse(JSON.stringify(d.checkpoint.snapshot));if(phase==='preview'&&badPreview)restored.tabs[1].dirty=true;
  const proof={ticket:d.ticket,owner:d.owner,checkpointReceipt:d.checkpoint.receipt,workspaceDigest:d.checkpoint.digest,packageDigest:d.pending.packageDigest,snapshot:restored,restored:true,rollbackOfTicket:d.rollbackOfTicket,...(connected&&phase!=='preview'?{providerReady:{sessionId:'tcp'}}:{})};
  if(phase==='preview'){svc.previewReady(event,proof);return;}
  assert.equal(win,main);if(connected){assert.ok(d.privateReceipts.target.private);assert.equal(d.connectionLeaseId,'connection');}assert.equal(svc.ready(event,proof),true);
  win.webContents.send=(_channel,p)=>{assert.equal(svc.canWrite(event),p.method==='live');if(p.method==='connection-live')connectedCalls.push('connection-live');svc.decisionReply(event,{...p,...(connected&&p.method==='publish'?{providerReady:{sessionId:'tcp'}}:{}),result:!(failPublish&&phase==='restore'&&p.method==='publish')&&!(failLive&&p.method==='live')});};
 }});
 return {svc,main,old,pending:{version:'2.0.0',packageDigest:newDigest},oldDigest,snapshot,get selected(){return selected;},get releases(){return releases;},get held(){return held;},get previewDestroyed(){return previewDestroyed;},connectedCalls,globalCalls,preflightCalls};
}
test('isolated two-tab preview then controlled same main BrowserWindow navigation and durable publication',async()=>{
 const f=fixture(),wc=f.main.webContents,result=await f.svc.apply(f.old,f.pending,f.oldDigest);
 assert.equal(result.state,'applied');assert.equal(f.main.loads,1);assert.equal(f.main.webContents,wc);assert.equal(f.main.destroyed,false);assert.equal(f.previewDestroyed,1);
 assert.equal(result.owner.version,'2.0.0');assert.notEqual(result.owner.documentGeneration,f.old.documentGeneration);assert.equal(f.svc.canWrite({sender:wc,senderFrame:wc.mainFrame}),true);
 assert.equal(f.releases,0); // old document retired, never reauthorized
});
test('failed main local publish restores old version in fresh same-main document, never stale old authority',async()=>{
 const f=fixture({failPublish:true}),wc=f.main.webContents,result=await f.svc.apply(f.old,f.pending,f.oldDigest);
 assert.equal(result.state,'rollback');assert.equal(result.owner.version,'1.0.0');assert.notEqual(result.owner.documentGeneration,f.old.documentGeneration);
 assert.equal(f.main.loads,2);assert.equal(f.main.webContents,wc);assert.equal(f.main.destroyed,false);assert.equal(f.releases,0);
 assert.equal(f.svc.canWrite({sender:wc,senderFrame:wc.mainFrame}),true);
});
test('busy main, bad preview, or checkpoint drift never navigate old WebContents',async()=>{
 for(const options of [{busy:true},{badPreview:true},{changed:true}]){
  const f=fixture(options),result=await f.svc.apply(f.old,f.pending,f.oldDigest);
  assert.ok(['rollback','deferred-active'].includes(result.state));assert.equal(f.main.loads,0);assert.equal(f.main.destroyed,false);
  assert.equal(sameOwner(f.selected,f.old),true);
 }
});

test('lost post-finalization live acknowledgement preserves durable selected owner without old rollback',async()=>{
 const f=fixture({failLive:true}),wc=f.main.webContents,result=await f.svc.apply(f.old,f.pending,f.oldDigest);
 assert.equal(result.state,'reconcile-required');assert.equal(result.owner.version,'2.0.0');assert.equal(f.main.loads,1);assert.equal(f.main.webContents,wc);assert.equal(f.selected.version,'2.0.0');assert.equal(f.releases,0);
});

test('retained connection native provider ACK finalizes before any main SDK rights or live startup',async()=>{const f=fixture({connected:true}),result=await f.svc.apply(f.old,f.pending,f.oldDigest);assert.equal(result.state,'applied');assert.deepEqual(f.connectedCalls,['bind','reserve','ack','publish','connection-live']);assert.equal(f.svc.canWrite({sender:f.main.webContents,senderFrame:f.main.webContents.mainFrame}),true);});

test('global signed hooks begin before navigation and publish before rights, then exact live acknowledgement',async()=>{
 for(const failPublish of [false,true]){const f=fixture({globalPublish:true,failPublish}),result=await f.svc.apply(f.old,f.pending,f.oldDigest),phase=failPublish?'rollback':'restore';assert.equal(result.state,failPublish?'rollback':'applied');assert.deepEqual(f.globalCalls,['begin','arm:'+phase,'finalize:'+phase,'live:'+phase]);}
 const f=fixture({globalPublish:true,failGlobalBegin:true}),result=await f.svc.apply(f.old,f.pending,f.oldDigest);assert.equal(result.state,'reconcile-required');assert.equal(f.main.loads,0);assert.equal(f.releases,0);assert.equal(f.held,true);
});
test('native exclusive startup uses fresh staged owner for signed selected old or candidate, never grants stale owner rights',async()=>{
 for(const selectedOld of [true,false]){
  const f=fixture({globalPublish:true}),checkpoint={owner:f.old,leaseId:'lease',receipt:'receipt',snapshot:f.snapshot,digest:workspaceDigest(f.snapshot),oldPackageDigest:f.oldDigest};
  const result=await f.svc.restoreStartup({oldOwner:f.old,checkpoint,oldPending:{version:f.old.version,packageDigest:f.oldDigest},candidatePending:f.pending,selectedOld,transactionTicket:'crashed-ticket'});
  assert.equal(result.state,'recovered');assert.equal(result.owner.version,selectedOld?'1.0.0':'2.0.0');assert.notEqual(result.owner.documentGeneration,f.old.documentGeneration);assert.equal(f.main.loads,1);assert.equal(f.releases,0);
  assert.deepEqual(f.globalCalls,['arm:'+(selectedOld?'rollback':'restore'),'finalize:'+(selectedOld?'rollback':'restore'),'live:'+(selectedOld?'rollback':'restore')]);
 }
});
test('native reports only finite exact DKTS refusal and accepts retry flag only after clean release',async()=>{
 const id='com.dkts.keithley-4200';
 for(const [options,reason,retry] of [
  [{id,busy:{ready:false,targetReason:'RECOVERY_LOADING',targetRetryable:true}},'RECOVERY_LOADING',true],
  [{id,busy:{ready:false,targetReason:'DIRTY_DRAFT',targetRetryable:true}},'DIRTY_DRAFT',false],
  [{id,reserved:true,busy:{ready:false,targetReason:'RECOVERY_LOADING',targetRetryable:true}},'RECOVERY_LOADING',false],
  [{id,busy:{ready:false,targetReason:'private data',targetRetryable:true}},undefined,undefined],
  [{busy:{ready:false,targetReason:'RECOVERY_LOADING',targetRetryable:true}},undefined,undefined]
 ]){const f=fixture(options),result=await f.svc.apply(f.old,f.pending,f.oldDigest);assert.equal(result.targetReason,reason);assert.equal(result.targetRetryable,retry);assert.equal(f.main.loads,0);}
});

test('native only retries exact status-monitor poll refusal after clean release',async()=>{
 for(const [busy,reserved,expected] of [[{ready:false,providerId:'builtin.status-monitor',providerReason:'STATUS_POLL_INFLIGHT',providerRetryable:true},false,true],[{ready:false,providerId:'builtin.status-monitor',providerReason:'STATUS_POLL_INFLIGHT',providerRetryable:true},true,false],[{ready:false,providerId:'other',providerReason:'STATUS_POLL_INFLIGHT',providerRetryable:true},false,undefined],[{ready:false,providerId:'builtin.status-monitor',providerReason:'unknown',providerRetryable:true},false,undefined]]){
 const f=fixture({busy,reserved}),result=await f.svc.apply(f.old,f.pending,f.oldDigest);assert.equal(result.providerRetryable,expected);assert.equal(f.main.loads,0);}
});
test('mandatory local preflight refuses logically active source before native socket and project hold',async()=>{
 const f=fixture({id:'com.dkts.keithley-4200',connected:true,preflight:true,preflightBusy:true});
 const result=await f.svc.apply(f.old,f.pending,f.oldDigest);assert.equal(result.state,'deferred-active');assert.equal(result.targetReason,'RUNTIME_BUSY');
 assert.deepEqual(f.preflightCalls,['preflight']);assert.deepEqual(f.connectedCalls,[]);assert.equal(f.main.loads,0);assert.equal(f.held,false);
});
test('failed isolated preview restores native old authority before releasing the local preflight on both production scopes',async()=>{
 for(const connected of [false,true]){
  const f=fixture({id:'com.dkts.keithley-4200',connected,preflight:true,badPreview:true});
  const result=await f.svc.apply(f.old,f.pending,f.oldDigest);assert.equal(result.state,'rollback');assert.equal(f.main.loads,0);assert.equal(f.held,false);
  assert.deepEqual(f.preflightCalls,['preflight','native-hold',...(connected?['native-abort']:[]),'ordinary','local-release']);
 }
});

test('only exact connectivity preflight transient reasons are retried after local/native clean release',async()=>{
 for(const [providerId,providerReason,expected] of [['builtin.connectivity-center','local-operations-in-flight',true],['builtin.connectivity-center','local-callbacks-pending',true],['builtin.connectivity-center','local-ai-task-active',undefined],['foreign','local-operations-in-flight',undefined]]){
  const f=fixture({busy:{ready:false,providerId,providerReason,providerRetryable:true}});
  const result=await f.svc.apply(f.old,f.pending,f.oldDigest);assert.equal(result.providerRetryable,expected);assert.equal(f.main.loads,0);
 }
});
