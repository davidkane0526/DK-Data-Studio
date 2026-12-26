'use strict';
// Existing signed official channel only. The native main owner coordinator
// consumes staged archives; no renderer can mutate the global selection.
const crypto=require('node:crypto'),fs=require('node:fs');
const {create:makeVerifier,compare,URL,INDEX_MAX,SIG_MAX,ARCHIVE_MAX}=require('./official-dkts-plugin-verifier');
const {create:makeSelector}=require('./plugin-global-selector');
const ID='com.dkts.keithley-4200',ACTIVITY='dkts-keithley-4200';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
async function readBounded(fetcher,url,limit){
 if(typeof url!=='string'||!url.startsWith(URL)||!/^https:\/\/davidkane0526\.github\.io\/DK-Test-Studio\/plugin-2\/(?:latest-recovery\.json(?:\.sig)?|DKTS-4200A-native-v\d+\.\d+\.\d+\.dkplugin)$/.test(url))throw Error('Invalid official DKTS channel address.');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
 try{
  const response=await fetcher(url,{redirect:'error',cache:'no-store',signal:controller.signal});
  if(!response?.ok||response.redirected||response.url!==url||!response.body)throw Error('Official DKTS channel unavailable.');
  const size=response.headers?.get('content-length');if(size!=null&&(!/^\d+$/.test(size)||Number(size)>limit))throw Error('Official DKTS response too large.');
  const reader=response.body.getReader();const chunks=[];let length=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;if(!(value instanceof Uint8Array))throw Error('Invalid official response.');length+=value.length;if(length>limit)throw Error('Official DKTS response too large.');chunks.push(Buffer.from(value));}}catch(error){try{await reader.cancel();}catch{}throw error;}finally{reader.releaseLock();}
  if(!length)throw Error('Empty official DKTS response.');return Buffer.concat(chunks,length);
 }finally{clearTimeout(timer);}
}
function create({directory,encodedPublicKey,expectedKeySha256,coreVersion,baselineVersion,baselineArchive,baselineArchiveSha256,historicalBaselines=[],readPackage,compatibleTop,verifyCheckpoint,fetcher=globalThis.fetch,fsImpl,proveExclusiveNativeProcess,readOnly=false}){
 if(!Buffer.isBuffer(baselineArchive)||!baselineArchive.length||!/^[a-f0-9]{64}$/.test(baselineArchiveSha256)||sha(baselineArchive)!==baselineArchiveSha256||typeof fetcher!=='function')throw Error('Packaged DKTS baseline is not sealed.');
 const baselineManifest=readPackage(baselineArchive)?.manifest;
 if(baselineManifest?.id!==ID||baselineManifest.version!==baselineVersion||baselineManifest.apiVersion!=='1.19.0'||baselineManifest.pluginType!=='workbench'||baselineManifest.window?.activity!==ACTIVITY||baselineManifest.workspace?.activity!==ACTIVITY||baselineManifest.systemCritical===true||compatibleTop(readPackage(baselineArchive))!==true)throw Error('Packaged DKTS baseline identity mismatch.');
 const verifier=makeVerifier({encodedPublicKey,expectedKeySha256,coreVersion,baselineVersion,readPackage,compatibleTop});
 const trustedBaselines=new Map([[baselineArchiveSha256,baselineVersion]]);
 if(!Array.isArray(historicalBaselines)||historicalBaselines.length>128)throw Error('Invalid sealed historical baseline list.');
 const versions=new Set([baselineVersion]);for(const row of historicalBaselines){if(!row||Object.keys(row).length!==2||!/^[a-f0-9]{64}$/.test(row.sha256||'')||compare(row.version,baselineVersion)>=0||versions.has(row.version)||trustedBaselines.has(row.sha256))throw Error('Invalid sealed historical baseline identity.');versions.add(row.version);trustedBaselines.set(row.sha256,row.version);}
 function verifyBaseline(bytes,witness){const digest=sha(bytes),version=trustedBaselines.get(digest),pkg=version?readPackage(bytes):null;return witness?.digest===digest&&pkg?.manifest?.id===ID&&pkg.manifest.version===version&&pkg.manifest.apiVersion==='1.19.0'&&pkg.manifest.pluginType==='workbench'&&pkg.manifest.workspace?.activity===ACTIVITY&&pkg.manifest.window?.activity===ACTIVITY&&pkg.manifest.systemCritical!==true&&compatibleTop(pkg)===true?{id:ID,version,digest}:null;}
 const baseline=()=>({revision:{id:ID,version:baselineVersion,digest:baselineArchiveSha256,trust:'baseline',witness:{digest:baselineArchiveSha256}},phase:'published',recoveryRequired:false,bytes:Buffer.from(baselineArchive),pkg:{id:ID,version:baselineVersion,digest:baselineArchiveSha256}});
 const readerResult=selected=>Object.freeze({writer:false,selected:()=>({...selected,bytes:Buffer.from(selected.bytes),revision:JSON.parse(JSON.stringify(selected.revision)),pkg:JSON.parse(JSON.stringify(selected.pkg))})});
 if(readOnly&&!(fsImpl||fs).existsSync(directory))return readerResult(baseline());
 const selector=makeSelector({directory,fsImpl,readOnly,canWrite:()=>!readOnly&&typeof proveExclusiveNativeProcess==='function'&&proveExclusiveNativeProcess()===true,verifyBaseline,verifyCurrentBaseline:(bytes,witness)=>sha(bytes)===baselineArchiveSha256?verifyBaseline(bytes,witness):null,verifyHistoricalArchive:verifier.verifyHistoricalArchive,
  verifyArchive:verifier.verifyArchive,verifyCheckpoint,isNewer:(a,b)=>compare(a,b)>0});
 if(readOnly)return readerResult(selector.selectedPackage(ID)||baseline());
 if(!selector.reconcileAbandonedLocks(proveExclusiveNativeProcess))throw Error('Exclusive native selector authority unavailable.');
 const previous=selector.recover(ID);if(!previous)selector.initialize(baselineArchive,{digest:baselineArchiveSha256});
 else if(previous.state==='ready'){
  const order=compare(baselineVersion,previous.selected.version),needed=order>0||order===0&&previous.selected.digest!==baselineArchiveSha256||!!previous.row.transaction;
  if(needed&&!selector.promoteBaseline(baselineArchive,{digest:baselineArchiveSha256}))throw Error('Acknowledged historical selector migration refused.');
 }
 async function catalog(){
  const [raw,signatureBytes]=await Promise.all([readBounded(fetcher,URL+'latest-recovery.json',INDEX_MAX),readBounded(fetcher,URL+'latest-recovery.json.sig',SIG_MAX*2)]);
  const signature=signatureBytes.toString('utf8').trim();const row=verifier.index(raw,signature);
  return {row,witness:{index:raw.toString('base64'),signature}};
 }
 let admitted=false;
 async function exclusive(operation){if(typeof proveExclusiveNativeProcess!=='function'||proveExclusiveNativeProcess()!==true)throw Error('Exclusive native selector authority unavailable.');if(admitted)throw Error('Official DKTS channel operation already active.');admitted=true;try{return await operation();}finally{admitted=false;}}
 const selected=()=>selector.selectedPackage(ID);
 async function check(stillCurrent){
  return exclusive(async()=>{if(typeof stillCurrent!=='function'||stillCurrent()!==true)throw Error('Owner changed.');const before=selector.recover(ID);if(before.state!=='ready')throw Error('Exact workspace recovery is pending.');
   if(compare(before.selected.version,baselineVersion)<0)throw Error('已恢复旧版工程；下次正常启动将使用新主程序内置插件。');
   const {row}=await catalog();if(stillCurrent()!==true||selector.recover(ID).row.revision!==before.row.revision)throw Error('Owner/selection changed.');
   return {version:row.version,sha256:row.sha256,bytes:row.bytes,installedVersion:before.selected.version,available:compare(row.version,before.selected.version)>0};
  });
 }
 async function stage({version,sha256},stillCurrent){
  return exclusive(async()=>{if(typeof stillCurrent!=='function'||stillCurrent()!==true)throw Error('Owner changed.');const before=selector.recover(ID);if(before.state!=='ready')throw Error('Exact workspace recovery is pending.');
   const {row,witness}=await catalog();if(row.version!==version||row.sha256!==sha256||compare(row.version,before.selected.version)<=0||compare(row.version,baselineVersion)<=0)throw Error('Official DKTS candidate changed or is not newer.');
   const bytes=await readBounded(fetcher,row.url,Math.min(row.bytes,ARCHIVE_MAX));
   if(stillCurrent()!==true||selector.recover(ID).row.revision!==before.row.revision)throw Error('Owner/selection changed.');
   const revision=selector.stageOfficial(bytes,witness);
   return Object.freeze({revision,pkg:readPackage(bytes),oldDigest:before.selected.digest});
  });
 }
 // All selector mutation methods retained inside native coordinator; check/stage
 // do not install or switch a version.
 return Object.freeze({writer:true,check,stage,selected,selectForRestart:staged=>selector.selectOfficial({id:ID,expectDigest:staged.oldDigest,candidate:staged.revision}),recover:()=>selector.recover(ID),recoveryArchives:()=>selector.recoveryArchives(ID),begin:args=>selector.begin({...args,id:ID}),arm:(args,verify)=>selector.arm(ID,args,verify),finalize:(args,verify)=>selector.finalize(ID,args,verify),abort:(args,verify)=>selector.abort(ID,args,verify),acknowledgeRecovery:(args,verify)=>selector.acknowledgeRecovery(ID,args,verify)});
}

