'use strict';
// Build-time only packaging plan. The signer is a separate restricted
// workflow step. The app archive must never change after the native helper
// is compiled against its exact parent/runtime seal.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {WINDOWS_SIGNERS}=require('../../desktop/native-update');
const {verifyPinnedSignature}=require('../../desktop/main-modules/paired-native-signature');
const PARENT='DK Data Studio.exe',HELPER='dkds-paired-project-host.exe',REL='resources/dkds-native/'+HELPER;
const BUILDER='26.15.7',MAX_BINARY=512*1024*1024;
const shape=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join('|')===keys.slice().sort().join('|');
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
function version(v){return typeof v==='string'&&v.length<=32&&/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(v)&&v.split('.').every(x=>Number(x)<=0xffffffff);}
function directory(value){
 const info=fs.lstatSync(value);
 if(!info.isDirectory()||info.isSymbolicLink())throw Error('Exact ordinary package directory required');
 return fs.realpathSync.native(value);
}
function childDir(parent,name){
 const child=directory(path.join(parent,name));
 if(path.dirname(child)!==parent)throw Error('Package directory redirected');
 return child;
}
function ordinaryFile(value){
 const info=fs.lstatSync(value);
 if(!info.isFile()||info.isSymbolicLink()||info.size<=0||info.size>MAX_BINARY)throw Error('Exact bounded package file required');
 return fs.realpathSync.native(value);
}
function childFile(parent,name){
 const child=ordinaryFile(path.join(parent,name));
 if(path.dirname(child)!==parent)throw Error('Package file redirected');
 return child;
}
function hashFile(file){
 const expected=ordinaryFile(file);
 const fd=fs.openSync(expected,'r');
 try{
  const info=fs.fstatSync(fd),lstat=fs.lstatSync(expected);
  if(!info.isFile()||info.size<=0||info.size>MAX_BINARY||info.size!==lstat.size||info.dev!==lstat.dev||info.ino!==lstat.ino)throw Error('Package file changed');
  const hash=crypto.createHash('sha256'),bytes=Buffer.alloc(65536);let total=0;
  for(;;){const n=fs.readSync(fd,bytes,0,bytes.length,null);if(!n)break;total+=n;if(total>info.size)throw Error('Package file changed');hash.update(bytes.subarray(0,n));}
  const after=fs.fstatSync(fd);
  if(total!==info.size||after.size!==info.size||after.mtimeMs!==info.mtimeMs)throw Error('Package file changed');
  return hash.digest('hex');
 }finally{fs.closeSync(fd);}
}
function pathsFor(unpacked){
 const root=directory(unpacked),resources=childDir(root,'resources');
 return Object.freeze({root,resources,parent:childFile(root,PARENT),asar:childFile(resources,'app.asar')});
}
function makeSeal(unpacked,productVersion){
 if(!version(productVersion)||WINDOWS_SIGNERS.length!==1)throw Error('Exact package version and pinned signer required');
 const p=pathsFor(unpacked);
 return Object.freeze({schema:1,productVersion,parentExe:PARENT,parentSha256:hashFile(p.parent),appAsar:'resources/app.asar',asarSha256:hashFile(p.asar),helperRelative:REL,signerThumbprint:WINDOWS_SIGNERS[0]});
}
function verifyParent(unpacked,seal){
 if(!shape(seal,['schema','productVersion','parentExe','parentSha256','appAsar','asarSha256','helperRelative','signerThumbprint'])||
   seal.schema!==1||!version(seal.productVersion)||seal.parentExe!==PARENT||seal.appAsar!=='resources/app.asar'||seal.helperRelative!==REL||
   seal.signerThumbprint!==WINDOWS_SIGNERS[0]||!digest(seal.parentSha256)||!digest(seal.asarSha256))throw Error('Invalid packaged parent seal');
 const p=pathsFor(unpacked);
 if(hashFile(p.parent)!==seal.parentSha256||hashFile(p.asar)!==seal.asarSha256)throw Error('Sealed parent runtime or app archive changed');
 return p;
}
function copyHelperBytes(unpacked,seal,source,expectedHash){
 if(!digest(expectedHash)||path.basename(source)!==HELPER)throw Error('Exact helper artifact required');
 const p=verifyParent(unpacked,seal),file=ordinaryFile(source);
 if(hashFile(file)!==expectedHash)throw Error('Helper bytes changed before staging');
 const native=path.join(p.resources,'dkds-native');
 // A fresh unpacked build has no native helper directory. Never replace
 // an existing resource, even if it has the same spelling or hash.
 fs.mkdirSync(native);
 const dest=path.join(childDir(p.resources,'dkds-native'),HELPER);
 fs.copyFileSync(file,dest,fs.constants.COPYFILE_EXCL);
 if(hashFile(dest)!==expectedHash)throw Error('Staged helper bytes changed');
 verifyParent(unpacked,seal);
 return dest;
}
function verifyStage(unpacked,record){
 if(!shape(record,['schema','seal','helperSha256'])||record.schema!==1||!digest(record.helperSha256))throw Error('Invalid packaged helper stage record');
 const p=verifyParent(unpacked,record.seal),native=childDir(p.resources,'dkds-native'),helper=childFile(native,HELPER);
 if(hashFile(helper)!==record.helperSha256)throw Error('Staged signed helper changed');
 return helper;
}
function rejectSigningEnv(env){
 for(const name of ['WINDOWS_SIGNING_PFX','WINDOWS_SIGNING_PASSWORD','CSC_LINK','CSC_KEY_PASSWORD','WIN_CSC_LINK','WIN_CSC_KEY_PASSWORD','CSC_KEY_LINK']){
  if(env[name])throw Error('Signing credentials must not reach builder/repack process');
 }
}
function writeNewJson(file,value){fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{encoding:'utf8',flag:'wx'});}
const readJson=file=>{const exact=ordinaryFile(file);if(fs.statSync(exact).size>65536)throw Error('Package metadata exceeds cap');return JSON.parse(fs.readFileSync(exact,'utf8'));};
async function main(){
 const [action,...other]=process.argv.slice(2);
 if(other.length||!['seal','stage','repack'].includes(action)||process.platform!=='win32')throw Error('Fixed Windows package build operation required');
 const root=path.resolve(__dirname,'../..'),dist=path.join(root,'dist'),unpacked=path.join(dist,'win-unpacked');
 const sealFile=path.join(dist,'paired-helper-seal.json'),stageFile=path.join(dist,'paired-helper-stage.json');
 const pkg=readJson(path.join(root,'package.json'));
 if(action==='seal'){
  rejectSigningEnv(process.env);
  const seal=makeSeal(unpacked,pkg.version);
  writeNewJson(sealFile,seal);console.log(JSON.stringify(seal));return;
 }
 // The restricted signer may have just signed the inner artifact in a
 // previous isolated step, but must not pass credentials into staging.
 rejectSigningEnv(process.env);
 const seal=readJson(sealFile);
 if(seal.productVersion!==pkg.version)throw Error('Sealed package version changed');
 if(action==='stage'){
  const source=path.join(dist,'paired-helper-build',HELPER);
  await verifyPinnedSignature(ordinaryFile(source));
  const helperSha256=hashFile(source),dest=copyHelperBytes(unpacked,seal,source,helperSha256);
  await verifyPinnedSignature(dest);
  if(hashFile(dest)!==helperSha256)throw Error('Signed helper changed after staging');
  writeNewJson(stageFile,{schema:1,seal,helperSha256});return;
 }
 const record=readJson(stageFile),helper=verifyStage(unpacked,record);
 if(JSON.stringify(record.seal)!==JSON.stringify(seal))throw Error('Package stage seal differs');
 await verifyPinnedSignature(helper);
 rejectSigningEnv(process.env);
 const result=spawnSync('npx.cmd',['--yes','--package=electron-builder@'+BUILDER,'electron-builder','--win','nsis','portable','--prepackaged','dist/win-unpacked','--publish','never'],{cwd:root,env:process.env,stdio:'inherit',shell:true});
 if(result.error||result.status!==0)throw Error('Prepackaged Windows repack failed');
 await verifyPinnedSignature(verifyStage(unpacked,record));
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports=Object.freeze({makeSeal,verifyParent,copyHelperBytes,verifyStage,hashFile,rejectSigningEnv});
