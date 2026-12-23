'use strict';
// Standalone, disposable hosted fixture. Never run against a released host.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
// Decide and emit the action result before profile disposal. A WebView that
// still owns a file may keep this runner-only directory until VM disposal.
const stages=new Set(['entry','main-attested','main-acl','child-admitted','focus','observe','invoke','receipt','replay','disable','disable-receipt','idempotent-disable','idempotent-disable-receipt','artifacts','close']);
function outcome(run,mode){
 const stdout=String(run?.stdout||''),stderr=String(run?.stderr||'');
 const accepted=stdout.split(/\r?\n/).some(line=>line==='PASS native sealed Data Center actions: exact observed target, actual visible arrival, enable/disable idempotent commit, no artifact mutation, role and replay refused.');
 const reported=stderr.split(/\r?\n/).map(line=>/^DKDS_PRESENTATION_FAILED ([a-z-]+)$/.exec(line)?.[1]).find(stage=>stages.has(stage))||'none';
 const status=Number.isSafeInteger(run?.status)?run.status:null;
 const error=['ETIMEDOUT','ENOENT','EACCES','EPERM','ENOBUFS'].includes(run?.error?.code)?run.error.code:run?.error?'other':null;
 return {mode,status,error,reported,accepted,exited:status!==null,ok:!error&&status===0&&accepted};
}
function cleanup(root,temp,closed,remove=fs.rmSync){
 if(!closed)return 'left-for-runner-process-not-closed';
 if(path.dirname(root).toLowerCase()!==temp.toLowerCase()||!/^dkds-top-presentation-[A-Za-z0-9_-]+$/.test(path.basename(root)))
  return 'left-for-runner-scope-check';
 try {remove(root,{recursive:true,force:true,maxRetries:4,retryDelay:100});return 'removed';}
 catch(error){return ['EPERM','EBUSY','EACCES','ENOTEMPTY'].includes(error?.code)?'left-for-runner-locked':'left-for-runner-other';}
}

function buildLaunch(home,exe,mode,env){
 if(!['lan-witness','standard-owner','production-owner'].includes(mode))throw Error('Unsupported TOP proof mode');
 const mkdir=name=>{const dir=path.join(home,name);fs.mkdirSync(dir);return dir;};
 // Both normal compiled owner modes require no command-line action opt-in.
 const flags=mode!=='lan-witness'?[]:
  ['--experimental-lan-current-project','--experimental-top-presentation-action'];
 const options={env:{...env,RUNNER_ENVIRONMENT:env.DKDS_TOP_FOCUS_RUNNER,
   APPDATA:mkdir('roaming'),LOCALAPPDATA:mkdir('local'),WEBVIEW2_USER_DATA_FOLDER:mkdir('webview'),
   DKDS_TOP_QA_DIR:mkdir('native-zip-fixture'),DKDS_TOP_QA_PHASE:'top-presentation',DKDS_PRESENTATION_STANDARD:mode==='standard-owner'?'1':'0'},
   encoding:'utf8',timeout:115000};
 return [exe,flags,options];
}
function main(){
const mode=process.argv[3]||'lan-witness';
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.DKDS_TOP_FOCUS_RUNNER!=='github-hosted'||
   process.argv.length>4||!['lan-witness','standard-owner','production-owner'].includes(mode))
  throw Error('Windows hosted-only TOP presentation proof');
const temp=fs.realpathSync(process.env.RUNNER_TEMP),exe=fs.realpathSync(process.argv[2]);
const expected=path.join(temp,'dkds-top-presentation-target','release','dkds-tauri-desktop.exe');
if(exe.toLowerCase()!==expected.toLowerCase()||!fs.lstatSync(exe).isFile())throw Error('Unexpected isolated fixture binary');
const home=fs.mkdtempSync(path.join(temp,'dkds-top-presentation-'));
let closed=false;
try{
 const run=spawnSync(...buildLaunch(home,exe,mode,process.env));
 const result=outcome(run,mode);closed=result.exited;
 console.log('DKDS_PRESENTATION_CHILD_RESULT '+JSON.stringify(result));
 if(!result.ok){process.exitCode=1;}
 else console.log('PASS native sealed Data Center action and visible local arrival for '+mode);
}finally{
 console.log('DKDS_PRESENTATION_FIXTURE_CLEANUP '+cleanup(home,temp,closed));
}
}
module.exports={outcome,cleanup,buildLaunch};
if(require.main===module)main();
