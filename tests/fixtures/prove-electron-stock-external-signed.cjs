'use strict';
// Exact ordinary packaged owner; no renderer injection/debugger, MCP, device or user profile.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto'),{spawn,execFile}=require('node:child_process'),{promisify}=require('node:util');
const exec=promisify(execFile),sha=b=>createHash('sha256').update(b).digest('hex');
const ROOT=path.resolve(__dirname,'../..'),ID='com.dkts.keithley-4200';
assert(process.platform==='win32'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REF==='refs/heads/feat/electron-stock-external-signed-ui-proof'&&process.env.RUNNER_TEMP);
assert(!fs.existsSync('C:\\S4200'),'No instrument installation.');
const dir=path.join(process.env.RUNNER_TEMP,'dkds-electron-stock-'+randomUUID().replaceAll('-',''));
fs.mkdirSync(dir);const profile=path.join(dir,'profile');fs.mkdirSync(profile);
const exe=path.join(ROOT,'dist','win-unpacked','DK Data Studio.exe'),input=path.join(__dirname,'electron-stock-external-signed-native.ps1');
const OLD={version:'0.8.272',size:2070351,archive:'23e62ffe79ec6d5282fb6b1ee91689ca98f288565f0db92d127a7fd5a5963add',index:'67a0fa530f8bd0f487594ee4350331fe6d9eb6614770520922f9b41ecf036c75',signature:'b6e342199f22933979b3ee0e652ea20fa2875c24418ad047ec135ca609e76055'};
const NEXT={version:'0.8.273',size:2070392,archive:'22658473655f982d992849fb65e6cfbd86a6c5c2889f7953e46dc91234d363f3',index:'7a3c5cb2bb2c6309d07d011c93a30eb79ddb6af5709d644ea3765bfcd35df77a',signature:'f53ae09c486b036d92302d683e8bff408708e99f08815505fa89f27c708cd016'};
const channel='https://davidkane0526.github.io/DK-Test-Studio/plugin-2/',baseline=path.join(dir,'baseline.dkplugin'),project=path.join(dir,'stock-before-restart.dkds.json');
const installed=path.join(profile,'plugins',ID+'.dkplugin'),selectorNames=['official-dkts-external-v1','signed-external-'+sha(Buffer.from(ID))+'-v1'];
const {readValidatedPluginPackageBytes:readPackage}=require('../../desktop/plugin-package-reader'),{generation}=require('../../desktop/main-modules/plugin-hot-runtime');
const env={...process.env};for(const k of Object.keys(env))if(/^DKDS_(TOP_QA|FIXTURE|MAIN_HOT_|PRODUCT_E2E_|SIGN.*PROOF|RESOURCE_WINDOWS_PROOF)/.test(k)||['ELECTRON_RUN_AS_NODE','ELECTRON_NO_ASAR','ELECTRON_OVERRIDE_DIST_PATH','NODE_OPTIONS'].includes(k))delete env[k];
let oldBytes=null,projectBytes=null,child=null,exit=null,ended=null,version=OLD.version;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function file(p,max=10*1024*1024){const s=fs.lstatSync(p);assert(s.isFile()&&!s.isSymbolicLink()&&s.size>0&&s.size<=max&&fs.realpathSync.native(p).toLowerCase()===path.resolve(p).toLowerCase(),'Exact ordinary fixture file required.');return fs.readFileSync(p);}
function ownedDir(p){const s=fs.lstatSync(p);assert(s.isDirectory()&&!s.isSymbolicLink()&&fs.realpathSync.native(p).toLowerCase()===path.resolve(p).toLowerCase(),'Exact fixture folder changed.');}
async function pinned(url,digest,max,exact=false){const res=await fetch(url,{redirect:'follow',signal:AbortSignal.timeout(60000)});assert.equal(res.status,200);assert.equal(new URL(res.url).protocol,'https:');const rows=[];let n=0;for await(const chunk of res.body){n+=chunk.length;assert(n<=max);rows.push(Buffer.from(chunk))}if(exact)assert.equal(n,max);const raw=Buffer.concat(rows);assert.equal(sha(raw),digest);return raw;}
async function release(row){const base='https://github.com/davidkane0526/DK-Test-Studio/releases/download/dkts-plugin-recovery-v'+row.version+'/';const [archive,index,signature]=await Promise.all([pinned(base+'DKTS-4200A-native-v'+row.version+'.dkplugin',row.archive,row.size,true),pinned(base+'latest-recovery.json',row.index,16384),pinned(base+'latest-recovery.json.sig',row.signature,8192)]);
 const meta=JSON.parse(index);assert.equal(meta.id,ID);assert.equal(meta.version,row.version);assert.equal(meta.sha256,row.archive);assert.equal(meta.bytes,row.size);
 const pkg=readPackage(archive);assert.equal(pkg.manifest.id,ID);assert.equal(pkg.manifest.version,row.version);return {archive,index,signature,pkg};}
