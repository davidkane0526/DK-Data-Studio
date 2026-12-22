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
 const overlay=api.overlay({releaseVersion:version,publicKeyFile});overlay.bundle.createUpdaterArtifacts=false;
 fs.writeFileSync(path.join(dir,'overlay.json'),JSON.stringify(overlay,null,2),{flag:'wx'});
}else if(mode==='sign'){
 if(!source)throw Error('Specify compiler-generated NSIS installer.');
 const artifact=path.join(dir,api.installerName(version));
 fs.copyFileSync(source,artifact,fs.constants.COPYFILE_EXCL);
 cli(['signer','sign','--app-version',version,artifact],{TAURI_SIGNING_PRIVATE_KEY_PATH:privateKey,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:'dkds-disposable-release-proof'});
 api.index({releaseVersion:version,publicKeyFile,artifact,signatureFile:artifact+'.sig',publishedAt:'2026-12-22T00:00:00Z'});
 console.log('PASS actual release recipe: pinned updater config, versioned NSIS, disposable-key verification.');
}else throw Error('Expected prepare or sign.');
