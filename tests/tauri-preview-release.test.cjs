'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const r=require('../scripts/tauri-preview-release.cjs');
test('release request pins the exact dedicated public key and numeric monotonic version',()=>{
 const key=Buffer.from('public fixture'),fp=crypto.createHash('sha256').update(key).digest('hex');
 assert.equal(r.validateRequest({version:'0.1.1',publicKeySha256:fp},key,'0.1.0'),'0.1.1');
 assert.throws(()=>r.validateRequest({version:'0.1.1',publicKeySha256:fp},Buffer.from('another key'),'0.1.0'));
 for(const version of ['0.1.0','0.0.1','3.72.83-a1','1.02.3','0.1.1-beta'])
   assert.throws(()=>r.validateRequest({version,publicKeySha256:fp},key,'0.1.0'));
});
test('existing index must be the same channel and strictly older',()=>{
 const old={version:'0.1.1',platforms:{'windows-x86_64':{url:'https://github.com/davidkane0526/DK-Data-Studio/releases/download/dkds-tauri-preview-v0.1.1/DK-Data-Studio-Tauri-Preview-Setup-0.1.1-x64.exe'}}};
 r.validatePrior(null,'0.1.1');r.validatePrior(old,'0.1.2');
 assert.throws(()=>r.validatePrior(old,'0.1.1'));
 assert.throws(()=>r.validatePrior(old,'0.1.0'));
 assert.throws(()=>r.validatePrior({...old,platforms:{'windows-x86_64':{url:'https://github.com/davidkane0526/DK-Test-Studio/releases/download/foreign.exe'}}},'0.1.2'));
});
