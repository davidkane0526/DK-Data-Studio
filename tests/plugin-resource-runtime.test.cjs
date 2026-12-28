'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{EventEmitter}=require('node:events');
const {verifyBundle,pinnedDownload,stageRecipe,runFixedInstaller,createPluginResourceRuntime,wirePluginResourceRuntime,localKult}=require('../desktop/main-modules/plugin-resource-runtime');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function fixture(){const text='int sample(void){return 0;}';const file={name:'Sample.c',bytes:Buffer.byteLength(text),sha256:hash(text),text};const data={schema:1,pluginId:'fixture',recipe:'fixture-v1',revision:'1',libraries:[{name:'Fixture',modules:['Sample']}],files:[file]};const raw=Buffer.from(JSON.stringify(data));return{raw,recipe:{id:data.recipe,pluginId:data.pluginId,revision:data.revision,bytes:raw.length,sha256:hash(raw),url:'https://example.invalid/fixed.json',libraries:data.libraries,files:[{name:file.name,bytes:file.bytes,sha256:file.sha256}]}}}
test('typed resource is verified against host digest, identity and exact members',()=>{const {raw,recipe}=fixture();assert.deepEqual(verifyBundle(raw,recipe),raw);assert.throws(()=>verifyBundle(Buffer.concat([raw,Buffer.from(' ')]),recipe));const altered=JSON.parse(raw);altered.files[0].name='../escape.c';const bytes=Buffer.from(JSON.stringify(altered));assert.throws(()=>verifyBundle(bytes,{...recipe,bytes:bytes.length,sha256:hash(bytes)}),/member/);});
test('online resource is fetched only at host-pinned URL and byte cap',async()=>{const {raw,recipe}=fixture();const result=await pinnedDownload(recipe,async (url,opt)=>{assert.equal(url,recipe.url);assert.equal(opt.redirect,'error');return{status:200,body:[raw.slice(0,10),raw.slice(10)]}});assert.deepEqual(result,raw);await assert.rejects(()=>pinnedDownload(recipe,async()=>({status:200,body:[raw,Buffer.from('x')]})),/size/);});
test('staged resource has fixed filenames and does not overwrite existing files',()=>{const {raw,recipe}=fixture(),root=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-resource-test-'));try{const dir=path.join(root,'plugin-resources','recipe');const a=stageRecipe(dir,recipe,raw,'# host script'),b=stageRecipe(dir,recipe,raw,'# host script');assert.notEqual(a.job,b.job);assert.equal(path.basename(a.bundle),'resource.json');assert.equal(fs.readFileSync(a.runner,'utf8'),'# host script');assert.deepEqual(fs.readFileSync(a.bundle),raw);}finally{fs.rmSync(root,{recursive:true,force:true})}});
test('background launch uses fixed PowerShell, exact arguments and no shell',async()=>{const {recipe}=fixture();const stage={bundle:'C:\\staged\\resource.json',runner:'C:\\staged\\host-kult-installer.ps1',job:'C:\\staged'};let called=false;const runner=(exe,args,opts)=>{called=true;assert.match(exe,/System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);assert.deepEqual(args.slice(-4),['-Bundle',stage.bundle,'-ExpectedSha256',recipe.sha256]);assert.equal(opts.shell,false);assert.equal(opts.windowsHide,true);const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();setImmediate(()=>{child.stdout.emit('data',Buffer.from('DKDS_RESOURCE_INSTALLED\n'));child.emit('exit',0)});child.kill=()=>{};return child};assert.equal(await runFixedInstaller(stage,recipe,{spawnChild:runner,systemRoot:'C:\\Windows'}),'installed');assert(called)});
test('non-instrument host does not run an installer or download; tampered embedded resource fails',async()=>{let run=0,download=0;const getPackage=()=>({manifest:{id:'com.dkts.keithley-4200'},files:{'resources/kult-v1.json':'tampered'}});const fake={getPackage,runner:async()=>{run++;return'installed'},fetcher:async()=>{download++;throw Error('should not download')},userData:os.tmpdir()};
 const notLocal=createPluginResourceRuntime({...fake,platform:'linux'});await notLocal.check();assert.equal(notLocal.status()[0].state,'not-local');
 const invalid=createPluginResourceRuntime({...fake,platform:'win32',exists:()=>true});await invalid.check();assert.equal(invalid.status()[0].state,'unavailable');assert.equal(download,0);assert.equal(run,0);
});
test('actual checked-in KULT policy matches the exact independently prepared plugin asset when provided',()=>{const file=process.env.DKDS_KULT_RESOURCE_FIXTURE;if(!file)return;const {recipes}=require('../sdk/plugin-resource-recipes.json');assert.deepEqual(verifyBundle(fs.readFileSync(file),recipes[0]),fs.readFileSync(file))});
test('actual hosted Windows background launcher returns not-local without touching a KULT host',async()=>{
 if(process.env.DKDS_RESOURCE_WINDOWS_PROOF!=='1')return;
 assert.equal(process.platform,'win32');assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');assert.equal(localKult(),false);
 const {recipes}=require('../sdk/plugin-resource-recipes.json'),recipe=recipes[0],file=process.env.DKDS_KULT_RESOURCE_FIXTURE;
 const raw=fs.readFileSync(file);const root=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-resource-windows-'));
 try{const stage=stageRecipe(path.join(root,'plugin-resources',recipe.id),recipe,raw,fs.readFileSync(path.join(__dirname,'../sdk/plugin-resource-kult.ps1')));assert.equal(await runFixedInstaller(stage,recipe),'not-local');}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('host lifecycle starts the background resource runtime only after readiness and after matching commits',async()=>{
 const handlers={},events={};let ready;const calls=[];
 const app={getPath:()=>os.tmpdir(),whenReady:()=>new Promise(r=>ready=r),on:(name,f)=>events[name]=f};
 const ipcMain={handle:(name,f)=>handlers[name]=f};
 const runtime=wirePluginResourceRuntime({app,ipcMain,getPackage:()=>null,createRuntime:()=>({start:()=>calls.push('start'),stop:()=>calls.push('stop'),check:async()=>calls.push('check'),status:()=>['state']})});
 runtime.committed('com.dkts.keithley-4200');assert.deepEqual(calls,[]);
 ready();await Promise.resolve();assert.deepEqual(calls,['start']);
 runtime.committed('unrelated');runtime.committed('com.dkts.keithley-4200');assert.deepEqual(calls,['start','check']);assert.deepEqual(await handlers['plugins:resourceStatus'](),['state']);
 events['will-quit']();runtime.committed('com.dkts.keithley-4200');assert.deepEqual(calls,['start','check','stop']);
});

test('v2 only activates for the exact selected embedded asset and owner-scoped retry leaves ready v1 alone',async t=>{
 const oldFile=process.env.DKDS_KULT_RESOURCE_FIXTURE,newFile=process.env.DKDS_KULT_RESOURCE_V2_FIXTURE;
 if(!oldFile||!newFile){t.skip('exact independent v1/v2 resources not supplied');return;}
 const {recipes}=require('../sdk/plugin-resource-recipes.json'),[v1,v2]=recipes;
 assert.equal(v2.id,'keithley-4200-kult-v2');const a=fs.readFileSync(oldFile),b=fs.readFileSync(newFile);verifyBundle(a,v1);verifyBundle(b,v2);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-resource-v2-fixture-'));let pkg={manifest:{id:v1.pluginId,version:'0.8.286'},files:{[v1.asset]:a}},attempts=[],fetches=0,failed=false;
 const runtime=createPluginResourceRuntime({userData:root,getPackage:()=>pkg,platform:'win32',exists:()=>true,
  fetcher:async()=>{fetches++;throw Error('no online fetch in embedded fixture');},runner:async(stage,recipe)=>{
   attempts.push(recipe.id);assert.deepEqual(fs.readFileSync(stage.bundle),recipe.id===v1.id?a:b);
   assert.deepEqual(fs.readFileSync(stage.runner),fs.readFileSync(path.join(__dirname,'../sdk',recipe.id===v1.id?'plugin-resource-kult.ps1':'plugin-resource-kult-range-v2.ps1')));
   if(recipe.id===v2.id&&!failed){failed=true;throw Error('synthetic failure');}
   return'installed';
  }});
 const idle=async()=>{for(let i=0;runtime.busy()&&i<100;i++)await new Promise(r=>setImmediate(r));assert.equal(runtime.busy(),false);};
 try{
  await runtime.check();assert.deepEqual(runtime.status().map(row=>[row.id,row.state]),[[v1.id,'installed']]);assert.deepEqual(attempts,[v1.id]);
  pkg={manifest:{id:v1.pluginId,version:'0.8.287'},files:{[v1.asset]:a,[v2.asset]:b}};
  runtime.status();await idle();assert.deepEqual(runtime.status().map(row=>[row.id,row.state]),[[v1.id,'installed'],[v2.id,'failed']]);
  assert.equal(runtime.retry('unrelated.owner'),false);assert.equal(runtime.retry(v1.pluginId),true);await idle();assert.deepEqual(runtime.status().map(row=>[row.id,row.state]),[[v1.id,'installed'],[v2.id,'installed']]);assert.deepEqual(attempts,[v1.id,v2.id,v2.id]);
  pkg={manifest:{id:v1.pluginId,version:'0.8.286'},files:{[v1.asset]:a}};await runtime.check();assert.deepEqual(runtime.status().map(row=>[row.id,row.state]),[[v1.id,'installed']]);
  pkg={manifest:{id:v1.pluginId,version:'0.8.287'},files:{[v1.asset]:a,[v2.asset]:Buffer.concat([b,Buffer.from('x')])}};await runtime.check();assert.equal(runtime.status().find(x=>x.id===v2.id).state,'unavailable');assert.deepEqual(attempts,[v1.id,v2.id,v2.id]);assert.equal(fetches,0);
  await assert.rejects(()=>pinnedDownload(v2,async()=>{fetches++;throw Error('must not fetch');}),/embedded/);assert.equal(fetches,0);
 }finally{runtime.stop();fs.rmSync(root,{recursive:true,force:true});}
});
