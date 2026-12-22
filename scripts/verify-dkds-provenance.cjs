'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const sha=data=>createHash('sha256').update(data).digest('hex');
const cssFiles=['src/styles/structure/connectivity-panels.css','src/styles/platform/native-client-shell.css','src/styles/theme/component-appearance.css'];
async function verify({baseline,signature,pubkey,publicKeySha256,index,installer,installerSig,
                    installerVerifier,detachedVerifier,output}){
 const text=fs.readFileSync(pubkey,'utf8').trim();
 if(!/^[a-f0-9]{64}$/.test(publicKeySha256)||sha(text)!==publicKeySha256)throw Error('wrong dedicated public key');
 const json=fs.readFileSync(baseline);
 if(json.length>2*1024*1024)throw Error('oversized baseline');
 const verifyArgs=(binary,args)=>typeof binary==='function'?binary(args):execFileSync(binary,args,{stdio:'pipe'});
 verifyArgs(detachedVerifier,['--baseline-signature',pubkey,baseline,signature]);
 const b=JSON.parse(json),i=JSON.parse(fs.readFileSync(index,'utf8')),current=i.platforms?.['windows-x86_64'];
 const v=i.version,version=/^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;
 if(typeof v!=='string'||!version.test(v)||!version.test(b.coreVersion)||b.appVersion!==v||
    b.identity!=='com.dk.datastudio.tauripreview'||b.repository!=='davidkane0526/DK-Data-Studio'||
    b.schema!=='dkds-tauri-ui-baseline-v1'||!/^[a-f0-9]{40}$/.test(b.sourceCommit)||
    !Number.isSafeInteger(b.buildFloor)||b.buildFloor<0)throw Error('incompatible baseline identity');
 const basename='DK-Data-Studio-Tauri-Preview-Setup-'+v+'-x64.exe';
 const url='https://github.com/davidkane0526/DK-Data-Studio/releases/download/dkds-tauri-preview-v'+v+'/'+basename;
 const sig=fs.readFileSync(installerSig,'utf8').trim();
 if(path.basename(installer)!==basename||current?.url!==url||b.installer?.url!==url||
    !sig||current.signature!==sig||b.installer.signatureSha256!==sha(sig))throw Error('public installer index and signature mismatch');
 let n=0;const digest=createHash('sha256');
 for await(const c of fs.createReadStream(installer)){n+=c.length;if(n>256*1024*1024)throw Error('installer size cap');digest.update(c);}
 if(n<1||b.installer.bytes!==n||b.installer.sha256!==digest.digest('hex'))throw Error('baseline installer bytes mismatch');
 // Existing official verifier enforces authenticated payload and signed installed version.
 verifyArgs(installerVerifier,[pubkey,installerSig,installer,v]);
 if(!Array.isArray(b.files)||b.files.length!==cssFiles.length)throw Error('invalid baseline allowlist');
 const validated=cssFiles.map(file=>{
  const matches=b.files.filter(row=>row.path===file);
  if(matches.length!==1)throw Error('missing or duplicate baseline file');
  const item=matches[0],data=Buffer.from(item.base64,'base64');
  if(data.length<1||data.length>150000||data.length!==item.bytes||sha(data)!==item.sha256||
     data.toString('base64')!==item.base64)throw Error('baseline CSS bytes mismatch');
  return [file,data];
 });
 fs.mkdirSync(output,{recursive:false});
 for(const [file,data] of validated){
  const dest=path.join(output,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,data,{flag:'wx'});
 }
 return {sourceCommit:b.sourceCommit,appVersion:v,coreVersion:b.coreVersion,buildFloor:b.buildFloor,assets:output};
}
if(require.main===module){
 const [baseline,signature,pubkey,publicKeySha256,index,installer,installerSig,installerVerifier,detachedVerifier,output]=process.argv.slice(2);
 verify({baseline,signature,pubkey,publicKeySha256,index,installer,installerSig,installerVerifier,detachedVerifier,output})
  .then(value=>console.log(JSON.stringify(value))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={verify};
