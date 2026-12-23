'use strict';
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)
  throw Error('Hosted Windows only.');
const root=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-top-hot-owner-'));
const qa=path.join(root,'native-zip-fixture');fs.mkdirSync(qa);
try{
 const child=spawnSync(path.resolve('src-tauri/target/release/dkds-tauri-desktop.exe'),[],{
  env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:path.join(root,'webview'),DKDS_TOP_QA_DIR:qa,DKDS_TOP_QA_PHASE:'native-top-hot-owner-proof'},
  stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:120000});
 if(child.stdout)process.stdout.write(child.stdout);if(child.stderr)process.stderr.write(child.stderr);
 if(child.error)throw child.error;
 if(child.status!==0||!child.stdout?.includes('PASS native synthetic TOP owner:'))throw Error('Native synthetic owner proof failed.');
}finally{
 try{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
 catch(error){if(!['ENOTEMPTY','EBUSY','EPERM'].includes(error.code))throw error;console.error('Disposable owner proof cleanup: '+error.code);}
}
