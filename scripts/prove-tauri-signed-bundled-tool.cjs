'use strict';
// Separate signed bundled Pulse proof; disposable hosted keys only.
// No app/plugin publication, user files or device operation. Optional hosted
// real-feed rehearsal consumes only the immutable already-published public lane.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Disposable hosted Windows proof only');
const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-signed-bundled-pulse-'));
const pkg=require('../desktop/plugin-package-reader.js'),id='com.dkds.tools.pulse-sampler',activity='pulse-sampler-tool';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const app=path.join(root,'src-tauri/target/release/dkds-tauri-desktop.exe');
let restoreOrdinary=null;
function cli(args,env={}){
 const commandArgs=['--yes','--package','@tauri-apps/cli@2.12.1','tauri',...args].map(arg=>/\s/.test(arg)?'"'+arg+'"':arg);
 const run=spawnSync('npx.cmd',commandArgs,{cwd:dir,env:{...process.env,...env},encoding:'utf8',shell:true,windowsHide:true,timeout:120000});
 // Never print private fixture key generation output or key material.
 if(run.status!==0||run.error)throw Error('Disposable bundled Pulse signing failed: '+args.slice(0,2).join(' '));
}
try{
 const webview=process.env.DKDS_BUNDLED_HOSTED_WEBVIEW==='1';
 if(webview){
  const prepare=spawnSync(process.execPath,['scripts/prepare-tauri-desktop.cjs'],{cwd:root,env:{...process.env,DKDS_TAURI_TOP_PREVIEW:'1'},encoding:'utf8',timeout:120000});
  if(prepare.status!==0||prepare.error)throw Error('Hosted signed Pulse renderer preparation failed');
 }
 const inventory=fs.readFileSync(path.join(root,'dist/tauri-builtin-plugin-export.tsv'),'utf8').trim().split(/\r?\n/);
 const archive=fs.readFileSync(path.join(root,'dist/tauri-builtin-plugin-export.bin'));
 let offset=0,baseline=null,baselineSha=null;
 for(const line of inventory){const [name,length,digest]=line.split('\t'),count=Number(length);assert.ok(Number.isSafeInteger(count)&&count>0);
  if(name===id){assert.equal(baseline,null);baseline=archive.subarray(offset,offset+count);baselineSha=digest;assert.equal(sha(baseline),digest);}
  offset+=count;}
 assert.equal(offset,archive.length);assert.ok(baseline);
 const original=pkg.readPluginPackageBytes(baseline),floor=original.manifest.version,parts=floor.split('.').map(Number);
 assert.deepEqual(original.manifest.tasks,[{id:'extract-steady-state',entry:'steady-state-task.js'}]);
 assert.equal(original.manifest.scripts.at(-2),'cooperative-hot-lifecycle.js');assert.equal(original.manifest.scripts.at(-1),original.manifest.entry);
 assert.ok(original.files['cooperative-hot-lifecycle.js']);
 const version=increment=>[parts[0],parts[1],parts[2]+increment].join('.');
 function candidate(increment,mutate=()=>{}){
  const manifest=structuredClone(original.manifest);manifest.version=version(increment);mutate(manifest);
  const prior=original.files[manifest.entry],seam=/^  const manifest=\{[^\r\n]*\};\r?$/m,match=prior.match(seam);
  assert.ok(match);const source=prior.replace(seam,()=> '  const manifest='+JSON.stringify(manifest)+';');
  const bytes=pkg.writePluginPackage({...original,manifest,files:{...original.files,[manifest.entry]:source}});
  const checked=pkg.readPluginPackageBytes(bytes);assert.deepEqual(checked.manifest,manifest);return {bytes,manifest};
 }
 const first=candidate(1),next=candidate(2),task=candidate(1,m=>{m.tasks[0].id='wrong-worker';}),permission=candidate(1,m=>{m.capabilities.push('fixture.extra-permission');}),scriptDrift=candidate(1,m=>{m.scripts=m.scripts.filter(s=>s!=='cooperative-hot-lifecycle.js');m.scripts.push('cooperative-hot-lifecycle.js');});
 const privateKey=path.join(dir,'pulse-disposable.key'),wrong=path.join(dir,'wrong-disposable.key');
 const password='dkds-disposable-bundled-tool-test';
 for(const file of [privateKey,wrong])cli(['signer','generate','--ci','-p',password,'-w',file]);
 const key=fs.readFileSync(privateKey+'.pub','utf8').trim(),wrongKey=fs.readFileSync(wrong+'.pub','utf8').trim();
 function record(name,source,modify=()=>{}){
  const index={schema:'dkds-bundled-tool-channel-v1',id,activity,version:source.manifest.version,apiVersion:'1.19.0',packageFormat:2,bytes:source.bytes.length,
   sha256:sha(source.bytes),baselineVersion:floor,baselineSha256:baselineSha,commit:'a'.repeat(40),minimumCoreVersion:'3.72.87'};
  modify(index);const file=path.join(dir,name+'.json');fs.writeFileSync(file,JSON.stringify(index),{flag:'wx'});
  cli(['signer','sign','--app-version',source.manifest.version,file],{TAURI_SIGNING_PRIVATE_KEY_PATH:privateKey,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:password});
  return {index:fs.readFileSync(file).toString('base64'),signature:fs.readFileSync(file+'.sig','utf8').trim(),archive:source.bytes.toString('base64')};
 }
 const fixture={publicKey:key,wrongKey,valid:record('valid',first),next:record('next',next),wrongId:record('wrong-id',first,i=>{i.id='com.dkds.fixture.wrong';}),
  wrongDigest:record('wrong-digest',first,i=>{i.sha256='0'.repeat(64);}),taskDrift:record('task-drift',task),permissionDrift:record('permission-drift',permission),scriptDrift:record('script-drift',scriptDrift)};
 const bytes=Buffer.from(JSON.stringify(fixture));assert.ok(bytes.length<32*1024*1024);
 fs.writeFileSync(path.join(dir,'fixture.json'),bytes,{flag:'wx'});
 for(const file of [privateKey,privateKey+'.pub',wrong,wrong+'.pub'])fs.rmSync(file);
 const run=spawnSync('cargo.exe',['+stable','test','--locked','--manifest-path','src-tauri/Cargo.toml','--features','preview-updater','hosted_disposable_signed_pulse_exact_worker_selector_and_rollback','--','--nocapture'],
  {cwd:root,env:{...process.env,DKDS_SIGNED_BUNDLED_TOOL_FIXTURE:dir},encoding:'utf8',windowsHide:true,timeout:180000});
 if(run.stdout)process.stdout.write(run.stdout);if(run.stderr)process.stderr.write(run.stderr);
 if(run.error||run.status!==0)throw Error('Native signed bundled Pulse test failed');
 assert.match(run.stdout,/PASS exact signed bundled main factory grant and native document invalidation\./);
 assert.match(run.stdout,/PASS exact signed bundled native candidate and durable main-child CAS; generic publication remains closed\./);
 assert.match(run.stdout,/PASS actual disposable signed bundled Pulse worker contract, separate key\/ID\/digest\/task\/permission rejection, exact old and rollback selector\./);
 assert.match(run.stdout,/PASS repeated exact signed bundled native selection from previously verified startup owner\./);
 assert.match(run.stdout,/PASS verified startup selector, main activation gating, and previous signed revision rollback\./);
 if(webview){
  // The previous workflow step built the ordinary unsigned smoke host. Cargo
  // will overwrite that same binary with the disposable top-ci feature set.
  restoreOrdinary=require('./tauri-proof-release-binary.cjs').protectReleaseBinary(app,path.join(dir,'ordinary-unsigned-host.exe'));
  const build=spawnSync('cargo.exe',['+stable','build','--locked','--release','--manifest-path','src-tauri/Cargo.toml','--features','custom-protocol,preview-updater,top-ci'],{cwd:root,encoding:'utf8',timeout:600000});
  if(build.stdout)process.stdout.write(build.stdout);if(build.stderr)process.stderr.write(build.stderr);
  if(build.status!==0||build.error)throw Error('Hosted signed Pulse WebView build failed');
  const qa=path.join(dir,'native-zip-fixture'),profile=path.join(dir,'webview'),sentinel=path.join(qa,'protected-synthetic-data.txt');
  fs.mkdirSync(qa);fs.writeFileSync(sentinel,'original synthetic bytes',{flag:'wx'});
  const env={...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,DKDS_TOP_QA_DIR:qa,DKDS_TOP_QA_PHASE:'signed-bundled-pulse-proof',DKDS_SIGNED_BUNDLED_TOOL_FIXTURE:dir};
  for(const [reopen,repeat,expected] of [[false,false,first],[true,false,first],[false,true,next],[true,false,next]]){
   const host=spawnSync(app,[],{cwd:root,env:{...env,DKDS_SIGNED_PULSE_REPEAT:repeat?'1':'0'},encoding:'utf8',timeout:120000});
   if(host.stdout)process.stdout.write(host.stdout);if(host.stderr)process.stderr.write(host.stderr);
   if(host.status!==0||host.error)throw Error('Hosted signed Pulse WebView proof failed: '+(reopen?'restart':'candidate'));
   assert.match(host.stdout,reopen?/PASS real signed Pulse startup main activation and selected native child open\./:/PASS real signed Pulse isolated native child and main factory CAS, protected synthetic data unchanged\./);
   const state=JSON.parse(fs.readFileSync(path.join(dir,'host-selector','selected.json'),'utf8'));
   assert.equal(sha(Buffer.from(state.selected.archive,'base64')),sha(expected.bytes));assert.equal(state.pending,null);
   assert.equal(fs.readFileSync(sentinel,'utf8'),'original synthetic bytes');
   if(reopen)assert.ok(host.stdout.includes('DKDS_SIGNED_PULSE_CHILD_READY '+expected.manifest.version+' '+sha(expected.bytes)),'actual selected native child must complete Ready');
  }
  console.log('PASS hosted actual signed Pulse first and repeated isolated candidates, main factory and durable restart.');
  const product=path.join(dir,'product');fs.mkdirSync(product);fs.copyFileSync(path.join(dir,'fixture.json'),path.join(product,'fixture.json'));
  let publicFeedFailure=false;
  if(process.env.DKDS_BUNDLED_REAL_FEED==='1'){
   const real=spawnSync(process.execPath,['scripts/prove-tauri-real-pulse-feed.cjs',app],{cwd:root,encoding:'utf8',timeout:360000});
   if(real.stdout)process.stdout.write(real.stdout);if(real.stderr)process.stderr.write(real.stderr);
   publicFeedFailure=!!real.error||real.status!==0;
  }
  const checked=spawnSync(process.execPath,['scripts/prove-tauri-signed-pulse-product.cjs',app,product,first.manifest.version,sha(first.bytes)],{cwd:root,encoding:'utf8',timeout:240000});
  if(checked.stdout)process.stdout.write(checked.stdout);if(checked.stderr)process.stderr.write(checked.stderr);
  if(checked.error||checked.status!==0||publicFeedFailure)throw Error('Hosted signed Pulse product approval proof failed');
 }
}finally{
 // Restore before cleanup even on a failed candidate/restart or Cargo build.
 // If restore fails, preserve the verified backup in runner temp and fail CI.
 if(restoreOrdinary){const restored=restoreOrdinary();console.log('PASS ordinary unsigned smoke executable restored byte-for-byte: '+restored);}
 try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(error){if(!['ENOTEMPTY','EPERM','EBUSY'].includes(error.code))throw error;}}
