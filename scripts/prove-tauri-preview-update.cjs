'use strict';
// Disposable signer proof. Does not publish, install, or expose the test key.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const api=require('./tauri-preview-update-channel.cjs');
const version=JSON.parse(fs.readFileSync(path.join(__dirname,'../src-tauri/tauri.conf.json'),'utf8')).version;
const fixture=process.argv[2]==='--fixture';
const source=fixture?null:process.argv[2];
if(!fixture&&!source)throw Error('Specify the existing Windows preview installer.');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-tauri-channel-proof-'));
function cli(args,env={}){
  const npx=process.platform==='win32'?'npx.cmd':'npx';
  const commandArgs=['--yes','--package','@tauri-apps/cli@2.12.1','tauri',...args];
  const argv=process.platform==='win32'?commandArgs.map(arg=>/\s/.test(arg)?'\"'+arg+'\"':arg):commandArgs;
  const x=spawnSync(npx,argv,{
    cwd:dir,env:{...process.env,...env},encoding:'utf8',shell:process.platform==='win32',windowsHide:true,timeout:120000});
  // CLI can print generated private keys; never forward stdout/stderr.
  if(x.status!==0||x.error)throw Error('Disposable Tauri signing command failed: '+args.slice(0,2).join(' '));
}
try{
  api.validateChannel();
  const artifact=path.join(dir,api.installerName(version));
  if(fixture){
    const b=Buffer.alloc(1000000);b.write('MZ');b.writeUInt32LE(64,60);b.write('PE',64);fs.writeFileSync(artifact,b);
  }else fs.copyFileSync(source,artifact);
  const privateKey=path.join(dir,'disposable.key'),publicKeyFile=privateKey+'.pub';
  cli(['signer','generate','--ci','-p','dkds-disposable-test-key','-w',privateKey]);
  cli(['signer','sign','--app-version',version,artifact],{TAURI_SIGNING_PRIVATE_KEY_PATH:privateKey,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:'dkds-disposable-test-key'});
  const signatureFile=artifact+'.sig',base={releaseVersion:version,publicKeyFile,artifact,signatureFile,publishedAt:'2026-12-22T00:00:00Z'};
  const overlay=api.overlay(base);
  assert.equal(overlay.plugins.updater.requireSignedVersion,true);
  assert.deepEqual(overlay.plugins.updater.windows,{installMode:'quiet'});
  assert.equal(overlay.bundle.windows.nsis.installMode,'currentUser');
  const index=api.index(base);
  assert.equal(index.platforms['windows-x86_64'].url,'https://github.com/davidkane0526/DK-Data-Studio/releases/download/'+api.channel.releaseTagPrefix+version+'/'+api.installerName(version));
  const secondKey=path.join(dir,'unrelated.key');
  cli(['signer','generate','--ci','-p','dkds-disposable-test-key','-w',secondKey]);
  assert.throws(()=>api.index({...base,publicKeyFile:secondKey+'.pub'}),/verification/);
  assert.throws(()=>api.index({...base,signatureFile:artifact+'.missing.sig'}),/belong/);
  const wrongVersion=version.split('.').map((n,i)=>i===2?Number(n)+1:n).join('.');
  const wrong=path.join(dir,api.installerName(wrongVersion));
  fs.copyFileSync(artifact,wrong);fs.copyFileSync(signatureFile,wrong+'.sig');
  assert.throws(()=>api.index({...base,releaseVersion:wrongVersion,artifact:wrong,signatureFile:wrong+'.sig'}),/verification/);
  const fd=fs.openSync(artifact,'r+');
  try{const byte=Buffer.alloc(1),last=fs.statSync(artifact).size-1;fs.readSync(fd,byte,0,1,last);byte[0]^=255;fs.writeSync(fd,byte,0,1,last);}finally{fs.closeSync(fd);}
  assert.throws(()=>api.index(base),/verification/);
  assert.throws(()=>api.index({...base,artifact:path.join(dir,'Electron.exe')}),/belong/);
  console.log(fixture?'PASS synthetic-only Tauri channel signature proof':'PASS Tauri preview installer bytes, separate channel and signed version proof');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
