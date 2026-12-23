'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../src/core/host/tauri-main-hot-official-host.js'),'utf8');
const owner={pluginId:'com.dkts.keithley-4200',ownerId:'main',projectId:'p',tabId:'t',activityId:'dkts-keithley-4200',sessionId:'new',documentGeneration:'new-doc',version:'0.8.265'};
const before={...owner,sessionId:'old',documentGeneration:'old-doc',version:'0.8.264'};
const descriptor={kind:'main-workspace',phase:'restore',publicationProtocol:'private-ack-v1',visibilityProtocol:'durable-ui-v1',ticket:'ticket',owner,previousOwner:before,pending:{version:owner.version,packageDigest:'b'.repeat(64)},checkpoint:{owner:before,leaseId:'lease',receipt:'checkpoint',digest:'d'.repeat(64),snapshot:{}}};
function context({protocol=descriptor.publicationProtocol,fail='',lost=[],shipping=false}={}){
 const calls=[],markers=[],seen=new Set(),state={};
 const invoke=async(name,{operation,request})=>{
   assert.equal(name,'official_main_hot_rpc');calls.push(operation);
   if(operation==='bootstrap')return {...descriptor,publicationProtocol:protocol};
   if(lost.includes(operation)&&!seen.has(operation)){seen.add(operation);throw Error('lost native reply');}
   if(operation===fail)return false;
   return true;
 };
 const window={__TAURI__:{core:{invoke},window:{getCurrentWindow:()=>({label:'main'})}},DKDSPlugins:{events:{emit(){}}}};
 const sandbox={window,location:{search:shipping?'?dkdsNativeOwner=1&dkdsMainHot=nonce':'?dkdsMainHot=nonce',pathname:'/src/index.html'},history:{state:{},replaceState(_state,_unused,url){calls.push('normalize');state.url=url;}},URLSearchParams,TextEncoder,queueMicrotask,setTimeout:fn=>global.setTimeout(fn,0)};
 vm.runInNewContext(source,sandbox);const bridge=window.DKDSTauriMainHotUpdateHost;
 const mark=label=>{calls.push(label);markers.push([label,bridge.isMainHotUpdatePrivateMarker(),bridge.isMainHotUpdatePublished(),bridge.isMainHotUpdateVisibilityAuthorized(),bridge.isMainHotUpdateUiFinalized(),bridge.isMainHotUpdateUiRevealed(),bridge.isMainHotUpdateUiDelivered()]);};
 const ctrl={commit(){calls.push('commit-local');return true;},publish(){calls.push('publish-local');return true;},rollback(){calls.push('rollback-local');return true;}};
 const configure=()=>bridge.configureMainHotUpdateCandidate(ctrl,()=>{mark('previsible');return fail!=='previsible';},()=>{mark('private');return fail!=='private';},()=>{const label=bridge.isMainHotUpdateUiDelivered()?'reveal':bridge.isMainHotUpdateUiRevealed()?'deliver-visible':bridge.isMainHotUpdateUiFinalized()?'finalize-visible':'prepare-visible';mark(label);return fail!==label;});
 return {bridge,calls,markers,configure,state};
}
test('exact private, native publication, visibility authorization and final acknowledgement remain distinct; lost replies do not replay local callbacks',async()=>{
 const c=context({lost:['ui-release-ack','ui-visibility-authorize','ui-finalized-authorize','ui-reveal-authorize','ui-delivery-ack']});await c.bridge.getMainHotUpdateBootstrap();c.configure();
 assert.equal(await c.bridge.reportMainHotUpdateReady({owner}),true);
 assert.deepEqual(c.markers,[['private',true,false,false,false,false,false],['previsible',false,true,false,false,false,false],['prepare-visible',false,true,true,false,false,false],['finalize-visible',false,true,true,true,false,false],['deliver-visible',false,true,true,true,true,false],['reveal',false,true,true,true,true,true]]);
 for(const name of ['ui-release-ack','ui-visibility-authorize','ui-finalized-authorize','ui-reveal-authorize','ui-delivery-ack'])assert.equal(c.calls.filter(x=>x===name).length,2);
 assert.ok(c.calls.indexOf('private')<c.calls.indexOf('ui-release-ack')&&c.calls.indexOf('previsible')<c.calls.indexOf('ui-visibility-authorize')&&c.calls.indexOf('prepare-visible')<c.calls.indexOf('ui-finalized-authorize')&&c.calls.indexOf('finalize-visible')>c.calls.lastIndexOf('ui-finalized-authorize')&&c.calls.indexOf('finalize-visible')<c.calls.indexOf('ui-reveal-authorize')&&c.calls.indexOf('deliver-visible')>c.calls.lastIndexOf('ui-reveal-authorize')&&c.calls.indexOf('deliver-visible')<c.calls.indexOf('ui-delivery-ack')&&c.calls.indexOf('reveal')>c.calls.lastIndexOf('ui-delivery-ack'));
});
test('private callback refusal never emits native final ACK or local reveal',async()=>{
 const c=context({fail:'private'});await c.bridge.getMainHotUpdateBootstrap();c.configure();assert.equal(await c.bridge.reportMainHotUpdateReady({owner}),false);
 assert.ok(c.calls.includes('ui-release-failure'));assert.ok(!c.calls.includes('ui-release-ack'));assert.ok(!c.calls.includes('reveal'));assert.equal(c.bridge.isMainHotUpdatePublished(),false);
});
test('visibility prepare failure remains nonterminal and reports reconciliation; no visible ACK or reveal',async()=>{
 const c=context({fail:'prepare-visible'});await c.bridge.getMainHotUpdateBootstrap();c.configure();assert.equal(await c.bridge.reportMainHotUpdateReady({owner}),false);
 assert.ok(c.calls.includes('ui-visible-failure'));assert.ok(!c.calls.includes('ui-delivery-ack'));assert.equal(c.bridge.isMainHotUpdatePublished(),false);assert.equal(c.bridge.isMainHotUpdateUiFinalized(),false);
});
test('missing or unknown authenticated private publication protocol refuses bootstrap',async()=>{
 const c=context({protocol:'legacy'});await assert.rejects(()=>c.bridge.getMainHotUpdateBootstrap(),/private publication protocol/);assert.equal(c.bridge.currentMainHotUpdateCandidate(),null);
});

