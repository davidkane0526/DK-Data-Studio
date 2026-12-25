'use strict';
// Hosted read-only diagnosis of the exact legacy invocation. No file changes.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const native=require('../../desktop/native-update');
const source='$s=Get-AuthenticodeSignature -LiteralPath $env:DKDS_SIGNED_FILE;'+
 '[Console]::Out.Write([string]$s.Status+"|"+[string]$s.SignerCertificate.Thumbprint)';
const file=process.env.DKDS_LEGACY_SIGNER_FILE;
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||typeof file!=='string'||!path.isAbsolute(file)||!fs.statSync(file).isFile()||path.basename(file)!=='DK Data Studio-Setup-3.72.102.exe')throw Error('Exact hosted signed Setup required.');
const options={env:{...process.env,DKDS_SIGNED_FILE:file},encoding:'utf8',timeout:12000,maxBuffer:4096,windowsHide:true};
function run(args){
 const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive',...args],options);
 const [status='',pin='']=String(result.stdout||'').trim().split('|');
 return {exit:result.status,status,pinned:pin.toUpperCase()===native.WINDOWS_SIGNERS[0],stderr:String(result.stderr||'').includes('ParserError')?'ParserError':result.stderr?'other':'none',error:result.error?.code||null};
}
(async()=>{
 const old=run(['-Command',source]),encoded=run(['-EncodedCommand',Buffer.from(source,'utf16le').toString('base64')]);
 let legacy='accepted';try{await native.verifyWindowsSigner(file)}catch(error){legacy=String(error.message||error).includes('未签名')?'empty-status-denied':'other-denied';}
 console.log('Legacy exact invocation '+JSON.stringify(old)+'; public function='+legacy);
 console.log('Encoded same command '+JSON.stringify(encoded));
 if(encoded.exit!==0||!['Valid','UnknownError'].includes(encoded.status)||!encoded.pinned)throw Error('Actual exact signed artifact not read by encoded command.');
 if(old.exit===0&&['Valid','UnknownError'].includes(old.status)&&old.pinned&&legacy==='accepted')throw Error('Reported legacy parser failure not reproduced.');
 if(legacy!=='empty-status-denied'||old.status||old.pinned)throw Error('Unexpected legacy failure class; investigate exact evidence.');
 console.log('PASS actual legacy read failure reproduced, same exact command encoded reads genuine signed pin.');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