function selected(phase){
 ownedDir(profile);ownedDir(path.dirname(installed));
 const dirs=selectorNames.map(n=>path.join(profile,n)).filter(p=>fs.existsSync(p));assert(dirs.length<=1);
 assert(oldBytes&&file(installed).equals(oldBytes),'Ordinary base changed.');
 if(projectBytes)assert(file(project,16*1024*1024).equals(projectBytes),'Existing saved synthetic project changed.');
 if(phase==='empty'){
  if(dirs.length){ownedDir(dirs[0]);const p=path.join(dirs[0],'selection.json');if(fs.existsSync(p))assert.equal(JSON.parse(file(p,65536)).phase,'retired');assert(!fs.readdirSync(dirs[0]).some(n=>n.endsWith('.dkplugin')),'No archive after cancel.');}
  return;
 }
 assert.equal(dirs.length,1);const s=dirs[0];ownedDir(s);
 const row=JSON.parse(file(path.join(s,'selection.json'),65536));assert.equal(row.schema,1);assert.equal(row.phase,phase);assert.equal(row.base.version,OLD.version);assert.equal(row.base.digest,sha(oldBytes));
 const candidate=phase==='pending'?row.pending:row.current;assert.equal(candidate.version,NEXT.version);assert.equal(candidate.digest,NEXT.archive);assert.equal(candidate.trust,'signed');assert.equal(sha(Buffer.from(candidate.witness.index,'base64')),NEXT.index);assert.equal(candidate.witness.signature,publicNext.signature.toString('utf8').trim());
 if(phase==='pending'){assert.equal(row.current.version,OLD.version);assert.equal(row.current.digest,sha(oldBytes));assert.equal(row.current.trust,'base');}else assert.equal(row.pending,null);
 assert(file(path.join(s,'package-'+sha(oldBytes)+'.dkplugin')).equals(oldBytes));assert.equal(sha(file(path.join(s,'package-'+NEXT.archive+'.dkplugin'))),NEXT.archive);
 console.log('STOCK_ELECTRON_SELECTOR='+phase+';original-and-project-preserved');
}
async function wait(label,predicate,timeout=90000){const until=Date.now()+timeout;let error;do{try{if(await predicate())return}catch(e){error=e}await delay(300)}while(Date.now()<until);throw Error('Missing '+label+(error?': '+error.message:''));}
function start(){assert(child===null);assert(fs.statSync(exe).size>5*1024*1024&&fs.statSync(path.join(path.dirname(exe),'resources','app.asar')).size>0);exit=null;child=spawn(exe,['--user-data-dir='+profile],{cwd:dir,windowsHide:false,env,stdio:'ignore'});ended=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>{exit={code,signal};resolve(exit)})});ended.catch(()=>{});}
async function native(action,args=[]){assert(child&&child.pid&&exit===null);const only=s=>s.split(/\r?\n/).filter(l=>/^STOCK_ELECTRON_[A-Z_]+=[A-Za-z0-9:;_,=.-]+$/.test(l));let result;try{result=await exec('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-File',input,'-OwnerPid',String(child.pid),'-Action',action,'-Profile',profile,'-ExpectedVersion',version,...args],{timeout:210000,maxBuffer:131072,env});}catch(e){if(e.stdout)process.stdout.write(only(e.stdout).join('\n')+'\n');throw Error('Exact native UI step failed: '+action);}
 const lines=only(result.stdout);process.stdout.write(lines.join('\n')+'\n');assert(lines.includes('STOCK_ELECTRON_INPUT='+action+':pass'));return lines;}
