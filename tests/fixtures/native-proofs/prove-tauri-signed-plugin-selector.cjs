'use strict';
// Actual signed ZIP/native selector proof using only a disposable hosted key.
// No release artifact, live signing key, network instrument or user project.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Disposable hosted Windows proof only');
const root=path.resolve(__dirname,'../../..'),dir=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-signed-main-selector-'));
const pkg=require('../../../desktop/plugin-package-reader.js');
function cli(args,env={}){
 const commandArgs=['--yes','--package','@tauri-apps/cli@2.12.1','tauri',...args].map(arg=>/\s/.test(arg)?'"'+arg+'"':arg);
 const x=spawnSync('npx.cmd',commandArgs,{cwd:dir,env:{...process.env,...env},encoding:'utf8',shell:true,windowsHide:true,timeout:120000});
 // Never echo disposable key generation output or any key material.
 if(x.status!==0||x.error)throw Error('Disposable signing failed: '+args.slice(0,2).join(' '));
}
try{
 const original=pkg.readPluginPackageBytes(Buffer.from(fs.readFileSync(path.join(root,'tests/fixtures/tauri-format2-hot-owner-sample.b64'),'utf8').trim(),'base64'));
 const id='com.dkts.keithley-4200',activity='dkts-keithley-4200',version='0.8.259';
 const manifest={...original.manifest,id,name:'Synthetic signed selector fixture',version,apiVersion:'1.19.0',pluginType:'workbench',
   workspace:{...original.manifest.workspace,activity,title:'Synthetic signed selector fixture',defaultSuper:true},
   window:{...original.manifest.window,activity,title:'Synthetic signed selector fixture',prewarm:false}};
 let body=original.files[manifest.entry];const start=body.indexOf(',async ctx=>{');
 if(start<0)throw Error('Fixture registration seam changed');
 body='DKDSPlugins.define('+JSON.stringify(manifest)+body.slice(start);
 const archive=pkg.writePluginPackage({...original,manifest,files:{...original.files,[manifest.entry]:body}});
 const check=pkg.readPluginPackageBytes(archive);assert.equal(check.manifest.id,id);assert.equal(check.manifest.version,version);
 const file='DKTS-4200A-native-v'+version+'.dkplugin';
 const index={schema:'dkts-plugin-channel-v1',id,version,apiVersion:'1.19.0',packageFormat:2,bytes:archive.length,
   sha256:createHash('sha256').update(archive).digest('hex'),file,url:'https://davidkane0526.github.io/DK-Test-Studio/plugin-2/'+file,
   commit:'a'.repeat(40),publishedAt:'2026-12-23T00:00:00Z',minimumCoreVersion:'3.72.86'};
 fs.writeFileSync(path.join(dir,'trial-index.json'),JSON.stringify(index),{flag:'wx'});
 const privateKey=path.join(dir,'disposable.key');
 cli(['signer','generate','--ci','-p','dkds-disposable-selector-test','-w',privateKey]);
 cli(['signer','sign','--app-version',version,path.join(dir,'trial-index.json')],{TAURI_SIGNING_PRIVATE_KEY_PATH:privateKey,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:'dkds-disposable-selector-test'});
 const input={publicKey:fs.readFileSync(privateKey+'.pub','utf8').trim(),record:{index:fs.readFileSync(path.join(dir,'trial-index.json')).toString('base64'),signature:fs.readFileSync(path.join(dir,'trial-index.json.sig'),'utf8').trim(),archive:archive.toString('base64')}};
 fs.writeFileSync(path.join(dir,'fixture.json'),JSON.stringify(input),{flag:'wx'});
 // Private key not needed by native verifier.
 fs.rmSync(privateKey);fs.rmSync(privateKey+'.pub');
 const run=spawnSync('cargo.exe',['+stable','test','--locked','--manifest-path','src-tauri/Cargo.toml','--features','preview-updater','hosted_disposable_signed_main_selector_pin_and_record_tamper','--','--nocapture'],
  {cwd:root,env:{...process.env,DKDS_SIGNED_MAIN_SELECTOR_FIXTURE:dir},encoding:'utf8',windowsHide:true,timeout:180000});
 if(run.stdout)process.stdout.write(run.stdout);if(run.stderr)process.stderr.write(run.stderr);
 if(run.error||run.status!==0)throw Error('Native signed selector test failed');
 assert.match(run.stdout,/PASS actual disposable official signature and exact native signed pending selector pin; archive tamper rejected\./);
}finally{fs.rmSync(dir,{recursive:true,force:true});}
