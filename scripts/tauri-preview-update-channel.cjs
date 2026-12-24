'use strict';
// Defines only the independent preview release channel; never uploads anything.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const channel=Object.freeze(readJson(path.join(root,'updates/tauri-preview/channel.json')));
const base=readJson(path.join(root,'src-tauri/tauri.conf.json'));
const preview=readJson(path.join(root,'src-tauri/tauri.preview-installer.json'));
const VERSION=/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
const trustedIndex='https://raw.githubusercontent.com/davidkane0526/DK-Data-Studio/refs/heads/feat/tauri-rust-desktop/updates/tauri-preview/latest.json';
const expectedTag='dkds-tauri-preview-v',expectedPrefix='DK-Data-Studio-Tauri-Preview-Setup-';
function validateChannel(){
  if(channel.applicationId!==base.identifier||channel.applicationId!=='com.dk.datastudio.tauripreview'||
     channel.index!==trustedIndex||channel.platform!=='windows-x86_64'||channel.releaseTagPrefix!==expectedTag||
     channel.installerPrefix!==expectedPrefix||!['awaiting-dedicated-signing','active'].includes(channel.state))
    throw Error('Tauri preview channel identity changed');
}
function version(v){if(typeof v!=='string'||!VERSION.test(v))throw Error('Expected numeric Tauri release version');return v;}
function envelope(file){
  const s=fs.readFileSync(file,'utf8').trim();
  if(s.length>16384||!s.length||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s))
    throw Error('Invalid Tauri signature envelope');
  if(Buffer.from(s,'base64').toString('base64')!==s)throw Error('Invalid Tauri signature envelope');
  return s;
}
function overlay({releaseVersion,publicKeyFile}){
  validateChannel(); const v=version(releaseVersion);
  if(preview.bundle?.targets?.join(',')!=='nsis'||preview.bundle?.windows?.nsis?.installMode!=='currentUser'||preview.bundle?.windows?.allowDowngrades!==false)
    throw Error('Quiet preview updates require current-user NSIS installation.');
  const pubkey=envelope(publicKeyFile);
  if(!/^untrusted comment: minisign public key: /i.test(Buffer.from(pubkey,'base64').toString('utf8')))
    throw Error('Expected a Tauri updater public key');
  return {version:v,build:{features:['preview-updater']},bundle:{...preview.bundle,createUpdaterArtifacts:false},
    plugins:{updater:{pubkey,endpoints:[channel.index],requireSignedVersion:true,windows:{installMode:'quiet'}}}};
}
function installerName(v){return channel.installerPrefix+version(v)+'-x64.exe';}
function index({releaseVersion,artifact,signatureFile,publicKeyFile,publishedAt,notes='DK Data Studio Tauri Preview'}){
  const cfg=overlay({releaseVersion,publicKeyFile}),v=cfg.version;
  if(path.basename(artifact)!==installerName(v)||path.basename(signatureFile)!==installerName(v)+'.sig')
    throw Error('Installer or signature does not belong to Tauri preview version');
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(String(publishedAt))||
     Number.isNaN(Date.parse(publishedAt)))throw Error('Expected UTC publication date');
  const st=fs.statSync(artifact);
  if(!st.isFile()||st.size<1000000||st.size>200*1024*1024)throw Error('Preview installer size invalid');
  const handle=fs.openSync(artifact,'r');
  try{
    const dos=Buffer.alloc(64);if(fs.readSync(handle,dos,0,64,0)!==64||dos.toString('ascii',0,2)!=='MZ')throw Error('Expected Windows PE installer');
    const offset=dos.readUInt32LE(60),pe=Buffer.alloc(4);
    if(offset<64||offset+4>st.size||fs.readSync(handle,pe,0,4,offset)!==4||!pe.equals(Buffer.from([80,69,0,0])))
      throw Error('Expected Windows PE installer');
  }finally{fs.closeSync(handle);}

  const sig=envelope(signatureFile);
  // Fixed, reviewed verifier executable via locked crate; never a supplied command.
  const verifyEnv={...process.env};
  for(const key of ["GH_TOKEN","GITHUB_TOKEN","TAURI_SIGNING_PRIVATE_KEY","TAURI_SIGNING_PRIVATE_KEY_PATH","TAURI_SIGNING_PRIVATE_KEY_PASSWORD"])delete verifyEnv[key];
  const verifier=spawnSync('cargo',['run','--locked','--quiet','--manifest-path',
    path.join(root,'scripts/fixtures/tauri-preview-update-verifier/Cargo.toml'),'--',publicKeyFile,signatureFile,artifact,v],
    {encoding:'utf8',timeout:120000,windowsHide:true,env:verifyEnv});
  if(verifier.error||verifier.status!==0||!verifier.stdout.includes('Tauri preview updater signature and version verified'))
    throw Error('Independent signature/version verification failed');
  return {version:v,pub_date:publishedAt,notes:String(notes).slice(0,1000),platforms:{
    [channel.platform]:{url:'https://github.com/davidkane0526/DK-Data-Studio/releases/download/'+channel.releaseTagPrefix+v+'/'+installerName(v),signature:sig}}};
}
module.exports={channel,validateChannel,overlay,index,installerName};
if(require.main===module){
  const [cmd,argsFile,out]=process.argv.slice(2);
  if(!['overlay','index'].includes(cmd)||!argsFile||!out)throw Error('Usage: node script overlay|index input.json output.json');
  const result=({overlay,index})[cmd](readJson(argsFile));
  fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
}
