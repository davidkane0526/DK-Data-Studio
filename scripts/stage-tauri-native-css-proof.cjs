'use strict';
// Hosted disposable fixture only. Uses no release key, no network feed or asset upload.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {build,PRODUCTS}=require('./tauri-ui-hot-bundle.cjs');
const {overlay}=require('./tauri-preview-update-channel.cjs');
const [destination]=process.argv.slice(2);
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Windows runner required');
const runner=fs.realpathSync(process.env.RUNNER_TEMP),root=path.resolve(destination);
if(path.dirname(root).toLowerCase()!==runner.toLowerCase()||!/^dkds-native-css-[0-9a-f]{32}$/i.test(path.basename(root)))
 throw Error('Expected isolated fixture root');
fs.mkdirSync(root);
const appVersion=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json')).version;
const coreVersion=JSON.parse(fs.readFileSync('package.json')).version;
const source=path.resolve('dist/tauri-web'), stage=path.join(root,'input');
// Both automatic online checks share this one scheduler. Patch only the
// generated copy that this never-distributed build embeds, fail if upstream
// diverges. Native IPC, the status/CSS host, and original refresh remain intact.
const stagedRuntime=path.join(source,'src/generated/runtime/app.js');
if(!fs.lstatSync(stagedRuntime).isFile()||fs.realpathSync(stagedRuntime)!==stagedRuntime)throw Error('Unexpected staged runtime location');
const installedRuntime=fs.readFileSync(stagedRuntime,'utf8');
const scheduler='setTimeout(()=>{void checkUpdatesOnStartup();},2000);';
const count=installedRuntime.split(scheduler).length-1;
if(count!==1||!installedRuntime.includes('Promise.allSettled([checkOnlineUpdate(),...(tauriUiHotEnabled?[checkUiHotUpdate()]:[])])'))
 throw Error('Automatic program/CSS startup scheduler changed; re-audit offline fixture');
const offlineRuntime=installedRuntime.replace(scheduler,`/* Isolated signed fixture: run the original channel enablement only. It reads status; neither automatic check runs. */
Object.defineProperty(window,'__dkdsSignedUpdaterEnableWitness',{
 value:Promise.resolve().then(()=>enableTauriUpdateChannel())
});`);
if(offlineRuntime.includes(scheduler)||offlineRuntime.includes('void checkUpdatesOnStartup();'))
 throw Error('Unexpected additional automatic update invocation');
fs.writeFileSync(stagedRuntime,offlineRuntime);

fs.mkdirSync(stage);
fs.copyFileSync('package.json',path.join(stage,'package.json'));
for(const file of PRODUCTS.dkds.files){
 const target=path.join(stage,file);fs.mkdirSync(path.dirname(target),{recursive:true});
 const src=path.join(source,file);fs.copyFileSync(src,target);
}
fs.appendFileSync(path.join(stage,PRODUCTS.dkds.files.at(-1)),'\n:root{--dkds-native-css-proof:9001}\n');
const bundle=build({stage:fs.realpathSync(stage),product:'dkds',appVersion,coreVersion,buildId:'a9001'});
const artifact=path.join(root,'bundle.json'),key=path.join(root,'fixture.key');
fs.writeFileSync(artifact,bundle,{flag:'wx'});
const clean=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(GITHUB_TOKEN|GH_TOKEN|TAURI_SIGNING_)/i.test(k)));
function cli(args,env={}){
 const argv=['--yes','--package','@tauri-apps/cli@2.12.1','tauri',...args].map(a=>/\s/.test(a)?'"'+a+'"':a);
 const r=spawnSync('npx.cmd',argv,{shell:true,cwd:root,env:{...clean,...env},encoding:'utf8',timeout:120000,windowsHide:true});
 if(r.status!==0||r.error)throw Error('Disposable signer failed: '+args.slice(0,2).join(' '));
}
try{
 cli(['signer','generate','--ci','-p','dkds-disposable-test-key','-w',key]);
 cli(['signer','sign','--app-version',appVersion,artifact],{TAURI_SIGNING_PRIVATE_KEY_PATH:key,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:'dkds-disposable-test-key'});
 const signature=fs.readFileSync(artifact+'.sig','utf8').trim();
 const foreign=Buffer.from(bundle);foreign[foreign.length-1]^=1;
 for(const [mode,payload] of [['valid',bundle],['tamper',foreign]]){
  const cache=path.join(root,mode);
  fs.mkdirSync(cache,{recursive:true});
  fs.writeFileSync(path.join(cache,'build-9001.json'),JSON.stringify({bundle:payload.toString('base64'),signature}),{flag:'wx'});
 }
 fs.writeFileSync(path.join(root,'overlay.json'),JSON.stringify(overlay({releaseVersion:appVersion,publicKeyFile:key+'.pub'})),{flag:'wx'});
 fs.writeFileSync(path.join(root,'app-version.txt'),appVersion,{flag:'wx'});
 console.log('Prepared version-matched disposable native CSS fixtures; no feed access.');
}finally{if(fs.existsSync(key))fs.unlinkSync(key);}
