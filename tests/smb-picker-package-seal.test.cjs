'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const paired=require('../tools/windows/prepare-paired-helper-package');
const smb=require('../tools/windows/prepare-smb-picker-package');
const DKTS=Object.freeze({schema:1,appId:'studio.dk.test',name:'DK Test Studio'});
function fixture(profile){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-fixed-smb-package-'));
 const unpacked=path.join(root,'win-unpacked'),resources=path.join(unpacked,'resources'),native=path.join(resources,'dkds-native'),build=path.join(root,'build');
 fs.mkdirSync(resources,{recursive:true});fs.mkdirSync(build);
 const parent=path.join(unpacked,profile?'DK Test Studio.exe':'DK Data Studio.exe'),asar=path.join(resources,'app.asar');
 fs.writeFileSync(parent,'synthetic product parent');fs.writeFileSync(asar,'synthetic application archive');
 const firstSource=path.join(build,'dkds-paired-project-host.exe'),pickerSource=path.join(build,'dkds-smb-picker-host.exe');
 fs.writeFileSync(firstSource,'synthetic paired member');fs.writeFileSync(pickerSource,'synthetic independent SMB member');
 const pairedSeal=paired.makeSeal(unpacked,profile?'0.3.144':'3.72.109',profile),
  pairedRecord={schema:1,seal:pairedSeal,helperSha256:paired.hashFile(firstSource)},
  seal=smb.fixedSeal(unpacked,pairedSeal,profile),record={schema:1,seal,pickerSha256:paired.hashFile(pickerSource)};
 const stageFirst=()=>paired.copyHelperBytes(unpacked,pairedSeal,firstSource,pairedRecord.helperSha256,profile);
 const stagePicker=(source=pickerSource,hash=record.pickerSha256)=>smb.copyPickerBytes(unpacked,seal,pairedSeal,pairedRecord,source,hash,profile);
 return {root,unpacked,resources,native,parent,asar,firstSource,pickerSource,pairedSeal,pairedRecord,seal,record,stageFirst,stagePicker,
  close:()=>fs.rmSync(root,{recursive:true,force:true})};
}
test('fixed second member cannot create native directory or precede the existing exact paired stage',()=>{
 const f=fixture();try{
  assert.equal(f.seal.schema,1);assert.equal(f.seal.role,'smb-picker-host-v1');
  assert.equal(f.seal.helperRelative,'resources/dkds-native/dkds-smb-picker-host.exe');
  assert.equal(f.seal.parentSha256,f.pairedSeal.parentSha256);assert.equal(f.seal.asarSha256,f.pairedSeal.asarSha256);
  assert.equal(f.seal.signerThumbprint,f.pairedSeal.signerThumbprint);
  assert.throws(()=>f.stagePicker());assert.equal(fs.existsSync(f.native),false);
  const first=f.stageFirst(),firstHash=paired.hashFile(first);
  assert.throws(()=>f.stagePicker(f.firstSource),/separate SMB picker/);
  assert.throws(()=>f.stagePicker(f.pickerSource,'f'.repeat(64)),/changed/);
  assert.deepEqual(fs.readdirSync(f.native),['dkds-paired-project-host.exe']);
  const picker=f.stagePicker();assert.equal(smb.verifyStage(f.unpacked,f.record,f.pairedSeal,f.pairedRecord),fs.realpathSync.native(picker));
  assert.equal(paired.hashFile(first),firstHash);assert.equal(paired.hashFile(f.asar),f.pairedSeal.asarSha256);
  assert.deepEqual(fs.readdirSync(f.native).sort(),['dkds-paired-project-host.exe','dkds-smb-picker-host.exe']);
  assert.throws(()=>f.stagePicker());assert.equal(paired.hashFile(picker),f.record.pickerSha256);
 }finally{f.close();}
});
test('independent seal is exact, wrong parent/asar/family/role is not accepted',()=>{
 const f=fixture(DKTS);try{
  const first=f.stageFirst();assert.equal(paired.hashFile(first),f.pairedRecord.helperSha256);
  assert.equal(f.seal.productFamily,'dkts');assert.equal(f.seal.appId,'studio.dk.test');assert.equal(f.seal.parentExe,'DK Test Studio.exe');
  assert.throws(()=>smb.fixedSeal(f.unpacked,f.pairedSeal),/Invalid/);
  for(const seal of [{...f.seal,role:'paired-project-host-v1'},{...f.seal,extra:true},{...f.seal,helperRelative:f.pairedSeal.helperRelative},{...f.seal,appId:'com.dk.datastudio'}]){
   assert.throws(()=>smb.copyPickerBytes(f.unpacked,seal,f.pairedSeal,f.pairedRecord,f.pickerSource,f.record.pickerSha256,DKTS),/Invalid fixed SMB picker/);
  }
  assert.equal(fs.existsSync(path.join(f.native,'dkds-smb-picker-host.exe')),false);
  fs.writeFileSync(f.asar,'changed archive');assert.throws(()=>f.stagePicker(),/Sealed parent runtime or app archive changed/);
  fs.writeFileSync(f.asar,'synthetic application archive');fs.writeFileSync(f.parent,'changed parent');assert.throws(()=>f.stagePicker(),/Sealed parent runtime or app archive changed/);
 }finally{f.close();}
});
test('two-member stage rejects tamper of either member and any unexpected member',()=>{
 const f=fixture();try{
  const first=f.stageFirst(),picker=f.stagePicker();
  fs.writeFileSync(path.join(f.native,'additional.exe'),'unexpected third member');
  assert.throws(()=>smb.verifyStage(f.unpacked,f.record,f.pairedSeal,f.pairedRecord),/inventory/);
  fs.rmSync(path.join(f.native,'additional.exe'));
  fs.writeFileSync(first,'changed paired member');
  assert.throws(()=>smb.verifyStage(f.unpacked,f.record,f.pairedSeal,f.pairedRecord),/changed/);
  fs.writeFileSync(first,'synthetic paired member');fs.writeFileSync(picker,'changed SMB member');
  assert.throws(()=>smb.verifyStage(f.unpacked,f.record,f.pairedSeal,f.pairedRecord),/changed/);
  fs.writeFileSync(picker,'synthetic independent SMB member');
  assert.throws(()=>smb.verifyStage(f.unpacked,{...f.record,approved:true},f.pairedSeal,f.pairedRecord),/Invalid/);
  assert.throws(()=>smb.verifyStage(f.unpacked,f.record,f.pairedSeal,{...f.pairedRecord,seal:{...f.pairedSeal,productVersion:'0.0.1'}}),/paired record/);
 }finally{f.close();}
});
test('redirected native directory or second member cannot be verified',t=>{
 const f=fixture();try{
  f.stageFirst();f.stagePicker();
  const outside=path.join(f.root,'outside');fs.renameSync(f.native,outside);
  try{fs.symlinkSync(outside,f.native,process.platform==='win32'?'junction':'dir');}catch(error){if(['EPERM','EACCES'].includes(error.code)){t.skip('Runner cannot create synthetic junction');return;}throw error;}
  assert.throws(()=>smb.verifyStage(f.unpacked,f.record,f.pairedSeal,f.pairedRecord),/directory|redirect/);
 }finally{f.close();}
});
test('independent embedded receipt cannot be substituted with paired receipt or extra input',()=>{
 const f=fixture(DKTS);try{
  const seal=f.seal,receipt={schema:1,role:'smb-picker-host-v1',productFamily:seal.productFamily,appId:seal.appId,productVersion:seal.productVersion,parentSha256:seal.parentSha256,asarSha256:seal.asarSha256};
  assert.equal(smb.checkEmbeddedReceipt(receipt,seal),true);
  for(const wrong of [{...receipt,schema:2},{...receipt,role:'paired-project-host-v1'},{...receipt,productFamily:'dkds'},{...receipt,parentSha256:'f'.repeat(64)},{...receipt,approval:true}])
   assert.throws(()=>smb.checkEmbeddedReceipt(wrong,seal),/embedded seal mismatch/);
 }finally{f.close();}
});
test('synthetic unsigned second member is never executed by production verifier',async()=>{
 const f=fixture();try{
  f.stageFirst();f.stagePicker();
  // This file is not a PE and cannot be executed. Production verifier
  // must fail on existing publisher trust before embedded-seal invocation.
  await assert.rejects(smb.verifySignedStage(f.unpacked,f.record,f.pairedSeal,f.pairedRecord),/签名/);
 }finally{f.close();}
});
