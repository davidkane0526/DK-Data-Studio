'use strict';
const {app}=require('electron');
const {spawn}=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {acquire}=require('../../desktop/main-modules/official-selector-process-lock');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Hosted Windows named-pipe proof only.');
const worker=process.argv.indexOf('--selector-lock-worker');
if(worker>=0){
 const root=process.argv[worker+1];acquire(root).then(lease=>{if(!lease){console.log('LOCK BUSY');app.exit(0);return;}if(!lease.held())throw Error('Native lease not held');console.log('LOCK HELD');setInterval(()=>{},1000);}).catch(error=>{console.error(error);app.exit(1);});
}else{
 const directory=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-selector-lock-proof-')),one=path.join(directory,'one'),two=path.join(directory,'two');fs.mkdirSync(one);fs.mkdirSync(two);
 const children=new Set();let first=null,reacquired=null;
 function workerFor(root){const child=spawn(process.execPath,[__filename,'--selector-lock-worker',root],{stdio:['ignore','pipe','pipe'],windowsHide:true,env:process.env});children.add(child);let output='',errors='';
  child.stdout.on('data',b=>output+=b.toString());child.stderr.on('data',b=>errors+=b.toString());
  const marker=()=>new Promise((resolve,reject)=>{const end=Date.now()+15000;const tick=()=>{if(output.split(/\r?\n/).includes('LOCK HELD'))return resolve('held');if(output.split(/\r?\n/).includes('LOCK BUSY'))return resolve('busy');if(child.exitCode!==null||Date.now()>end)return reject(Error('Worker marker missing: '+output+' '+errors));setTimeout(tick,20);};tick();});
  const exited=()=>new Promise((resolve,reject)=>{if(child.exitCode!==null||child.signalCode!==null)return resolve(child.exitCode);child.once('exit',code=>resolve(code));child.once('error',reject);});
  return {child,marker,exited};
 }
 async function main(){
  first=await acquire(one);assert.ok(first?.held());assert.equal(await acquire(one),null);
  const collision=workerFor(one);assert.equal(await collision.marker(),'busy');assert.equal(await collision.exited(),0);
  const separate=workerFor(two);assert.equal(await separate.marker(),'held');separate.child.kill();await separate.exited();
  await first.close();assert.equal(first.held(),false);
  const crashed=workerFor(one);assert.equal(await crashed.marker(),'held');assert.equal(await acquire(one),null);crashed.child.kill();await crashed.exited();
  for(let i=0;i<20&&!reacquired;i++){reacquired=await acquire(one);if(!reacquired)await new Promise(r=>setTimeout(r,50));}
  assert.ok(reacquired?.held());assert.deepEqual(fs.readdirSync(one),[]);assert.deepEqual(fs.readdirSync(two),[]);
  await reacquired.close();console.log('WINDOWS ELECTRON SELECTOR PROCESS LOCK PROOF PASS: independent native processes same scope exclusive, separate profiles independent, OS releases after forced process death, no profile writes.');
 }
 const timeout=setTimeout(()=>{console.error('Native lock proof timeout');app.exit(1);},90000);
 const finish=(code,error)=>{clearTimeout(timeout);if(error)console.error('Native lock proof failed',error);for(const child of children)if(child.exitCode===null&&child.signalCode===null)child.kill();try{fs.rmSync(directory,{recursive:true,force:true});}catch{}app.exit(code);};main().then(()=>finish(0),error=>finish(1,error));
}
