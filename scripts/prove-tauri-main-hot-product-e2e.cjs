'use strict';
// Actual disposable signed DKTS .264 -> .265 -> .266 connected local
// identity simulator proof. No physical instrument, existing data or feed.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync,spawn}=require('node:child_process'),{createHash}=require('node:crypto');
const pkg=require('../desktop/plugin-package-reader.js');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Hosted native signed connected main proof only');
const root=fs.realpathSync(process.env.RUNNER_TEMP),hash=v=>createHash('sha256').update(v).digest('hex');
const pins={'0.8.264':'a14a6c642f1f383c56238f0594f81198ca567ad27abf3b096cf45ef762adfa1c','0.8.265':'4dd782a8975724bd7d70477658f236bdfa94a18eff87424c0c62b15f1e2d3870','0.8.266':'4f4dc942a780a284fd659204cb0deacb20d6dbf5660c60a692dee6f35354b015'};
const bytes=2048697,id='com.dkts.keithley-4200';
assert.equal(process.env.DKDS_SIGNED_MAIN_BASELINE_DIGEST,pins['0.8.264']);assert.equal(process.env.DKDS_SIGNED_MAIN_CANDIDATE_DIGEST,pins['0.8.265']);assert.equal(process.env.DKDS_SIGNED_MAIN_REPEAT_DIGEST,pins['0.8.266']);
const safe=dir=>{const p=fs.realpathSync(dir);assert.ok(p.startsWith(root+path.sep)&&path.basename(p).startsWith('dkds-signed-connected-main-proof-'));return p;};
function cli(dir,args,env={}){
 const commandArgs=['--yes','--package','@tauri-apps/cli@2.12.1','tauri',...args].map(arg=>/\s/.test(arg)?'"'+arg+'"':arg);
 const r=spawnSync('npx.cmd',commandArgs,{cwd:dir,env:{...process.env,...env},encoding:'utf8',shell:true,windowsHide:true,timeout:120000});
 if(r.status!==0||r.error)throw Error('Disposable signer command failed: '+args.slice(0,2).join(' '));
}
function exactPackage(dir,v){const raw=fs.readFileSync(path.join(dir,'dkts-'+v+'.dkplugin'));assert.equal(raw.length,bytes);assert.equal(hash(raw),pins[v]);
 const row=pkg.readPluginPackageBytes(raw);assert.equal(row.manifest.id,id);assert.equal(row.manifest.version,v);assert.equal(row.manifest.apiVersion,'1.19.0');assert.ok(Array.isArray(row.manifest.requiresCore)&&row.manifest.requiresCore.length===36);return raw;}
