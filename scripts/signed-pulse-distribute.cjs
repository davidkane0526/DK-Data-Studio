'use strict';
// Dedicated bundled Pulse release lane. No private signing material in JS.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),cp=require('node:child_process');
const {descriptor}=require('./prepare-signed-pulse-release.cjs');
const repo='davidkane0526/DK-Data-Studio',branch='feat/tauri-rust-desktop',root=path.resolve(__dirname,'..'),prefix='updates/bundled-pulse/';
const appKey=path.join(root,'updates/tauri-preview/signing-public-key.pub');
const pulseKey=path.join(root,prefix,'signing-public-key.pub');
const dkdsAppFingerprint='68df1a606fa645256146ba04d9aae22e8873a441db384015d8f72813ae856590';
const existingAppFingerprints=new Set(['68df1a606fa645256146ba04d9aae22e8873a441db384015d8f72813ae856590','0b934e8cdf5b98d3700a95d0c67aed1d71ab3b4eb6b43e11bcfff7a8b0472a2e']);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
// Compare actual public key material, not just an alterable comment/key ID.
const existingAppMaterials=new Set(['d9e872dc011f179ae7e99b2b606e72cf6343598327c4e0809bca0d5de7623133','97c11aa4ae34ff4f32f3bc97285faf817d8d6fcbfff253f3a35c4a432fc29a22']);
function keyMaterialHash(key){
 if(typeof key!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(key))throw Error('Invalid Pulse signing public key encoding');
 const outer=Buffer.from(key,'base64');if(outer.toString('base64')!==key)throw Error('Noncanonical Pulse public key encoding');
 const lines=outer.toString('utf8').trim().split(/\r?\n/),material=Buffer.from(lines.at(-1),'base64');
 if(lines.length!==2||!lines[0].startsWith('untrusted comment: ')||material.length!==42||material.subarray(0,2).toString()!=='Ed'||material.toString('base64')!==lines[1])throw Error('Invalid Minisign public key material');
 return sha(material.subarray(10));
}
const hex=(v,n)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
const version=v=>typeof v==='string'&&/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(v);
const newer=(a,b)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i];return false;};
const encode=o=>Buffer.from(JSON.stringify(o,null,2)+'\n');
const limits={index:16*1024,sig:4096,zip:10*1024*1024};
const exactKeys=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join('|')===keys.slice().sort().join('|');
function read(file,max){const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>max)throw Error('Invalid bounded release file: '+path.basename(file));const b=fs.readFileSync(file);if(b.length!==stat.size)throw Error('Release file changed while reading');return b;}
function publicKeyBytes(file){const raw=read(file,limits.sig).toString('utf8').trim();if(!/^[A-Za-z0-9+/]+={0,2}$/.test(raw))throw Error('Invalid Pulse signing public key encoding');return raw;}
function validateRequest(doc,key,protectedFingerprint=null){
 const v=doc?.release;
 if(!exactKeys(doc,['schema','release'])||doc.schema!==1||!exactKeys(v,['baselineAppVersion','baselineCommit','baselineSha256','sourceCommit','version','candidateSha256','minimumCoreVersion','publicKeySha256'])||
    ![v.baselineAppVersion,v.version,v.minimumCoreVersion].every(version)||![v.baselineCommit,v.sourceCommit].every(x=>hex(x,40))||
    ![v.baselineSha256,v.candidateSha256,v.publicKeySha256].every(x=>hex(x,64))||v.baselineSha256===v.candidateSha256||
    typeof key!=='string'||sha(key)!==v.publicKeySha256||existingAppFingerprints.has(v.publicKeySha256)||existingAppMaterials.has(keyMaterialHash(key))||
    (protectedFingerprint!==null&&protectedFingerprint!==v.publicKeySha256))throw Error('Invalid separately reviewed signed Pulse release request or signer');
 return Object.freeze({...v});
}
function request(requireProtected=false){
 const key=publicKeyBytes(pulseKey),trust=JSON.parse(read(path.join(root,'src-tauri/signed-pulse-trust.json'),limits.sig));
 if(!exactKeys(trust,['publicKey'])||(trust.publicKey!==null&&trust.publicKey!==key))throw Error('Compiled Pulse trust does not match publisher');
 const fingerprint=requireProtected?process.env.DKDS_PULSE_TOOL_SIGNING_PUBLIC_KEY_SHA256:null;
 if(requireProtected&&!hex(fingerprint,64))throw Error('Protected Pulse-only public key fingerprint missing');
 return validateRequest(JSON.parse(read(path.join(root,prefix,'release-request.json'),limits.index)),key,fingerprint);
}
function expected(){
 const event=JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')),head=process.env.GITHUB_SHA;
 const local=git(['rev-parse','HEAD']).trim();
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!==repo||process.env.GITHUB_REF!=='refs/heads/'+branch||
    !hex(head,40)||local!==head||!event.head_commit?.message?.includes('[signed-pulse-publish]')||event.head_commit?.message?.includes('[signed-pulse-published]'))throw Error('Not the exact authorized Pulse release marker');
 return head;
}
const releaseTools=()=>require('./tauri-preview-release.cjs');
function sanitizedEnv(){const env={...process.env};for(const key of ['GH_TOKEN','GITHUB_TOKEN','TAURI_SIGNING_PRIVATE_KEY','TAURI_SIGNING_PRIVATE_KEY_PATH','TAURI_SIGNING_PRIVATE_KEY_PASSWORD'])delete env[key];return env;}
function git(args,cwd=root){return cp.execFileSync('git',args,{cwd,encoding:'utf8',env:sanitizedEnv(),maxBuffer:4*1024*1024});}
function verifyDetached(pubkey,body,sig){
 read(pubkey,limits.sig);read(body,2*1024*1024);read(sig,limits.sig);
 cp.execFileSync('cargo',['+stable','run','--locked','--quiet','--manifest-path','scripts/fixtures/tauri-preview-update-verifier/Cargo.toml','--','--baseline-signature',pubkey,body,sig],{cwd:root,env:sanitizedEnv(),stdio:'pipe'});
}
async function officialBaseline(spec,scratch){
 const tag='dkds-tauri-preview-v'+spec.baselineAppVersion,releaseBase='https://github.com/'+repo+'/releases/download/'+tag+'/';
 const {github,fetchPublic}=releaseTools();
 const ref=await github('/repos/'+repo+'/git/ref/tags/'+tag);
 if(ref.object?.type!=='commit'||ref.object.sha!==spec.baselineCommit)throw Error('Pulse baseline must be a real signed DKDS app release tag');
 const release=await github('/repos/'+repo+'/releases/tags/'+tag);
 if(release.draft||release.tag_name!==tag)throw Error('Pulse baseline app release not public');
 if(sha(publicKeyBytes(appKey))!==dkdsAppFingerprint)throw Error('Official DKDS baseline key changed: review required');
 const name='DKDS-Tauri-UI-baseline.json';
 const [body,sig]=await Promise.all([fetchPublic(releaseBase+name,2*1024*1024),fetchPublic(releaseBase+name+'.sig',limits.sig)]);
 const baseline=path.join(scratch,'app-baseline.json'),signature=baseline+'.sig';
 fs.writeFileSync(baseline,body,{flag:'wx'});fs.writeFileSync(signature,sig,{flag:'wx'});verifyDetached(appKey,baseline,signature);
 const row=JSON.parse(body);
 if(row.schema!=='dkds-tauri-ui-baseline-v1'||row.repository!==repo||row.identity!=='com.dk.datastudio.tauripreview'||row.sourceCommit!==spec.baselineCommit||
    row.appVersion!==spec.baselineAppVersion||row.coreVersion!==spec.minimumCoreVersion||
    row.installer?.url!==releaseBase+'DK-Data-Studio-Tauri-Preview-Setup-'+spec.baselineAppVersion+'-x64.exe')throw Error('Signed app baseline source/identity mismatch');
}
function packageAt(commit,scratch,name){
 const checkout=path.join(scratch,name);
 // Source is an explicitly reviewed ancestor. Package using ITS exact
 // canonical native bundled resolver and SDK writer, without a private key.
 git(['worktree','add','--detach',checkout,commit]);
 try{
  if(git(['rev-parse','HEAD'],checkout).trim()!==commit)throw Error('Wrong source worktree');
  const code="const p=require('./desktop/main-modules/plugin-package-runtime').createPluginPackageRuntime({app:{getAppPath:()=>process.cwd()}}).readBuiltinPluginPackage('com.dkds.tools.pulse-sampler');if(!p)throw Error('Pulse missing');process.stdout.write(require('./desktop/plugin-package-reader').writePluginPackage(p));";
  const bytes=cp.execFileSync(process.execPath,['-e',code],{cwd:checkout,env:sanitizedEnv(),maxBuffer:limits.zip+4096});
  if(bytes.length<30||bytes.length>limits.zip)throw Error('Invalid exact SDK ZIP');
  return bytes;
 }finally{git(['worktree','remove','--force',checkout]);}
}
function unsignedFiles(spec,baseline,candidate){
 if(sha(baseline)!==spec.baselineSha256||sha(candidate)!==spec.candidateSha256)throw Error('Pinned SDK ZIP digest differs from reviewed source');
 const row=descriptor(baseline,candidate,spec.sourceCommit,spec.minimumCoreVersion);
 if(row.version!==spec.version)throw Error('Pinned candidate version differs');
 return {'baseline.dkplugin':baseline,'candidate.dkplugin':candidate,'latest.json':encode(row)};
}
function writeFresh(directory,files){
 fs.mkdirSync(directory);for(const [name,b] of Object.entries(files))fs.writeFileSync(path.join(directory,name),b,{flag:'wx'});
}
function readArtifact(directory,spec,signed=false){
 const expectedNames=['baseline.dkplugin','candidate.dkplugin','latest.json',...(signed?['latest.json.sig']:[])];
 if(fs.readdirSync(directory).sort().join('|')!==expectedNames.sort().join('|'))throw Error('Unexpected Pulse artifact inventory');
 const files=unsignedFiles(spec,read(path.join(directory,'baseline.dkplugin'),limits.zip),read(path.join(directory,'candidate.dkplugin'),limits.zip));
 if(!read(path.join(directory,'latest.json'),limits.index).equals(files['latest.json']))throw Error('Descriptor bytes differ from exact SDK ZIP');
 if(signed)files['latest.json.sig']=read(path.join(directory,'latest.json.sig'),limits.sig);
 return files;
}
async function prepare(spec,head,scratch){
 if(await releaseTools().branchHead()!==head)throw Error('Core branch advanced: prior channel left unchanged');
 for(const commit of [spec.baselineCommit,spec.sourceCommit]){
  if(git(['cat-file','-t',commit]).trim()!=='commit')throw Error('Not an exact source commit');
  git(['merge-base','--is-ancestor',commit,head]);
 }
 await officialBaseline(spec,scratch);
 return unsignedFiles(spec,packageAt(spec.baselineCommit,scratch,'baseline-worktree'),packageAt(spec.sourceCommit,scratch,'candidate-worktree'));
}
function routes(row){
 if(!hex(row.baselineSha256,64)||!version(row.version))throw Error('Invalid fixed publication path');
 const base=prefix+row.baselineSha256+'/';
 return {zip:base+'Pulse-Sampler-v'+row.version+'.dkplugin',immutableIndex:base+'revisions/'+row.version+'/latest.json',
  immutableSig:base+'revisions/'+row.version+'/latest.json.sig',index:base+'latest.json',sig:base+'latest.json.sig'};
}
function verifiedPrior(baseline,priorBody,priorZip){
 const row=JSON.parse(priorBody);
 if(!version(row.version)||!hex(row.commit,40)||!version(row.minimumCoreVersion))throw Error('Invalid previous Pulse descriptor');
 if(!encode(descriptor(baseline,priorZip,row.commit,row.minimumCoreVersion)).equals(priorBody))throw Error('Prior signed descriptor/package bytes differ');
 return row;
}
async function plan(files,get,verifyPriorSignature){
 const current=JSON.parse(files['latest.json']),r=routes(current),prior=await get(r.index,limits.index),sig=await get(r.sig,limits.sig);
 if(Boolean(prior)!==Boolean(sig))throw Error('Prior Pulse index and signature incomplete');
 if(prior){
  await verifyPriorSignature(prior,sig);
  const parsed=JSON.parse(prior),p=routes(parsed);
  if(parsed.baselineSha256!==current.baselineSha256)throw Error('Wrong baseline namespace');
  const [zip,immutableIndex,immutableSig]=await Promise.all([get(p.zip,limits.zip),get(p.immutableIndex,limits.index),get(p.immutableSig,limits.sig)]);
  if(!zip||!immutableIndex?.equals(prior)||!immutableSig?.equals(sig))throw Error('Prior immutable Pulse publication incomplete or changed');
  verifiedPrior(files['baseline.dkplugin'],prior,zip);
  if(parsed.version===current.version){
   if(!prior.equals(files['latest.json'])||!zip.equals(files['candidate.dkplugin']))throw Error('Refusing divergent same-version Pulse package');
   // Original signature and byte-identical immutable archive stay untouched.
   return [];
  }
  if(!newer(current.version,parsed.version))throw Error('Pulse version must advance');
 }
 for(const [target,cap] of [[r.zip,limits.zip],[r.immutableIndex,limits.index],[r.immutableSig,limits.sig]]){
  if(await get(target,cap))throw Error('Immutable Pulse release path already exists');
 }
 return [[r.zip,files['candidate.dkplugin']],[r.immutableIndex,files['latest.json']],[r.immutableSig,files['latest.json.sig']],[r.index,files['latest.json']],[r.sig,files['latest.json.sig']]];
}
async function fetchRaw(file,head,cap,check=null){
 const suffix=check?'?published='+check:'';
 const response=await fetch('https://raw.githubusercontent.com/'+repo+'/'+head+'/'+file+suffix,{redirect:'error',signal:AbortSignal.timeout(30000)});
 if(response.status!==200||!response.body)throw Error('Public Pulse raw asset unavailable');
 const chunks=[];let size=0;for await(const part of response.body){size+=part.length;if(size>cap)throw Error('Public Pulse raw asset exceeds limit');chunks.push(part);}
 return Buffer.concat(chunks,size);
}
async function branchFile(file,head,cap){
 const {github}=releaseTools();
 const info=await github('/repos/'+repo+'/contents/'+file+'?ref='+head,{},true);
 if(!info)return null;
 if(info.type!=='file'||!hex(info.sha,40)||!Number.isSafeInteger(info.size)||info.size<1||info.size>cap)throw Error('Invalid immutable branch asset');
 const bytes=await fetchRaw(file,head,cap);
 const gitBlob=crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
 if(bytes.length!==info.size||gitBlob!==info.sha)throw Error('Public raw branch bytes mismatch');
 return bytes;
}
async function verifyActiveRaw(files,ref,signature){
 const row=JSON.parse(files['latest.json']),r=routes(row),pairs=[[r.index,files['latest.json']],[r.sig,signature],[r.zip,files['candidate.dkplugin']]];
 let error;
 for(let attempt=0;attempt<4;attempt++){
  try{for(const [file,bytes] of pairs){if(!(await fetchRaw(file,branch,bytes.length,ref)).equals(bytes))throw Error('Active raw Pulse feed differs');}return;}
  catch(e){error=e;if(attempt<3)await new Promise(resolve=>setTimeout(resolve,1500*(attempt+1)));}
 }
 throw error;
}
async function publish(spec,head,scratch,directory){
 const files=readArtifact(directory,spec,true),fresh=await prepare(spec,head,scratch);
 for(const [name,bytes] of Object.entries(fresh))if(!files[name].equals(bytes))throw Error('Signed artifact differs from independently reproduced source');
 verifyDetached(pulseKey,path.join(directory,'latest.json'),path.join(directory,'latest.json.sig'));
 const verifyPrior=(index,sig)=>{
  const a=path.join(scratch,'previous.json'),b=a+'.sig';fs.writeFileSync(a,index,{flag:'wx'});fs.writeFileSync(b,sig,{flag:'wx'});verifyDetached(pulseKey,a,b);
 };
 const changes=await plan(files,(file,cap)=>branchFile(file,head,cap),verifyPrior);
 if(!changes.length){
  const r=routes(JSON.parse(files['latest.json']));
  const signature=await branchFile(r.sig,head,limits.sig);
  await verifyActiveRaw(files,head,signature);
  console.log('Exact signed Pulse version already published; immutable bytes unchanged.');return;
 }
 const {github,branchHead}=releaseTools();
 if(await branchHead()!==head)throw Error('Core branch advanced; prior signed channel intact');
 const query='mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}';
 const result=await github('/graphql',{method:'POST',body:JSON.stringify({query,variables:{input:{branch:{repositoryNameWithOwner:repo,branchName:branch},expectedHeadOid:head,
   message:{headline:'[signed-pulse-published] Publish exact signed Pulse '+spec.version},fileChanges:{additions:changes.map(([file,bytes])=>({path:file,contents:bytes.toString('base64')}))}}}})});
 const commit=result.data?.createCommitOnBranch?.commit?.oid;
 if(result.errors||!hex(commit,40))throw Error('Atomic Pulse branch publication failed');
 for(const [file,bytes] of changes){const publicBytes=await branchFile(file,commit,bytes.length);if(!publicBytes?.equals(bytes))throw Error('Published raw Pulse asset differs');}
 await verifyActiveRaw(files,commit,files['latest.json.sig']);
 console.log('Verified public immutable Pulse release '+spec.version+' at '+commit);
}
async function main(){
 const [mode,scratchRoot,directory]=process.argv.slice(2);
 if(!['prepare','verify-unsigned','publish'].includes(mode)||!scratchRoot||!directory)throw Error('Invalid release mode');
 const head=expected(),spec=request(mode!=='prepare');
 if(mode==='verify-unsigned'){readArtifact(directory,spec);console.log('Exact unsigned Pulse artifact verified');return;}
 const scratch=fs.mkdtempSync(path.join(scratchRoot,'pulse-release-'));
 try{if(mode==='prepare')writeFresh(directory,await prepare(spec,head,scratch));else await publish(spec,head,scratch,directory);}
 finally{fs.rmSync(scratch,{recursive:true,force:true});}
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={validateRequest,keyMaterialHash,unsignedFiles,readArtifact,routes,plan,verifiedPrior,packageAt};
