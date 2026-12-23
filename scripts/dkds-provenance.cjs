'use strict';
// Full installer CI only, after existing dedicated installer signature + version verification.
// Output is metadata only and MUST be signed by the dedicated installer key before publication.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const sha=data=>createHash('sha256').update(data).digest('hex');
const version=/^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;
const sheets=['src/styles/structure/connectivity-panels.css','src/styles/platform/native-client-shell.css','src/styles/theme/component-appearance.css'];
async function digest(pathname){
 const hash=createHash('sha256');let bytes=0;
 for await(const chunk of fs.createReadStream(pathname)){bytes+=chunk.length;if(bytes>256*1024*1024)throw Error('installer size cap');hash.update(chunk);}
 if(!bytes)throw Error('empty installer');return {bytes,sha256:hash.digest('hex')};
}
async function generate({sourceCommit,staged,buildFloor,indexPath,installerPath,installerSigPath}){
 if(!/^[a-f0-9]{40}$/.test(sourceCommit)||!Number.isSafeInteger(buildFloor)||buildFloor<0)throw Error('invalid build provenance identity');
 const pkg=JSON.parse(fs.readFileSync(path.join(staged,'package.json'),'utf8'));
 const raw=JSON.parse(fs.readFileSync(indexPath,'utf8'));
 const platform=raw.platforms?.['windows-x86_64'], app=raw.version, core=pkg.version;
 if(!version.test(app)||!version.test(core)||typeof platform?.signature!=='string')throw Error('invalid installer target');
 const installerName='DK-Data-Studio-Tauri-Preview-Setup-'+app+'-x64.exe';
 const url='https://github.com/davidkane0526/DK-Data-Studio/releases/download/dkds-tauri-preview-v'+app+'/'+installerName;
 const sig=fs.readFileSync(installerSigPath,'utf8').trim();
 if(platform.url!==url||path.basename(installerPath)!==installerName||sig!==platform.signature)
  throw Error('published installer index and local pair differ');
 const files=sheets.map(file=>{
  const body=fs.readFileSync(path.join(staged,file));
  if(!body.length||body.length>150000)throw Error('invalid packaged CSS size');
  return {path:file,bytes:body.length,sha256:sha(body),base64:body.toString('base64')};
 });
 return {schema:'dkds-tauri-ui-baseline-v1',identity:'com.dk.datastudio.tauripreview',
  repository:'davidkane0526/DK-Data-Studio',sourceCommit,appVersion:app,coreVersion:core,buildFloor,
  installer:{url,signatureSha256:sha(Buffer.from(sig)),...await digest(installerPath)},files};
}
function snapshot(staged,pkg,dest){
 const metadata=JSON.parse(fs.readFileSync(pkg,'utf8'));
 const lab=metadata.name==='dk-test-studio-host'&&metadata.sdkExportIdentity?.appName==='DK Test Studio';
 if(metadata.name!=='dk-data-studio'&&!lab)throw Error('Unexpected staged product for UI baseline');
 const files=['package.json',...sheets,...(lab?['src/plugins/dkts-4200a/ui-shell.css']:[])];
 const read=name=>fs.readFileSync(name==='package.json'?pkg:path.join(staged,name));
 if(!fs.existsSync(dest)){
  fs.mkdirSync(dest);
  for(const name of files){
   const target=path.join(dest,name);fs.mkdirSync(path.dirname(target),{recursive:true});
   fs.writeFileSync(target,read(name),{flag:'wx'});
  }
 }else for(const name of files){
  const before=fs.readFileSync(path.join(dest,name)),after=read(name);
  if(!before.equals(after))throw Error('Staged installer baseline changed during bundle: '+name);
 }
}
if(require.main===module && process.argv[2]==='snapshot'){
 snapshot(...process.argv.slice(3));
}else if(require.main===module){
 const [sourceCommit,staged,floor,indexPath,installerPath,installerSigPath,output]=process.argv.slice(2);
 generate({sourceCommit,staged,buildFloor:Number(floor),indexPath,installerPath,installerSigPath})
  .then(value=>fs.writeFileSync(output,JSON.stringify(value),{flag:'wx'}))
  .catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={generate,snapshot};
