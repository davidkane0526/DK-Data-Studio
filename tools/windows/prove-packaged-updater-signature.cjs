'use strict';
// Actual normal packaged runtime, no app window or installer execution.
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),runtime=path.join(root,'dist','win-unpacked','DK Data Studio.exe'),archive=path.join(root,'dist','win-unpacked','resources','app.asar');
const signed=process.env.DKDS_UPDATER_SIGNER_FILE;
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||typeof signed!=='string'||!path.isAbsolute(signed)||path.basename(signed)!=='DK Data Studio-Setup-3.72.102.exe'||!fs.statSync(signed).isFile())throw Error('Exact hosted proof requires prior signed Setup.');
const asar=require(process.env.DKDS_PROOF_ASAR_MODULE),names=new Set(asar.listPackage(archive).map(name=>String(name).split(path.sep).join('/').replace(/^[/]+/,'')));
for(const p of ['desktop/native-update.js','desktop/main-modules/windows-publisher-pin.js','desktop/main-modules/paired-native-signature.js','desktop/main-modules/paired-native-signature.ps1']){
 if(!names.has(p))throw Error('Exact normal package entry missing: '+p);
 if(!Buffer.from(asar.extractFile(archive,path.join(...p.split('/')))).equals(fs.readFileSync(path.join(root,p))))throw Error('Exact normal package source changed: '+p);
}
console.log('PASS actual normal app.asar includes exact strict Windows updater signer source, script and pin.');
const code="const path=require('node:path'),native=require(path.join(process.env.DKDS_PACKAGED_ASAR,'desktop','native-update.js'));native.verifyWindowsSigner(process.env.DKDS_UPDATER_SIGNER_FILE).then(ok=>{if(ok!==true)throw Error('invalid verdict');console.log('PACKAGED_DEFAULT_SIGNER_OK');}).catch(e=>{console.error(String(e.message||e));process.exitCode=1;});";
const child=spawn(runtime,['-e',code],{shell:false,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,ELECTRON_RUN_AS_NODE:'1',DKDS_PACKAGED_ASAR:archive}});
let out='',err='',timedOut=false;
const timer=setTimeout(()=>{timedOut=true;child.kill();},25000);
for(const [stream,append] of [[child.stdout,c=>out+=c],[child.stderr,c=>err+=c]])stream.on('data',part=>{append(part.toString());if(out.length+err.length>4096)child.kill();});
child.on('error',error=>{clearTimeout(timer);console.error(error.message);process.exitCode=1;});
child.on('close',code=>{clearTimeout(timer);if(code!==0||timedOut||out.trim()!=='PACKAGED_DEFAULT_SIGNER_OK'){console.error('Actual packaged updater signature proof failed: '+JSON.stringify({code,timedOut,output:out.slice(0,300),error:err.slice(0,300)}));process.exitCode=1;return;}console.log('PASS actual signed Setup accepted through real packaged default updater API, no app/installer execution.');});
