'use strict';
// Build-time fixed second native member. The existing paired helper owns
// its original seal, directory creation and package repack. This module
// neither changes that helper nor supplies another path/signing authority.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const paired=require('./prepare-paired-helper-package');
const {WINDOWS_SIGNERS}=require('../../desktop/main-modules/windows-publisher-pin');
const {verifyPinnedSignature}=require('../../desktop/main-modules/paired-native-signature');
const {forPackage}=require('../../desktop/main-modules/paired-native-product');
const PRODUCT_PROFILE=require('../../src/core/host/product-profile');
const MEMBER='dkds-smb-picker-host.exe',ROLE='smb-picker-host-v1';
const PAIRED_MEMBER='dkds-paired-project-host.exe',REL='resources/dkds-native/'+MEMBER;
const DIGEST=/^[a-f0-9]{64}$/;
const digest=value=>typeof value==='string'&&DIGEST.test(value)&&value!=='0'.repeat(64);
const shape=(value,keys)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join('|')===keys.slice().sort().join('|');
const equal=(value,expected)=>shape(value,Object.keys(expected))&&Object.keys(expected).every(key=>value[key]===expected[key]);
function fixedSeal(unpacked,pairedSeal,profile=PRODUCT_PROFILE){
 paired.verifyParent(unpacked,pairedSeal,profile);
 if(WINDOWS_SIGNERS.length!==1||pairedSeal.signerThumbprint!==WINDOWS_SIGNERS[0])throw Error('Exact existing native signing certificate required.');
 return Object.freeze({schema:1,role:ROLE,productFamily:pairedSeal.productFamily,appId:pairedSeal.appId,productVersion:pairedSeal.productVersion,
  parentExe:pairedSeal.parentExe,parentSha256:pairedSeal.parentSha256,appAsar:pairedSeal.appAsar,asarSha256:pairedSeal.asarSha256,
  helperRelative:REL,signerThumbprint:WINDOWS_SIGNERS[0]});
}
function checkSeal(unpacked,seal,pairedSeal,profile=PRODUCT_PROFILE){
 const expected=fixedSeal(unpacked,pairedSeal,profile);
 if(!equal(seal,expected))throw Error('Invalid fixed SMB picker package seal.');
 return paired.verifyParent(unpacked,pairedSeal,profile);
}
function exactNativeDir(resources){
 const dir=path.join(resources,'dkds-native'),info=fs.lstatSync(dir);
 if(!info.isDirectory()||info.isSymbolicLink()||fs.realpathSync.native(dir)!==dir)throw Error('Exact unredirected native package directory required.');
 return dir;
}
function requireMembers(dir,wanted){
 if(fs.readdirSync(dir).sort().join('|')!==wanted.slice().sort().join('|'))throw Error('Unexpected native package member inventory.');
}
function exactFirstMember(unpacked,pairedSeal,pairedRecord,profile){
 if(!pairedRecord||!equal(pairedRecord.seal,pairedSeal))throw Error('Exact staged paired record must precede the SMB picker.');
 return paired.verifyStage(unpacked,pairedRecord,profile);
}
function copyPickerBytes(unpacked,seal,pairedSeal,pairedRecord,source,expectedHash,profile=PRODUCT_PROFILE){
 if(!digest(expectedHash)||typeof source!=='string'||path.basename(source)!==MEMBER)throw Error('Exact separate SMB picker artifact required.');
 const parent=checkSeal(unpacked,seal,pairedSeal,profile),first=exactFirstMember(unpacked,pairedSeal,pairedRecord,profile);
 const native=exactNativeDir(parent.resources);
 if(first!==path.join(native,PAIRED_MEMBER))throw Error('Unexpected first native member.');
 // Paired staging creates this directory. No re-use or replacement of
 // either member, no generic array of sources/destinations.
 requireMembers(native,[PAIRED_MEMBER]);
 if(paired.hashFile(source)!==expectedHash)throw Error('SMB picker bytes changed before staging.');
 const dest=path.join(native,MEMBER);
 fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL);
 const record={schema:1,seal,pickerSha256:expectedHash};
 if(verifyStage(unpacked,record,pairedSeal,pairedRecord,profile)!==dest)throw Error('SMB picker staging failed.');
 return dest;
}
function verifyStage(unpacked,record,pairedSeal,pairedRecord,profile=PRODUCT_PROFILE){
 if(!shape(record,['schema','seal','pickerSha256'])||record.schema!==1||!digest(record.pickerSha256))throw Error('Invalid fixed SMB picker stage record.');
 const parent=checkSeal(unpacked,record.seal,pairedSeal,profile),
  first=exactFirstMember(unpacked,pairedSeal,pairedRecord,profile),native=exactNativeDir(parent.resources);
 requireMembers(native,[PAIRED_MEMBER,MEMBER]);
 if(first!==path.join(native,PAIRED_MEMBER))throw Error('Unexpected first native member.');
 const helper=path.join(native,MEMBER);
 if(fs.realpathSync.native(helper)!==helper||paired.hashFile(helper)!==record.pickerSha256)throw Error('Staged SMB picker bytes changed or redirected.');
 return helper;
}
function checkEmbeddedReceipt(receipt,seal){
 const expected={schema:1,role:ROLE,productFamily:seal.productFamily,appId:seal.appId,productVersion:seal.productVersion,
  parentSha256:seal.parentSha256,asarSha256:seal.asarSha256};
 if(!equal(receipt,expected))throw Error('Independent SMB picker embedded seal mismatch.');
 return true;
}
async function verifySignedStage(unpacked,record,pairedSeal,pairedRecord,profile=PRODUCT_PROFILE){
 // Do not ever invoke an unsigned or even a same-name changed helper as
 // part of production package inspection. Existing publisher pin only.
 const picker=verifyStage(unpacked,record,pairedSeal,pairedRecord,profile);
 await verifyPinnedSignature(picker);
 if(verifyStage(unpacked,record,pairedSeal,pairedRecord,profile)!==picker)throw Error('SMB picker changed after signature verification.');
 const result=spawnSync(picker,['--verify-package-seal'],{encoding:'utf8',timeout:10000,maxBuffer:4096,windowsHide:true,shell:false});
 if(result.error||result.status!==0)throw Error('Independent SMB picker embedded seal rejected.');
 let receipt;try{receipt=JSON.parse(result.stdout);}catch{throw Error('Independent SMB picker embedded seal malformed.');}
 checkEmbeddedReceipt(receipt,record.seal);
 if(verifyStage(unpacked,record,pairedSeal,pairedRecord,profile)!==picker)throw Error('SMB picker changed during seal verification.');
 return true;
}
function readJson(file){
 const stat=fs.lstatSync(file);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size<=0||stat.size>65536)throw Error('Exact bounded package metadata required.');
 return JSON.parse(fs.readFileSync(file,'utf8'));
}
const writeNew=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{encoding:'utf8',flag:'wx'});
async function main(){
 const [action,...args]=process.argv.slice(2);
 if(args.length||!['seal','stage','verify'].includes(action)||process.platform!=='win32')throw Error('Fixed SMB picker package operation required.');
 paired.rejectSigningEnv(process.env);
 const root=path.resolve(__dirname,'../..'),dist=path.join(root,'dist'),unpacked=path.join(dist,'win-unpacked');
 const pkg=readJson(path.join(root,'package.json'));
 if(!forPackage(pkg,PRODUCT_PROFILE))throw Error('Exact two-product Electron package required.');
 const pairedSeal=readJson(path.join(dist,'paired-helper-seal.json')),
  sealPath=path.join(dist,'smb-picker-seal.json'),stagePath=path.join(dist,'smb-picker-stage.json');
 if(pairedSeal.productVersion!==pkg.version)throw Error('Exact package version required.');
 if(action==='seal'){const seal=fixedSeal(unpacked,pairedSeal);writeNew(sealPath,seal);console.log(JSON.stringify(seal));return;}
 const seal=readJson(sealPath),pairedRecord=readJson(path.join(dist,'paired-helper-stage.json'));
 if(action==='stage'){
  checkSeal(unpacked,seal,pairedSeal);
  const source=path.join(dist,'smb-picker-build',MEMBER),expected=process.env.EXPECTED_SMB_PICKER_SIGNED_SHA256;
  if(!digest(expected)||paired.hashFile(source)!==expected)throw Error('Exact separate signed SMB picker artifact required.');
  await verifyPinnedSignature(source);
  copyPickerBytes(unpacked,seal,pairedSeal,pairedRecord,source,expected);
  const record={schema:1,seal,pickerSha256:expected};
  await verifySignedStage(unpacked,record,pairedSeal,pairedRecord);
  writeNew(stagePath,record);return;
 }
 const record=readJson(stagePath);
 if(!equal(record.seal,seal))throw Error('SMB picker stage metadata changed.');
 await verifySignedStage(unpacked,record,pairedSeal,pairedRecord);
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports=Object.freeze({fixedSeal,copyPickerBytes,verifyStage,checkEmbeddedReceipt,verifySignedStage});
