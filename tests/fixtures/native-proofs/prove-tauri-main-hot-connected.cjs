'use strict';
// Actual disposable signed DKTS .264 -> .265 -> .266 connected local
// identity simulator proof. No physical instrument, existing data or feed.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process'),{createHash}=require('node:crypto');
const pkg=require('../../../desktop/plugin-package-reader.js');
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
   const host=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../../package.json'),'utf8')),minimumCoreVersion=host.sdkExportIdentity?.coreVersion||host.version;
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
   const sentinel='{"measurement":[17,-2],"untouched":true}';fs.writeFileSync(path.join(qa,'existing-measurement.json'),sentinel,{flag:'wx'});
   const config={plugins:{updater:{pubkey,endpoints:['https://raw.githubusercontent.com/davidkane0526/DK-Test-Studio/refs/heads/feat/tauri-windows-shadow/updates/tauri-preview/latest.json'],requireSignedVersion:true}}};
   fs.writeFileSync(path.join(dir,'proof.json'),JSON.stringify({config,qa,pins,sentinelDigest:hash(Buffer.from(sentinel)),oldDigest:pins['0.8.264'],nextDigest:pins['0.8.265']}),{flag:'wx'});
   console.log(path.join(dir,'proof.json'));
 }catch(error){failure=error;cleanup(dir,failure);throw error;}
}else if(process.argv[2]==='--run'){
 const proofPath=path.resolve(process.argv[3]),dir=safe(path.dirname(proofPath)),proof=JSON.parse(fs.readFileSync(proofPath,'utf8'));
 assert.equal(path.basename(proofPath),'proof.json');assert.equal(proof.qa,path.join(dir,'native-zip-fixture'));assert.deepEqual(proof.pins,pins);
 const exe=path.resolve(process.argv[4]);assert.equal(path.basename(exe),'dkds-tauri-desktop.exe');let failure;
 try{
   const proc=spawnSync(exe,['--diagnose-startup'],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:path.join(dir,'webview'),DKDS_TOP_QA_DIR:proof.qa,
      DKDS_TOP_QA_PHASE:'native-main-hot-signed-proof',DKDS_MAIN_HOT_SIGNED_PROOF:'1',DKDS_MAIN_HOT_CONNECTIVITY_PROOF:'1',
      DKDS_SIGNED_MAIN_PREFLIGHT_PROOF:'1',DKDS_SIGNED_MAIN_CONNECTED_PROOF:'1',DKDS_SIGNED_MAIN_CRASH_PHASE:'',
      DKDS_SIGNED_MAIN_BASELINE_DIGEST:pins['0.8.264'],DKDS_SIGNED_MAIN_CANDIDATE_DIGEST:pins['0.8.265'],DKDS_SIGNED_MAIN_REPEAT_DIGEST:pins['0.8.266']},
      encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:220000,windowsHide:false,maxBuffer:8*1024*1024});
   if(proc.stdout)process.stdout.write(proc.stdout);if(proc.stderr)process.stderr.write(proc.stderr);
   if(proc.error||proc.status!==0)throw Error('Actual hosted signed connected DKTS process failed');
   assert.match(proc.stdout,/MAIN_SIGNED_NATIVE local-preflight-rejected-before-native-reservation/);
   assert.match(proc.stdout,/MAIN_SIGNED_NATIVE actual-active-preflight-deferred-no-native-hold/);
   assert.equal((proc.stdout.match(/PASS actual signed DKTS native connected publication same existing one local simulator socket and workspace/g)||[]).length,2);
   assert.match(proc.stdout,/PASS hosted signed DKTS actual connected native repeated main update, all tabs preserved and one simulator socket/);
   const official=JSON.parse(fs.readFileSync(path.join(proof.qa,'official-product-proof-profile','official-dkts-plugin-v1','selected.json'),'utf8'));
   assert.equal(official.trial,false);
   // The native signed selector deliberately retains the previous committed
   // .265 record as exact recovery fallback after .266. Verify both records
   // against their original disposable signer bytes, without dumping ZIPs.
   for(const [record,file,version] of [[official.previous,'signed-candidate.json','0.8.265'],[official.selected,'signed-candidate-266.json','0.8.266']]){
      const expectedRecord=JSON.parse(fs.readFileSync(path.join(proof.qa,file),'utf8'));
      assert.ok(record&&record.index===expectedRecord.index&&record.signature===expectedRecord.signature,'Exact signed selector record/index/signature differs: '+version);
      const index=JSON.parse(Buffer.from(record.index,'base64'));assert.equal(index.version,version);assert.equal(index.sha256,pins[version]);
      assert.equal(hash(Buffer.from(record.archive,'base64')),pins[version]);
   }
   assert.deepEqual(official.watermark,{index:official.selected.index,signature:official.selected.signature});
   const txRoot=path.join(proof.qa,'main-hot-transactions'),tickets=fs.readdirSync(txRoot);assert.equal(tickets.length,2);
   const history=tickets.map(t=>{const dir=path.join(txRoot,t),j=JSON.parse(fs.readFileSync(path.join(dir,'journal.json'),'utf8'));return {dir,j};}).sort((a,b)=>a.j.pending.version.localeCompare(b.j.pending.version));
   let previous;
   for(const [i,{j,dir}] of history.entries()){
     const old=['0.8.264','0.8.265'][i],next=['0.8.265','0.8.266'][i];
     assert.equal(j.phase,'committed');assert.equal(j.nativeAuthorityPublished,true);assert.equal(j.old.version,old);assert.equal(j.pending.version,next);
     assert.equal(j.oldPackageDigest,pins[old]);assert.equal(j.pending.packageDigest,pins[next]);assert.equal(j.newMain.version,next);
     assert.notEqual(j.old.documentGeneration,j.newMain.documentGeneration);assert.notEqual(j.old.sessionId,j.newMain.sessionId);
     if(previous)assert.deepEqual(j.old,previous);previous=j.newMain;
     const raw=fs.readFileSync(path.join(dir,j.checkpointDigest+'.checkpoint.json'));assert.equal(hash(raw),j.checkpointDigest);
     const snapshot=JSON.parse(raw),artifacts=snapshot.tabs.flatMap(t=>t.dataModel.artifacts);
     for(const [suffix,value,transient] of [['a',31,false],['b',41,true]]){const row=artifacts.find(a=>a.id==='dkts-proof-'+suffix);assert.ok(row);assert.deepEqual(row.y,[value,value+1]);assert.equal(!!row.transient,transient);}
     // Connection grants and receipts are volatile native-only, not project data.
     const text=raw.toString('utf8');assert.ok(!text.includes('nativeGrant')&&!text.includes('sharedSessionIds')&&!text.includes('connectionAdoption'));
   }
   assert.equal(hash(fs.readFileSync(path.join(proof.qa,'existing-measurement.json'))),proof.sentinelDigest);
   console.log('PASS actual signed DKTS .264 -> .265 -> .266 repeated native publication, exact fresh owners, one existing localhost socket, active read-only exchange deferred without interruption, immutable raw/transient checkpoint and untouched synthetic measurement; no physical instrument.');
 }catch(error){failure=error;throw error;}finally{cleanup(dir,failure);}
}else throw Error('Use --prepare or --run for disposable connected proof');