test('exact final reveal failure reports reconciliation without replaying provider hooks',async()=>{const c=context({fail:'reveal'});await c.bridge.getMainHotUpdateBootstrap();c.configure();assert.equal(await c.bridge.reportMainHotUpdateReady({owner}),false);assert.ok(c.calls.includes('ui-finalized-authorize','ui-reveal-authorize','ui-delivery-ack'));assert.ok(c.calls.includes('ui-reveal-failure'));assert.equal(c.calls.filter(x=>x==='prepare-visible').length,1);assert.equal(c.bridge.isMainHotUpdateUiFinalized(),false);});

test('ordinary startup finalization failure never persists terminal visible ACK or reveals',async()=>{const c=context({fail:'finalize-visible'});await c.bridge.getMainHotUpdateBootstrap();c.configure();assert.equal(await c.bridge.reportMainHotUpdateReady({owner}),false);assert.ok(c.calls.includes('ui-finalized-authorize'));assert.ok(c.calls.includes('ui-visible-failure'));assert.ok(!c.calls.includes('ui-delivery-ack'));assert.ok(!c.calls.includes('reveal'));});

test('actual ordinary startup delivery failure leaves native final authorization but no terminal visibility ack or reveal',async()=>{const c=context({fail:'deliver-visible'});await c.bridge.getMainHotUpdateBootstrap();c.configure();assert.equal(await c.bridge.reportMainHotUpdateReady({owner}),false);assert.ok(c.calls.includes('ui-reveal-authorize'));assert.ok(c.calls.includes('ui-visible-failure'));assert.ok(!c.calls.includes('ui-delivery-ack'));assert.ok(!c.calls.includes('reveal'));});

test('shipping native-project-sharing base query survives one-use hot nonce normalization',async()=>{const c=context({shipping:true});await c.bridge.getMainHotUpdateBootstrap();c.configure();assert.equal(await c.bridge.reportMainHotUpdateReady({owner}),true);assert.equal(c.state.url,'/src/index.html?dkdsNativeOwner=1');});

