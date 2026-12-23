(()=>{'use strict';
const invoke=window.__TAURI__?.core?.invoke;
if(!invoke)return;
const rpc=(op,request={})=>invoke('main_hot_fixture_rpc',{op,request});
const key='dkds-main-hot-isolated-profile-sentinel';
const trace=(stage,detail='')=>{void rpc('trace',{stage,detail:String(detail).slice(0,240)}).catch(()=>{});};
window.addEventListener('error',event=>trace('script-error',event.message||'unidentified'));
window.addEventListener('unhandledrejection',event=>trace('unhandled-rejection',event.reason?.message||event.reason||'unidentified'));
trace('bridge-loaded');
let ownerController=null,candidateController=null,callback=null,currentOwner=null,bootstrap=null,published=false;
const same=(a,b)=>!!a&&!!b&&['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'].every(k=>a[k]===b[k]);
function dispatchOwner(owner,f){if(currentOwner)throw Error('Main owner dispatch already active');currentOwner=owner;try{return f();}finally{currentOwner=null;}}
async function denied(){
 try{await invoke('tcp_open',{request:{host:'127.0.0.1',port:1,connectTimeoutMs:50}});return false;}
 catch(error){return String(error?.message||error).includes('Main hot staged or preview owner has no native data/device rights');}
}
async function getBootstrap(){
 trace('bootstrap-start');
 try{bootstrap=await rpc('bootstrap');trace('bootstrap-complete',bootstrap?.phase||'ordinary-original');return bootstrap;}
 catch(error){trace('bootstrap-error',error?.message||error);throw error;}
}
async function reportPreview(receipt){
 if(!bootstrap||bootstrap.phase!=='preview'||!same(receipt.owner,bootstrap.owner))return false;
 const isolated=localStorage.getItem(key)===null;
 localStorage.setItem(key,'isolated-preview');
 return await rpc('preview-ready',{receipt,isolated,tcpDenied:await denied()})===true;
}
async function reportReady(receipt){
 if(!bootstrap||!['restore','rollback'].includes(bootstrap.phase)||!same(receipt.owner,bootstrap.owner)||!candidateController||!callback)return false;
 if(await rpc('ready',{receipt,oldProfile:localStorage.getItem(key)==='original-profile',tcpDenied:await denied(),inert:document.body.inert})!==true)return false;
 const request={owner:bootstrap.owner,ticket:bootstrap.ticket,checkpointReceipt:bootstrap.checkpoint.receipt,...(bootstrap.phase==='rollback'?{rollbackOfTicket:bootstrap.rollbackOfTicket}:{})};
 const rollback=async()=>{
   if(bootstrap.phase==='rollback'||candidateController.rollback(request)!==true)return false;
   if(await denied()!==true||document.body.inert!==true)return false;
   return await rpc('rollback',{...request,ack:true})===true;
 };
 if(candidateController.commit(request)!==true)return rollback();
 if(await rpc('commit-ack',{...request,ack:true})!==true)return false;
 if(await denied()!==true||document.body.inert!==true)return false;
 if(candidateController.publish(request)!==true)return rollback();
 if(await denied()!==true||document.body.inert!==true)return false;
 if(await rpc('publish-ack',{...request,ack:true})!==true)return false;
 published=true;
 if(callback()!==true){published=false;return false;}
 return true;
}
async function runFixture(scope){
 if(!ownerController||bootstrap)throw Error('Main owner controller unavailable');
 trace('original-scope-start');const owner=await rpc('old-scope',scope);
 let lease=dispatchOwner(owner,()=>ownerController.prepare(owner));
 if(lease?.ready===false)lease=dispatchOwner(owner,()=>ownerController.prepare(owner));
 if(!lease?.ready||!same(lease.owner,owner))throw Error('Main cooperative lease refused '+JSON.stringify(lease));
 const args={owner,leaseId:lease.leaseId};
 try{
    const checkpoint=dispatchOwner(owner,()=>ownerController.checkpoint(args));trace('old-checkpoint-captured');
    localStorage.setItem(key,'original-profile');
    await rpc('checkpoint',checkpoint);
    const deadline=Date.now()+30000;
    for(;;){
       if(Date.now()>deadline)throw Error('Main hidden preview Ready timed out');
       const status=await rpc('status');
       if(status.phase==='preview-ready')break;
       await new Promise(resolve=>setTimeout(resolve,100));
    }
    const proof={...args,receipt:checkpoint.receipt};
    if(dispatchOwner(owner,()=>ownerController.verifyCheckpoint(proof))!==true)throw Error('Main pre-reload checkpoint changed');
    trace('reload-request');await rpc('reload',{...proof,verified:true});
 }catch(error){
    dispatchOwner(owner,()=>ownerController.release(args));throw error;
 }
}
window.DKDSTauriMainHotUpdateHost=Object.freeze({
 getMainHotUpdateBootstrap:getBootstrap,
 currentMainHotUpdateCandidate:()=>bootstrap,
 currentMainHotUpdateOwner:()=>currentOwner,
 configureMainHotUpdateOwner(c){if(ownerController)throw Error('Duplicate main owner controller');ownerController=c;},
 configureMainHotUpdateCandidate(c,onPublished){if(candidateController||!bootstrap)throw Error('Main candidate scope unavailable');candidateController=c;callback=onPublished;},
 trace,reportMainHotUpdatePreviewReady:reportPreview,reportMainHotUpdateReady:reportReady,
 isMainHotUpdatePublished:()=>published,
 // The native endpoint refuses every operation outside the isolated hosted fixture.
 runFixture
});
})();