function cleanup(dir,prior){try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:20,retryDelay:100});}catch(error){if(!prior)throw error;console.error('Disposable cleanup failed after primary proof failure:',error.code);}}
if(process.argv[2]==='--prepare'){
 const packageDir=process.argv[3],archives={};for(const v of Object.keys(pins))archives[v]=exactPackage(packageDir,v);
 const dir=fs.mkdtempSync(path.join(root,'dkds-signed-connected-main-proof-')),qa=path.join(dir,'native-zip-fixture');fs.mkdirSync(qa);
 let failure;
 try{
   const host=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../package.json'),'utf8')),minimumCoreVersion=host.sdkExportIdentity?.coreVersion||host.version;
   assert.match(minimumCoreVersion,/^[0-9]+\.[0-9]+\.[0-9]+$/);
   const key=path.join(dir,'disposable.key'),password='dkds-signed-connected-disposable';
   cli(dir,['signer','generate','--ci','-p',password,'-w',key]);
   const pubkey=fs.readFileSync(key+'.pub','utf8').trim();
   for(const v of ['0.8.265','0.8.266']){
      const file='DKTS-4200A-native-v'+v+'.dkplugin',indexFile=path.join(dir,'signed-index-'+v+'.json');
      const index={schema:'dkts-plugin-channel-v1',id,version:v,apiVersion:'1.19.0',packageFormat:2,bytes,sha256:pins[v],
         file,url:'https://davidkane0526.github.io/DK-Test-Studio/plugin-2/'+file,commit:'a'.repeat(40),publishedAt:'2026-12-23T00:00:00Z',minimumCoreVersion};
      fs.writeFileSync(indexFile,JSON.stringify(index),{flag:'wx'});
      cli(dir,['signer','sign','--app-version',v,indexFile],{TAURI_SIGNING_PRIVATE_KEY_PATH:key,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:password});
      const signature=fs.readFileSync(indexFile+'.sig','utf8').trim();
      fs.writeFileSync(path.join(qa,v==='0.8.265'?'signed-candidate.json':'signed-candidate-266.json'),JSON.stringify({index:fs.readFileSync(indexFile).toString('base64'),signature,archive:archives[v].toString('base64')}),{flag:'wx'});
   }
   fs.rmSync(key);fs.rmSync(key+'.pub');
   fs.writeFileSync(path.join(qa,'proof-feed-version.txt'),'0.8.265',{flag:'wx'});
   // Disposable full-catalog product build inherits canonical release-pinned
   // archive digest. The new higher-app build will seal lower+new records.
   fs.writeFileSync(path.resolve(__dirname,'../src-tauri/dkts-official-baseline-history.json'),JSON.stringify([{version:'0.8.264',sha256:pins['0.8.264']}]),{flag:'wx'});
   const sentinel='{"measurement":[17,-2],"untouched":true}';fs.writeFileSync(path.join(qa,'existing-measurement.json'),sentinel,{flag:'wx'});
   const config={plugins:{updater:{pubkey,endpoints:['https://raw.githubusercontent.com/davidkane0526/DK-Test-Studio/refs/heads/feat/tauri-windows-shadow/updates/tauri-preview/latest.json'],requireSignedVersion:true}}};
   fs.writeFileSync(path.join(dir,'proof.json'),JSON.stringify({config,qa,pins,sentinelDigest:hash(Buffer.from(sentinel)),oldDigest:pins['0.8.264'],nextDigest:pins['0.8.265']}),{flag:'wx'});
   console.log(path.join(dir,'proof.json'));
 }catch(error){failure=error;cleanup(dir,failure);throw error;}
}else if(process.argv[2]==='--run'){
 (async()=>{
 const proofPath=path.resolve(process.argv[3]),dir=safe(path.dirname(proofPath)),proof=JSON.parse(fs.readFileSync(proofPath,'utf8'));
 assert.equal(path.basename(proofPath),'proof.json');assert.equal(proof.qa,path.join(dir,'native-zip-fixture'));assert.deepEqual(proof.pins,pins);
 const connected=process.env.DKDS_PRODUCT_E2E_CONNECTED==='1';
 const exe=path.resolve(process.argv[4]);assert.equal(path.basename(exe),'dkds-tauri-desktop.exe');let failure,child;
 const stdout=path.join(dir,'product.stdout'),stderr=path.join(dir,'product.stderr');let nativeTrace;
 try{
   const out=fs.openSync(stdout,'wx'),err=fs.openSync(stderr,'wx');
   try{child=spawn(exe,['--diagnose-startup'],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:path.join(dir,'webview'),DKDS_TOP_QA_DIR:proof.qa,
     DKDS_TOP_QA_PHASE:'native-main-hot-product-e2e'},stdio:['ignore',out,err],windowsHide:false});}finally{fs.closeSync(out);fs.closeSync(err);}
   nativeTrace=path.join(require('node:os').tmpdir(),'dkds-startup-'+child.pid+'.tsv');
   const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
   const modal=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'prove-tauri-product-hot-approval.ps1'),'-ProcessId',String(child.pid),'-Exe',exe,'-ExpectedDialogs',connected?'2':'1'],{encoding:'utf8',timeout:connected?190000:105000,windowsHide:true});
   if(modal.stdout)process.stdout.write(modal.stdout);if(modal.stderr)process.stderr.write(modal.stderr);
   if(modal.status!==0||modal.error)throw Error('Actual product owned native approval proof failed: '+JSON.stringify({status:modal.status,signal:modal.signal,error:modal.error?.message,stdout:modal.stdout?.slice(-2000),stderr:modal.stderr?.slice(-2000)}));
   let timeout;const result=await Promise.race([exited,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Actual product process timeout')),170000);timeout.unref();})]).finally(()=>clearTimeout(timeout));
   if(result.code!==0||result.signal)throw Error('Actual full-catalog product native process failed');
   const output=fs.readFileSync(stdout,'utf8');
   if(connected){
      assert.match(output,/PRODUCT_MAIN_E2E actual product active preflight deferred before native hold/);
      assert.equal((output.match(/^PASS actual full product connected native publication same existing one local simulator socket\r?$/gm)||[]).length,2);
      assert.match(output,/^PASS actual full product repeated connected signed update, all tabs and native LAN projection preserved\r?$/m);
   }else assert.match(output,/PASS actual full product official signed hot transport \+ visible UI \+ no device operations/);
   const officialFolder=path.join(proof.qa,'official-product-proof-profile','official-dkts-plugin-v1');
   const official=JSON.parse(fs.readFileSync(path.join(officialFolder,'selected.json'),'utf8')),expected=JSON.parse(fs.readFileSync(path.join(proof.qa,'signed-candidate.json'),'utf8'));
   assert.equal(official.trial,false);
   if(connected){const repeat=JSON.parse(fs.readFileSync(path.join(proof.qa,'signed-candidate-266.json'),'utf8'));assert.deepEqual(official.previous,expected);assert.deepEqual(official.selected,repeat);assert.deepEqual(official.watermark,{index:repeat.index,signature:repeat.signature});}
   else{assert.equal(official.previous,null);assert.deepEqual(official.selected,expected);assert.deepEqual(official.watermark,{index:expected.index,signature:expected.signature});}
   const txRoot=path.join(proof.qa,'main-hot-transactions'),tickets=fs.readdirSync(txRoot);assert.equal(tickets.length,connected?2:1);
   const history=tickets.map(t=>{const dir=path.join(txRoot,t),j=JSON.parse(fs.readFileSync(path.join(dir,'journal.json'),'utf8'));return {dir,j};}).sort((a,b)=>a.j.pending.version.localeCompare(b.j.pending.version));
   let prior;
   for(const [i,{dir,j}] of history.entries()){
      const old=['0.8.264','0.8.265'][i],next=['0.8.265','0.8.266'][i];
      assert.equal(j.phase,'committed');assert.equal(j.nativeAuthorityPublished,true);assert.equal(j.uiVisibilityRequired,true);assert.equal(j.uiVisibilityAuthorized,true);assert.equal(j.uiFinalizationAuthorized,true);assert.equal(j.uiDeliveryAuthorized,true);assert.equal(j.uiVisibleAcknowledged,true);
      assert.equal(j.old.version,old);assert.equal(j.pending.version,next);assert.equal(j.oldPackageDigest,pins[old]);assert.equal(j.pending.packageDigest,pins[next]);
      assert.notEqual(j.old.documentGeneration,j.newMain.documentGeneration);assert.notEqual(j.old.sessionId,j.newMain.sessionId);
      if(prior)assert.deepEqual(j.old,prior);prior=j.newMain;
      const raw=fs.readFileSync(path.join(dir,j.checkpointDigest+'.checkpoint.json'));assert.equal(hash(raw),j.checkpointDigest);
      const snapshot=JSON.parse(raw),artifacts=snapshot.tabs.flatMap(t=>t.dataModel.artifacts);
      for(const [suffix,value,transient] of [['a',31,false],['b',41,true]]){
        const row=artifacts.find(a=>a.id==='dkts-proof-'+suffix);assert.ok(row);assert.deepEqual(row.y,[value,value+1]);assert.equal(!!row.transient,transient);
      }
      const serialized=raw.toString('utf8');assert.ok(!serialized.includes('nativeGrant')&&!serialized.includes('sharedSessionIds')&&!serialized.includes('connectionAdoption'));
   }
   assert.equal(hash(fs.readFileSync(path.join(officialFolder,'historical-bundled-v1','0.8.264-'+pins['0.8.264']+'.dkplugin'))),pins['0.8.264']);
   assert.equal(hash(fs.readFileSync(path.join(proof.qa,'existing-measurement.json'))),proof.sentinelDigest);
   console.log('PASS actual signed full product native hot route, historical builtin archive exact, all tabs and sentinel unchanged');
 }catch(e){failure=e;throw e;}
 finally{
   // Only the spawned isolated hosted fixture process, never a user app.
   if(child?.exitCode===null){try{child.kill();}catch{}}
   for(const file of [stdout,stderr,nativeTrace].filter(Boolean))if(fs.existsSync(file))process.stdout.write(fs.readFileSync(file,'utf8'));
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
   cleanup(dir,failure);
 }
 })().catch(e=>{console.error(e);process.exitCode=1;});
}else throw Error('Expected --prepare or --run');
