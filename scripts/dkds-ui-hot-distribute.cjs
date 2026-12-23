'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const generator=require('./tauri-ui-hot-bundle.cjs'),provenance=require('./verify-dkds-provenance.cjs');
const releaseTools=()=>require('./tauri-preview-release.cjs');
const repo='davidkane0526/DK-Data-Studio',branch='feat/tauri-rust-desktop';
const root=path.resolve(__dirname,'..'),folder='updates/tauri-preview/';
const pubkey=path.join(root,folder,'signing-public-key.pub');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const sha=/^[a-f0-9]{40}$/;
const version=/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
function expected(){
 const event=JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
 const head=process.env.GITHUB_SHA,source=cp.execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!==repo||
    process.env.GITHUB_REF!=='refs/heads/'+branch||!sha.test(head)||source!==head||
    !event.head_commit?.message?.includes('[tauri-ui-hot-publish]')||
    event.head_commit?.message?.includes('[tauri-ui-hot-published]'))
   throw Error('Not an exact authorized DKDS Tauri preview CSS publication');
 return head;
}
const decode=body=>Buffer.from(body.content,'base64');
async function branchFile(name,ref,cap,optional=false){
 const info=await releaseTools().github('/repos/'+repo+'/contents/'+name+'?ref='+ref,{},optional);
 if(!info)return null;
 if(info.type!=='file'||info.encoding!=='base64'||!Number.isSafeInteger(info.size)||info.size<1||info.size>cap)
   throw Error('Invalid fixed branch asset');
 const bytes=decode(info);
 if(bytes.length!==info.size)throw Error('Fixed branch asset bytes differ');
 return bytes;
}
function run(cargoManifest,args){
 const verifyEnv={...process.env};
 for(const key of ['GH_TOKEN','GITHUB_TOKEN','TAURI_SIGNING_PRIVATE_KEY','TAURI_SIGNING_PRIVATE_KEY_PATH','TAURI_SIGNING_PRIVATE_KEY_PASSWORD'])delete verifyEnv[key];
 return cp.execFileSync('cargo',['+stable','run','--locked','--quiet','--manifest-path',cargoManifest,'--',...args],
  {cwd:root,encoding:'utf8',env:verifyEnv});
}
const installedVerifier=args=>run('scripts/fixtures/tauri-preview-update-verifier/Cargo.toml',args);
const patchVerifier=args=>run('scripts/fixtures/tauri-ui-hot-preflight/Cargo.toml',args).trim();
const sameSheets=(a,b)=>a.length===b.length&&a.every(x=>b.some(y=>x.path===y.path&&x.sha256===y.sha256));
async function prepare(scratch){
 const head=expected();
 if(await releaseTools().branchHead()!==head)throw Error('Preview branch advanced');
 const index=await branchFile(folder+'latest.json',head,16384);
 const current=JSON.parse(index),v=current.version;
 if(!version.test(v||''))throw Error('Invalid active application version');
 const prefix='https://github.com/'+repo+'/releases/download/dkds-tauri-preview-v'+v+'/';
 const exe='DK-Data-Studio-Tauri-Preview-Setup-'+v+'-x64.exe',base='DKDS-Tauri-UI-baseline.json';
 if(current.platforms?.['windows-x86_64']?.url!==prefix+exe)throw Error('Installer outside dedicated preview');
 const fingerprint=process.env.DKDS_TAURI_UPDATER_PUBLIC_KEY_SHA256;
 if(!/^[a-f0-9]{64}$/.test(fingerprint||'')||hash(fs.readFileSync(pubkey,'utf8').trim())!==fingerprint)
  throw Error('Protected dedicated public key fingerprint unavailable');
 const request=fs.mkdtempSync(path.join(scratch,'evidence-'));
 const file=(name,bytes)=>{const out=path.join(request,name);fs.writeFileSync(out,bytes,{flag:'wx'});return out;};
 const [installer,installerSig,baseline,signature]=await Promise.all([
  [exe,200*1024*1024],[exe+'.sig',16384],[base,2*1024*1024],[base+'.sig',4096]
 ].map(async ([name,cap])=>file(name,await releaseTools().fetchPublic(prefix+name,cap))));
 const evidence=await provenance.verify({baseline,signature,pubkey,publicKeySha256:fingerprint,index:file('latest.json',index),
   installer,installerSig,installerVerifier:installedVerifier,detachedVerifier:installedVerifier,
   output:path.join(request,'baseline-assets')});
 const tag=await releaseTools().github('/repos/'+repo+'/git/ref/tags/dkds-tauri-preview-v'+v);
 if(tag.object?.type!=='commit'||tag.object.sha!==evidence.sourceCommit)throw Error('Baseline source does not match installed release tag');
 const prefixPath=folder+'ui/'+v+'/',bundlePath=prefixPath+'bundle.json',sigPath=bundlePath+'.sig';
 const [previous,previousSig]=await Promise.all([
  branchFile(bundlePath,head,2*1024*1024,true),branchFile(sigPath,head,4096,true)
 ]);
 if(Boolean(previous)!==Boolean(previousSig))throw Error('Prior UI pair incomplete');
 const args=[generator.PRODUCTS.dkds.identity,v,evidence.coreVersion,String(evidence.buildFloor)];
 let prior=BigInt(evidence.buildFloor), priorCss=JSON.parse(fs.readFileSync(baseline,'utf8')).files;
 if(previous){
  const previousBuild=patchVerifier([...args,String(prior),evidence.assets,file('prior.json',previous),pubkey,file('prior.sig',previousSig)]);
  if(!/^\d{1,20}$/.test(previousBuild))throw Error('Invalid durably verified prior build');
  prior=BigInt(previousBuild);priorCss=JSON.parse(previous).files;
 }
 const bytes=generator.build({stage:root,product:'dkds',appVersion:v,coreVersion:evidence.coreVersion,buildId:'a'+(prior+1n)});
 if(sameSheets(JSON.parse(bytes).files,priorCss))return null;
 const nativeArgs=[...args,String(prior),evidence.assets];
 const candidate=file('unsigned.json',bytes);
 patchVerifier([...nativeArgs,candidate,pubkey]);
 return {head,bundlePath,sigPath,bytes,nativeArgs,candidate};
}
async function publish(result,bundle,sig){
 if(await releaseTools().branchHead()!==result.head)throw Error('Preview branch advanced; prior pair left intact');
 const query='mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}';
 const additions=[{path:result.bundlePath,contents:bundle.toString('base64')},{path:result.sigPath,contents:sig.toString('base64')}];
 const response=await releaseTools().github('/graphql',{method:'POST',body:JSON.stringify({query,variables:{input:{
  branch:{repositoryNameWithOwner:repo,branchName:branch},expectedHeadOid:result.head,
  message:{headline:'[tauri-ui-hot-published] Publish verified DKDS Tauri CSS'},fileChanges:{additions}
 }}})});
 if(response.errors||!sha.test(response.data?.createCommitOnBranch?.commit?.oid||''))throw Error('Atomic UI patch adoption failed');
}
async function main(){
 const [mode,scratch,output]=process.argv.slice(2);
 if(!['prepare','publish'].includes(mode)||!scratch||!output)throw Error('Invalid UI distribution mode');
 const result=await prepare(scratch);
 if(!result){console.log('No CSS change.');return;}
 if(mode==='prepare'){
  fs.writeFileSync(path.join(output,'bundle.json'),result.bytes,{flag:'wx'});
  fs.appendFileSync(process.env.GITHUB_OUTPUT,'changed=true\n');
 }else{
  const bundle=fs.readFileSync(path.join(output,'bundle.json')),sigPath=path.join(output,'bundle.json.sig');
  const sig=fs.readFileSync(sigPath);
  if(sig.length===0||sig.length>4096||!bundle.equals(result.bytes))throw Error('Signed candidate differs from freshly verified source');
  patchVerifier([...result.nativeArgs,result.candidate,pubkey,sigPath]);
  await publish(result,bundle,sig);
 }
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={sameSheets,expected};
