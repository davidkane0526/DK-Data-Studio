'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const api=require('../scripts/tauri-preview-update-channel.cjs');
test('Tauri preview channel namespace cannot match Electron stable tags, installer or metadata',()=>{
 api.validateChannel();
 assert.equal(api.channel.applicationId,'com.dk.datastudio.tauripreview');
 assert.equal(api.channel.releaseTagPrefix,'dkds-tauri-preview-v');
 assert.match(api.channel.index,/\/updates\/tauri-preview\/latest\.json$/);
 assert.equal(api.installerName('0.1.1'),'DK-Data-Studio-Tauri-Preview-Setup-0.1.1-x64.exe');
 for(const value of ['3.72.83-a1300','0.1.-1','../latest','01.2.3'])assert.throws(()=>api.installerName(value));
 assert(['awaiting-dedicated-signing','active'].includes(api.channel.state));
 if(api.channel.state==='active')assert(fs.existsSync(path.join(__dirname,'../updates/tauri-preview/latest.json')));
});
test('without a valid public key no updater overlay or signed manifest can be staged',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-channel-test-'));
 try{
  const key=path.join(dir,'key.pub');
  assert.throws(()=>api.overlay({releaseVersion:'0.1.1',publicKeyFile:key}),/ENOENT/);
  fs.writeFileSync(key,'bad key');assert.throws(()=>api.overlay({releaseVersion:'0.1.1',publicKeyFile:key}),/signature envelope/);
  fs.writeFileSync(key,Buffer.from('untrusted comment: signature from tauri secret key').toString('base64'));
  assert.throws(()=>api.overlay({releaseVersion:'0.1.1',publicKeyFile:key}),/public key/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
