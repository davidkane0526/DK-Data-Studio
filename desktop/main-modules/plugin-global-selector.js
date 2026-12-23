'use strict';
// Global native package selection, independent of a destroyed renderer/project
// owner. Authoritative pointer and immutable signed archives/recovery snapshots.
// No renderer, ordinary plugin write, or user project path is accepted here.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hex=/^[a-f0-9]{64}$/,pluginId=/^[A-Za-z0-9_.-]{1,128}$/;
const canonical=x=>JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const clone=x=>JSON.parse(canonical(x));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const validTicket=t=>typeof t==='string'&&t.length>0&&t.length<=256;
function create({directory,verifyArchive,verifyHistoricalArchive=verifyArchive,verifyBaseline,verifyCurrentBaseline=verifyBaseline,verifyCheckpoint,isNewer,fsImpl=fs,nonce=crypto.randomUUID,maxCheckpointBytes=512*1024*1024,readOnly=false,canWrite=()=>true}){
 if(!path.isAbsolute(directory)||typeof verifyArchive!=='function'||typeof verifyHistoricalArchive!=='function'||typeof verifyBaseline!=='function'||typeof verifyCurrentBaseline!=='function'||typeof verifyCheckpoint!=='function'||typeof isNewer!=='function')throw Error('Native package selector requires independent trusted readers.');
 if(!readOnly)fsImpl.mkdirSync(directory,{recursive:true});const root=fsImpl.realpathSync(directory);
 const stat=fsImpl.lstatSync(root);if(!stat.isDirectory()||stat.isSymbolicLink()||fsImpl.lstatSync(directory).isSymbolicLink())throw Error('Native package selector directory is not private regular storage.');
 const under=name=>path.join(root,name),activeLocks=new Set();
 const validId=id=>{if(typeof id!=='string'||!pluginId.test(id))throw Error('Invalid package identity.');return id;};
 const key=id=>sha(Buffer.from(validId(id)));
 const pointer=id=>under('selection-'+key(id)+'.json');
 const immutable=(kind,digest)=>{if(!hex.test(digest||''))throw Error('Invalid immutable digest.');return under(kind+'-'+digest+(kind==='package'?'.dkplugin':'.checkpoint'));};
 function readRegular(file,max){
  const before=fsImpl.lstatSync(file);if(!before.isFile()||before.isSymbolicLink()||!Number.isSafeInteger(before.size)||before.size<=0||before.size>max)throw Error('Not a bounded regular selector member.');
  const fd=fsImpl.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  const equivalent=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
  try{const open=fsImpl.fstatSync(fd);if(!open.isFile()||!equivalent(before,open))throw Error('Selector member changed before read.');const bytes=fsImpl.readFileSync(fd);if(bytes.length!==open.size||!equivalent(open,fsImpl.fstatSync(fd)))throw Error('Selector member changed during read.');return bytes;}finally{fsImpl.closeSync(fd);}
 }
 function authority(){if(readOnly||canWrite()!==true)throw Error('Native selector write authority unavailable.');}
 function atomic(file,bytes){
  authority();
  const tmp=file+'.tmp-'+nonce();let fd=null;
  try{fd=fsImpl.openSync(tmp,'wx');fsImpl.writeFileSync(fd,bytes);fsImpl.fsyncSync(fd);fsImpl.closeSync(fd);fd=null;fsImpl.renameSync(tmp,file);}
  catch(error){try{if(fd!==null)fsImpl.closeSync(fd);}finally{try{if(fsImpl.existsSync(tmp))fsImpl.unlinkSync(tmp);}catch{}}throw error;}
 }
 function lock(name,operation){authority();const lockPath=under(name+'.lock');const fd=fsImpl.openSync(lockPath,'wx');activeLocks.add(name);try{fsImpl.writeFileSync(fd,Buffer.from(canonical({schema:1,kind:'dkds-global-selector-lock',name,processId:process.pid})));fsImpl.fsyncSync(fd);authority();return operation();}finally{activeLocks.delete(name);try{fsImpl.closeSync(fd);}finally{fsImpl.unlinkSync(lockPath);}}}
 function reconcileAbandonedLocks(proveExclusiveNativeProcess){
  // Only the host's actual exclusive-process startup authority can reconcile
  // abandoned private locks. Never infer ownership from age or PID alone.
  if(readOnly||canWrite()!==true||activeLocks.size||typeof proveExclusiveNativeProcess!=='function'||proveExclusiveNativeProcess()!==true)return false;
  for(const name of fsImpl.readdirSync(root)){if(!/^(pointer|package|recovery|journal)-[a-f0-9]{64}\.lock$/.test(name))continue;const file=under(name);let row;try{row=JSON.parse(readRegular(file,4096).toString('utf8'));}catch{continue;}if(row.schema===1&&row.kind==='dkds-global-selector-lock'&&row.name+'.lock'===name&&Number.isSafeInteger(row.processId))fsImpl.unlinkSync(file);}
  return true;
 }
 function stageImmutable(kind,bytes,limit){
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>limit)throw Error('Invalid bounded immutable input.');
  const digest=sha(bytes),file=immutable(kind,digest);
  return lock(kind+'-'+digest,()=>{if(!fsImpl.existsSync(file))atomic(file,bytes);const observed=readRegular(file,limit);if(sha(observed)!==digest||!observed.equals(bytes))throw Error('Immutable member readback mismatch.');return digest;});
 }
 function readArchive(revision){
  if(!revision||!validTicket(revision.version)||!hex.test(revision.digest||''))throw Error('Invalid package revision.');
  const bytes=readRegular(immutable('package',revision.digest),10*1024*1024);
  if(sha(bytes)!==revision.digest)throw Error('Selected immutable package changed.');
  const verifier=revision.trust==='baseline'?verifyBaseline:revision.trust==='official'?verifyHistoricalArchive:null;
  const pkg=verifier?.(bytes,clone(revision.witness));
  if(!pkg||pkg.id!==revision.id||pkg.version!==revision.version||pkg.digest!==revision.digest)throw Error('Selected package trust/identity verification failed.');
  return {bytes,pkg};
 }
 function revision(bytes,witness,trust){
  const verifier=trust==='baseline'?verifyCurrentBaseline:verifyArchive;
  const verified=verifier(bytes,clone(witness));
  if(!verified||!pluginId.test(verified.id||'')||!validTicket(verified.version)||verified.digest!==sha(bytes))throw Error('Package signature/baseline identity not verified.');
  const digest=stageImmutable('package',bytes,10*1024*1024);
  const r={id:verified.id,version:verified.version,digest,trust,witness:clone(witness)};
  readArchive(r);return r;
 }
 function read(id,verifyTransaction=false){
  const file=pointer(id);if(!fsImpl.existsSync(file))return null;
  const row=JSON.parse(readRegular(file,1024*1024).toString('utf8'));
  if(row.schema!==1||row.id!==id||row.selected?.id!==id||!['published','reserved','armed','aborted'].includes(row.phase)||!Number.isSafeInteger(row.revision)||row.revision<1)throw Error('Global package pointer invalid.');
  if(row.transaction){const tx=row.transaction;if(tx.old.id!==id||tx.candidate.id!==id||!hex.test(tx.checkpointDigest||'')||!validTicket(tx.ticket)||row.selected.digest!==(row.phase==='published'?tx.candidate.digest:tx.old.digest))throw Error('Global transaction invalid.');if(verifyTransaction){readArchive(tx.old);readArchive(tx.candidate);const bytes=readRegular(immutable('recovery',tx.checkpointDigest),maxCheckpointBytes);if(sha(bytes)!==tx.checkpointDigest||verifyCheckpoint(bytes,clone(tx.checkpointWitness))!==true)throw Error('Recovery checkpoint invalid.');}}else if(row.phase!=='published'||row.recoveryRequired)throw Error('Global pointer missing transaction.');
  return row;
 }
 function write(id,row){atomic(pointer(id),Buffer.from(canonical(row)));const observed=read(id,true);if(canonical(observed)!==canonical(row))throw Error('Global pointer readback mismatch.');return observed;}
 function initialize(bytes,witness){
  const r=revision(bytes,witness,'baseline');
  return lock('pointer-'+key(r.id),()=>{if(read(r.id))return false;write(r.id,{schema:1,id:r.id,revision:1,phase:'published',selected:r,transaction:null,recoveryRequired:false});return true;});
 }
 // A new trusted bundled baseline may advance a previously acknowledged
 // selection. Historical archives/checkpoints and exact old pointer metadata
 // stay append-only. A pending journal is NEVER advanced by app version.
 function promoteBaseline(bytes,witness){
  const baseline=revision(bytes,witness,'baseline');
  return lock('pointer-'+key(baseline.id),()=>{
   const row=read(baseline.id);if(!row||row.recoveryRequired||!['published','aborted'].includes(row.phase))return false;
   readArchive(row.selected);
   const newer=isNewer(baseline.version,row.selected.version),older=isNewer(row.selected.version,baseline.version);
   if(!newer&&!older&&baseline.digest!==row.selected.digest)throw Error('Same-version bundled package identity changed.');
   if(!newer&&!row.transaction)return true;
   // Save the exact acknowledged pointer independently before replacing it.
   stageImmutable('journal',Buffer.from(canonical(row)),1024*1024);
   const next=newer?baseline:row.selected;
   write(row.id,{schema:1,id:row.id,revision:row.revision+1,phase:'published',selected:next,transaction:null,recoveryRequired:false,...(!newer&&row.approved?{approved:row.approved}:{})});return true;
  });
 }
 function stageOfficial(bytes,witness){return clone(revision(bytes,witness,'official'));}
 // Only an explicit native install action supplies the authenticated signed
 // candidate and exact old digest. Merely finding an immutable archive after
 // restart grants no approval. The approved pending record does not select it.
 function validateApproved(id,current,candidate){
  if(!current||current.recoveryRequired||!['published','aborted'].includes(current.phase)||
      candidate?.id!==id||candidate.trust!=='official'||!isNewer(candidate.version,current.selected.version))return null;
  const stored=readArchive(candidate),verified=verifyArchive(stored.bytes,clone(candidate.witness));
  if(!verified||verified.id!==id||verified.version!==candidate.version||verified.digest!==candidate.digest)return null;
  return stored;
 }
 function approvePending({id,expectDigest,candidate}){
  if(!hex.test(expectDigest||''))return false;
  return lock('pointer-'+key(id),()=>{
   const current=read(id,true);
   if(!current||current.selected.digest!==expectDigest)return false;
   readArchive(current.selected);if(!validateApproved(id,current,candidate))return false;
   const approved={schema:1,oldDigest:expectDigest,candidate:clone(candidate)};
   if(canonical(current.approved)===canonical(approved))return true;
   write(id,{...current,revision:current.revision+1,approved});return true;
  });
 }
 function approvedPending(id){
  if(readOnly)return null;
  const current=read(id);if(!current||current.recoveryRequired||!current.approved)return null;
  const row=current.approved;
  if(row.schema!==1||Object.keys(row).length!==3||!hex.test(row.oldDigest||'')||!row.candidate)throw Error('Invalid durable official update approval.');
  if(row.oldDigest!==current.selected.digest)return null;
  readArchive(current.selected);
  const stored=validateApproved(id,current,row.candidate);
  if(!stored)return null;
  return {revision:clone(row.candidate),oldDigest:row.oldDigest,...stored};
 }

 function begin({id,expectDigest,candidate,ticket,checkpoint,checkpointWitness}){
  if(!validTicket(ticket)||candidate?.id!==id||candidate.trust!=='official'||!Buffer.isBuffer(checkpoint)||verifyCheckpoint(checkpoint,clone(checkpointWitness))!==true)return null;
  const archived=readArchive(candidate),verified=verifyArchive(archived.bytes,clone(candidate.witness));if(!verified||verified.id!==candidate.id||verified.version!==candidate.version||verified.digest!==candidate.digest)return null;
  const digest=stageImmutable('recovery',checkpoint,maxCheckpointBytes);
  return lock('pointer-'+key(id),()=>{
   const current=read(id,true);if(!current||!['published','aborted'].includes(current.phase)||current.recoveryRequired||current.selected.digest!==expectDigest||current.selected.digest===candidate.digest||!isNewer(candidate.version,current.selected.version)||current.approved&&current.approved.candidate?.digest!==candidate.digest)return null;
   const transaction={ticket,old:current.selected,candidate:clone(candidate),checkpointDigest:digest,checkpointWitness:clone(checkpointWitness),ack:null};
   return clone(write(id,{...current,revision:current.revision+1,phase:'reserved',transaction,recoveryRequired:true}));
  });
 }
 function exact(row,args){const tx=row?.transaction;return tx&&tx.ticket===args?.ticket&&tx.old.digest===args?.oldDigest&&tx.candidate.digest===args?.candidateDigest&&tx.checkpointDigest===args?.checkpointDigest;}
 function arm(id,args,verifyAck){
  return lock('pointer-'+key(id),()=>{const row=read(id,true);if(!exact(row,args)||typeof verifyAck!=='function'||verifyAck(clone(row.transaction),clone(args.ack))!==true)return false;
   if(row.phase==='armed')return canonical(row.transaction.ack)===canonical(args.ack);
   if(row.phase!=='reserved'||row.selected.digest!==row.transaction.old.digest)return false;
   write(id,{...row,revision:row.revision+1,phase:'armed',transaction:{...row.transaction,ack:clone(args.ack)}});return true;
  });
 }
 function finalize(id,args,verifyAck){
  return lock('pointer-'+key(id),()=>{const row=read(id,true);if(!exact(row,args)||typeof verifyAck!=='function'||canonical(row.transaction.ack)!==canonical(args.ack)||verifyAck(clone(row.transaction),clone(args.ack))!==true)return false;
   if(row.phase==='published'&&row.selected.digest===row.transaction.candidate.digest)return true;
   if(row.phase!=='armed'||row.selected.digest!==row.transaction.old.digest)return false;
   write(id,{...row,revision:row.revision+1,phase:'published',selected:row.transaction.candidate,recoveryRequired:true,approved:null});return true;
  });
 }
 function abort(id,args,verifyOld){
  return lock('pointer-'+key(id),()=>{const row=read(id,true);if(!exact(row,args)||!['reserved','armed'].includes(row.phase)||typeof verifyOld!=='function'||verifyOld(clone(row.transaction))!==true)return false;
   if(row.selected.digest!==row.transaction.old.digest)return false;
   write(id,{...row,revision:row.revision+1,phase:'aborted',selected:row.transaction.old,recoveryRequired:true,approved:null});return true;
  });
 }
 function recover(id){const row=read(id);if(!row)return null;readArchive(row.selected);if(row.recoveryRequired)read(id,true);
  // Reserved/armed after crash never selects candidate; finalized chooses the
  // published archive but still needs exact checkpoint restoration/ack.
  return {row:clone(row),selected:clone(row.selected),state:row.recoveryRequired?'recovery-required':'ready',checkpoint:row.recoveryRequired?readRegular(immutable('recovery',row.transaction.checkpointDigest),maxCheckpointBytes):null};
 }
 function acknowledgeRecovery(id,args,verifyRestored){
  return lock('pointer-'+key(id),()=>{const row=read(id,true);if(!row?.recoveryRequired||!exact(row,args)||!['published','aborted'].includes(row.phase)||row.selected.digest!==args.selectedDigest||typeof verifyRestored!=='function'||verifyRestored(clone(row.transaction),clone(row.selected))!==true)return false;
   write(id,{...row,revision:row.revision+1,recoveryRequired:false});return true;
  });
 }
 function recoveryArchives(id){
  const row=read(id,true);if(!row?.recoveryRequired||!row.transaction)return null;
  return {old:{revision:clone(row.transaction.old),...readArchive(row.transaction.old)},candidate:{revision:clone(row.transaction.candidate),...readArchive(row.transaction.candidate)}};
 }
 function selectedPackage(id){const row=read(id);return row?{revision:clone(row.selected),phase:row.phase,recoveryRequired:row.recoveryRequired===true,...readArchive(row.selected)}:null;}
 return Object.freeze({initialize,promoteBaseline,stageOfficial,approvePending,approvedPending,begin,arm,finalize,abort,recover,acknowledgeRecovery,selectedPackage,recoveryArchives,reconcileAbandonedLocks});
}
module.exports=Object.freeze({create});
