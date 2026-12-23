'use strict';
// Rehearse the exact release build + manual versioned signer using only disposable keys.
// No Github token, durable signer or production/publication path.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const api=require('./tauri-preview-update-channel.cjs');
const [mode,dir,source]=process.argv.slice(2);
if(!dir||!process.env.RUNNER_TEMP||!path.resolve(dir).startsWith(path.resolve(process.env.RUNNER_TEMP)+path.sep))throw Error('Use hosted runner temporary directory.');
const version='0.1.1',privateKey=path.join(dir,'disposable.key'),publicKeyFile=privateKey+'.pub';
function cli(args,env={}){
 const npx=process.platform==='win32'?'npx.cmd':'npx';
 const argv=['--offline','--yes','--package','@tauri-apps/cli@2.12.1','tauri',...args];
 const x=spawnSync(npx,process.platform==='win32'?argv.map(a=>/\s/.test(a)?'"'+a+'"':a):argv,{cwd:dir,env:{...process.env,...env},encoding:'utf8',shell:process.platform==='win32',windowsHide:true,timeout:120000});
 if(x.error||x.status!==0)throw Error('Disposable signer failed.');
}
if(mode==='prepare'){
 fs.mkdirSync(dir);
 cli(['signer','generate','--ci','-p','dkds-disposable-release-proof','-w',privateKey]);
 const overlay=api.overlay({releaseVersion:version,publicKeyFile});
 fs.writeFileSync(path.join(dir,'overlay.json'),JSON.stringify(overlay,null,2),{flag:'wx'});
}else if(mode==='sign'){
 if(!source)throw Error('Specify compiler-generated NSIS installer.');
 const artifact=path.join(dir,api.installerName(version));
 fs.copyFileSync(source,artifact,fs.constants.COPYFILE_EXCL);
 cli(['signer','sign','--app-version',version,artifact],{TAURI_SIGNING_PRIVATE_KEY_PATH:privateKey,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:'dkds-disposable-release-proof'});
 const signatureFile=artifact+'.sig';
 const index=api.index({releaseVersion:version,publicKeyFile,artifact,signatureFile,publishedAt:'2026-12-22T00:00:00Z'});
 const sourceCommit=process.env.GITHUB_SHA;
 if(!/^[a-f0-9]{40}$/.test(sourceCommit||''))throw Error('Expected exact disposable hosted checkout.');
 const indexPath=path.join(dir,'proof-index.json'),baseline=path.join(dir,'DKDS-Tauri-UI-baseline.json');
 fs.writeFileSync(indexPath,JSON.stringify(index),{flag:'wx'});
 (async()=>{
   const row=await require('./dkds-provenance.cjs').generate({sourceCommit,staged:path.join(dir,'staged-ui-baseline'),
     buildFloor:0,indexPath,installerPath:artifact,installerSigPath:signatureFile});
   fs.writeFileSync(baseline,JSON.stringify(row),{flag:'wx'});
   cli(['signer','sign',baseline],{TAURI_SIGNING_PRIVATE_KEY_PATH:privateKey,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:'dkds-disposable-release-proof'});
   const verifyEnv={...process.env};
   for(const k of ['GH_TOKEN','GITHUB_TOKEN','TAURI_SIGNING_PRIVATE_KEY','TAURI_SIGNING_PRIVATE_KEY_PATH','TAURI_SIGNING_PRIVATE_KEY_PASSWORD'])delete verifyEnv[k];
   const run=args=>require('node:child_process').execFileSync('cargo',['+stable','run','--locked','--quiet','--manifest-path',
     path.join(__dirname,'fixtures/tauri-preview-update-verifier/Cargo.toml'),'--',...args],{stdio:'pipe',env:verifyEnv});
   const fingerprint=require('node:crypto').createHash('sha256').update(fs.readFileSync(publicKeyFile,'utf8').trim()).digest('hex');
   const evidence=await require('./verify-dkds-provenance.cjs').verify({baseline,signature:baseline+'.sig',pubkey:publicKeyFile,
     publicKeySha256:fingerprint,index:indexPath,installer:artifact,installerSig:signatureFile,
     installerVerifier:run,detachedVerifier:run,output:path.join(dir,'verified-css-baseline')});
   if(evidence.sourceCommit!==sourceCommit||evidence.buildFloor!==0)throw Error('Wrong baseline source identity');
   console.log('PASS actual release recipe: pinned updater config, versioned NSIS, disposable-key verification.');
   console.log('PASS actual signed UI baseline bound to installer bytes and exact staged CSS.');
 })().catch(error=>{console.error(error.message);process.exitCode=1;});
}else throw Error('Expected prepare or sign.');
