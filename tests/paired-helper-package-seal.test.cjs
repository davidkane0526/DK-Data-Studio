'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {makeSeal,verifyParent,copyHelperBytes,verifyStage,hashFile,rejectSigningEnv}=require('../tools/windows/prepare-paired-helper-package');
const {forProfile,forPackage}=require('../desktop/main-modules/paired-native-product');
const DKTS=Object.freeze({schema:1,appId:'studio.dk.test',name:'DK Test Studio'});
function fixture(parentExe='DK Data Studio.exe'){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-paired-package-'));
 const unpacked=path.join(root,'win-unpacked'),resources=path.join(unpacked,'resources'),build=path.join(root,'paired-helper-build');
 fs.mkdirSync(resources,{recursive:true});fs.mkdirSync(build);
 fs.writeFileSync(path.join(unpacked,parentExe),'synthetic parent');
 fs.writeFileSync(path.join(resources,'app.asar'),'synthetic archive');
 const helper=path.join(build,'dkds-paired-project-host.exe');fs.writeFileSync(helper,'synthetic unsigned fixture bytes');
 return {root,unpacked,resources,helper,close:()=>fs.rmSync(root,{recursive:true,force:true})};
}
test('exact parent/app.asar seal is immutable and fixed helper destination is outside archive',()=>{
 const f=fixture();try{
  const seal=makeSeal(f.unpacked,'3.72.101');
  assert.equal(seal.schema,2);assert.equal(seal.productFamily,'dkds');assert.equal(seal.appId,'com.dk.datastudio');assert.equal(seal.parentExe,'DK Data Studio.exe');assert.equal(seal.appAsar,'resources/app.asar');
  assert.equal(seal.helperRelative,'resources/dkds-native/dkds-paired-project-host.exe');
  assert.match(seal.parentSha256,/^[a-f0-9]{64}$/);assert.match(seal.asarSha256,/^[a-f0-9]{64}$/);
  const helperSha256=hashFile(f.helper),record={schema:1,seal,helperSha256};
  const dest=copyHelperBytes(f.unpacked,seal,f.helper,helperSha256);
  assert.equal(verifyStage(f.unpacked,record),fs.realpathSync.native(dest));
  assert.equal(hashFile(dest),helperSha256);assert.equal(hashFile(path.join(f.resources,'app.asar')),seal.asarSha256);
  assert.throws(()=>copyHelperBytes(f.unpacked,seal,f.helper,helperSha256)); // never overwrite
  fs.writeFileSync(dest,'changed synthetic helper');
  assert.throws(()=>verifyStage(f.unpacked,record),/changed/);
 }finally{f.close();}
});
test('changed parent or archive, unexpected seal shape and wrong artifact cannot be staged',()=>{
 const f=fixture();try{
  const seal=makeSeal(f.unpacked,'3.72.101'),helperSha256=hashFile(f.helper);
  assert.throws(()=>makeSeal(f.unpacked,'3.72.101-alpha'),/version/);
  assert.throws(()=>makeSeal(f.unpacked,'03.72.101'),/version/);
  assert.throws(()=>verifyParent(f.unpacked,{...seal,approved:true}),/Invalid/);
  assert.throws(()=>copyHelperBytes(f.unpacked,seal,f.helper,'f'.repeat(64)),/changed/);
  assert.equal(fs.existsSync(path.join(f.resources,'dkds-native')),false);
  fs.writeFileSync(path.join(f.resources,'app.asar'),'changed archive');
  assert.throws(()=>copyHelperBytes(f.unpacked,seal,f.helper,helperSha256),/Sealed parent runtime or app archive changed/);
  assert.equal(fs.existsSync(path.join(f.resources,'dkds-native')),false);
 }finally{f.close();}
});
test('redirected package resource paths are denied rather than accepted by filename',t=>{
 const f=fixture();try{
  const other=path.join(f.root,'outside');fs.mkdirSync(other);fs.writeFileSync(path.join(other,'app.asar'),'synthetic archive');
  fs.rmSync(f.resources,{recursive:true,force:true});
  try{fs.symlinkSync(other,f.resources,process.platform==='win32'?'junction':'dir');}catch(e){if(e.code==='EPERM'||e.code==='EACCES'){t.skip('Runner cannot create synthetic junction');return;}throw e;}
  assert.throws(()=>makeSeal(f.unpacked,'3.72.101'),/directory|redirected/);
 }finally{f.close();}
});
test('only two exact product profiles select immutable package identity',()=>{
 const dkds=forProfile({schema:1,appId:'com.dk.datastudio',name:'DK Data Studio'});
 const dkts=forProfile({...DKTS,parentExe:'arbitrary.exe',profileName:'dkds-v1'});
 assert.equal(dkds.parentExe,'DK Data Studio.exe');assert.equal(dkts.parentExe,'DK Test Studio.exe');assert.equal(dkts.profileName,'dkts-v1');
 assert.ok(Object.isFrozen(dkds)&&Object.isFrozen(dkts));
 assert.equal(forProfile({schema:1,appId:'studio.dk.test',name:'DK Data Studio'}),null);
 assert.equal(forProfile({schema:1,appId:'arbitrary',name:'DK Test Studio'}),null);
 assert.equal(forProfile({...DKTS,schema:2}),null);
 const pkg={productName:'DK Test Studio',build:{appId:'studio.dk.test',productName:'DK Test Studio',win:{executableName:'DK Test Studio'}}};
 assert.equal(forPackage(pkg,DKTS),dkts);
 assert.equal(forPackage({...pkg,productName:'DK Data Studio'},DKTS),null);
 assert.equal(forPackage({...pkg,build:{...pkg.build,win:{executableName:'arbitrary'}}},DKTS),null);
});
test('exact DKTS family seal rejects same bytes under DKDS profile',()=>{
 const f=fixture('DK Test Studio.exe');try{
  const seal=makeSeal(f.unpacked,'0.3.139',DKTS);
  assert.equal(seal.schema,2);assert.equal(seal.productFamily,'dkts');assert.equal(seal.appId,'studio.dk.test');
  assert.equal(seal.parentExe,'DK Test Studio.exe');
  assert.ok(verifyParent(f.unpacked,seal,DKTS));
  assert.throws(()=>verifyParent(f.unpacked,seal),/Invalid/);
  assert.throws(()=>verifyParent(f.unpacked,{...seal,productFamily:'dkds'},DKTS),/Invalid/);
  const hash=hashFile(f.helper),record={schema:1,seal,helperSha256:hash};
  assert.equal(copyHelperBytes(f.unpacked,seal,f.helper,hash,DKTS),verifyStage(f.unpacked,record,DKTS));
  fs.renameSync(path.join(f.unpacked,'DK Test Studio.exe'),path.join(f.unpacked,'DK Data Studio.exe'));
  assert.throws(()=>verifyStage(f.unpacked,record,DKTS));
 }finally{f.close();}
});
test('build/repack must never receive signer secret environment',()=>{
 assert.doesNotThrow(()=>rejectSigningEnv({PATH:'synthetic'}));
 for(const name of ['WINDOWS_SIGNING_PFX','WINDOWS_SIGNING_PASSWORD','CSC_LINK','CSC_KEY_PASSWORD','WIN_CSC_LINK','WIN_CSC_KEY_PASSWORD']){
  assert.throws(()=>rejectSigningEnv({[name]:'synthetic'}),/Signing credentials/);
 }
});