function queuedContext({scope=null,sourceReply=null,sourceError=false,preflightReply=null,configure=true}={}){
 const calls=[];let resolveSource;
 const sourceWait=sourceReply==='pending'?new Promise(resolve=>{resolveSource=resolve;}):null;
 const invoke=async(name,{operation,request})=>{assert.equal(name,'official_main_hot_rpc');calls.push({operation,request});
   if(operation==='source'){if(sourceError)throw Error('source failed before owner');if(sourceWait)return sourceWait;return sourceReply;}
   if(operation==='cancel-queued'||operation==='abort-source')return true;
   throw Error('Unexpected native queued operation: '+operation);
 };
 const window={__TAURI__:{core:{invoke},window:{getCurrentWindow:()=>({label:'main'})}},DKDSPlugins:{events:{emit(){}}},DKDSCapabilities:{invoke:async()=>null}};
 vm.runInNewContext(source,{window,location:{search:'',pathname:'/src/index.html'},history:{},URLSearchParams,TextEncoder,queueMicrotask,setTimeout});
 let bridge=window.DKDSTauriMainHotUpdateHost;
 if(configure)bridge.configureMainHotUpdateOwner({currentScope:()=>scope,preflight:()=>preflightReply,cancelPreflight:()=>({state:'released'})});
 return {bridge,calls,resolveSource};
}
async function waitCalls(c,n){const deadline=Date.now()+1000;while(c.calls.length<n&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));assert.equal(c.calls.length,n);}
const queuedScope={pluginId:before.pluginId,version:before.version,projectId:before.projectId,tabId:before.tabId,activityId:before.activityId};
test('undelivered exact queued approval defers when owner controller or current source scope is unavailable',async()=>{
 for(const config of [{configure:false},{scope:null}]){
   const c=queuedContext(config);c.bridge.acceptNativeApply('old-token');await waitCalls(c,1);
   assert.equal(c.calls[0].operation,'cancel-queued');assert.equal(c.calls[0].request.token,'old-token');assert.equal(c.calls[0].request.reason,'owner-changed');
 }
});
test('source rejection before owner assignment cannot leave queued hotPending forever',async()=>{
 const c=queuedContext({scope:queuedScope,sourceError:true});c.bridge.acceptNativeApply('source-token');await waitCalls(c,2);
 assert.deepEqual(c.calls.map(x=>x.operation),['source','cancel-queued']);assert.equal(c.calls[1].request.token,'source-token');assert.equal(c.calls[1].request.reason,'unknown-resource-scope');
});
test('duplicate native delivery cannot cancel an already running apply; null native source only closes same queued token',async()=>{
 const c=queuedContext({scope:queuedScope,sourceReply:'pending'});c.bridge.acceptNativeApply('first');await waitCalls(c,1);
 c.bridge.acceptNativeApply('duplicate');await new Promise(resolve=>setTimeout(resolve,25));assert.equal(c.calls.length,1);
 c.resolveSource(null);await waitCalls(c,2);assert.deepEqual(c.calls.map(x=>x.operation),['source','cancel-queued']);assert.equal(c.calls[1].request.token,'first');
});
test('once exact native source returned, local preflight refusal uses source abort not queued cancellation or reserve',async()=>{
 const c=queuedContext({scope:queuedScope,sourceReply:{owner:before},preflightReply:{ready:false,reason:'deferred-active',blockedPluginId:'builtin.status-monitor',providerId:'builtin.status-monitor',providerReason:'STATUS_POLL_INFLIGHT',providerRetryable:true}});
 c.bridge.acceptNativeApply('source-owned');await waitCalls(c,2);
 assert.deepEqual(c.calls.map(x=>x.operation),['source','abort-source']);const request=c.calls[1].request;assert.equal(request.token,'source-owned');assert.equal(request.owner.sessionId,before.sessionId);assert.equal(request.reason,'local-active');assert.equal(request.diagnostic.phase,'preflight');assert.equal(request.diagnostic.blockedPluginId,'builtin.status-monitor');assert.equal(request.retry.providerReason,'STATUS_POLL_INFLIGHT');
});

test('preview diagnostics are exact native label and finite stage/field codes only',async()=>{
 const calls=[];
 function bridge(label){
   const window={__TAURI__:{core:{invoke:async(name,args)=>{calls.push({name,args});return true;}},window:{getCurrentWindow:()=>({label})}}};
   vm.runInNewContext(source,{window,setTimeout,queueMicrotask,URLSearchParams});return window.DKDSTauriMainHotUpdateHost;
 }
 assert.equal(bridge('main').reportMainHotUpdateDiagnostic('preview-entry'),false);
 assert.equal(bridge('dkds-main-hot-preview-forged').reportMainHotUpdateDiagnostic('preview-entry'),false);
 const p=bridge('dkds-main-hot-preview-'+'a'.repeat(48));
 assert.equal(p.reportMainHotUpdateDiagnostic('raw-path'),false);
 assert.equal(p.reportMainHotUpdateDiagnostic('preview-entry','dataModel'),false);
 assert.equal(p.reportMainHotUpdateDiagnostic('preview-snapshot-mismatch','/raw/path'),false);
 assert.equal(await p.reportMainHotUpdateDiagnostic('preview-entry'),true);
 assert.equal(await p.reportMainHotUpdateDiagnostic('preview-snapshot-mismatch','dataModel'),true);
 assert.equal(calls.length,2);assert.equal(calls[0].name,'official_main_hot_rpc');assert.equal(calls[0].args.operation,'preview-diagnostic');
 assert.equal(calls[1].args.request.stage,'preview-snapshot-mismatch');assert.equal(calls[1].args.request.field,'dataModel');
});
