'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {refresh}=require('../tools/windows/refresh-signed-lan-feed.cjs');
const version='3.72.102',url='DK Data Studio-Setup-'+version+'.exe',old=Buffer.alloc(64,7).toString('base64');
const yaml={load:JSON.parse,dump:m=>JSON.stringify(m)};
const fixture=()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-feed-test-'));
 const exe=path.join(root,url),map=exe+'.blockmap',meta=path.join(root,'latest.yml');
 fs.writeFileSync(exe,Buffer.alloc(17000,42));fs.writeFileSync(map,'old-map');
 const prior={version,files:[{url,sha512:old,size:15000}],path:url,sha512:old,releaseDate:'2026-12-25T00:00:00.000Z'};
 fs.writeFileSync(meta,JSON.stringify(prior));return{root,exe,map,meta,prior};
};
async function buildBlockMap(file,format,out){
 assert.equal(format,'gzip');const bytes=fs.readFileSync(file);
 const map={version:'2',files:[{name:'file',offset:0,checksums:[Buffer.alloc(18,1).toString('base64')],sizes:[bytes.length]}]};
 fs.writeFileSync(out,zlib.gzipSync(JSON.stringify(map)));return{size:bytes.length,sha512:crypto.createHash('sha512').update(bytes).digest('base64')};
}
test('final signed-byte metadata and map both refreshed, original executable exact and release date preserved',async()=>{
 const f=fixture();try{
  const bytes=fs.readFileSync(f.exe);let verifies=0;
  const result=await refresh(f.root,{version,yaml,buildBlockMap,verifySigner:async()=>{verifies++;return true}});
  assert.equal(verifies,2);assert.equal(result.size,bytes.length);assert.deepEqual(fs.readFileSync(f.exe),bytes);
  const meta=JSON.parse(fs.readFileSync(f.meta));assert.equal(meta.sha512,result.sha512);assert.equal(meta.files[0].sha512,result.sha512);assert.equal(meta.files[0].size,bytes.length);assert.equal(meta.releaseDate,f.prior.releaseDate);
  assert.equal(JSON.parse(zlib.gunzipSync(fs.readFileSync(f.map))).files[0].sizes[0],bytes.length);
 }finally{fs.rmSync(f.root,{recursive:true,force:true});}
});
test('wrong route, stale schema, wrong signer and incorrect blockmap builder never publish metadata',async()=>{
 for(const kind of ['route','multi','signer','hash','map']){
  const f=fixture();try{
   if(kind==='route'){f.prior.path='../foreign.exe';f.prior.files[0].url=f.prior.path;}
   if(kind==='multi')f.prior.files.push({...f.prior.files[0]});
   fs.writeFileSync(f.meta,JSON.stringify(f.prior));const oldMeta=fs.readFileSync(f.meta),oldMap=fs.readFileSync(f.map);
   await assert.rejects(refresh(f.root,{version,yaml,verifySigner:async()=>kind!=='signer',buildBlockMap:async(file,format,out)=>{
    const r=await buildBlockMap(file,format,out);if(kind==='hash')r.sha512=old;
    if(kind==='map')fs.writeFileSync(out,zlib.gzipSync(JSON.stringify({version:'2',files:[{name:'file',offset:0,sizes:[1],checksums:[Buffer.alloc(18).toString('base64')]}]})));
    return r;
   }}));
   assert.deepEqual(fs.readFileSync(f.meta),oldMeta);assert.deepEqual(fs.readFileSync(f.map),oldMap);
  }finally{fs.rmSync(f.root,{recursive:true,force:true});}
 }
});
