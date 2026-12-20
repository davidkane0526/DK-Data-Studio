'use strict';
// Start only the CI fixture binary. It self-tests via the native host, emits
// its failing assertion to the console and exits; no debugger is involved.
const {spawnSync}=require('node:child_process');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
if(process.platform!=='win32')throw Error('The native TOP gate runs only on Windows.');
const profile=mkdtempSync(join(tmpdir(),'dkds-top-qa-'));
try{
  const app=resolve('src-tauri/target/release/dkds-tauri-desktop.exe');
  const child=spawnSync(app,[],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:profile},stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:115000});
  if(child.stdout)process.stdout.write(child.stdout);
  if(child.stderr)process.stderr.write(child.stderr);
  if(child.error)throw child.error;
  if(child.status!==0)throw Error('Native TOP test exited: '+(child.status??child.signal));
  if(!child.stdout?.includes('Native TOP: open, reuse, scoped IPC, parameter edit, acknowledgment and reopen passed.'))
    throw Error('Windows test process exited without a completed native TOP result.');
}finally{rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
