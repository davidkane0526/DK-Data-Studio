'use strict';
// Only the explicitly authorized preview feature-branch publisher uses this.
// No Electron release paths, generic tags, force pushes, or private key reads.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const channel=require('./tauri-preview-update-channel.cjs');
const repo='davidkane0526/DK-Data-Studio',branch='feat/tauri-rust-desktop',root=path.resolve(__dirname,'..');
const folder='updates/tauri-preview/',pubPath=path.join(root,folder,'signing-public-key.pub');
const requestPath=path.join(root,folder,'release-request.json');
const manifestPath=folder+'latest.json';
const semver=/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
function newer(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++){if(x[i]!==y[i])return x[i]>y[i];}return false;}
function sha256(bytes){return crypto.createHash('sha256').update(bytes).digest('hex');}
function validateRequest(request,pubkey,currentVersion){
  channel.validateChannel();
  if(!request||typeof request.version!=='string'||!semver.test(request.version)||!newer(request.version,currentVersion)||
     !/^[a-f0-9]{64}$/.test(request.publicKeySha256||'')||sha256(Buffer.from(pubkey.toString("utf8").trim(),"utf8"))!==request.publicKeySha256)
    throw Error('Expected dedicated pinned signing public key and a newer numeric preview version');
  return request.version;
}
function request(){
  const spec=JSON.parse(fs.readFileSync(requestPath,'utf8'));
  const version=validateRequest(spec,fs.readFileSync(pubPath),
    JSON.parse(fs.readFileSync(path.join(root,'src-tauri/tauri.conf.json'),'utf8')).version);
  // A repository writer cannot silently change both the checked-in key and hash.
  const protectedFingerprint=process.env.DKDS_TAURI_UPDATER_PUBLIC_KEY_SHA256;
  if(!/^[a-f0-9]{64}$/.test(protectedFingerprint||'')||protectedFingerprint!==spec.publicKeySha256)
    throw Error('Dedicated protected environment public key fingerprint missing or mismatched.');
  return {releaseVersion:version,publicKeyFile:pubPath,resumeCommit:spec.resumeCommit??null};
}
function exactRuntime(){
  if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!==repo||
     process.env.GITHUB_REF!=='refs/heads/'+branch||!/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA||''))
    throw Error('Only the exact preview branch and hosted release workflow may publish.');
  return process.env.GITHUB_SHA;
}
function validatePrior(raw,version){
  if(!raw)return;
  if(!semver.test(raw.version||'')||!newer(version,raw.version)||
     raw.platforms?.['windows-x86_64']?.url!=='https://github.com/'+repo+'/releases/download/'+channel.channel.releaseTagPrefix+raw.version+'/'+channel.installerName(raw.version))
    throw Error('Existing preview index invalid or version not monotonic; refusing replacement.');
}
async function github(route,options={},allowed404=false){
  const token=process.env.GH_TOKEN;
  if(!token)throw Error('Publisher token missing.');
  const url='https://api.github.com'+route;
  const res=await fetch(url,{...options,redirect:'error',headers:{'Authorization':'Bearer '+token,'Accept':'application/vnd.github+json',
    'X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json',...options.headers},signal:AbortSignal.timeout(30000)});
  if(res.status===404&&allowed404)return null;
  if(!res.ok)throw Error('GitHub API rejected release operation: '+res.status);
  return res.json();
}
async function branchHead(){
 const data=await github('/repos/'+repo+'/git/ref/heads/'+branch);
 return data.object?.sha;
}
async function existingRelease(tag){
  const published=await github('/repos/'+repo+'/releases/tags/'+tag,{},true);
  if(published)return published;
  // Authenticated release listing includes drafts, unlike tag lookup on some GitHub versions.
  for(let page=1;page<=10;page++){
    const list=await github('/repos/'+repo+'/releases?per_page=100&page='+page);
    const found=list.find(r=>r.tag_name===tag);
    if(found)return found;
    if(list.length<100)return null;
  }
  throw Error('Cannot safely determine whether this version already has a draft.');
}
async function matchingDraftAsset(existing,file){
  const name=path.basename(file),data=fs.readFileSync(file);
  // Existing same-name asset must be byte-identical; never replace it.
  if(existing.name!==name||existing.state!=='uploaded'||existing.size!==data.length||
     existing.digest!==('sha256:'+sha256(data)))throw Error('Existing draft asset differs or has no verified digest; stop without replacement.');
}
async function upload(releaseId,file){
  const name=path.basename(file),data=fs.readFileSync(file);
  const res=await fetch('https://uploads.github.com/repos/'+repo+'/releases/'+releaseId+'/assets?name='+encodeURIComponent(name),{
    method:'POST',redirect:'error',headers:{Authorization:'Bearer '+process.env.GH_TOKEN,'Content-Type':'application/octet-stream','Content-Length':String(data.length)},body:data,signal:AbortSignal.timeout(180000)});
  if(!res.ok)throw Error('Asset upload failed: '+res.status);
  const asset=await res.json();
  if(asset.name!==name||asset.size!==data.length||asset.state!=='uploaded')throw Error('Unexpected uploaded asset');
  return asset;
}
async function fetchPublic(url,limit){
 let res=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(180000)});
 if([301,302,303,307,308].includes(res.status)){
   const next=new URL(res.headers.get('location'));
   if(next.protocol!=='https:'||next.hostname!=='release-assets.githubusercontent.com'||next.port||next.username||next.password||next.hash)throw Error('Unexpected public release redirect');
   res=await fetch(next,{redirect:'error',signal:AbortSignal.timeout(180000)});
 }
 if(res.status!==200||!res.body)throw Error('Published asset is not publicly downloadable');
 const parts=[];let count=0;
 for await(const chunk of res.body){count+=chunk.length;if(count>limit)throw Error('Published asset length changed or exceeds bound');parts.push(chunk);}
 return Buffer.concat(parts,count);
}
async function verifyPublicDownload(url,file){
 const local=fs.readFileSync(file),downloaded=await fetchPublic(url,local.length);
 if(downloaded.length!==local.length||sha256(downloaded)!==sha256(local))throw Error('Published asset bytes differ from verified package');
}
async function commitIndex(expected,latest){
 if(await branchHead()!==expected)throw Error('Preview branch advanced; prior index left intact.');
 const descriptor={...channel.channel,state:'active'};
 const query='mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}';
 const additions=[{path:manifestPath,contents:Buffer.from(JSON.stringify(latest,null,2)+'\n').toString('base64')},
   {path:folder+'channel.json',contents:Buffer.from(JSON.stringify(descriptor,null,2)+'\n').toString('base64')}];
 const result=await github('/graphql',{method:'POST',body:JSON.stringify({query,variables:{input:{branch:{repositoryNameWithOwner:repo,branchName:branch},
    expectedHeadOid:expected,message:{headline:'Publish DKDS Tauri preview index '+latest.version},fileChanges:{additions}}}})});
 if(result.errors||!result.data?.createCommitOnBranch?.commit?.oid)throw Error('Index commit failed; prior channel remains unchanged.');
}
async function verifyTag(tag,expected){
 const target=await github('/repos/'+repo+'/git/ref/tags/'+tag);
 if(target.object?.type!=='commit'||target.object?.sha!==expected)throw Error('Release tag is not the tested commit');
}
async function publish(directory){
 const expected=exactRuntime(),{releaseVersion:version,publicKeyFile}=request();
 if(await branchHead()!==expected)throw Error('Preview branch advanced; revalidate release before publishing.');
 const prior=await github('/repos/'+repo+'/contents/'+manifestPath+'?ref='+expected,{},true);
 validatePrior(prior?JSON.parse(Buffer.from(prior.content,'base64').toString('utf8')):null,version);
 const name=channel.installerName(version),artifact=path.join(directory,name),signatureFile=artifact+'.sig';
 const latest=channel.index({releaseVersion:version,publicKeyFile,artifact,signatureFile,publishedAt:new Date().toISOString().replace(/\.\d+Z$/,'Z'),notes:'DKDS Tauri Preview '+version});
 const tag=channel.channel.releaseTagPrefix+version;
 // Immutable names; never overwrite or delete a previous release or tag.
 let release=await existingRelease(tag);
 if(release){
   if(!release.prerelease||release.tag_name!==tag)throw Error('Existing release belongs to another channel.');
   if(release.draft&&release.target_commitish!==expected)throw Error('Existing draft targets a different commit.');
   if(!release.draft)await verifyTag(tag,expected);
 }else{
   if(await github('/repos/'+repo+'/git/ref/tags/'+tag,{},true))throw Error('Version tag already exists without a matching release.');
   release=await github('/repos/'+repo+'/releases',{method:'POST',body:JSON.stringify({tag_name:tag,target_commitish:expected,name:'DKDS Tauri Preview '+version,
     body:'Independent Tauri preview channel. Tauri updater signature verified. Windows Authenticode signing is separate.',draft:true,prerelease:true,make_latest:'false'})});
 }
 if(!Number.isSafeInteger(release.id)||release.tag_name!==tag||!release.prerelease)throw Error('Unexpected release identity');
 if(release.draft){
   const assets=await github('/repos/'+repo+'/releases/'+release.id+'/assets?per_page=100');
   if(assets.some(a=>![name,name+'.sig'].includes(a.name)))throw Error('Unexpected existing asset in preview draft.');
   for(const file of [artifact,signatureFile]){
     const existing=assets.find(a=>a.name===path.basename(file));
     if(existing)await matchingDraftAsset(existing,file);else await upload(release.id,file);
   }
   const published=await github('/repos/'+repo+'/releases/'+release.id,{method:'PATCH',body:JSON.stringify({draft:false,prerelease:true,make_latest:'false'})});
   if(published.draft||!published.prerelease||published.tag_name!==tag)throw Error('Unexpected published release state');
 }
 await verifyTag(tag,expected);
 const url=latest.platforms['windows-x86_64'].url;
 await verifyPublicDownload(url,artifact);await verifyPublicDownload(url+'.sig',signatureFile);
 // Publish the index LAST via an expected-head atomic commit. No main writes.
 await commitIndex(expected,latest);
 console.log('Published independent Tauri preview '+version+'; versioned installer, signature and index verified.');
}
async function recoverPublishedIndex(directory){
 const expected=exactRuntime(),{releaseVersion:version,publicKeyFile,resumeCommit}=request();
 if(!/^[a-f0-9]{40}$/.test(resumeCommit||''))throw Error('Feed-only recovery needs an explicitly reviewed original release commit.');
 if(await branchHead()!==expected)throw Error('Preview branch advanced.');
 const comparison=await github('/repos/'+repo+'/compare/'+resumeCommit+'...'+expected);
 if(!['ahead','identical'].includes(comparison.status)||comparison.merge_base_commit?.sha!==resumeCommit)throw Error('Release commit is not an ancestor of this preview branch.');
 const prior=await github('/repos/'+repo+'/contents/'+manifestPath+'?ref='+expected,{},true);
 validatePrior(prior?JSON.parse(Buffer.from(prior.content,'base64').toString('utf8')):null,version);
 const tag=channel.channel.releaseTagPrefix+version,name=channel.installerName(version);
 const release=await existingRelease(tag);
 if(!release||release.draft||!release.prerelease||release.tag_name!==tag)throw Error('No matching public preview release to recover.');
 await verifyTag(tag,resumeCommit);
 fs.mkdirSync(directory,{recursive:false});
 const base='https://github.com/'+repo+'/releases/download/'+tag+'/'+name;
 const artifact=path.join(directory,name),signatureFile=artifact+'.sig';
 fs.writeFileSync(artifact,await fetchPublic(base,200*1024*1024),{flag:'wx'});
 fs.writeFileSync(signatureFile,await fetchPublic(base+'.sig',16384),{flag:'wx'});
 const latest=channel.index({releaseVersion:version,publicKeyFile,artifact,signatureFile,publishedAt:release.published_at.replace(/\.\d+Z$/,'Z'),notes:'DKDS Tauri Preview '+version});
 await commitIndex(expected,latest);
 console.log('Verified immutable public preview assets and repaired index for '+version);
}

module.exports={validateRequest,newer,validatePrior};
if(require.main===module){
 const [command,arg]=process.argv.slice(2);
 if(command==='overlay'){
   exactRuntime();const base=request(),cfg=channel.overlay(base);
   // Bundle an ordinary NSIS EXE with the embedded updater public key; sign its
   // exact bytes in a separate job step without exposing key material to builds.
   cfg.bundle.createUpdaterArtifacts=false;
   fs.writeFileSync(arg,JSON.stringify(cfg,null,2)+'\n',{flag:'wx'});
   console.log(base.releaseVersion);
 }else if(command==='version'){exactRuntime();console.log(request().releaseVersion);}
 else if(command==='publish'){publish(arg).catch(e=>{console.error(e.message);process.exitCode=1;});}
 else if(command==='recover-index'){recoverPublishedIndex(arg).catch(e=>{console.error(e.message);process.exitCode=1;});}
 else throw Error('Expected overlay|version|publish command.');
}
