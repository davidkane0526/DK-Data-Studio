'use strict';
// Hosted only: actual public signed Setup through default updater verifier.
// Disposable tampered/unsigned copies never execute and original is unchanged.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const native=require('../../desktop/native-update');
const file=process.env.DKDS_UPDATER_SIGNER_FILE;
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||typeof file!=='string'||!path.isAbsolute(file)||path.basename(file)!=='DK Data Studio-Setup-3.72.102.exe')throw Error('Exact hosted signed Setup required.');
const hash=async file=>{const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))h.update(chunk);return h.digest('hex')};
const tampered=file+'.tampered.exe',unsigned=file+'.unsigned.exe';
let madeTampered=false,madeUnsigned=false;
function changeCodeByte(file){
 const fd=fs.openSync(file,'r+');
 try{
  const header=Buffer.alloc(65536),n=fs.readSync(fd,header,0,header.length,0),size=fs.fstatSync(fd).size;
  assert.ok(n>=64&&header.readUInt16LE(0)===0x5a4d);
  const pe=header.readUInt32LE(60);assert.ok(pe>=64&&pe+24<=n&&header.readUInt32LE(pe)===0x4550);
  const count=header.readUInt16LE(pe+6),start=pe+24+header.readUInt16LE(pe+20);
  assert.ok(count>0&&count<=96&&start+40*count<=n);
  for(let i=0;i<count;i++){
   const section=start+40*i,length=header.readUInt32LE(section+16),offset=header.readUInt32LE(section+20),flags=header.readUInt32LE(section+36);
   if((flags&0x20000000)&&length>32&&offset>start&&offset+length<size){
    const byte=Buffer.alloc(1);assert.equal(fs.readSync(fd,byte,0,1,offset+16),1);byte[0]^=1;assert.equal(fs.writeSync(fd,byte,0,1,offset+16),1);return;
   }
  }
  throw Error('Exact executable code section unavailable.');
 }finally{fs.closeSync(fd);}
}
(async()=>{
 const expected='5a8251a3617b9c855c429f769f3e636d287c5a71f8ba383902a2301a537ffe7a';
 assert.equal(await hash(file),expected);
 assert.equal(await native.verifyWindowsSigner(file),true);
 console.log('PASS default updater API accepts exact genuine pinned private-root signed Setup.');
 fs.copyFileSync(file,tampered,fs.constants.COPYFILE_EXCL);madeTampered=true;changeCodeByte(tampered);
 assert.notEqual(await hash(tampered),expected);
 await assert.rejects(native.verifyWindowsSigner(tampered),/签名无效（80096010）/);
 fs.writeFileSync(unsigned,'Unsigned synthetic diagnostic fixture.',{flag:'wx'});madeUnsigned=true;
 await assert.rejects(native.verifyWindowsSigner(unsigned),/签名无效/);
 const foreign=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 await assert.rejects(native.verifyWindowsSigner(foreign),/签名无效|固定证书/);
 await assert.rejects(native.verifyWindowsSigner(file,[]),/固定 Windows 签名证书/);
 await assert.rejects(native.verifyWindowsSigner(file,['0'.repeat(40)]),/固定 Windows 签名证书/);
 assert.equal(await hash(file),expected);
 console.log('PASS real default updater API denies tampered code, unsigned, foreign signer, empty/substituted pin; original exact file unchanged.');
})().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>{if(madeTampered)fs.rmSync(tampered,{force:true});if(madeUnsigned)fs.rmSync(unsigned,{force:true});});
