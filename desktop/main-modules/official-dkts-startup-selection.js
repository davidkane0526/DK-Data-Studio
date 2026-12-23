'use strict';
// Exact startup arbitration of signed global selection versus existing legacy
// override. No mutation, migration or removal of a user's old package file.
const path=require('node:path'),fs=require('node:fs');
const {generation}=require('./plugin-hot-runtime');
const {compare}=require('./official-dkts-plugin-verifier');
const ID='com.dkts.keithley-4200';
function legacyOverride(userData,readPackage){
 const file=path.join(userData,'plugin-overrides',ID+'.dkplugin');
 try{
  const before=fs.lstatSync(file);if(!before.isFile()||before.isSymbolicLink()||before.size<=0||before.size>10*1024*1024)return {state:'unverified'};
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{const observed=fs.fstatSync(fd),same=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);if(!same(before,observed))return {state:'unverified'};
   const bytes=fs.readFileSync(fd);if(!same(observed,fs.fstatSync(fd))||bytes.length!==observed.size)return {state:'unverified'};
   const pkg=readPackage(bytes);if(pkg?.manifest?.id!==ID||!generation(pkg))return {state:'unverified'};return {state:'valid',pkg};
  }finally{fs.closeSync(fd);}
 }catch(error){return error?.code==='ENOENT'?{state:'absent'}:{state:'unverified'};}
}
function create({baselineVersion,signedSelection,legacy,readPackage,writer}){
 if(!signedSelection||!legacy||typeof readPackage!=='function')throw Error('Verified signed startup selection missing.');
 const signed=readPackage(signedSelection.bytes);
 const recovering=signedSelection.recoveryRequired===true;
 if(signed?.manifest?.id!==ID||signed.manifest.version!==signedSelection.revision?.version||!generation(signed)||compare(signed.manifest.version,baselineVersion)<0&&(!recovering||writer!==true))throw Error('Signed startup package identity mismatch or historical recovery owner unavailable.');
 const legacyVersion=legacy.pkg?.manifest?.version;
 let mode=!recovering&&legacy.state==='unverified'?'legacy-unverified':'signed',current=signed;
 // Preserve any effective newer unsigned override exactly. A same-version
 // differing override is also not silently replaced by a different signed
 // archive when it was newer than the bundled version.
 if(!recovering&&legacy.state==='valid'&&compare(legacyVersion,baselineVersion)>0&&
   (compare(legacyVersion,signed.manifest.version)>0||legacyVersion===signed.manifest.version&&generation(legacy.pkg)!==generation(signed))){mode='legacy-active';current=legacy.pkg;}
 const initialMode=mode;
 const selectedOverride=()=>compare(current.manifest.version,baselineVersion)!==0?current:null;
 function publish(pkg,selected){
  if(mode!=='signed'||writer!==true||pkg?.manifest?.id!==ID||!selected||selected.revision?.version!==pkg.manifest.version)return false;
  const verified=readPackage(selected.bytes);if(generation(verified)!==generation(pkg))return false;current=verified;return true;
 }
 return Object.freeze({mode:()=>mode,initialMode,writer:writer===true&&mode==='signed',legacyState:legacy.state,selectedOverride,current:()=>current,publish,preserveLegacy:true,blockUnsigned:()=>mode==='signed'});
}
module.exports=Object.freeze({create,legacyOverride,ID});