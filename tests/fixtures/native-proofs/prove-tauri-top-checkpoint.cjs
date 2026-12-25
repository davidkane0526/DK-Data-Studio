'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {spawn,spawnSync}=require('node:child_process');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.argv.length!==3)throw Error('Hosted Windows proof only');
 const temp=fs.realpathSync(process.env.RUNNER_TEMP),exe=fs.realpathSync(process.argv[2]);
 const build=path.dirname(path.dirname(path.dirname(exe)));
 if(path.dirname(build).toLowerCase()!==temp.toLowerCase()||!/^dkds-top-checkpoint-build-[a-f0-9]{32}$/i.test(path.basename(build))||
    path.relative(build,exe).toLowerCase()!==path.join('target','release','dkds-tauri-desktop.exe').toLowerCase())throw Error('Unexpected disposable executable');
 const root=fs.mkdtempSync(path.join(temp,'dkds-top-checkpoint-'));
 if(!/^dkds-top-checkpoint-[A-Za-z0-9]+$/.test(path.basename(root)))throw Error('Bad disposable profile');
 const home=name=>{const dir=path.join(root,name);fs.mkdirSync(dir);return dir;};
 const modelWindow={};
 const modelContext=vm.createContext({window:modelWindow});
for(const name of ['edit-memory','artifact-store','model'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../../../src/core/data',name+'.js'),'utf8'),modelContext);
 const D=modelWindow.DKDSData,table=id=>D.createTable({id,name:id,semanticType:'science.transport.iv',columns:[
  {id:'v',key:'Vd',role:'x',values:[0,2]},{id:'i',key:'Id',role:'y',values:[-7,-8]}]});
 const file=label=>({format:'dk-data-studio-project',schemaVersion:3,version:'3.72.89',dataModel:D.serializeStore(D.createStore([table('prior-'+label)]),{includeTransient:false}),plugins:{},host:{projectId:'project-'+label.toLowerCase().repeat(32)}});
 const a=path.join(root,'A.dkds.json'),b=path.join(root,'B.dkds.json');
 fs.writeFileSync(a,JSON.stringify(file('A')),{flag:'wx'});fs.writeFileSync(b,JSON.stringify(file('B')),{flag:'wx'});
 const aBefore=fs.readFileSync(a),bBefore=JSON.parse(fs.readFileSync(b,'utf8'));
 const env={...process.env,APPDATA:home('roam'),LOCALAPPDATA:home('local'),WEBVIEW2_USER_DATA_FOLDER:home('webview'),DKDS_CHECKPOINT_ROOT:root};
 const child=spawn(exe,['--diagnose-startup'],{env,stdio:['ignore','pipe','pipe'],windowsHide:false});
 let spawnError=false,phase='spawn',stdout=Buffer.alloc(0),stderr=Buffer.alloc(0),inputError='';
 child.on('error',()=>{spawnError=true;});
 const tail=(old,chunk)=>{const all=Buffer.concat([old,Buffer.from(chunk)]);return all.subarray(Math.max(0,all.length-16384));};
 child.stdout.on('data',chunk=>{stdout=tail(stdout,chunk);});
 child.stderr.on('data',chunk=>{stderr=tail(stderr,chunk);});
 async function wait(stage){
  phase=stage;
  const until=Date.now()+95000;
  while(Date.now()<until){
   if(spawnError||child.exitCode!==null||child.signalCode!==null||fs.existsSync(path.join(root,'failed.flag')))throw Error('Hosted owner fixture failed before '+stage);
   if(fs.existsSync(path.join(root,stage+'.flag')))return;
   await pause(100);
  }throw Error('Timed out: '+stage);
 }
 function input(action){
  phase='input-'+action;
  const result=spawnSync('pwsh',['-NoProfile','-File',path.join(__dirname,'../../../scripts/tauri-top-checkpoint-native-input.ps1'),'-OwnerPid',String(child.pid),'-Action',action],{
   timeout:15000,encoding:'utf8'});
  if(result.status!==0){inputError=String(result.stderr||result.stdout||'').slice(-2048);throw Error('Owned native input failed: '+action);}
 }
 try{
  await wait('ready'); // finalized run in B while A selected, generic draft not merged yet
  input('SaveChild');await wait('chooser');
  input('ConfirmMain');await wait('saved');
  phase='verify-files';
  assert.ok(fs.readFileSync(a).equals(aBefore),'A must remain byte-identical');
  const saved=JSON.parse(fs.readFileSync(b,'utf8'));
  assert.equal(saved.host.projectId,bBefore.host.projectId);
  const rows=saved.dataModel.artifacts;
  const old=rows.find(row=>row.id==='prior-B');
  assert.deepEqual(old,bBefore.dataModel.artifacts[0]);
  for(const id of ['dkts:kxci:checkpoint-fixture-final','checkpoint-fixture-generic']){
   const row=rows.find(r=>r.id===id);assert.ok(row,id+' missing');assert.equal(row.rowCount,3);
   assert.deepEqual(row.columns.find(c=>c.key==='Id').values,[-3,-4,-5]);
  }
  assert.ok(!rows.some(r=>r.id==='prior-A'||r.id==='checkpoint-fixture-transient'));
  input('CloseChild');await wait('done');
  console.log('PASS native TOP checkpoint: finalized results mirrored while owner B inactive; trusted Ctrl+S saved only B; prior A unchanged; child receipt and final close completed.');
 }catch(error){
  console.error('DKDS_CHECKPOINT_PROOF_FAILED '+phase);
  if(stdout.length)console.error('Disposable host stdout tail:\n'+stdout.toString('utf8'));
  if(stderr.length)console.error('Disposable host stderr tail:\n'+stderr.toString('utf8'));
  if(inputError)console.error('Disposable native input failure:\n'+inputError);
  throw error;
 }finally{
  if(child.exitCode===null)spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{timeout:8000,stdio:'ignore'});
  for(let i=0;i<60&&child.exitCode===null;i++)await pause(100);
  if(child.exitCode!==null&&path.dirname(root).toLowerCase()===temp.toLowerCase()){
   try{fs.rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}catch(e){if(!['EPERM','EBUSY','ENOTEMPTY'].includes(e.code))throw e;}
  }
 }
}
main().catch(err=>{console.error(err.message);process.exitCode=1;});
