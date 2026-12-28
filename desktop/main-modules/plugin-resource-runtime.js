'use strict';
// Host-owned resource installer. Plugin packages contain inert text resources;
// no plugin-supplied shell command, executable, arguments, path or URL runs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const recipes=require('../../sdk/plugin-resource-recipes.json').recipes;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const assert=(v,m)=>{if(!v)throw Error(m)};
function verifyBundle(raw,recipe){
 const bytes=Buffer.isBuffer(raw)?raw:Buffer.from(raw,'utf8');
 assert(bytes.length===recipe.bytes&&hash(bytes)===recipe.sha256,'Plugin resource digest mismatch.');
 const parsed=JSON.parse(bytes.toString('utf8'));
 assert(equal(Object.keys(parsed),['schema','pluginId','recipe','revision','libraries','files'])&&parsed.schema===1&&parsed.pluginId===recipe.pluginId&&parsed.recipe===recipe.id&&parsed.revision===recipe.revision&&equal(parsed.libraries,recipe.libraries),'Plugin resource identity mismatch.');
 assert(Array.isArray(parsed.files)&&parsed.files.length===recipe.files.length,'Plugin resource file count mismatch.');
 for(let i=0;i<recipe.files.length;i++){
  const x=parsed.files[i],f=recipe.files[i];
  assert(equal(Object.keys(x),['name','bytes','sha256','text'])&&x.name===f.name&&x.bytes===f.bytes&&x.sha256===f.sha256&&typeof x.text==='string','Plugin resource member mismatch.');
  const data=Buffer.from(x.text,'utf8');assert(data.length===f.bytes&&hash(data)===f.sha256,'Plugin resource member digest mismatch.');
 }
 return bytes;
}
async function pinnedDownload(recipe,fetcher=fetch){
 // Registry URL is static host policy, never derived from the plugin.
 const r=await fetcher(recipe.url,{redirect:'error',signal:AbortSignal.timeout(20000)});
 assert(r.status===200&&r.body,'Plugin resource download unavailable.');
 const parts=[];let count=0;for await(const part of r.body){count+=part.length;assert(count<=recipe.bytes,'Plugin resource download exceeds pinned size.');parts.push(part);}
 return verifyBundle(Buffer.concat(parts,count),recipe);
}
function localKult(platform=process.platform,exists=fs.existsSync){
 return platform==='win32'&&exists('C:\\S4200\\sys\\bin\\Kult.exe')&&exists('C:\\S4200\\kiuser\\usrlib');
}
// Only the job created by this process is eligible for cleanup. Do not sweep
// other jobs, the vendor work tree, or application data above the job.
// A same-name ordinary directory replacement is also not our job.
const ownedStage=new WeakMap();
function directoryIdentity(file,fsImpl){
 const st=fsImpl.lstatSync(file,{bigint:true});
 assert(st.isDirectory()&&!st.isSymbolicLink()&&st.ino!==0n,'Resource staging identity unavailable.');
 return {dev:st.dev,ino:st.ino,born:st.birthtimeNs,real:fsImpl.realpathSync(file)};
}
function sameDirectory(file,identity,fsImpl){
 const current=directoryIdentity(file,fsImpl);
 return identity.dev===current.dev&&identity.ino===current.ino&&identity.born===current.born&&identity.real===current.real;
}
function disposeStage(stage,fsImpl=fs){
 const identity=ownedStage.get(stage);if(!identity)return false;
 // Single-use capability: a failed check never becomes a later blind deletion.
 ownedStage.delete(stage);
 const {dir,parent,job}=identity;
 try{
  if(!sameDirectory(path.dirname(dir),parent,fsImpl)||!sameDirectory(dir,identity.dirIdentity,fsImpl)||!sameDirectory(stage.job,job,fsImpl))return false;
  // Refuse cleanup of an unexpected link or path alias, including inside the
  // compiler's isolated work tree. Never recurse beyond the owned job.
  function inspect(entry,canonical){
   const st=fsImpl.lstatSync(entry);
   if(st.isSymbolicLink()||fsImpl.realpathSync(entry)!==canonical)return false;
   if(st.isDirectory())return fsImpl.readdirSync(entry).every(name=>inspect(path.join(entry,name),path.join(canonical,name)));
   return st.isFile();
  }
  if(!inspect(stage.job,job.real)||!sameDirectory(stage.job,job,fsImpl))return false;
  fsImpl.rmSync(stage.job,{recursive:true,force:false});return true;
 }catch{return false;}
}
function stageRecipe(dir,recipe,bytes,script,fsImpl=fs){
 // A fresh private job folder; no package-defined filenames or extraction.
 fsImpl.mkdirSync(dir,{recursive:true});
 const root=path.dirname(path.dirname(dir)),realRoot=fsImpl.realpathSync(root),realDir=fsImpl.realpathSync(dir);
 const rel=path.relative(realRoot,realDir);
 assert(rel&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)&&!fsImpl.lstatSync(dir).isSymbolicLink()&&!fsImpl.lstatSync(path.dirname(dir)).isSymbolicLink(),'Resource staging escaped application data.');
 const raw=verifyBundle(bytes,recipe);
 const parent=directoryIdentity(path.dirname(dir),fsImpl),dirIdentity=directoryIdentity(dir,fsImpl);
 const job=fsImpl.mkdtempSync(path.join(dir,'kult-'));
 const bundle=path.join(job,'resource.json'),runner=path.join(job,'host-kult-installer.ps1');
 const stage={job,bundle,runner};
 ownedStage.set(stage,{dir,parent,dirIdentity,job:directoryIdentity(job,fsImpl)});
 try{
  fsImpl.writeFileSync(bundle,raw,{flag:'wx'});fsImpl.writeFileSync(runner,script,{flag:'wx'});
  return stage;
 }catch(error){if(!disposeStage(stage,fsImpl)){const retained=Error('Resource staging cleanup failed; private job retained.');retained.retainResourceStage=true;throw retained;}throw error;}
}
function runFixedInstaller({bundle,runner,job},recipe,{spawnChild=spawn,systemRoot=process.env.SystemRoot||'C:\\Windows'}={}){
 return new Promise((resolve,reject)=>{
  // The bundled host script is the only executable recipe. No shell and no
  // process args/environment from a plugin. The script invokes KULT by fixed path.
  assert(/^[A-Za-z]:\\[^\x00-\x1f]+$/.test(systemRoot),'Windows system root unavailable.');
  const exe=path.win32.join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',runner,'-Bundle',bundle,'-ExpectedSha256',recipe.sha256];
  const env=Object.fromEntries(['SystemRoot','WINDIR','SystemDrive','ComSpec','PATHEXT','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','ProgramFiles','ProgramFiles(x86)','ProgramData'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));env.SystemRoot=systemRoot;
  const child=spawnChild(exe,args,{cwd:job,windowsHide:true,shell:false,env,stdio:['ignore','pipe','pipe']});
  let stdout='',failed=false;
  child.stdout.on('data',b=>{if(stdout.length<8192)stdout+=String(b).slice(0,8192-stdout.length)});
  child.stderr.on('data',()=>{}); // no vendor paths or process output in plugin status
  child.once('error',e=>{failed=true;clearTimeout(timer);reject(e)});
  const timer=setTimeout(()=>{failed=true;child.kill();const error=Error('Plugin resource installer timed out.');error.retainResourceStage=true;reject(error);},600000);
  child.once('exit',code=>{clearTimeout(timer);if(failed)return;if(code!==0)return reject(Error('KULT resource installation failed; existing data was not changed by the recipe.'));
   const markers=stdout.split(/\r?\n/).map(s=>s.trim());
   const state=markers.includes('DKDS_RESOURCE_INSTALLED')?'installed':markers.includes('DKDS_RESOURCE_PRESENT')?'installed':markers.includes('DKDS_RESOURCE_WAIT_IDLE')?'waiting-idle':markers.includes('DKDS_RESOURCE_NOT_LOCAL')?'not-local':'failed';
   if(state==='failed')reject(Error('Missing resource installer receipt.'));else resolve(state);
  });
 });
}
function createPluginResourceRuntime({userData,getPackage,platform=process.platform,fetcher=fetch,exists=fs.existsSync,runner=runFixedInstaller,scriptPath=path.join(__dirname,'../../sdk/plugin-resource-kult.ps1')}){
 let busy=false,timer=null,initial=null,closed=false;const status=new Map(),completed=new Set();
 function set(recipe,state,detail=''){status.set(recipe.id,Object.freeze({id:recipe.id,pluginId:recipe.pluginId,revision:recipe.revision,state,detail}))}
 const verifiedDownloads=new Map();
 async function check(){
  if(busy||closed)return;busy=true;
  try{for(const recipe of recipes){
   if(completed.has(recipe.id))continue;
   const local=platform===recipe.platform&&localKult(platform,exists);
   if(!local&&status.get(recipe.id)?.state==='not-local')continue;
   let pkg;
   try{pkg=getPackage(recipe.pluginId)}catch{set(recipe,'unavailable','Plugin package could not be read.');continue}
   if(!pkg||pkg.manifest?.id!==recipe.pluginId){verifiedDownloads.delete(recipe.id);set(recipe,'not-installed');continue}
   if(!local){set(recipe,'not-local','KULT must be installed on the instrument Windows host.');continue}
   let launched=false,stage=null,retainStage=false;
   try{
    // Embedded bytes are preferred. A corrupted embedded resource is an error,
    // not an excuse to fall back to a different download.
    const embedded=pkg.files?.[recipe.asset];
    let bytes;
    if(embedded!==undefined){bytes=verifyBundle(embedded,recipe);}
    else{
     const key=JSON.stringify([recipe.id,recipe.pluginId,recipe.revision,recipe.sha256,recipe.bytes,recipe.url]);
     const hit=verifiedDownloads.get(recipe.id);
     if(hit?.key===key){bytes=verifyBundle(hit.bytes,recipe);}
     else{
      verifiedDownloads.delete(recipe.id);set(recipe,'downloading');
      bytes=await pinnedDownload(recipe,fetcher);
      if(!closed)verifiedDownloads.set(recipe.id,{key,bytes:Buffer.from(bytes)});
     }
    }
    if(closed)break;const current=getPackage(recipe.pluginId);if(!current||current.manifest?.id!==recipe.pluginId)continue;if(current.files?.[recipe.asset]!==undefined)verifyBundle(current.files[recipe.asset],recipe);set(recipe,'installing');
    stage=stageRecipe(path.join(userData,'plugin-resources',recipe.id),recipe,bytes,fs.readFileSync(scriptPath));
    launched=true;const result=await runner(stage,recipe);set(recipe,result);
    if(result==='installed')completed.add(recipe.id);
   }catch(e){retainStage=e?.retainResourceStage===true;set(recipe,launched||retainStage?'failed':'unavailable',String(e?.message||e).slice(0,200));if(launched||retainStage)completed.add(recipe.id);}
   finally{
    if(stage){
     if(retainStage)ownedStage.delete(stage);
     else if(!disposeStage(stage)){set(recipe,'failed','Resource staging cleanup failed; private job retained.');completed.add(recipe.id);}
    }
   }
  }}finally{busy=false;}
 }
 function retry(pluginId){
  if(closed||busy)return false;
  const recipe=recipes.find(r=>r.pluginId===pluginId);
  if(!recipe||!['failed','unavailable'].includes(status.get(recipe.id)?.state)||!localKult(platform,exists))return false;
  // A fresh staging directory on every explicit retry. Never re-execute previous staged bytes.
  completed.delete(recipe.id);set(recipe,'retrying');void check().catch(()=>{});return true;
 }
 return Object.freeze({check,retry,start(){if(timer)return;closed=false;initial=setTimeout(()=>void check(),5000);initial.unref?.();timer=setInterval(()=>void check(),60000);timer.unref?.();},stop(){closed=true;verifiedDownloads.clear();clearTimeout(initial);clearInterval(timer);initial=null;timer=null;},status:()=>Array.from(status.values()),busy:()=>busy});
}
function wirePluginResourceRuntime({app,ipcMain,getPackage,acceptRetry=()=>false,createRuntime=createPluginResourceRuntime}){
 const runtime=createRuntime({userData:app.getPath('userData'),getPackage});
 let started=false,closed=false;
 ipcMain.handle('plugins:resourceStatus',async()=>runtime.status());
 ipcMain.handle('plugins:resourceRetry',(event,pluginId)=>{
  if(!started||closed||!acceptRetry(event))return false;
  return runtime.retry(pluginId);
 });
 app.whenReady().then(()=>{if(!closed){started=true;runtime.start();}});
 app.on('will-quit',()=>{closed=true;started=false;runtime.stop();});
 return Object.freeze({committed(id){
  // Resource work is independent from the already successful package transaction.
  if(started&&!closed&&recipes.some(recipe=>recipe.pluginId===id))void runtime.check().catch(()=>{});
 }});
}
module.exports={createPluginResourceRuntime,wirePluginResourceRuntime,verifyBundle,pinnedDownload,stageRecipe,runFixedInstaller,localKult};
