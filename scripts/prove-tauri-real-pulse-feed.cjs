'use strict';
// Hosted-only real public feed witness. Public key and published archive only;
// the hosted binary uses the same reviewed key in an isolated synthetic project.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const dist=require('./signed-pulse-distribute.cjs'),{createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime'),{writePluginPackage}=require('../desktop/plugin-package-reader');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||process.env.DKDS_BUNDLED_REAL_FEED!=='1')throw Error('Hosted real public Pulse proof only');
const root=path.resolve(__dirname,'..'),[app]=process.argv.slice(2),id='com.dkds.tools.pulse-sampler';
const sha=b=>createHash('sha256').update(b).digest('hex');
const base='https://raw.githubusercontent.com/davidkane0526/DK-Data-Studio/feat/tauri-rust-desktop/updates/bundled-pulse/';
async function readPublic(name,max){
 const response=await fetch(base+name,{redirect:'error',signal:AbortSignal.timeout(30000)});
 const length=response.headers.get('content-length');
 if(!response.ok||(length!==null&&(!/^\d+$/.test(length)||Number(length)>max)))throw Error('Public exact feed response invalid');
 const chunks=[];let total=0;
 for await(const chunk of response.body){total+=chunk.length;if(total>max)throw Error('Public exact feed exceeds limit');chunks.push(Buffer.from(chunk));}
 if(!total)throw Error('Empty public exact feed');
 return Buffer.concat(chunks);
}
(async()=>{
 const dir=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-real-pulse-feed-'));
 try{
  const key=fs.readFileSync(path.join(root,'updates/bundled-pulse/signing-public-key.pub'),'utf8').trim();
  const request=dist.validateRequest(JSON.parse(fs.readFileSync(path.join(root,'updates/bundled-pulse/release-request.json'),'utf8')),key);
  assert.equal(request.version,'1.9.34');assert.equal(request.baselineAppVersion,'0.1.39');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'src-tauri/signed-pulse-trust.json'),'utf8')),{publicKey:key});
  const pkg=createPluginPackageRuntime({app:{getAppPath:()=>root}}).readBuiltinPluginPackage(id);
  assert.equal(pkg.manifest.version,'1.9.33');
  const baseline=writePluginPackage(pkg);assert.equal(sha(baseline),request.baselineSha256);
  const prefix=request.baselineSha256+'/';
  const selectedCopy=process.env.DKDS_BUNDLED_COPY_SELECTED_PROOF==='1';
  if(selectedCopy&&process.env.GITHUB_REF!=='refs/heads/feat/tauri-pulse-copy-combined-proof')throw Error('Selected-copy seed confined to isolated proof branch');
  // This isolated startup/copy proof needs the exact already-published
  // signed archive, not a second CDN trial. Its committed lane is immutable
  // and the existing native authority independently verifies its signature.
  // Normal production real-feed proof continues to fetch actual HTTPS.
  const readExact=selectedCopy?(name,max)=>{
   const file=path.join(root,'updates/bundled-pulse',prefix+name);
   const stat=fs.lstatSync(file);
   if(!stat.isFile()||stat.size<=0||stat.size>max)throw Error('Committed selected-copy lane file invalid');
   return fs.readFileSync(file);
  }:(name,max)=>readPublic(prefix+name,max);
  const [index,signature,archive]=await Promise.all([
   readExact('latest.json',16*1024),readExact('latest.json.sig',4096),readExact('Pulse-Sampler-v'+request.version+'.dkplugin',10*1024*1024)
  ]);
  const exact=dist.unsignedFiles(request,baseline,archive);
  assert.deepEqual(index,exact['latest.json']);assert.equal(sha(archive),request.candidateSha256);
  const record={index:index.toString('base64'),signature:signature.toString('utf8').trim(),archive:archive.toString('base64')};
  fs.writeFileSync(path.join(dir,'fixture.json'),JSON.stringify({publicKey:key,valid:record}),{flag:'wx'});
  if(selectedCopy){
   const selector=path.join(dir,'host-selector');fs.mkdirSync(selector);
   fs.writeFileSync(path.join(selector,'selected.json'),JSON.stringify({selected:record,pending:null,previous:null}),{flag:'wx'});
  }
  // The native hosted fixture independently verifies this expected signed
  // record, but cannot use it for download in real-feed mode. Its usual
  // fixed HTTPS index and ZIP verifier must run on the actual button click.
  const run=spawnSync(process.execPath,['scripts/prove-tauri-signed-pulse-product.cjs',app,dir,request.version,request.candidateSha256],
   {cwd:root,env:{...process.env,DKDS_SIGNED_PULSE_PUBLIC_FEED:'1',DKDS_SIGNED_PULSE_SELECTED_COPY:selectedCopy?'1':'0'},encoding:'utf8',timeout:320000});
  if(run.stdout)process.stdout.write(run.stdout);if(run.stderr)process.stderr.write(run.stderr);
  if(run.error||run.status!==0)throw Error('Real public signed Pulse product proof failed');
  if(selectedCopy){
   assert.match(run.stdout,/PASS real public signed Pulse selected startup synthetic actual Extract and Copy controls clicked\./);
   assert.match(run.stdout,/DKDS_SIGNED_PULSE_CHILD_READY 1\.9\.34 [a-f0-9]{64}/);
  }else{
   assert.match(run.stdout,/DKDS_PULSE_NATIVE channel-context-ready/);
  assert.doesNotMatch(run.stdout,/DKDS_PULSE_NATIVE fixture-context-ready/);
  assert.match(run.stdout,/PASS real Pulse manager Check, native Cancel and Update, automatic hidden owner, actual public signed 1.9.34 fixed cycle waveform and unchanged saved synthetic old segment\. Selected signed native focused button and field read-only\. Unmounted empty, Parameters actual click, analysis and designer controls observed\. Synthetic actual Extract and Copy controls clicked\./);
  }
  assert.match(run.stdout,/PASS actual signed Pulse Unit copy; exact synthetic Windows clipboard read-back\./);
  console.log(selectedCopy?'PASS exact committed published signed Pulse ZIP; native selected startup and synthetic native copy (not live HTTPS).':'PASS actual fixed HTTPS signed Pulse public feed with real native approval and corrected waveform.');
 }finally{try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(error){if(!['ENOTEMPTY','EPERM','EBUSY'].includes(error.code))throw error;}}
})().catch(error=>{console.error(error);process.exitCode=1;});
