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
function stageRecipe(dir,recipe,bytes,script,fsImpl=fs){
 // A fresh private job folder; no package-defined filenames or extraction.
 fsImpl.mkdirSync(dir,{recursive:true});
 const root=path.dirname(path.dirname(dir)),realRoot=fsImpl.realpathSync(root),realDir=fsImpl.realpathSync(dir);
 const rel=path.relative(realRoot,realDir);
 assert(rel&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)&&!fsImpl.lstatSync(dir).isSymbolicLink()&&!fsImpl.lstatSync(path.dirname(dir)).isSymbolicLink(),'Resource staging escaped application data.');
 const job=fsImpl.mkdtempSync(path.join(dir,'kult-'));
 const bundle=path.join(job,'resource.json'),runner=path.join(job,'host-kult-installer.ps1');
 fsImpl.writeFileSync(bundle,verifyBundle(bytes,recipe),{flag:'wx'});fsImpl.writeFileSync(runner,script,{flag:'wx'});
 return {job,bundle,runner};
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
  const timer=setTimeout(()=>{failed=true;child.kill();reject(Error('Plugin resource installer timed out.'));},600000);
  child.once('exit',code=>{clearTimeout(timer);if(failed)return;if(code!==0)return reject(Error('KULT resource installation failed; existing data was not changed by the recipe.'));
   const markers=stdout.split(/\r?\n/).map(s=>s.trim());
   const state=markers.includes('DKDS_RESOURCE_INSTALLED')?'installed':markers.includes('DKDS_RESOURCE_PRESENT')?'installed':markers.includes('DKDS_RESOURCE_WAIT_IDLE')?'waiting-idle':markers.includes('DKDS_RESOURCE_NOT_LOCAL')?'not-local':'failed';
   if(state==='failed')reject(Error('Missing resource installer receipt.'));else resolve(state);
  });
 });
}
function createPluginResourceRuntime({userData,getPackage,platform=process.platform,fetcher=fetch,exists=fs.existsSync,runner=runFixedInstaller,scriptPath=path.join(__dirname,'../../sdk/plugin-resource-kult.ps1')}){
 let busy=false,timer=null,initial=null,closed=false;const status=new Map(),completed=new Set(),stages=new Map();
 function set(recipe,state,detail=''){status.set(recipe.id,Object.freeze({id:recipe.id,pluginId:recipe.pluginId,revision:recipe.revision,state,detail}))}
 async function check(){
  if(busy||closed)return;busy=true;
  try{for(const recipe of recipes){
   if(completed.has(recipe.id))continue;
   const local=platform===recipe.platform&&localKult(platform,exists);
   if(!local&&status.get(recipe.id)?.state==='not-local')continue;
   let pkg;
   try{pkg=getPackage(recipe.pluginId)}catch{set(recipe,'unavailable','Plugin package could not be read.');continue}
   if(!pkg||pkg.manifest?.id!==recipe.pluginId){set(recipe,'not-installed');continue}
   if(!local){set(recipe,'not-local','KULT must be installed on the instrument Windows host.');continue}
   let launched=false;
   try{
    // Embedded bytes are preferred. A corrupted embedded resource is an error,
    // not an excuse to fall back to a different download.
    const embedded=pkg.files?.[recipe.asset];
    if(embedded===undefined){set(recipe,'downloading');}
    const bytes=embedded===undefined?await pinnedDownload(recipe,fetcher):verifyBundle(embedded,recipe);
    if(closed)break;const current=getPackage(recipe.pluginId);if(!current||current.manifest?.id!==recipe.pluginId)continue;if(current.files?.[recipe.asset]!==undefined)verifyBundle(current.files[recipe.asset],recipe);set(recipe,'installing');
    let stage=stages.get(recipe.id);if(!stage){stage=stageRecipe(path.join(userData,'plugin-resources',recipe.id),recipe,bytes,fs.readFileSync(scriptPath));stages.set(recipe.id,stage);}
    launched=true;const result=await runner(stage,recipe);set(recipe,result);
    if(result==='installed')completed.add(recipe.id);
   }catch(e){set(recipe,launched?'failed':'unavailable',String(e?.message||e).slice(0,200));if(launched)completed.add(recipe.id);}
  }}finally{busy=false;}
 }
 return Object.freeze({check,start(){if(timer)return;closed=false;initial=setTimeout(()=>void check(),5000);initial.unref?.();timer=setInterval(()=>void check(),60000);timer.unref?.();},stop(){closed=true;clearTimeout(initial);clearInterval(timer);initial=null;timer=null;},status:()=>Array.from(status.values()),busy:()=>busy});
}
function wirePluginResourceRuntime({app,ipcMain,getPackage,createRuntime=createPluginResourceRuntime}){
 const runtime=createRuntime({userData:app.getPath('userData'),getPackage});
 let started=false,closed=false;
 ipcMain.handle('plugins:resourceStatus',async()=>runtime.status());
 app.whenReady().then(()=>{if(!closed){started=true;runtime.start();}});
 app.on('will-quit',()=>{closed=true;started=false;runtime.stop();});
 return Object.freeze({committed(id){
  // Resource work is independent from the already successful package transaction.
  if(started&&!closed&&recipes.some(recipe=>recipe.pluginId===id))void runtime.check().catch(()=>{});
 }});
}
module.exports={createPluginResourceRuntime,wirePluginResourceRuntime,verifyBundle,pinnedDownload,stageRecipe,runFixedInstaller,localKult};
