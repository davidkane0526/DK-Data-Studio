'use strict';
// Independent disposable signer rehearsal; never production environment/keys.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const dist=require('./signed-pulse-distribute.cjs'),{createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime'),{readPluginPackageBytes,writePluginPackage}=require('../desktop/plugin-package-reader');
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||process.platform!=='linux')throw Error('Hosted disposable Ubuntu signer proof only');
const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'pulse-publisher-proof-'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const publicEnv={...process.env};for(const name of ['GH_TOKEN','GITHUB_TOKEN','TAURI_SIGNING_PRIVATE_KEY','TAURI_SIGNING_PRIVATE_KEY_PATH','TAURI_SIGNING_PRIVATE_KEY_PASSWORD'])delete publicEnv[name];
const password='disposable-pulse-publisher-proof-only',key=path.join(dir,'key'),wrong=path.join(dir,'wrong');
function signer(args,env=publicEnv){cp.execFileSync('npx',['--offline','--yes','--package','@tauri-apps/cli@2.12.1','tauri','signer',...args],{cwd:root,env,stdio:'pipe'});}
function verify(pub,body,sig){cp.execFileSync('cargo',['+stable','run','--locked','--quiet','--manifest-path','scripts/fixtures/tauri-preview-update-verifier/Cargo.toml','--','--baseline-signature',pub,body,sig],{cwd:root,env:publicEnv,stdio:'pipe'});}
async function main(){
 try{
  for(const file of [key,wrong])signer(['generate','--ci','-p',password,'-w',file]);
  const publicText=fs.readFileSync(key+'.pub','utf8').trim();
  const original=createPluginPackageRuntime({app:{getAppPath:()=>root}}).readBuiltinPluginPackage('com.dkds.tools.pulse-sampler');
  const baseline=writePluginPackage(original),old=readPluginPackageBytes(baseline);
  function build(n){
   const m=structuredClone(old.manifest),parts=m.version.split('.').map(Number);parts[2]+=n;m.version=parts.join('.');
   const zip=writePluginPackage({...old,manifest:m,files:{...old.files,[m.entry]:old.files[m.entry].replace(/^  const manifest=\{[^\r\n]*\};\r?$/m,()=> '  const manifest='+JSON.stringify(m)+';')}});
   const spec={baselineAppVersion:'0.1.38',baselineCommit:'a'.repeat(40),sourceCommit:'b'.repeat(40),baselineSha256:sha(baseline),candidateSha256:sha(zip),version:m.version,minimumCoreVersion:'3.72.87',publicKeySha256:sha(publicText)};
   dist.validateRequest({schema:1,release:spec},publicText,sha(publicText));
   const files=dist.unsignedFiles(spec,baseline,zip),body=path.join(dir,'candidate-'+n+'.json');
   fs.writeFileSync(body,files['latest.json'],{flag:'wx'});
   signer(['sign','--app-version',m.version,body],{...publicEnv,TAURI_SIGNING_PRIVATE_KEY_PATH:key,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:password});
   files['latest.json.sig']=fs.readFileSync(body+'.sig');verify(key+'.pub',body,body+'.sig');
   assert.throws(()=>verify(wrong+'.pub',body,body+'.sig'));
   const mutated=body+'.tamper';fs.writeFileSync(mutated,Buffer.concat([files['latest.json'],Buffer.from(' ')]),{flag:'wx'});
   assert.throws(()=>verify(key+'.pub',mutated,body+'.sig'));
   return {files,row:JSON.parse(files['latest.json'])};
  }
  const first=build(1),next=build(2);
  // Private fixture keys are no longer needed. Retain public material for
  // independent verification only, then remove the entire disposable directory.
  fs.rmSync(key);fs.rmSync(wrong);
  const store=new Map(),read=async(file,cap)=>{const b=store.get(file)||null;if(b)assert.ok(b.length<=cap);return b;};
  const verifyPrior=(body,sig)=>{const b=path.join(dir,'prior.json'),s=b+'.sig';fs.writeFileSync(b,body,{flag:'wx'});fs.writeFileSync(s,sig,{flag:'wx'});verify(key+'.pub',b,s);};
  const additions=await dist.plan(first.files,read,()=>assert.fail('Unexpected prior'));
  for(const [file,bytes] of additions)store.set(file,bytes);
  const advanced=await dist.plan(next.files,read,verifyPrior);assert.equal(advanced.length,5);
  assert.ok(!advanced.some(([file])=>file===dist.routes(first.row).zip));
  assert.equal(store.get(dist.routes(first.row).zip),first.files['candidate.dkplugin']);
  console.log('PASS independent disposable Tauri signer, detached verifier, wrong key/tamper refusal and immutable Pulse raw publication plan.');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