const PUB='dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQzMUI1REE2MjJFOTE4NzIKUldSeUdPa2lwbDBiUTNVVWFVRm1nNWlsOUIzZ3JCS05pT21KYXVPRmZRQUR3R0E3Y2RQc0xxQzgK';
const {isDeepStrictEqual:equal}=require('node:util');
function acceptsExternalManifest(m){
 return m?.id===ID&&m.apiVersion==='1.19.0'&&m.pluginType==='workbench'&&m.systemCritical!==true&&
  typeof m.version==='string'&&/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(m.version)&&
  m.workspace?.activity===ACTIVITY&&m.workspace.role==='top'&&m.workspace.defaultSuper===true&&
  m.window?.activity===ACTIVITY&&m.window.persistence==='project'&&equal(m.window.dependencies,['scientific-renderer'])&&
  equal(m.pluginDependencies,[{id:'builtin.connectivity-center'}])&&
  equal(m.tasks,[{entry:'plot-lod-task.js',id:'project-plot-rows',imports:['model.js','plot-lod.js']}]);
}
// Product-owned channel: no renderer-supplied policy, URL, publisher or plugin id.
function externalChannel(expectedKeySha256,fetcher=globalThis.fetch){
 if(typeof fetcher!=='function'||sha(PUB)!==expectedKeySha256)throw Error('Packaged publisher key mismatch.');
 return Object.freeze({id:ID,activity:ACTIVITY,indexMax:INDEX_MAX,signatureMax:SIG_MAX,archiveMax:ARCHIVE_MAX,compare,exactManifest:acceptsExternalManifest,
  verifier:(coreVersion,baselineVersion,readPackage)=>makeVerifier({encodedPublicKey:PUB,expectedKeySha256,coreVersion,baselineVersion,readPackage,compatibleTop:pkg=>acceptsExternalManifest(pkg?.manifest)}),
  catalog:async verifier=>{
   const [index,sig]=await Promise.all([readBounded(fetcher,URL+'latest-recovery.json',INDEX_MAX),readBounded(fetcher,URL+'latest-recovery.json.sig',SIG_MAX*2)]);const signature=sig.toString('utf8').trim();
   return {row:verifier.index(index,signature),witness:{index:index.toString('base64'),signature}};
  },
  archive:row=>readBounded(fetcher,row.url,Math.min(row.bytes,ARCHIVE_MAX))});
}
module.exports=Object.freeze({create,externalChannel,acceptsExternalManifest});