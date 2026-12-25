'use strict';
// Exact OS Authenticode provider-state verification for the bounded paired
// helper and signed LAN build artifacts. Existing private publisher pin only.
const fs=require('node:fs'),path=require('node:path');
const {execFile}=require('node:child_process');
const {WINDOWS_SIGNERS}=require('./windows-publisher-pin');
function nativeTrust(file){
 return new Promise((resolve,reject)=>{
  try{
   if(process.platform!=='win32'||typeof file!=='string'||!path.isAbsolute(file))throw Error('固定 Windows 签名验证不可用。');
   const root=process.env.SystemRoot;
   if(typeof root!=='string'||!path.isAbsolute(root))throw Error('固定 Windows 签名验证不可用。');
   const ps=path.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe');
   if(!fs.existsSync(ps))throw Error('固定 Windows 签名验证不可用。');
   // Encoded fixed script avoids Windows argv/PowerShell quote ambiguity.
   // The file path is a native trusted caller's environment value, never
   // inserted into executable source, and comes only from fixed package paths.
   const source=fs.readFileSync(path.join(__dirname,'paired-native-signature.ps1'),'utf8');
   if(!source||Buffer.byteLength(source)>16000)throw Error('固定 Windows 签名验证不可用。');
   const encoded=Buffer.from(source,'utf16le').toString('base64');
   execFile(ps,['-NoProfile','-NonInteractive','-EncodedCommand',encoded],{encoding:'utf8',timeout:12000,maxBuffer:4096,windowsHide:true,env:{...process.env,DKDS_PAIRED_SIGNED_FILE:file}},(error,stdout)=>{
    if(error){reject(Error('固定 Windows 签名验证失败。'));return;}
    const result=String(stdout).trim(),match=/^([0-9A-F]{8})\|([0-9A-F]{40})?\|([01])$/.exec(result);
    if(!match){reject(Error('固定 Windows 签名验证结果无效。'));return;}
    resolve(Object.freeze({code:match[1],thumbprint:match[2]||'',accepted:match[3]==='1'}));
   });
  }catch(error){reject(error);}
 });
}
async function verifyPinnedSignature(file,read=nativeTrust){
 if(WINDOWS_SIGNERS.length!==1)throw Error('固定 Windows 签名证书不可用。');
 const result=await read(file);
 if(!result||result.accepted!==true||!['00000000','800B0109'].includes(result.code))throw Error('更新文件签名无效（'+(result?.code==='800B0100'?'未签名':result?.code||'未签名')+'）');
 if(result.thumbprint!==WINDOWS_SIGNERS[0])throw Error('更新文件不是由固定证书签名的');
 return true;
}
module.exports=Object.freeze({verifyPinnedSignature});
