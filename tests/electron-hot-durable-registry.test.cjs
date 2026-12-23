'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {create}=require('../desktop/main-modules/auxiliary-hot-durable-registry');
const {normalizePluginPackage}=require('../desktop/plugin-package');
const id='org.dkds.durable-proof',base={pluginId:id,ownerId:'parent',projectId:'project',tabId:'tab',activityId:'top',sessionId:'old',documentGeneration:'doc-old',version:'1.0.0'};
const candidate={...base,sessionId:'new',documentGeneration:'doc-new',version:'2.0.0'};
function pkg(version){
 const manifest={id,name:'Durable proof',version,apiVersion:'1.19.0',entry:'plugin.js',pluginType:'workbench',window:{activity:'top',runtime:'runtime.js',prewarm:false,reuse:true,persistence:'project'},platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'shared'}}};
 return normalizePluginPackage({schema:1,manifest,files:{'plugin.js':'DKDSPlugins.define('+JSON.stringify(manifest)+',async()=>({}));','runtime.js':'(()=>{})();'}});
}
// Real process restart and disk CAS proof runs on disposable Windows/Linux
// CI. No application userData or existing project file is accessed.
test('durable package selection survives separate process restart but stale document never gains rights',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-hot-registry-proof-')),dir=path.join(tmp,'registry'),sentinel=path.join(tmp,'measurement-existing.json');
 const bytes='{"rows":[3,7],"preserve":true}';fs.writeFileSync(sentinel,bytes);
 try{
  const session='session-proof',registry=create({directory:dir,hostSessionId:session});
  const first=registry.stagePackage(pkg('1.0.0')),second=registry.stagePackage(pkg('2.0.0'));
  assert.equal(registry.initialize(base,first.packageDigest),true);
  const info={ticket:'ticket',packageDigest:second.packageDigest,publicationId:'publication',checkpointReceipt:'checkpoint',artifactRevision:7};
  const restart=owner=>{
   const script=`const {create}=require(${JSON.stringify(require.resolve('../desktop/main-modules/auxiliary-hot-durable-registry'))});const owner=JSON.parse(process.argv[2]);const r=create({directory:process.argv[1]});console.log(JSON.stringify({recovery:r.recover(owner),allowed:r.authorityAllows(owner,process.argv[3])}));`;
   const child=spawnSync(process.execPath,['-e',script,dir,JSON.stringify(owner),info.publicationId],{encoding:'utf8'});
   assert.equal(child.status,0,child.stderr);return JSON.parse(child.stdout.trim());
  };
  assert.equal(registry.reserve(base,candidate,info),true);assert.equal(registry.authorityAllows(base,'baseline'),false);assert.equal(registry.authorityAllows(candidate,info.publicationId),false);
  let child=restart(candidate);assert.equal(child.recovery.state,'reconcile-required');assert.equal(child.recovery.record.phase,'reserved');assert.equal(child.allowed,false);
  assert.equal(registry.rollback(candidate,base,info),true);assert.equal(registry.authorityAllows(base,'baseline'),true);
  // Simulate native disk sharing/rename failure without deleting the old selection.
  const failingFs=new Proxy(fs,{get(target,key){if(key==='renameSync')return (src,dst)=>{if(path.basename(dst).startsWith('selection-'))throw Object.assign(Error('fixture sharing violation'),{code:'EPERM'});return fs.renameSync(src,dst);};return target[key];}});
  const failing=create({directory:dir,hostSessionId:session,fsImpl:failingFs});
  assert.throws(()=>failing.reserve(base,candidate,info),/sharing violation/);assert.equal(registry.currentOwner(base).version,'1.0.0');assert.equal(registry.authorityAllows(base,'baseline'),true);
  assert.equal(registry.reserve(base,candidate,info),true);
  assert.equal(registry.arm(candidate,info),true);child=restart(candidate);assert.equal(child.recovery.record.phase,'armed');assert.equal(child.allowed,false);
  assert.equal(registry.finalize(candidate,info),true);assert.equal(registry.finalize(candidate,info),true);assert.equal(registry.authorityAllows(candidate,info.publicationId),true);
  assert.equal(registry.rollback(candidate,base,info),false);
  child=restart(candidate);assert.equal(child.recovery.state,'published-needs-rebind');assert.equal(child.recovery.record.current.version,'2.0.0');assert.equal(child.allowed,false);
  assert.equal(registry.readPackageByDigest(child.recovery.record.packageDigest).manifest.version,'2.0.0');
  assert.equal(fs.readFileSync(sentinel,'utf8'),bytes);
  // An existing immutable version file is never silently overwritten.
  const file=path.join(dir,'pkg-'+second.packageDigest+'.dkplugin');fs.writeFileSync(file,'corrupt');
  assert.throws(()=>registry.stagePackage(pkg('2.0.0')));assert.equal(fs.readFileSync(file,'utf8'),'corrupt');
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('stale on-disk lock refuses uncertain restart rather than auto-unlocking',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-hot-lock-proof-'));
 try{
  const registry=create({directory:tmp});const p=registry.stagePackage(pkg('1.0.0'));assert.equal(registry.initialize(base,p.packageDigest),true);
  const key=crypto.createHash('sha256').update(JSON.stringify([base.pluginId,base.ownerId,base.projectId,base.tabId,base.activityId])).digest('hex');
  const lock=path.join(tmp,'selection-'+key+'.lock');fs.writeFileSync(lock,'crashed owner',{flag:'wx'});
  const restarted=create({directory:tmp});assert.equal(restarted.recover(base).state,'reconcile-required');assert.equal(restarted.authorityAllows(base,'baseline'),false);assert.equal(fs.readFileSync(lock,'utf8'),'crashed owner');
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('MAIN rollback atomically reserves fresh old-version document without resurrecting retired old rights',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-main-rollback-proof-'));
 try{
  const r=create({directory:tmp}),first=r.stagePackage(pkg('1.0.0')),second=r.stagePackage(pkg('2.0.0'));assert.equal(r.initialize(base,first.packageDigest),true);
  const digest='d'.repeat(64),failedInfo={ticket:'failed',packageDigest:second.packageDigest,publicationId:'failed-pub',checkpointReceipt:'checkpoint',artifactRevision:7,workspaceDigest:digest};
  assert.equal(r.reserve(base,candidate,failedInfo),true);assert.equal(r.arm(candidate,failedInfo),true);
  const fresh={...base,sessionId:'rollback-session',documentGeneration:'rollback-doc'},recoveryInfo={...failedInfo,ticket:'rollback',packageDigest:first.packageDigest,publicationId:'rollback-pub'};
  assert.equal(r.beginMainRollback(candidate,base,failedInfo,recoveryInfo),false);
  assert.equal(r.beginMainRollback(candidate,fresh,failedInfo,{...recoveryInfo,workspaceDigest:'e'.repeat(64)}),false);
  assert.equal(r.beginMainRollback(candidate,fresh,failedInfo,recoveryInfo),true);
  const recovered=create({directory:tmp}).recover(fresh);assert.equal(recovered.state,'reconcile-required');assert.equal(recovered.record.rollbackOfTicket,'failed');
  assert.equal(r.authorityAllows(base,'baseline'),false);assert.equal(r.authorityAllows(fresh,recoveryInfo.publicationId),false);
  assert.equal(r.arm(fresh,recoveryInfo),true);assert.equal(r.finalize(fresh,recoveryInfo),true);
  assert.equal(r.authorityAllows(fresh,recoveryInfo.publicationId),true);assert.equal(r.authorityAllows(base,'baseline'),false);
  assert.equal(create({directory:tmp}).authorityAllows(fresh,recoveryInfo.publicationId),false);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
