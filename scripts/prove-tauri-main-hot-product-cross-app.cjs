'use strict';
// Genuine higher embedded host recovery on fresh process; hosted fixture only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawn,spawnSync}=require('node:child_process'),{createHash}=require('node:crypto');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.DKDS_PRODUCT_FULL_PROOF!=='1')throw Error('Hosted cross-app product proof only');
const phase=process.env.DKDS_PRODUCT_CRASH_PHASE;
assert.ok(['before-native','after-native'].includes(phase));
const proofPath=path.resolve(process.argv[2]),dir=fs.realpathSync(path.dirname(proofPath)),runner=fs.realpathSync(process.env.RUNNER_TEMP);
assert.ok(dir.startsWith(runner+path.sep)&&path.basename(dir).startsWith('dkds-signed-connected-main-proof-')&&path.basename(proofPath)==='proof.json');
const proof=JSON.parse(fs.readFileSync(proofPath,'utf8'));assert.equal(proof.qa,path.join(dir,'native-zip-fixture'));
const oldExe=path.resolve(process.argv[3]),newExe=path.resolve(process.argv[4]);assert.notEqual(oldExe,newExe);
for(const exe of [oldExe,newExe])assert.equal(path.basename(exe),'dkds-tauri-desktop.exe');
const hash=b=>createHash('sha256').update(b).digest('hex');assert.notEqual(hash(fs.readFileSync(oldExe)),hash(fs.readFileSync(newExe)),'Higher app executable must differ');
async function run(exe,mode,interrupt,approve){
 const outFile=path.join(dir,mode+'.stdout'),errFile=path.join(dir,mode+'.stderr');let child,nativeTrace;
 try{
   const out=fs.openSync(outFile,'wx'),err=fs.openSync(errFile,'wx');
   try{child=spawn(exe,['--diagnose-startup'],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:path.join(dir,'webview'),DKDS_TOP_QA_DIR:proof.qa,
     DKDS_TOP_QA_PHASE:'native-main-hot-product-e2e',DKDS_PRODUCT_E2E_MODE:mode,DKDS_PRODUCT_E2E_INTERRUPT:interrupt||''},stdio:['ignore',out,err],windowsHide:false});}finally{fs.closeSync(out);fs.closeSync(err);}
   nativeTrace=path.join(require('node:os').tmpdir(),'dkds-startup-'+child.pid+'.tsv');
   const exit=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
   if(approve){
    const modal=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'prove-tauri-product-hot-approval.ps1'),'-ProcessId',String(child.pid),'-Exe',exe],{encoding:'utf8',timeout:105000,windowsHide:true});
    if(modal.stdout)process.stdout.write(modal.stdout);if(modal.stderr)process.stderr.write(modal.stderr);
    if(modal.status!==0||modal.error)throw Error('Actual product owned native approval proof failed: '+JSON.stringify({status:modal.status,signal:modal.signal,error:modal.error?.message,stdout:modal.stdout?.slice(-2000),stderr:modal.stderr?.slice(-2000)}));
   }
   let timeout;const result=await Promise.race([exit,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Actual product process timeout: '+mode)),170000);timeout.unref();})]).finally(()=>clearTimeout(timeout));
   assert.equal(result.code,interrupt==='before-native'?77:interrupt==='after-native'?78:0);assert.equal(result.signal,null);
   return fs.readFileSync(outFile,'utf8');
 }finally{
   if(child?.exitCode===null)try{child.kill();}catch{}
   for(const file of [outFile,errFile,nativeTrace].filter(Boolean))if(fs.existsSync(file))process.stdout.write(fs.readFileSync(file,'utf8'));
 }
}
(async()=>{
 let failure;
 try{
   const output=await run(oldExe,'normal',phase,true);assert.ok(output.includes(phase==='before-native'?'crash-before-native-authority':'crash-after-native-authority-before-ui-delivery'));
   const txRoot=path.join(proof.qa,'main-hot-transactions'),tickets=fs.readdirSync(txRoot);assert.equal(tickets.length,1);
   const txDir=path.join(txRoot,tickets[0]),journal=path.join(txDir,'journal.json'),before=JSON.parse(fs.readFileSync(journal,'utf8'));
   assert.equal(before.phase,'committed');assert.equal(!!before.nativeAuthorityPublished,phase==='after-native');assert.equal(before.uiVisibilityRequired,true);assert.ok(!before.uiVisibleAcknowledged);
   const checkpointFile=path.join(txDir,before.checkpointDigest+'.checkpoint.json'),checkpoint=fs.readFileSync(checkpointFile);assert.equal(hash(checkpoint),before.checkpointDigest);
   const officialFolder=path.join(proof.qa,'official-product-proof-profile','official-dkts-plugin-v1'),selectorFile=path.join(officialFolder,'selected.json'),selected=JSON.parse(fs.readFileSync(selectorFile,'utf8'));
   const candidate=JSON.parse(fs.readFileSync(path.join(proof.qa,'signed-candidate.json'),'utf8'));assert.deepEqual(selected.selected,candidate);
   const oldArchive=path.join(officialFolder,'historical-bundled-v1','0.8.264-'+proof.pins['0.8.264']+'.dkplugin');assert.equal(hash(fs.readFileSync(oldArchive)),proof.pins['0.8.264']);
   assert.equal(hash(fs.readFileSync(path.join(proof.qa,'existing-measurement.json'))),proof.sentinelDigest);
   const recoveryMode=phase==='before-native'?'recover-old':'recover-selected';
   const recovery=await run(newExe,recoveryMode,null,false);assert.ok(recovery.includes('PASS actual full product higher app '+recoveryMode+' exact selected runtime and no device operations'));
   const recovered=JSON.parse(fs.readFileSync(journal,'utf8'));assert.equal(recovered.crashRecovery.phase,'completed');assert.equal(recovered.crashRecovery.owner.version,recoveryMode==='recover-old'?'0.8.264':'0.8.265');
   assert.notEqual(recovered.crashRecovery.owner.documentGeneration,before.old.documentGeneration);assert.notEqual(recovered.crashRecovery.owner.documentGeneration,before.newMain.documentGeneration);assert.notEqual(recovered.crashRecovery.owner.sessionId,before.newMain.sessionId);
   assert.equal(hash(fs.readFileSync(checkpointFile)),before.checkpointDigest);assert.equal(hash(fs.readFileSync(oldArchive)),proof.pins['0.8.264']);
   const restoredSelector=JSON.parse(fs.readFileSync(selectorFile,'utf8'));assert.deepEqual(restoredSelector.watermark,selected.watermark);
   if(recoveryMode==='recover-old')assert.equal(restoredSelector.selected,null);else assert.deepEqual(restoredSelector.selected,candidate);
   const promotion=await run(newExe,'promote',null,false);assert.ok(promotion.includes('PASS actual full product higher app promote exact selected runtime and no device operations'));
   const final=JSON.parse(fs.readFileSync(selectorFile,'utf8'));assert.deepEqual(final.watermark,selected.watermark);assert.equal(final.selected,null);assert.equal(final.previous,null);assert.equal(final.trial,false);
   const history=path.join(officialFolder,'historical-signed-selectors-v1');assert.ok(fs.readdirSync(history).some(file=>{const prior=JSON.parse(fs.readFileSync(path.join(history,file),'utf8'));return prior.selected?.index===candidate.index&&prior.selected?.signature===candidate.signature&&hash(Buffer.from(prior.selected.archive,'base64'))===proof.pins['0.8.265'];}),'Exact signed candidate evidence missing after promotion');
   assert.equal(hash(fs.readFileSync(checkpointFile)),before.checkpointDigest);assert.equal(hash(fs.readFileSync(oldArchive)),proof.pins['0.8.264']);assert.equal(hash(fs.readFileSync(path.join(proof.qa,'existing-measurement.json'))),proof.sentinelDigest);
   console.log('PASS actual higher full product '+phase+' recovery, immutable prior baseline/candidate/checkpoint, later ordinary promotion');
 }catch(e){failure=e;throw e;}finally{
   if(failure){
     try{
       const folder=path.join(proof.qa,'official-product-proof-profile','official-dkts-plugin-v1'),selector=JSON.parse(fs.readFileSync(path.join(folder,'selected.json'),'utf8'));
       const readVersion=record=>record?.index?JSON.parse(Buffer.from(record.index,'base64')).version:null;
       console.log('PRODUCT_SELECTION_DIAGNOSTIC '+JSON.stringify({trial:selector.trial,selected:readVersion(selector.selected),previous:readVersion(selector.previous),watermark:readVersion(selector.watermark)}));
     }catch{}
     try{
       const txRoot=path.join(proof.qa,'main-hot-transactions');
       for(const ticket of fs.readdirSync(txRoot).filter(x=>/^[a-f0-9]{48}$/.test(x))){
         const j=JSON.parse(fs.readFileSync(path.join(txRoot,ticket,'journal.json'),'utf8'));
         console.log('PRODUCT_TRANSACTION_DIAGNOSTIC '+JSON.stringify({phase:j.phase,oldVersion:j.old?.version,pendingVersion:j.pending?.version,nativeAuthorityPublished:j.nativeAuthorityPublished,uiVisibilityAuthorized:j.uiVisibilityAuthorized,uiFinalizationAuthorized:j.uiFinalizationAuthorized,uiDeliveryAuthorized:j.uiDeliveryAuthorized,uiVisibleAcknowledged:j.uiVisibleAcknowledged,crashRecoveryPhase:j.crashRecovery?.phase}));
       }
     }catch{}
   }
try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:20,retryDelay:100});}catch(e){if(!failure)throw e;}}
})().catch(e=>{console.error(e);process.exitCode=1;});
