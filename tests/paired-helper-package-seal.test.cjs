'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {makeSeal,verifyParent,copyHelperBytes,verifyStage,hashFile,rejectSigningEnv}=require('../tools/windows/prepare-paired-helper-package');
function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-paired-package-'));
 const unpacked=path.join(root,'win-unpacked'),resources=path.join(unpacked,'resources'),build=path.join(root,'paired-helper-build');
 fs.mkdirSync(resources,{recursive:true});fs.mkdirSync(build);
 fs.writeFileSync(path.join(unpacked,'DK Data Studio.exe'),'synthetic parent');
 fs.writeFileSync(path.join(resources,'app.asar'),'synthetic archive');
 const helper=path.join(build,'dkds-paired-project-host.exe');fs.writeFileSync(helper,'synthetic unsigned fixture bytes');
 return {root,unpacked,resources,helper,close:()=>fs.rmSync(root,{recursive:true,force:true})};
}
test('exact parent/app.asar seal is immutable and fixed helper destination is outside archive',()=>{
 const f=fixture();try{
  const seal=makeSeal(f.unpacked,'3.72.101');
  assert.equal(seal.parentExe,'DK Data Studio.exe');assert.equal(seal.appAsar,'resources/app.asar');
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
test('build/repack must never receive signer secret environment',()=>{
 assert.doesNotThrow(()=>rejectSigningEnv({PATH:'synthetic'}));
 for(const name of ['WINDOWS_SIGNING_PFX','WINDOWS_SIGNING_PASSWORD','CSC_LINK','CSC_KEY_PASSWORD','WIN_CSC_LINK','WIN_CSC_KEY_PASSWORD']){
  assert.throws(()=>rejectSigningEnv({[name]:'synthetic'}),/Signing credentials/);
 }
});