async function close(){await native('Close');const result=await Promise.race([ended,delay(45000).then(()=>null)]);assert(result&&result.code===0,'Normal packaged owner did not close.');child=null;ended=null;console.log('STOCK_ELECTRON_CLOSE=normal-exit-zero');}
let publicNext;
async function main(){
 const [old,next]=await Promise.all([release(OLD),release(NEXT)]);publicNext=next;
 await Promise.all([pinned(channel+'latest-recovery.json',NEXT.index,16384),pinned(channel+'latest-recovery.json.sig',NEXT.signature,8192)]);
 fs.writeFileSync(baseline,old.archive,{flag:'wx'});start();
 await native('OpenPicker');await native('PickBaseline',['-PackagePath',baseline,'-Digest',OLD.archive]);await native('ConfirmBaseline');
 await wait('canonical ordinary ZIP',()=>fs.existsSync(installed));oldBytes=file(installed);
 const oldModel=readPackage(oldBytes);assert.equal(generation(oldModel),generation(old.pkg));assert.equal(oldModel.manifest.version,OLD.version);
 console.log('STOCK_ELECTRON_BASELINE='+(oldBytes.equals(old.archive)?'exact-release-bytes':'exact-canonical-model'));
 await native('Card');await native('ChooseSuper');await native('Workspace');await native('Save');await native('SavePicker',['-PackagePath',project]);
 await wait('ordinary saved project',()=>fs.existsSync(project),30000);await native('Saved');projectBytes=file(project,16*1024*1024);
 const data=JSON.parse(projectBytes);assert.equal(data.format,'dk-data-studio-project');assert.equal(data.schemaVersion,3);assert(Array.isArray(data.dataModel?.artifacts)&&data.dataModel.artifacts.length===0);assert(typeof data.host?.projectId==='string'&&data.host.projectId.length>0,'Original project ID absent.');
 selected('empty');await native('Card');await native('CheckUpdate');await native('CancelUpdate');await native('NoReview');selected('empty');
 console.log('STOCK_ELECTRON_CANCEL=physical-cancel-no-archive-or-project-change');
 await native('Card');await native('CheckUpdate');await native('ApproveUpdate');await native('Acknowledge');await native('NoReview');
 await wait('signed pending',()=>{selected('pending');return true},10000);
 await native('Card');await native('Workspace');await native('Saved');await close();selected('pending');
 version=NEXT.version;start();await native('Workspace');
 assert((await native('Card')).includes('STOCK_ELECTRON_CARD=super'));
 await wait('actual new renderer acknowledgment',()=>{selected('published');return true},30000);
 await native('NoReview');await native('Workspace');
 // Ordinary stock startup creates a fresh Project 1, not restored tabs.
 // Reopen the exact previously saved file through Core Import, then Save As
 // a different new path to verify the actual restored identity and raw data.
 await native('OpenSaved');await native('OpenSavedPicker',['-PackagePath',project,'-Digest',sha(projectBytes)]);await native('Reopened');
 const copy=path.join(dir,'stock-after-restart.dkds.json');await native('SaveReopened');await native('SaveReopenedPicker',['-PackagePath',copy]);
 await wait('separate reopened project copy',()=>fs.existsSync(copy),30000);await native('ReopenedCopy');
 const restored=JSON.parse(file(copy,16*1024*1024));assert.equal(restored.host.projectId,data.host.projectId,'Reopened identity changed.');assert.deepEqual(restored.dataModel,data.dataModel);
 selected('published');console.log('STOCK_ELECTRON_REOPEN=actual-import-same-project-id-unchanged-data-original-untouched');
 await close();selected('published');
 console.log('PASS real packaged .272 manual picker, exact native .273 cancel/approve, old runtime until ordinary restart, new active SUPER and published receipt, original archive and saved empty synthetic project unchanged. No instrument.');
}
main().catch(error=>{console.error('Stock native proof failed:',error.message);process.exitCode=1;}).finally(async()=>{if(child&&exit===null){child.kill();await Promise.race([ended.catch(()=>{}),delay(5000)])}try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200})}catch{process.exitCode=1}});
