'use strict';
// Separate signed bundled Pulse proof; disposable hosted keys only.
// No app/plugin publication, user files, device operation or public endpoint.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Disposable hosted Windows proof only');
const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-signed-bundled-pulse-'));
const pkg=require('../desktop/plugin-package-reader.js'),id='com.dkds.tools.pulse-sampler',activity='pulse-sampler-tool';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function cli(args,env={}){
 const commandArgs=['--yes','--package','@tauri-apps/cli@2.12.1','tauri',...args].map(arg=>/\s/.test(arg)?'"'+arg+'"':arg);
 const run=spawnSync('npx.cmd',commandArgs,{cwd:dir,env:{...process.env,...env},encoding:'utf8',shell:true,windowsHide:true,timeout:120000});
 // Never print private fixture key generation output or key material.
 if(run.status!==0||run.error)throw Error('Disposable bundled Pulse signing failed: '+args.slice(0,2).join(' '));
}
try{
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
}finally{fs.rmSync(dir,{recursive:true,force:true});}
