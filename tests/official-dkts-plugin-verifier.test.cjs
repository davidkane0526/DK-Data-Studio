'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {create,URL}=require('../desktop/main-modules/official-dkts-plugin-verifier');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),b64=x=>Buffer.from(x).toString('base64');
const id='com.dkts.keithley-4200',activity='dkts-keithley-4200';
function fixture(){
 const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519'),kid=crypto.randomBytes(8),key=Buffer.concat([Buffer.from('Ed'),kid,publicKey.export({type:'spki',format:'der'}).subarray(-32)]);
 const encodedPublicKey=b64('untrusted comment: disposable test key\n'+b64(key)+'\n'),archive=Buffer.from('validated reader fixture bytes');
 const row={schema:'dkts-plugin-channel-v1',id,version:'0.8.265',apiVersion:'1.19.0',packageFormat:2,bytes:archive.length,sha256:sha(archive),file:'DKTS-4200A-native-v0.8.265.dkplugin',url:URL+'DKTS-4200A-native-v0.8.265.dkplugin',commit:'1'.repeat(40),publishedAt:'2026-12-23T00:00:00.000Z',minimumCoreVersion:'3.72.93'};
 const manifest={id,version:row.version,apiVersion:row.apiVersion,pluginType:'workbench',workspace:{activity},window:{activity}};
 const config={encodedPublicKey,expectedKeySha256:sha(encodedPublicKey),coreVersion:'3.72.93',baselineVersion:'0.8.264',readPackage:()=>({manifest}),compatibleTop:()=>true};
 function sign(raw,alg='ED',comment='fixture release'){
  const digest=alg==='ED'?crypto.createHash('blake2b512').update(raw).digest():raw;
  const sig=crypto.sign(null,digest,privateKey),global=crypto.sign(null,Buffer.concat([sig,Buffer.from(comment)]),privateKey);
  return b64('untrusted comment: test only\n'+b64(Buffer.concat([Buffer.from(alg),kid,sig]))+'\ntrusted comment: '+comment+'\n'+b64(global)+'\n');
 }
 const raw=Buffer.from(JSON.stringify(row,null,2)+'\n'),witness={index:b64(raw),signature:sign(raw)};
 return {config,archive,row,raw,witness,manifest,sign,v:create(config)};
}
test('native signed index validates exact digest, host floor, manifest and compatible TOP',()=>{
 const f=fixture();assert.equal(f.v.index(f.raw,f.witness.signature).version,'0.8.265');assert.deepEqual(f.v.verifyArchive(f.archive,f.witness),{id,version:'0.8.265',digest:sha(f.archive)});
 assert.throws(()=>f.v.verifyArchive(Buffer.from('wrong'),f.witness));const equalFloor=create({...f.config,baselineVersion:'0.8.265'});assert.equal(equalFloor.index(f.raw,f.witness.signature).version,'0.8.265');assert.throws(()=>equalFloor.verifyArchive(f.archive,f.witness));
 assert.throws(()=>create({...f.config,coreVersion:'3.72.92'}).verifyArchive(f.archive,f.witness));
 assert.throws(()=>create({...f.config,compatibleTop:()=>false}).verifyArchive(f.archive,f.witness));
 assert.throws(()=>create({...f.config,readPackage:()=>({manifest:{...f.manifest,systemCritical:true}})}).verifyArchive(f.archive,f.witness));
});
test('wrong key, key fingerprint, modified signature/comment, and legacy format fail closed',()=>{
 const f=fixture(),g=fixture();assert.throws(()=>create({...f.config,expectedKeySha256:'0'.repeat(64)}));assert.throws(()=>g.v.index(f.raw,f.witness.signature));
 const tampered=Buffer.from(f.witness.signature,'base64').toString().replace('fixture release','wrong');assert.throws(()=>f.v.index(f.raw,b64(tampered)));
 assert.throws(()=>f.v.index(f.raw,f.sign(f.raw,'Ed')));assert.throws(()=>f.v.index(Buffer.from('bad'),f.witness.signature));assert.throws(()=>f.v.index(f.raw,f.witness.signature+'='));
});
test('signed duplicate or unsupported index properties, URL, numeric and identity mismatch still reject',()=>{
 const f=fixture();
 for(const value of ['{"id":"'+id+'",'+f.raw.toString().slice(1),JSON.stringify({...f.row,id:'malicious'}),JSON.stringify({...f.row,unexpected:true}),JSON.stringify({...f.row,url:'https://example.org/plugin'}),JSON.stringify({...f.row,version:'0.8.025'}),f.raw.toString().replace('"packageFormat": 2','"packageFormat": 2.0')]){
  const raw=Buffer.from(value);assert.throws(()=>f.v.index(raw,f.sign(raw)));
 }
});
// Published upstream Minisign interoperability fixture (minisign-verify
// verify_prehashed, https://docs.rs/minisign-verify/latest/src/minisign_verify/lib.rs.html).
test('actual independent Rust Minisign reference prehashed test vector passes',()=>{
 const {verifyMinisign}=require('../desktop/main-modules/official-dkts-plugin-verifier');
 const pub=b64('untrusted comment: upstream public key\nRWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3\n');
 const sig=b64('untrusted comment: reference signature\nRUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=\ntrusted comment: timestamp:1556193335\tfile:test\ny/rUw2y8/hOUYjZU71eHp/Wo1KZ40fGy2VJEDl34XMJM+TX48Ss/17u3IvIfbVR1FkZZSNCisQbuQY+bHwhEBg==\n');
 assert.equal(verifyMinisign(Buffer.from('test'),sig,pub),true);assert.throws(()=>verifyMinisign(Buffer.from('test2'),sig,pub));
});

test('signed v2 compatible index requires the actual new Core; old versions and unsigned data reject',()=>{
 const f=fixture();const row={...f.row,version:'0.8.287',file:'DKTS-4200A-native-v0.8.287.dkplugin',url:URL+'DKTS-4200A-native-v0.8.287.dkplugin',minimumCoreVersion:'3.72.126'};
 const bytes=Buffer.from(JSON.stringify(row,null,2)+'\n'),signature=f.sign(bytes);
 for(const coreVersion of ['3.72.87','3.72.125']){
  const v=create({...f.config,coreVersion});assert.throws(()=>v.index(bytes,signature),{code:'OFFICIAL_DKTS_CORE_UPDATE_REQUIRED'});
  // Do not trust the compatibility field or surface a spoofed update request
  // before verifying the publisher's signature.
  assert.throws(()=>v.index(bytes,f.witness.signature),e=>e.code!=='OFFICIAL_DKTS_CORE_UPDATE_REQUIRED');
 }
 const next=create({...f.config,coreVersion:'3.72.126'});assert.equal(next.index(bytes,signature).version,'0.8.287');
 assert.equal(next.index(f.raw,f.witness.signature).version,'0.8.265');
});
