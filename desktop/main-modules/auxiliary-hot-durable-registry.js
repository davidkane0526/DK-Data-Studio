'use strict';
// Native-only synthetic authority store. Contains package bytes and selection
// metadata, never an experiment/project file or measurement row.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {sameOwner}=require('./auxiliary-hot-owner-transport');
const {generation}=require('./plugin-hot-runtime');
const {writePluginPackage,readValidatedPluginPackageBytes}=require('../plugin-package-reader');
const digest=/^[a-f0-9]{64}$/;
const validOwner=o=>sameOwner(o,o);
const clone=x=>JSON.parse(JSON.stringify(x));
const workspace=o=>['pluginId','ownerId','projectId','tabId','activityId'].map(k=>o[k]);
const sameWorkspace=(a,b)=>validOwner(a)&&validOwner(b)&&workspace(a).every((v,i)=>v===workspace(b)[i]);
function create({directory,fsImpl=fs,nonce=crypto.randomUUID,hostSessionId=nonce(),writePackage=writePluginPackage,readPackage=readValidatedPluginPackageBytes}){
 if(typeof directory!=='string'||!path.isAbsolute(directory)||typeof hostSessionId!=='string'||!hostSessionId)throw Error('Native selection store requires a private absolute directory.');
 fsImpl.mkdirSync(directory,{recursive:true});
 const root=fsImpl.realpathSync(directory);
 if(!fsImpl.lstatSync(directory).isDirectory()||fsImpl.lstatSync(directory).isSymbolicLink())throw Error('Native selection store must not be a link.');
 const under=(name)=>path.join(root,name);
 const key=o=>{if(!validOwner(o))throw Error('Invalid native owner identity.');return crypto.createHash('sha256').update(JSON.stringify(workspace(o))).digest('hex');};
 function lock(name,fn){
  const file=under(name+'.lock');let fd=fsImpl.openSync(file,'wx');
  try{return fn();}
  finally{try{fsImpl.closeSync(fd);}finally{fsImpl.unlinkSync(file);}}
 }
 function atomic(target,bytes){
  const tmp=target+'.tmp-'+nonce();let fd=null;
  try{
   fd=fsImpl.openSync(tmp,'wx');fsImpl.writeFileSync(fd,bytes);fsImpl.fsyncSync(fd);fsImpl.closeSync(fd);fd=null;
   // Never delete the old target before replacement. A sharing violation or
   // write failure leaves the previous durable selection authoritative.
   fsImpl.renameSync(tmp,target);
  }catch(error){
   try{if(fd!==null)fsImpl.closeSync(fd);}catch{}
   try{if(fsImpl.existsSync(tmp))fsImpl.unlinkSync(tmp);}catch{}
   throw error;
  }
 }
 function readRegular(file,limit){
  const before=fsImpl.lstatSync(file);
  if(before.isSymbolicLink()||!before.isFile()||before.size<=0||before.size>limit)throw Error('Store member is not a bounded regular file.');
  const flags=fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0);
  const fd=fsImpl.openSync(file,flags);
  try{
   const first=fsImpl.fstatSync(fd),same=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
   if(!first.isFile()||!same(before,first)||first.size<=0||first.size>limit)throw Error('Store member changed before read.');
   const bytes=fsImpl.readFileSync(fd);
   if(bytes.length!==first.size||!same(first,fsImpl.fstatSync(fd)))throw Error('Store member changed during read.');
   return bytes;
  }finally{fsImpl.closeSync(fd);}
 }
 function readPackageByDigest(packageDigest){
  if(!digest.test(packageDigest||''))throw Error('Invalid versioned package digest.');
  const file=under('pkg-'+packageDigest+'.dkplugin');
  const bytes=readRegular(file,10*1024*1024),pkg=readPackage(bytes);
  if(generation(pkg)!==packageDigest)throw Error('Versioned package content digest mismatch.');
  return pkg;
 }
 function stagePackage(raw){
  const bytes=writePackage(raw),canonical=readPackage(bytes),packageDigest=generation(canonical);
  if(!digest.test(packageDigest))throw Error('Invalid canonical package digest.');
  return lock('pkg-'+packageDigest,()=>{
   const file=under('pkg-'+packageDigest+'.dkplugin');
   if(!fsImpl.existsSync(file))atomic(file,bytes);
   const pkg=readPackageByDigest(packageDigest);
   return {packageDigest,package:pkg};
  });
 }
 function pathFor(owner){return under('selection-'+key(owner)+'.json');}
 function read(owner){
  const file=pathFor(owner);if(!fsImpl.existsSync(file))return null;
  const row=JSON.parse(readRegular(file,64*1024).toString('utf8'));
  if(row?.schema!==1||!['published','reserved','armed'].includes(row.phase)||!sameWorkspace(row.current,owner)||
    !digest.test(row.packageDigest||'')||typeof row.hostSessionId!=='string'||!row.hostSessionId||
    typeof row.publicationId!=='string'||!row.publicationId||(row.workspaceDigest!==undefined&&!digest.test(row.workspaceDigest))||(row.rollbackOfTicket!==undefined&&(typeof row.rollbackOfTicket!=='string'||!row.rollbackOfTicket)))throw Error('Invalid durable selection record.');
  if(row.phase!=='published'&&(!row.previous||!sameWorkspace(row.previous.current,owner)||row.previous.phase!=='published'||
    !digest.test(row.previous.packageDigest||'')||row.previous.hostSessionId!==row.hostSessionId||typeof row.ticket!=='string'||!row.ticket||
    typeof row.checkpointReceipt!=='string'||!row.checkpointReceipt||!Number.isSafeInteger(row.artifactRevision)||row.artifactRevision<0))throw Error('Invalid provisional durable selection record.');
  return row;
 }
 function write(owner,row){atomic(pathFor(owner),Buffer.from(JSON.stringify(row)+'\n','utf8'));}
 function currentOwner(owner){return read(owner)?.current||null;}
 function initialize(owner,packageDigest,publicationId='baseline'){
  if(typeof publicationId!=='string'||!publicationId)return false;
  return lock('selection-'+key(owner),()=>{
   if(read(owner))return false;
   const pkg=readPackageByDigest(packageDigest);
   if(pkg.manifest?.id!==owner.pluginId||pkg.manifest.version!==owner.version)return false;
   write(owner,{schema:1,phase:'published',current:clone(owner),packageDigest,publicationId,hostSessionId});return true;
  });
 }
 function exact(row,owner,info){
  return !!row&&row.hostSessionId===hostSessionId&&sameOwner(row.current,owner)&&row.packageDigest===info?.packageDigest&&
    row.publicationId===info?.publicationId&&row.ticket===info?.ticket&&row.checkpointReceipt===info?.checkpointReceipt&&row.artifactRevision===info?.artifactRevision&&row.workspaceDigest===info?.workspaceDigest;
 }
 function reserve(previous,candidate,info){
  if(!sameWorkspace(previous,candidate)||previous.version===candidate.version||previous.sessionId===candidate.sessionId||
    previous.documentGeneration===candidate.documentGeneration||!digest.test(info?.packageDigest||'')||typeof info?.ticket!=='string'||!info.ticket||
    typeof info?.publicationId!=='string'||!info.publicationId||typeof info?.checkpointReceipt!=='string'||!info.checkpointReceipt||
    !Number.isSafeInteger(info?.artifactRevision)||info.artifactRevision<0||(info.workspaceDigest!==undefined&&!digest.test(info.workspaceDigest)))return false;
  return lock('selection-'+key(previous),()=>{
   const before=read(previous);if(!before||before.phase!=='published'||before.hostSessionId!==hostSessionId||!sameOwner(before.current,previous))return false;
   const pkg=readPackageByDigest(info.packageDigest);if(pkg.manifest?.id!==candidate.pluginId||pkg.manifest.version!==candidate.version)return false;
   write(previous,{schema:1,phase:'reserved',current:clone(candidate),previous:before,hostSessionId,
    packageDigest:info.packageDigest,ticket:info.ticket,publicationId:info.publicationId,checkpointReceipt:info.checkpointReceipt,artifactRevision:info.artifactRevision,...(info.workspaceDigest?{workspaceDigest:info.workspaceDigest}:{})});
   return true;
  });
 }
 function arm(candidate,info){
  return lock('selection-'+key(candidate),()=>{
   const row=read(candidate);if(!exact(row,candidate,info)||!['reserved','armed'].includes(row.phase))return false;
   if(row.phase==='armed')return true;
   write(candidate,{...row,phase:'armed'});return true;
  });
 }
 function finalize(candidate,info){
  return lock('selection-'+key(candidate),()=>{
   const row=read(candidate);if(!exact(row,candidate,info)||!['armed','published'].includes(row.phase))return false;
   if(row.phase==='published')return true;
   // Keep exact immutable checkpoint identity for idempotent final ACK replay.
   const {previous,...rest}=row;write(candidate,{...rest,phase:'published'});return true;
  });
 }
 function rollback(candidate,previous,info){
  return lock('selection-'+key(candidate),()=>{
   const row=read(candidate);
   if(!exact(row,candidate,info)||!['reserved','armed'].includes(row.phase)||!sameOwner(row.previous?.current,previous))return false;
   write(candidate,row.previous);return true;
  });
 }
 // Controlled MAIN navigation destroys the old document. Recovery must
 // reserve a fresh old-version document atomically, not restore the retired
 // document's published authority even for one event-loop turn.
 function beginMainRollback(failed,fresh,failedInfo,recoveryInfo){
  if(!sameWorkspace(failed,fresh)||failed.version===fresh.version||failed.sessionId===fresh.sessionId||failed.documentGeneration===fresh.documentGeneration||
    !digest.test(failedInfo?.workspaceDigest||'')||recoveryInfo?.workspaceDigest!==failedInfo.workspaceDigest||
    recoveryInfo?.checkpointReceipt!==failedInfo.checkpointReceipt||recoveryInfo?.artifactRevision!==failedInfo.artifactRevision||
    typeof recoveryInfo?.ticket!=='string'||!recoveryInfo.ticket||recoveryInfo.ticket===failedInfo.ticket||
    typeof recoveryInfo?.publicationId!=='string'||!recoveryInfo.publicationId||recoveryInfo.publicationId===failedInfo.publicationId)return false;
  return lock('selection-'+key(failed),()=>{
   const row=read(failed);
   if(!exact(row,failed,failedInfo)||!['reserved','armed'].includes(row.phase)||fresh.version!==row.previous.current.version||
      fresh.sessionId===row.previous.current.sessionId||fresh.documentGeneration===row.previous.current.documentGeneration||
      recoveryInfo.packageDigest!==row.previous.packageDigest)return false;
   const pkg=readPackageByDigest(recoveryInfo.packageDigest);if(pkg.manifest?.id!==fresh.pluginId||pkg.manifest.version!==fresh.version)return false;
   write(failed,{schema:1,phase:'reserved',current:clone(fresh),previous:row.previous,hostSessionId,
    packageDigest:recoveryInfo.packageDigest,ticket:recoveryInfo.ticket,publicationId:recoveryInfo.publicationId,
    checkpointReceipt:recoveryInfo.checkpointReceipt,artifactRevision:recoveryInfo.artifactRevision,workspaceDigest:recoveryInfo.workspaceDigest,rollbackOfTicket:failedInfo.ticket});
   return true;
  });
 }
 function authorityAllows(owner,publicationId){
  try{
   if(fsImpl.existsSync(under('selection-'+key(owner)+'.lock')))return false;
   const row=read(owner);return row?.phase==='published'&&row.hostSessionId===hostSessionId&&sameOwner(row.current,owner)&&row.publicationId===publicationId;
  }catch{return false;}
 }
 // A process restart invalidates native document authority even when the
 // selected version was committed. No stale document may get device rights.
 function recover(owner){
  try{
   if(fsImpl.existsSync(under('selection-'+key(owner)+'.lock')))return {state:'reconcile-required',reason:'selection-lock-exists'};
   const row=read(owner);if(!row)return {state:'empty'};
   readPackageByDigest(row.packageDigest);
   if(row.phase!=='published'){readPackageByDigest(row.previous.packageDigest);return {state:'reconcile-required',record:clone(row)};}
   return {state:'published-needs-rebind',record:clone(row)};
  }catch(error){return {state:'reconcile-required',error:String(error)};}
 }
 return Object.freeze({stagePackage,readPackageByDigest,initialize,currentOwner,reserve,arm,finalize,rollback,beginMainRollback,authorityAllows,recover});
}
module.exports=Object.freeze({create});
