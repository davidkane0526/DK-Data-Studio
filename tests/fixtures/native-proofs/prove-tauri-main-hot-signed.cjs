'use strict';
// Disposable actual DKTS signed main proof preparation and execution.
// Exact packages supplied by the independently verified SDK package build.
// No live signer, network instrument, real projects or publication.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process'),{createHash}=require('node:crypto');
const pkg=require('../../../desktop/plugin-package-reader.js');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Hosted native signed main proof only');
const runner=fs.realpathSync(process.env.RUNNER_TEMP);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
// Exact independently inspected corrected DKTS candidate 8a52bb0b...;
// old .264 clean-cache draft is deliberately not accepted by this proof.
const expectedOld='dffe3990a9385a9570584e9395af3f3ca93d992e503d3f8963b45ec206cd3278',expectedNext='82862981c7ea77d7b17e64ac51c06bc5c5362051962cb408e96780df705b93d6';
assert.equal(process.env.DKDS_SIGNED_MAIN_BASELINE_DIGEST,expectedOld);assert.equal(process.env.DKDS_SIGNED_MAIN_CANDIDATE_DIGEST,expectedNext);
function safeProofDir(dir){const real=fs.realpathSync(dir);assert.ok(real.startsWith(runner+path.sep)&&path.basename(real).startsWith('dkds-signed-main-proof-'),'Disposable proof root escaped hosted runner');return real;}
function cli(dir,args,env={}){
 const commandArgs=['--yes','--package','@tauri-apps/cli@2.12.1','tauri',...args].map(arg=>/\s/.test(arg)?'"'+arg+'"':arg);
 const x=spawnSync('npx.cmd',commandArgs,{cwd:dir,env:{...process.env,...env},encoding:'utf8',shell:true,windowsHide:true,timeout:120000});
 if(x.status!==0||x.error)throw Error('Disposable signing failed: '+args.slice(0,2).join(' '));
}
if(process.argv[2]==='--prepare'){
 const packageDir=process.argv[3];if(!packageDir)throw Error('Specify exact SDK package directory');
 const old=fs.readFileSync(path.join(packageDir,'dkts-0.8.264.dkplugin')),next=fs.readFileSync(path.join(packageDir,'dkts-0.8.265.dkplugin'));
 assert.equal(old.length,2036195);assert.equal(next.length,2036195);
 assert.equal(hash(old),expectedOld);assert.equal(hash(next),expectedNext);
 for(const [bytes,version] of [[old,'0.8.264'],[next,'0.8.265']]){
  const row=pkg.readPluginPackageBytes(bytes);assert.equal(row.manifest.id,'com.dkts.keithley-4200');assert.equal(row.manifest.version,version);
 }
 const dir=fs.mkdtempSync(path.join(runner,'dkds-signed-main-proof-')),qa=path.join(dir,'native-zip-fixture');fs.mkdirSync(qa);
 try{
   const manifest=pkg.readPluginPackageBytes(next).manifest;
   assert.ok(Array.isArray(manifest.requiresCore)&&manifest.requiresCore.length===36,'Exact actual DKTS SDK capability declaration absent');
   const hostPackage=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../../package.json'),'utf8'));
   const minimumCoreVersion=hostPackage.sdkExportIdentity?.coreVersion||hostPackage.version;
   assert.match(minimumCoreVersion,/^[0-9]+\.[0-9]+\.[0-9]+$/);
   const file='DKTS-4200A-native-v0.8.265.dkplugin';
   const index={schema:'dkts-plugin-channel-v1',id:'com.dkts.keithley-4200',version:'0.8.265',apiVersion:'1.19.0',packageFormat:2,
     bytes:next.length,sha256:expectedNext,file,url:'https://davidkane0526.github.io/DK-Test-Studio/plugin-2/'+file,commit:'a'.repeat(40),
     publishedAt:'2026-12-23T00:00:00Z',minimumCoreVersion};
   const indexFile=path.join(dir,'successor-index.json');fs.writeFileSync(indexFile,JSON.stringify(index),{flag:'wx'});
   const key=path.join(dir,'disposable.key');
   cli(dir,['signer','generate','--ci','-p','dkds-signed-main-disposable','-w',key]);
   cli(dir,['signer','sign','--app-version','0.8.265',indexFile],{TAURI_SIGNING_PRIVATE_KEY_PATH:key,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:'dkds-signed-main-disposable'});
   const pubkey=fs.readFileSync(key+'.pub','utf8').trim(),signature=fs.readFileSync(indexFile+'.sig','utf8').trim();
   fs.writeFileSync(path.join(qa,'signed-candidate.json'),JSON.stringify({index:fs.readFileSync(indexFile).toString('base64'),signature,archive:next.toString('base64')}),{flag:'wx'});
   fs.rmSync(key);fs.rmSync(key+'.pub');
   const sentinel=path.join(qa,'existing-measurement.json'),existing='{"measurement":[17,-2],"untouched":true}';
   fs.writeFileSync(sentinel,existing,{flag:'wx'});
   const config={plugins:{updater:{pubkey,endpoints:['https://raw.githubusercontent.com/davidkane0526/DK-Test-Studio/refs/heads/feat/tauri-windows-shadow/updates/tauri-preview/latest.json'],requireSignedVersion:true}}};
   fs.writeFileSync(path.join(dir,'proof.json'),JSON.stringify({config,qa,oldDigest:expectedOld,nextDigest:expectedNext,sentinelDigest:hash(Buffer.from(existing))}),{flag:'wx'});
   // The build runner consumes the public config only; no key is left.
   console.log(path.join(dir,'proof.json'));
 }catch(e){fs.rmSync(dir,{recursive:true,force:true});throw e;}
}else if(process.argv[2]==='--run'||process.argv[2]==='--run-crash'){
 const proofPath=path.resolve(process.argv[3]),dir=safeProofDir(path.dirname(proofPath)),proof=JSON.parse(fs.readFileSync(proofPath,'utf8'));
 assert.equal(path.basename(proofPath),'proof.json');assert.equal(proof.qa,path.join(dir,'native-zip-fixture'));
 assert.equal(proof.oldDigest,expectedOld);assert.equal(proof.nextDigest,expectedNext);
 const exe=path.resolve(process.argv[4]);assert.equal(path.basename(exe),'dkds-tauri-desktop.exe');
 let proofFailure;
 try{
   const crash=process.argv[2]==='--run-crash';
   const launch=phase=>{
     const proc=spawnSync(exe,['--diagnose-startup'],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:path.join(dir,'webview'),DKDS_TOP_QA_DIR:proof.qa,
       DKDS_TOP_QA_PHASE:'native-main-hot-signed-proof',DKDS_MAIN_HOT_SIGNED_PROOF:'1',DKDS_MAIN_HOT_CONNECTIVITY_PROOF:'1',
       DKDS_SIGNED_MAIN_CRASH_PHASE:phase,DKDS_SIGNED_MAIN_BASELINE_DIGEST:expectedOld,DKDS_SIGNED_MAIN_CANDIDATE_DIGEST:expectedNext},
       encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:180000,windowsHide:false,maxBuffer:8*1024*1024});
     if(proc.stdout)process.stdout.write(proc.stdout);if(proc.stderr)process.stderr.write(proc.stderr);
     if(proc.error)throw Error('Actual hosted signed DKTS process error: '+proc.error.code);
     return proc;
   };
   let priorCheckpointDigest=null,priorOwner=null,priorTicket=null;
   if(crash){
      const first=launch('interrupt');assert.equal(first.status,77,'Actual hosted selector interruption exit code differs');
      assert.match(first.stdout,/PASS hosted signed selector CAS interrupted before final native ACK/);
      const txRoot=path.join(proof.qa,'main-hot-transactions'),tickets=fs.readdirSync(txRoot);assert.equal(tickets.length,1);
      const j=JSON.parse(fs.readFileSync(path.join(txRoot,tickets[0],'journal.json'),'utf8'));
      assert.equal(j.phase,'selector-published');assert.notEqual(j.nativeAuthorityPublished,true);assert.equal(j.crashRecovery,undefined);
      priorCheckpointDigest=j.checkpointDigest;priorOwner=j.newMain;priorTicket=j.ticket;
      const official=JSON.parse(fs.readFileSync(path.join(proof.qa,'official-product-proof-profile','official-dkts-plugin-v1','selected.json'),'utf8'));
      assert.equal(official.trial,false);assert.equal(JSON.parse(Buffer.from(official.selected.index,'base64')).version,'0.8.265');
      assert.equal(official.watermark,null);
      const second=launch('recover');assert.equal(second.status,0,'Actual hosted signed original recovery process failed');
      assert.match(second.stdout,/PASS hosted actual signed DKTS fresh-process original .264 recovery, complete raw\/transient snapshot, no device calls/);
   }else{
      const proc=launch('');assert.equal(proc.status,0,'Actual hosted signed DKTS process failed');
      assert.match(proc.stdout,/PASS hosted signed DKTS actual offline native main hot-update workspace restoration and no device calls/);
   }
   const official=JSON.parse(fs.readFileSync(path.join(proof.qa,'official-product-proof-profile','official-dkts-plugin-v1','selected.json'),'utf8'));
   assert.equal(official.trial,false);assert.equal(official.previous,null);
   if(crash){
      assert.equal(official.selected,null);assert.equal(official.watermark,null);
   }else{
      const index=JSON.parse(Buffer.from(official.selected.index,'base64'));assert.equal(index.version,'0.8.265');assert.equal(index.sha256,expectedNext);
      assert.equal(hash(Buffer.from(official.selected.archive,'base64')),expectedNext);
      assert.deepEqual(official.watermark,{index:official.selected.index,signature:official.selected.signature});
   }
   const txRoot=path.join(proof.qa,'main-hot-transactions'),tickets=fs.readdirSync(txRoot);assert.equal(tickets.length,1);
   const txDir=path.join(txRoot,tickets[0]),journal=JSON.parse(fs.readFileSync(path.join(txDir,'journal.json'),'utf8'));
   if(crash){
      assert.equal(journal.phase,'selector-published');assert.notEqual(journal.nativeAuthorityPublished,true);
      assert.equal(journal.crashRecovery.phase,'completed');assert.equal(journal.checkpointDigest,priorCheckpointDigest);assert.equal(journal.ticket,priorTicket);
      assert.notEqual(journal.crashRecovery.ticket,priorTicket);assert.equal(journal.crashRecovery.owner.version,'0.8.264');
      assert.notEqual(journal.crashRecovery.owner.documentGeneration,priorOwner.documentGeneration);assert.notEqual(journal.crashRecovery.owner.sessionId,priorOwner.sessionId);
      assert.notEqual(journal.crashRecovery.owner.documentGeneration,journal.old.documentGeneration);assert.notEqual(journal.crashRecovery.owner.sessionId,journal.old.sessionId);
   }else{assert.equal(journal.phase,'committed');assert.equal(journal.nativeAuthorityPublished,true);}
   assert.equal(journal.old.version,'0.8.264');assert.equal(journal.oldPackageDigest,expectedOld);assert.equal(journal.pending.version,'0.8.265');assert.equal(journal.pending.packageDigest,expectedNext);
   const checkpoint=fs.readFileSync(path.join(txDir,journal.checkpointDigest+'.checkpoint.json'));assert.equal(hash(checkpoint),journal.checkpointDigest);
   const snapshot=JSON.parse(checkpoint),artifacts=snapshot.tabs.flatMap(t=>t.dataModel.artifacts);
   for(const [suffix,value,transient] of [['a',31,false],['b',41,true]]){const row=artifacts.find(a=>a.id==='dkts-proof-'+suffix);assert.ok(row);assert.deepEqual(row.y,[value,value+1]);assert.equal(!!row.transient,transient);}
   assert.equal(hash(fs.readFileSync(path.join(proof.qa,'existing-measurement.json'))),proof.sentinelDigest);
   console.log(crash?'PASS actual signed DKTS process interruption and original .264 recovery under fresh native owner; immutable raw/transient checkpoint + unchanged synthetic measurement; no device.':'PASS exact actual signed DKTS .264 to .265 embedded ZIP + native selector + immutable raw/transient checkpoint + unchanged synthetic existing measurement; no physical device.');
 }catch(error){proofFailure=error;throw error;}
 finally{try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:20,retryDelay:100});}catch(error){if(!proofFailure)throw error;console.error('Disposable cleanup failed after proof failure:',error.code);}}
}else throw Error('Use --prepare or --run for disposable hosted proof');
