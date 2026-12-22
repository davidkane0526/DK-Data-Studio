'use strict';
// Standalone, disposable hosted fixture. Never run against a released host.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.argv.length!==3)
  throw Error('Windows hosted-only TOP presentation proof');
const temp=fs.realpathSync(process.env.RUNNER_TEMP),exe=fs.realpathSync(process.argv[2]);
const expected=path.join(temp,'dkds-top-presentation-target','release','dkds-tauri-desktop.exe');
if(exe.toLowerCase()!==expected.toLowerCase()||!fs.lstatSync(exe).isFile())throw Error('Unexpected isolated fixture binary');
const home=fs.mkdtempSync(path.join(temp,'dkds-top-presentation-'));
const mkdir=name=>{const dir=path.join(home,name);fs.mkdirSync(dir);return dir;};
try{
 const run=spawnSync(exe,['--experimental-lan-current-project','--experimental-top-presentation-action'],{
  env:{...process.env,APPDATA:mkdir('roaming'),LOCALAPPDATA:mkdir('local'),WEBVIEW2_USER_DATA_FOLDER:mkdir('webview'),
   DKDS_TOP_QA_DIR:mkdir('native-zip-fixture'),DKDS_TOP_QA_PHASE:'top-presentation'},encoding:'utf8',timeout:115000
 });
 if(run.error||run.status!==0||!String(run.stdout).includes('PASS native sealed Data Center action:'))
   throw Error('Hosted sealed presentation proof failed: '+(run.error?.code||run.status));
 console.log('PASS native sealed Data Center action and visible local arrival');
}finally{fs.rmSync(home,{recursive:true,force:true});}
