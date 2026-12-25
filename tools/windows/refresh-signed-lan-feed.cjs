'use strict';
// Build-output-only LAN feed correction after the restricted outer signer.
// The existing updater and signing policy are not changed.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {verifyPinnedSignature}=require('../../desktop/main-modules/paired-native-signature');
const MAX_SETUP=512*1024*1024,MAX_YAML=64*1024,MAX_MAP=8*1024*1024;
const digest=s=>typeof s==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(s)&&Buffer.from(s,'base64').length===64;
function ordinaryDir(file){
 const stat=fs.lstatSync(file);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Exact generated directory required.');
 return fs.realpathSync.native(file);
}
function childFile(root,name,max){
 if(typeof name!=='string'||path.basename(name)!==name||!name||/[\\/:\x00-\x1f]/.test(name))throw Error('Exact generated file name required.');
 const raw=path.join(root,name),stat=fs.lstatSync(raw);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size<=0||stat.size>max||fs.realpathSync.native(raw)!==raw)throw Error('Exact bounded generated file required.');
 return raw;
}
async function hashFile(file){
 const before=fs.statSync(file);if(!before.isFile()||before.size<=0||before.size>MAX_SETUP)throw Error('Invalid Setup bytes.');
 const hash=crypto.createHash('sha512');let size=0;
 for await(const part of fs.createReadStream(file)){size+=part.length;if(size>before.size)throw Error('Setup changed during metadata refresh.');hash.update(part);}
 const after=fs.statSync(file);
 if(size!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ino!==before.ino||after.dev!==before.dev)throw Error('Setup changed during metadata refresh.');
 return {size,sha512:hash.digest('base64')};
}
function validateMeta(meta,version){
 const entry=meta?.files?.[0];
 if(typeof version!=='string'||!/^\d+\.\d+\.\d+$/.test(version)||!meta||typeof meta!=='object'||Array.isArray(meta)||meta.version!==version||!Array.isArray(meta.files)||meta.files.length!==1||
   !entry||typeof entry!=='object'||Array.isArray(entry)||typeof entry.url!=='string'||entry.url!==('DK Data Studio-Setup-'+version+'.exe')||
   meta.path!==entry.url||!digest(entry.sha512)||meta.sha512!==entry.sha512||!Number.isSafeInteger(entry.size)||entry.size<=0||entry.size>MAX_SETUP||
   Object.prototype.hasOwnProperty.call(entry,'blockMapSize'))throw Error('Unexpected single generated NSIS Setup metadata.');
 return entry;
}
function validateMap(file,size){
 const stat=fs.statSync(file);if(!stat.isFile()||stat.size<=0||stat.size>MAX_MAP)throw Error('Invalid generated blockmap size.');
 const row=JSON.parse(zlib.gunzipSync(fs.readFileSync(file),{maxOutputLength:MAX_MAP}).toString('utf8'));
 const item=row?.files?.[0];
 if(row?.version!=='2'||!Array.isArray(row.files)||row.files.length!==1||item?.name!=='file'||item.offset!==0||
   !Array.isArray(item.sizes)||!Array.isArray(item.checksums)||item.sizes.length!==item.checksums.length||!item.sizes.length||
   item.sizes.some(s=>!Number.isSafeInteger(s)||s<=0||s>32768)||item.checksums.some(s=>typeof s!=='string'||!/^[A-Za-z0-9+/]{24}$/.test(s))||
   item.sizes.reduce((a,b)=>a+b,0)!==size)throw Error('Generated blockmap does not cover final signed Setup.');
}
async function refresh(rootInput,{version,yaml,buildBlockMap,verifySigner=verifyPinnedSignature}){
 const root=ordinaryDir(rootInput),metaFile=childFile(root,'latest.yml',MAX_YAML);
 const original=fs.readFileSync(metaFile,'utf8'),meta=yaml.load(original),entry=validateMeta(meta,version);
 const exe=childFile(root,entry.url,MAX_SETUP),mapFile=childFile(root,entry.url+'.blockmap',MAX_MAP);
 if(await verifySigner(exe)!==true)throw Error('Final Setup signature verification failed.');
 const before=await hashFile(exe);
 const temp=fs.mkdtempSync(path.join(root,'.signed-feed-')),newMap=path.join(temp,'new.blockmap'),newMeta=path.join(temp,'latest.yml');
 try{
  const result=await buildBlockMap(exe,'gzip',newMap);
  if(!result||result.size!==before.size||result.sha512!==before.sha512)throw Error('Pinned blockmap builder hash differs from exact signed Setup.');
  validateMap(newMap,before.size);
  const after=await hashFile(exe);if(after.size!==before.size||after.sha512!==before.sha512)throw Error('Signed Setup changed.');
  if(await verifySigner(exe)!==true)throw Error('Final Setup signature verification failed.');
  if(fs.readFileSync(metaFile,'utf8')!==original)throw Error('Generated feed metadata changed concurrently.');
  meta.sha512=before.sha512;entry.sha512=before.sha512;entry.size=before.size;
  fs.writeFileSync(newMeta,yaml.dump(meta,{lineWidth:-1,noRefs:true}),{encoding:'utf8',flag:'wx'});
  const check=validateMeta(yaml.load(fs.readFileSync(newMeta,'utf8')),version);
  if(check.sha512!==before.sha512||check.size!==before.size)throw Error('Final feed metadata differs.');
  fs.renameSync(newMap,mapFile);fs.renameSync(newMeta,metaFile);
  validateMap(mapFile,before.size);
  const final=validateMeta(yaml.load(fs.readFileSync(metaFile,'utf8')),version);
  if(final.sha512!==before.sha512||final.size!==before.size||(await hashFile(exe)).sha512!==before.sha512)throw Error('Final signed LAN feed mismatch.');
  return Object.freeze({version,setup:entry.url,size:before.size,sha512:before.sha512});
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
function pinnedTools(){
 const env=process.env;
 for(const key of ['WINDOWS_SIGNING_PFX','WINDOWS_SIGNING_PASSWORD','CSC_LINK','CSC_KEY_PASSWORD','WIN_CSC_LINK','WIN_CSC_KEY_PASSWORD','CSC_KEY_LINK'])if(env[key])throw Error('Signing credentials cannot enter final feed generation.');
 if(process.platform!=='win32'||process.argv.length!==2||typeof env.RUNNER_TEMP!=='string'||typeof env.DKDS_FINAL_FEED_TOOL_ROOT!=='string')throw Error('Fixed Windows build invocation required.');
 const base=ordinaryDir(env.RUNNER_TEMP),tools=ordinaryDir(env.DKDS_FINAL_FEED_TOOL_ROOT);
 if(path.dirname(tools)!==base||!/^dkds-final-feed-[a-f0-9]{32}$/.test(path.basename(tools)))throw Error('Exact isolated pinned generator required.');
 const builder=ordinaryDir(path.join(tools,'node_modules','app-builder-lib'));
 if(builder!==path.join(tools,'node_modules','app-builder-lib')||require(path.join(builder,'package.json')).version!=='26.15.7')throw Error('Unexpected pinned electron-builder package.');
 const {createRequire}=require('node:module'),fromBuilder=createRequire(path.join(builder,'package.json'));
 return {buildBlockMap:require(path.join(builder,'out','targets','blockmap','blockmap.js')).buildBlockMap,yaml:fromBuilder('js-yaml')};
}
async function main(){
 const root=path.resolve(__dirname,'../..'),version=require(path.join(root,'package.json')).version;
 const receipt=await refresh(path.join(root,'artifact-windows'),{version,...pinnedTools()});
 console.log('Final signed LAN Setup metadata and blockmap verified: '+JSON.stringify(receipt));
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports=Object.freeze({refresh,validateMeta,validateMap});
