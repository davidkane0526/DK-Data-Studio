'use strict';
// Stock DKDS only: fixed official DKTS signed external-workbench restart
// selector. No generic installation authority, task grant or project writes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {create:makeVerifier,compare,URL,INDEX_MAX,SIG_MAX,ARCHIVE_MAX}=require('./official-dkts-plugin-verifier');
const {readBounded}=require('./official-dkts-plugin-channel');
const {readValidatedPluginPackageBytes:readPackage}=require('../plugin-package-reader');
const {generation}=require('./plugin-hot-runtime');
const ID='com.dkts.keithley-4200',ACTIVITY='dkts-keithley-4200',API='1.19.0';
const PUBLIC_KEY='dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQzMUI1REE2MjJFOTE4NzIKUldSeUdPa2lwbDBiUTNVVWFVRm1nNWlsOUIzZ3JCS05pT21KYXVPRmZRQUR3R0E3Y2RQc0xxQzgK';
const KEY_SHA256='0b934e8cdf5b98d3700a95d0c67aed1d71ab3b4eb6b43e11bcfff7a8b0472a2e';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const version=v=>typeof v==='string'&&/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(v);
const sameOwner=(a,b)=>!!a&&!!b&&a.owner===b.owner&&a.document===b.document;
const fields=(row,names)=>!!row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===names.length&&names.every(name=>Object.hasOwn(row,name));
const same=(a,b)=>isDeepStrictEqual(a,b);
const text=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max;
const stampSame=(a,b)=>['dev','ino','size','mtimeNs','ctimeNs','birthtimeNs'].every(k=>a[k]===b[k]);
const error=()=>Error('Official DKTS external update identity or transaction changed.');
function exactManifest(m){
 return m?.id===ID&&m.apiVersion===API&&m.pluginType==='workbench'&&m.systemCritical!==true&&version(m.version)&&
  m.workspace?.activity===ACTIVITY&&m.workspace.role==='top'&&m.workspace.defaultSuper===true&&
  m.window?.activity===ACTIVITY&&m.window.persistence==='project'&&same(m.window.dependencies,['scientific-renderer'])&&
  same(m.pluginDependencies,[{id:'builtin.connectivity-center'}])&&
  same(m.tasks,[{entry:'plot-lod-task.js',id:'project-plot-rows',imports:['model.js','plot-lod.js']}]);
}
function create({userData,coreVersion,exactMain,confirm,captureBase,leaseHeld,fetcher=globalThis.fetch}){
 if(typeof userData!=='string'||!path.isAbsolute(userData)||!version(coreVersion)||![exactMain,confirm,captureBase,leaseHeld,fetcher].every(fn=>typeof fn==='function')||sha(PUBLIC_KEY)!==KEY_SHA256)throw error();
 const directory=path.join(userData,'official-dkts-external-v1'),basePath=path.join(userData,'plugins',ID+'.dkplugin');
 let admitted=false,trialToken=null,started=false,startupTrialSerial=null;
 const authority=()=>{if(leaseHeld()!==true)throw error();};
 function privateDirectory(make=false){
  if(make){authority();fs.mkdirSync(directory,{recursive:true});}
  const stat=fs.lstatSync(directory);if(!stat.isDirectory()||stat.isSymbolicLink()||fs.realpathSync(directory)!==path.join(fs.realpathSync(userData),'official-dkts-external-v1'))throw error();
  return directory;
 }
 function regular(file,max){
  const before=fs.lstatSync(file,{bigint:true});if(!before.isFile()||before.isSymbolicLink()||before.size<1n||before.size>BigInt(max))throw error();
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
  try{
   const open=fs.fstatSync(fd,{bigint:true});if(!open.isFile()||!stampSame(before,open))throw error();
   const bytes=Buffer.alloc(Number(open.size));let offset=0;
   while(offset<bytes.length){const n=fs.readSync(fd,bytes,offset,bytes.length-offset,offset);if(!n)throw error();offset+=n;}
   if(fs.readSync(fd,Buffer.alloc(1),0,1,offset)||!stampSame(open,fs.fstatSync(fd,{bigint:true}))||!stampSame(open,fs.lstatSync(file,{bigint:true})))throw error();
   return bytes;
  }finally{fs.closeSync(fd);}
 }
 function atomic(file,bytes){
  authority();privateDirectory();const tmp=file+'.tmp-'+crypto.randomUUID();let fd=null;
  try{fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=null;fs.renameSync(tmp,file);}
  catch(failure){if(fd!==null)try{fs.closeSync(fd);}catch{}try{fs.unlinkSync(tmp);}catch{}throw failure;}
 }
 const pointer=()=>path.join(privateDirectory(),'selection.json');
 const archive=digest=>{if(!hex(digest))throw error();return path.join(privateDirectory(),'package-'+digest+'.dkplugin');};
 function immutable(bytes,digest){
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>ARCHIVE_MAX||sha(bytes)!==digest)throw error();
  const target=archive(digest);
  try{if(!regular(target,ARCHIVE_MAX).equals(bytes))throw error();return;}catch(failure){if(failure?.code!=='ENOENT')throw failure;}
  atomic(target,bytes);if(!regular(target,ARCHIVE_MAX).equals(bytes))throw error();
 }
 function anchor(base,withBytes=false){
  if(!base||path.resolve(String(base.installedPath||''))!==path.resolve(basePath)||!hex(base.digest)||!text(base.revision,256)||!exactManifest(base.pkg?.manifest))throw error();
  if(withBytes){
   if(!Buffer.isBuffer(base.bytes)||base.bytes.length<1||base.bytes.length>ARCHIVE_MAX||sha(base.bytes)!==base.digest)throw error();
   const actual=readPackage(base.bytes);if(!exactManifest(actual.manifest)||generation(actual)!==generation(base.pkg))throw error();
  }
  return {version:base.pkg.manifest.version,digest:base.digest,revision:base.revision};
 }
 function capture(){const base=captureBase();if(!base)return null;return {base,anchor:anchor(base,true)};}
 const baseDescriptor=a=>({trust:'base',version:a.version,digest:a.digest,witness:null});
 function verify(a){return makeVerifier({encodedPublicKey:PUBLIC_KEY,expectedKeySha256:KEY_SHA256,coreVersion,baselineVersion:a.version,readPackage,compatibleTop:pkg=>exactManifest(pkg?.manifest)});}
 function validateDescriptor(row,a){
  if(!fields(row,['trust','version','digest','witness'])||!version(row.version)||!hex(row.digest))throw error();
  if(row.trust==='base'){if(!same(row,baseDescriptor(a)))throw error();}
  else if(row.trust!=='signed'||!fields(row.witness,['index','signature'])||!text(row.witness.index,4*Math.ceil(INDEX_MAX/3))||!text(row.witness.signature,SIG_MAX*2)||compare(row.version,a.version)<=0)throw error();
 }
 function readArchive(row,a){
  validateDescriptor(row,a);const bytes=regular(archive(row.digest),ARCHIVE_MAX);if(sha(bytes)!==row.digest)throw error();
  if(row.trust==='signed'){
   const verified=verify(a).verifyHistoricalArchive(bytes,row.witness);
   if(verified.version!==row.version||verified.digest!==row.digest||verified.id!==ID)throw error();
  }
  const pkg=readPackage(bytes);if(!exactManifest(pkg.manifest)||pkg.manifest.version!==row.version)throw error();
  return pkg;
 }
 function readPointer(){
  let bytes;try{bytes=regular(pointer(),64*1024);}catch(failure){if(failure?.code==='ENOENT')return null;throw failure;}
  let row;try{row=JSON.parse(bytes.toString('utf8'));}catch{throw error();}
  if(!Buffer.from(JSON.stringify(row)).equals(bytes))throw error();
  if(fields(row,['schema','phase','serial'])&&row.schema===1&&row.phase==='retired'&&text(row.serial,128))return null;
  if(!fields(row,['schema','base','current','pending','phase','serial'])||row.schema!==1||!fields(row.base,['version','digest','revision'])||
   !version(row.base.version)||!hex(row.base.digest)||!text(row.base.revision,256)||!text(row.serial,128)||!['published','pending','trial'].includes(row.phase))throw error();
  validateDescriptor(row.current,row.base);
  if(row.phase==='published'){if(row.pending!==null)throw error();}
  else {validateDescriptor(row.pending,row.base);if(row.pending.trust!=='signed'||compare(row.pending.version,row.current.version)<=0)throw error();}
  return row;
 }
 function writePointer(row){
  privateDirectory(true);const bytes=Buffer.from(JSON.stringify(row));if(bytes.length>64*1024)throw error();
  atomic(pointer(),bytes);if(!regular(pointer(),64*1024).equals(bytes))throw error();
  trialToken=null;
 }
 const recordFor=a=>{const row=readPointer();return row&&same(row.base,a)?row:null;};
 const serial=()=>crypto.randomUUID();
 const published=(row,current=row.current)=>({...row,current,pending:null,phase:'published',serial:serial()});
 function verifiedSelection(row,a){
  if(!row)return null;
  const trial=row.phase==='trial'&&startupTrialSerial===row.serial&&leaseHeld()===true;
  const prior=readArchive(row.current,a);
  // Only this process's authorized startup can activate a trial; read-only
  // ordinary startup after an interrupted trial retains the verified prior.
  return {descriptor:trial?row.pending:row.current,pkg:trial?readArchive(row.pending,a):prior,trial};
 }
 function selection(c){
  const row=recordFor(c.anchor),selected=verifiedSelection(row,c.anchor);
  const d=selected?.descriptor||baseDescriptor(c.anchor);
  return {row,descriptor:d,pkg:selected?.pkg||c.base.pkg};
 }
 function selectExternal(base){
  if(!started)return null;
  try{
   const a=anchor(base),row=recordFor(a),selected=verifiedSelection(row,a);
   if(!selected||selected.descriptor.trust==='base')return null;
   return {pkg:{...selected.pkg,installedAt:base.pkg.installedAt||null,installedPath:base.installedPath},revision:{version:selected.descriptor.version,digest:selected.descriptor.digest},trial:selected.trial};
  }catch{return null;}
 }
 function beginStartup(){
  if(started)throw error();started=true;
  try{
   const c=capture();if(!c)return {state:'absent'};
   const row=recordFor(c.anchor);if(!row)return {state:'ordinary'};
   readArchive(row.current,c.anchor);
   if(row.phase==='trial'){writePointer(published(row));return {state:'rolled-back',version:row.current.version};}
   if(row.phase==='pending'){
    try{readArchive(row.pending,c.anchor);}catch{writePointer(published(row));return {state:'rolled-back',version:row.current.version};}
    const trial={...row,phase:'trial',serial:serial()};writePointer(trial);startupTrialSerial=trial.serial;return {state:'trial',version:row.pending.version};
   }
   return {state:'published',version:row.current.version};
  }catch{return {state:'unavailable'};}
 }
 function localChanged(id){
  if(id!==ID)return;
  trialToken=null;startupTrialSerial=null;
  // An explicit ordinary local installation is not contingent on the
  // updater lease or a writable updater record. Changed native base revision
  // independently defeats the old pointer; retirement also handles same-byte
  // writes when authorized. Never turn a committed local install into failure.
  try{privateDirectory();if(leaseHeld()!==true)return false;writePointer({schema:1,phase:'retired',serial:serial()});return true;}catch{return false;}
 }
 function owner(event){const who=exactMain(event);return who&&text(who.document,256)&&who.owner?who:null;}
 function availability(event){try{return started&&!!owner(event);}catch{return false;}}
 function scoped(input,selected){
  const scope=input?.scope;
  return scope?.pluginId===ID&&scope.activityId===ACTIVITY&&scope.version===selected.descriptor.version;
 }
 function ensureCurrent(event,who,before){
  authority();if(!sameOwner(who,owner(event)))throw error();
  const c=capture();if(!c||!same(c.anchor,before.anchor))throw error();
  const sel=selection(c);if(sel.descriptor.digest!==before.descriptor.digest||sel.row?.serial!==before.row?.serial)throw error();
  return {c,sel};
 }
 async function catalog(a){
  const [raw,sig]=await Promise.all([readBounded(fetcher,URL+'latest-recovery.json',INDEX_MAX),readBounded(fetcher,URL+'latest-recovery.json.sig',SIG_MAX*2)]);
  const signature=sig.toString('utf8').trim(),row=verify(a).index(raw,signature);
  return {row,witness:{index:raw.toString('base64'),signature}};
 }
 function externalList(event,result){
  try{
   const who=owner(event);if(!started||!who||!startupTrialSerial)return result;
   const row=readPointer();if(!row||row.phase!=='trial'||row.serial!==startupTrialSerial)return result;
   const c=capture();if(!c||!same(row.base,c.anchor))return result;
   const picked=verifiedSelection(row,c.anchor);if(!picked.trial)return result;
   const matches=(result?.packages||[]).filter(p=>p.manifest?.id===ID&&p.manifest.version===picked.descriptor.version&&path.resolve(String(p.installedPath||''))===path.resolve(basePath)&&generation(p)===generation(picked.pkg));
   if(matches.length!==1)return result;
   if(!trialToken||!sameOwner(trialToken.owner,who)||trialToken.serial!==row.serial)trialToken={token:serial(),owner:who,serial:row.serial,digest:picked.descriptor.digest,version:picked.descriptor.version};
   return {...result,trialIds:[ID],officialExternalTrial:{pluginId:ID,trialToken:trialToken.token,version:trialToken.version,sha256:trialToken.digest}};
  }catch{return result;}
 }
 function settle(event,input){
  authority();const who=owner(event),token=trialToken,c=capture();
  if(!token||!who||!sameOwner(token.owner,who)||input.trialToken!==token.token||input.version!==token.version||typeof input.keep!=='boolean'||!c)throw error();
  const row=recordFor(c.anchor);if(row?.phase!=='trial'||row.serial!==startupTrialSerial||row.serial!==token.serial||row.pending.digest!==token.digest||row.pending.version!==token.version)throw error();
  const recovered=readArchive(row.current,c.anchor);if(input.keep)readArchive(row.pending,c.anchor);
  trialToken=null;startupTrialSerial=null;const current=input.keep?row.pending:row.current;
  writePointer(published(row,current));
  if(!input.keep){
   const observed=readArchive(current,c.anchor);if(generation(observed)!==generation(recovered))throw error();
   return {ok:true,version:current.version,sha256:current.digest,rolledBack:true,package:{...observed,installedAt:c.base.pkg.installedAt||null,installedPath:c.base.installedPath,packageGeneration:generation(observed)}};
  }
  return {ok:true,version:current.version,sha256:current.digest,rolledBack:false};
 }
 async function request(event,input){
  if(!started)throw error();authority();const who=owner(event);if(!who||!input||admitted)throw error();
  admitted=true;
  try{
   if(input.operation==='settle-external')return settle(event,input);
   const c=capture();if(!c)throw error();const initial=selection(c),before={anchor:c.anchor,descriptor:initial.descriptor,row:initial.row};
   if(!scoped(input,initial))throw error();
   const {row,witness}=await catalog(c.anchor);ensureCurrent(event,who,before);
   if(input.operation==='check')return {version:row.version,sha256:row.sha256,bytes:row.bytes,installedVersion:initial.descriptor.version,
    pendingVersion:initial.row?.phase==='pending'?initial.row.pending.version:'',available:compare(row.version,initial.descriptor.version)>0,hotUpdate:false};
   if(input.operation!=='install'||initial.row?.phase==='trial'||input.version!==row.version||input.sha256!==row.sha256||compare(row.version,initial.descriptor.version)<=0)throw error();
   if(initial.row?.phase==='pending'&&initial.row.pending.version===row.version&&initial.row.pending.digest===row.sha256){
    readArchive(initial.row.pending,c.anchor);return {ok:true,version:row.version,pendingVersion:row.version,requiresRestart:true,installationKind:'official-signed-external'};
   }
   const approved=await confirm(event,{title:'更新 DKTS 插件',message:'v'+initial.descriptor.version+' → v'+row.version+'\nSHA-256: '+row.sha256+'\n下次正常启动时启用，现有项目和数据不变。',accept:'更新'});
   ensureCurrent(event,who,before);if(approved!==true)return {cancelled:true};
   const bytes=await readBounded(fetcher,row.url,Math.min(row.bytes,ARCHIVE_MAX));
   const valid=verify(c.anchor).verifyArchive(bytes,witness);if(valid.digest!==row.sha256||valid.version!==row.version)throw error();
   const final=ensureCurrent(event,who,before);
   privateDirectory(true);immutable(final.c.base.bytes,c.anchor.digest);immutable(bytes,row.sha256);
   const current=initial.descriptor;readArchive(current,c.anchor);
   const pending={trust:'signed',version:row.version,digest:row.sha256,witness};
   readArchive(pending,c.anchor);
   // Write only after exact owner/base/prior and archive verification. The
   // currently executing Workbench remains unchanged until a normal restart.
   ensureCurrent(event,who,before);
   writePointer({schema:1,base:c.anchor,current,pending,phase:'pending',serial:serial()});
   return {ok:true,version:row.version,pendingVersion:row.version,requiresRestart:true,installationKind:'official-signed-external'};
  }finally{admitted=false;}
 }
 return Object.freeze({availability,request,selectExternal,beginStartup,localChanged,externalList});
}
module.exports=Object.freeze({create,exactManifest});
