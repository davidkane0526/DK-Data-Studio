'use strict';
// Hosted packaged Electron parent fixture only. Genuine direct child pipes,
// exact production module bytes, no user profile or production launcher.
const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const root=path.dirname(process.execPath);
app.setPath('userData',path.join(root,'hosted-owner-fixture-profile'));
const helper=path.join(process.resourcesPath,'dkds-native','dkds-paired-project-host.exe');
function reader(child){
 let data=Buffer.alloc(0),queue=[],wait=null,closed=false;
 child.stdout.on('data',part=>{
   data=Buffer.concat([data,part]);if(data.length>32768){closed=true;wait?.reject(Error('frame cap'));return;}
   while(data.length>=4){
     const n=data.readUInt32LE();if(n<1||n>16384){closed=true;wait?.reject(Error('frame length'));return;}
     if(data.length<4+n)break;
     let row;try{row=JSON.parse(data.subarray(4,4+n).toString('utf8'));}catch(err){closed=true;wait?.reject(err);return;}
     data=data.subarray(4+n);if(wait){const slot=wait;wait=null;slot.resolve(row);}else queue.push(row);
   }
 });
 child.stdout.on('end',()=>{closed=true;wait?.reject(Error('pipe EOF'));});
 return ()=>queue.length?Promise.resolve(queue.shift()):closed?Promise.reject(Error('pipe closed')):new Promise((resolve,reject)=>{
   assert.equal(wait,null);const timer=setTimeout(()=>{wait=null;reject(Error('frame timeout'));},5000);
   wait={resolve:v=>{clearTimeout(timer);resolve(v);},reject:e=>{clearTimeout(timer);reject(e);}};
 });
}
function send(child,object){
 const bytes=Buffer.from(JSON.stringify(object));
 assert.ok(bytes.length>0&&bytes.length<=16384);
 const header=Buffer.alloc(4);header.writeUInt32LE(bytes.length);
 child.stdin.write(Buffer.concat([header,bytes]));
}
function launch(){
 const child=spawn(helper,[],{stdio:['pipe','pipe','pipe'],windowsHide:true});
 child.stdin.on('error',()=>{});child.stderr.resume();
 const exit=once(child,'exit');
 const read=reader(child);
 return {child,read,exit};
}
async function ended(run,expected){
 const [code,signal]=await Promise.race([run.exit,new Promise((_,reject)=>setTimeout(()=>reject(Error('child exit timeout')),5500))]);
 assert.equal(signal,null);assert.equal(code,expected);
}
function verifyWitness(run,row){
 assert.deepEqual(Object.keys(row).sort(),['helper_pid','nonce','parent_created','parent_pid']);
 assert.equal(row.parent_pid,process.pid);assert.equal(row.helper_pid,run.child.pid);
 assert.match(row.parent_created,/^[0-9a-f]{16}$/);
 const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const exact=execFileSync(ps,['-NoProfile','-NonInteractive','-Command','([Diagnostics.Process]::GetProcessById([int]$env:DKDS_FIXTURE_OWNER_PID).StartTime.ToUniversalTime()).ToFileTimeUtc().ToString("x16")'],{encoding:'utf8',windowsHide:true,timeout:1500,env:{...process.env,DKDS_FIXTURE_OWNER_PID:String(process.pid)}}).trim();
 assert.equal(row.parent_created,exact);
 assert.ok(Array.isArray(row.nonce)&&row.nonce.length===32&&row.nonce.some(Boolean)&&row.nonce.every(n=>Number.isInteger(n)&&n>=0&&n<=255));
}
async function valid(){
 const run=launch();const witness=await run.read();verifyWitness(run,witness);
 send(run.child,witness);
 const command={nonce:witness.nonce,sequence:1,command:{domain:'peer',request:{action:'status'}}};
 send(run.child,command);assert.deepEqual(await run.read(),{sequence:1,status:'fixture-only'});
 return {run,command};
}
app.whenReady().then(async()=>{
 assert.equal(app.isPackaged,true);
 assert.equal(path.basename(process.execPath),'DK Data Studio.exe');
 assert.equal(path.resolve(process.resourcesPath),path.join(root,'resources'));
 assert.ok(fs.statSync(helper).isFile());
 if(process.argv.includes('--hosted-observe-seal-denial')){
   const run=launch();await ended(run,71);app.exit(0);return;
 }
 const replay=await valid();send(replay.run.child,replay.command);await ended(replay.run,73);
 const eof=await valid();eof.run.child.stdin.end();await ended(eof.run,72);
 const extra=await valid();send(extra.run.child,{...extra.command,sequence:2,approved:true});await ended(extra.run,73);
 const wrong=launch();const witness=await wrong.read();verifyWitness(wrong,witness);witness.nonce[0]^=1;send(wrong.child,witness);await ended(wrong,71);
 const blocked=launch();const blockedWitness=await blocked.read();verifyWitness(blocked,blockedWitness);
 send(blocked.child,blockedWitness);
 blocked.child.stdout.pause();
 const started=Date.now();
 send(blocked.child,{nonce:blockedWitness.nonce,sequence:1,command:{domain:'project',request:{action:'read_rows',start:0,limit:100}}});
 await ended(blocked,77);
 assert.ok(Date.now()-started<4000,'blocked writer failed to exit within bounded deadline while Electron remained alive');
 app.exit(0);
}).catch(error=>{console.error('Hosted packaged owner fixture failed:',String(error?.message||error));app.exit(1);});
