'use strict';
// R-20261207-007/008 (DKTS log): Windows Setup edition and pinned package signer.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const native=require('../desktop/native-update');
const digest='sha256:'+'a'.repeat(64);
const asset=(tag,name)=>({name,digest,size:2000000,
  browser_download_url:'https://github.com/davidkane0526/DK-Data-Studio/releases/download/'+tag+'/'+name});
const tag='dkds-windows-v9.0.1-a2001';
const releases=[{tag_name:tag,draft:false,assets:[
  asset(tag,'DK-Data-Studio-Portable-9.0.1-a2001-x64.exe'),
  asset(tag,'DK-Data-Studio-Setup-9.0.1-a2001-x64.exe')]}];
// Each edition only takes its own package.
assert.match(native.pickRelease(releases,'9.0.0').url,/Portable-9\.0\.1/);
assert.match(native.pickRelease(releases,'9.0.0','setup').url,/Setup-9\.0\.1/);
const portableOnly=[{...releases[0],assets:[releases[0].assets[0]]}];
assert.equal(native.pickRelease(portableOnly,'9.0.0','setup'),null);
// An NSIS installation is recognized by its uninstaller.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-setup-'));
assert.equal(native.installedBySetup(dir),false);
fs.writeFileSync(path.join(dir,'Uninstall DK Data Studio.exe'),'');
assert.equal(native.installedBySetup(dir),true);
fs.rmSync(dir,{recursive:true,force:true});
// Existing injected status tests preserve their contract; real production
// verification accepts only the exact OS-verified private root and fixed pin.
const [pinned]=native.WINDOWS_SIGNERS;
const cer=fs.readFileSync(path.join(root,'tools/windows/dk-studio-signing.cer'));
assert.equal(crypto.createHash('sha1').update(cer).digest('hex').toUpperCase(),pinned,'pinned thumbprint must be the committed certificate');
(async()=>{
  const read=(status,thumbprint)=>async()=>({status,thumbprint});
  assert.equal(await native.verifyWindowsSigner('x',native.WINDOWS_SIGNERS,read('UnknownError',pinned)),true);
  assert.equal(await native.verifyWindowsSigner('x',native.WINDOWS_SIGNERS,read('Valid',pinned)),true);
  await assert.rejects(native.verifyWindowsSigner('x',native.WINDOWS_SIGNERS,read('Valid','0'.repeat(40))),/固定证书/);
  await assert.rejects(native.verifyWindowsSigner('x',native.WINDOWS_SIGNERS,read('HashMismatch',pinned)),/签名无效/);
  await assert.rejects(native.verifyWindowsSigner('x',native.WINDOWS_SIGNERS,read('NotSigned','')),/签名无效/);
  assert.equal(await native.verifyWindowsSigner('x',[],read('NotSigned','')),true);
  // Empty or substituted signer sets are only tolerated by the explicit
  // injected legacy test seam, never the production native verifier.
  await assert.rejects(native.verifyWindowsSigner('x',[]),/固定 Windows 签名证书/);
  await assert.rejects(native.verifyWindowsSigner('x',['0'.repeat(40)]),/固定 Windows 签名证书/);
  // Release workflow ships both editions and signs them before upload.
  const workflow=fs.readFileSync(path.join(root,'.github/workflows/build-windows.yml'),'utf8');
  assert(workflow.includes('DK-Data-Studio-Setup-$env:DKDS_RELEASE_VERSION-$env:DKDS_HOT_BUILD_ID-x64.exe'));
  assert(workflow.includes("'DK-Data-Studio-Windows-Setup.exe'"));
  assert(workflow.includes('secrets.WINDOWS_SIGNING_PFX'));
  console.log('DKDS Windows Setup edition and pinned signer PASS');
})().catch(error=>{console.error(error);process.exit(1);});
