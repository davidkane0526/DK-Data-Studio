'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),{createHash}=require('node:crypto');
const {verify,read,descriptor}=require('../release-catalog/verify-4200-binding.cjs');
const {minimal}=require('../tools/sdk/format2-lab/examples');
const {writeFormat2}=require('../tools/sdk/plugin-package-codec');
const shipped=require('../release-catalog/plugin-upgrades.json');
const expected=shipped.upgrades.find(row=>row.id==='com.dkts.keithley-4200'&&row.from==='0.8.106');
assert.ok(expected,'expected reviewed migration row');
if(expected.availability==='available')assert.equal(expected.version,'0.8.205');
const catalog={...shipped,upgrades:shipped.upgrades.map(row=>row!==expected?row:{
 ...row,version:'0.8.201',url:'https://davidkane0526.github.io/DK-Test-Studio/plugin-2/DKTS-4200A-native-v0.8.201.dkplugin',
 availability:'hold',bytes:1502764,sha256:'eb3c27ccc24c5e8b4d2c70d33049d0de4266001432be8b304f5598dd9d82b84e'
})};
const id='com.dkts.keithley-4200',version='0.8.205',apiVersion='1.19.0',commit='c'.repeat(40);
const pathPrefix='/DK-Test-Studio/plugin-2/',file='DKTS-4200A-native-v0.8.205.dkplugin',zipFile='DKTS-4200A-native-v0.8.205-format2.dkplugin';
const digest=b=>createHash('sha256').update(b).digest('hex');
const pkg={...minimal,manifest:{...minimal.manifest,id,version}};
const bytes=Buffer.from(JSON.stringify(pkg)),zip=writeFormat2(bytes,{id,version,apiVersion,bytes:bytes.length,sha256:digest(bytes),packageFormat:1});
const latest={schema:'dkts-plugin-channel-v1',id,version,apiVersion,file,bytes:bytes.length,sha256:digest(bytes),commit,
 publishedAt:'2026-12-16T10:00:00.000Z',format2:{id,version,apiVersion,file:zipFile,packageFormat:2,bytes:zip.length,sha256:digest(zip)}};
const exact={commit,jsonSha256:latest.sha256,zipSha256:latest.format2.sha256,catalog};
function fixture({index={},body={},cors='*',old=null,changed=false}={}){
 const seen=[];
 async function fetcher(href,options){
  const location=new URL(href),pathname=location.pathname;
  assert.equal(location.origin,'https://davidkane0526.github.io');
  assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
  assert.equal(options.cache,'no-store');assert.ok(location.searchParams.get('verify'));
  seen.push(pathname);
  if(pathname===pathPrefix+'latest.json'){
   const data={...latest,...index,...changed&&seen.length!==1?{publishedAt:'2026-12-16T10:01:00.000Z'}:{}};
   return new Response(JSON.stringify(data));
  }
  if(pathname.startsWith('/DK-Test-Studio/plugin/DKTS-4200A-native-v0.8.106')){
   if(!old)return new Response('not found',{status:404});
   return new Response(old);
  }
  const raw=body[pathname]??(pathname===pathPrefix+file?bytes:pathname===pathPrefix+zipFile?zip:null);
  if(!raw)return new Response('not found',{status:404});
  return new Response(raw,{headers:{'access-control-allow-origin':cors}});
 }
 return {seen,fetcher};
}
test('No binding for an unverified reviewer SHA, .204, mixed .205 metadata or changed remote commit',async()=>{
 await assert.rejects(verify({...exact,jsonSha256:'broken',fetcher:()=>assert.fail('unexpected network')}),/reviewed DKTS commit/);
 for(const index of [
  {version:'0.8.204'},{commit:'a'.repeat(40)},{publishedAt:'yesterday'},{apiVersion:'x'},
  {id:'fake'},{sha256:'0'.repeat(64)},{file:'https://wrong.test/payload.dkplugin'},
  {bytes:10485761},{format2:{...latest.format2,sha256:'0'.repeat(64)}},
  {format2:{...latest.format2,file}},{format2:{...latest.format2,packageFormat:1}}
 ]){
  const f=fixture({index});
  await assert.rejects(verify({...exact,fetcher:f.fetcher}),/descriptor|public update index/);
  assert.deepEqual(f.seen,[pathPrefix+'latest.json']);
 }
 assert.equal(descriptor(latest,latest.sha256,1,file).bytes,bytes.length);
});
test('Raw legacy snapshot, package integrity and CORS are mandatory before emitting an available row',async()=>{
 const snapshot=JSON.stringify(catalog);
 for(const fixtureOptions of [
  {},{old:Buffer.alloc(100)},{cors:'https://other.test'},{body:{[pathPrefix+file]:Buffer.alloc(bytes.length+1)}}]){
  const f=fixture(fixtureOptions);
  await assert.rejects(verify({...exact,fetcher:f.fetcher}),/verify|size|digest|limit|isolated renderer|pinned bytes/i);
  assert.equal(JSON.stringify(catalog),snapshot);
 }
 assert.equal(catalog.upgrades.find(row=>row.id===id&&row.from==='0.8.106').availability,'hold');
});
test('release fetch fails closed for redirection, unbounded and empty bodies',async()=>{
 for(const [fetcher,message] of [
  [()=>({ok:true,redirected:true}),/Cannot verify/],
  [()=>new Response('x'.repeat(110)),/limit/],
  [()=>new Response(''),/Empty/]
 ])await assert.rejects(read('https://example.invalid/pair',100,{fetcher,dup:'fixture'}),message);
});
// The production legacy SHA belongs to the actual archived package. Supply
// that read-only file for the positive locally; we do not vendor it or fetch
// it when CI runs unit tests. Only the target candidate is synthetic here.
if(process.env.DKDS_4200_LEGACY_FIXTURE)test('archived real source + reviewed synthetic target binds without writing to the source catalog',async()=>{
 const old=fs.readFileSync(process.env.DKDS_4200_LEGACY_FIXTURE);
 const f=fixture({old}),prior=JSON.stringify(catalog);
 const result=await verify({...exact,fetcher:f.fetcher});
 assert.equal(result.catalog.upgrades[0].version,version);
 assert.equal(result.catalog.upgrades[0].availability,'available');
 assert.equal(result.catalog.upgrades[0].url,'https://davidkane0526.github.io'+pathPrefix+file);
 assert.equal(result.catalog.upgrades[0].sha256,digest(bytes));
 assert.equal(result.evidence.zip.sha256,digest(zip));
 assert.deepEqual(f.seen,[pathPrefix+'latest.json',pathPrefix+file,pathPrefix+zipFile,
  '/DK-Test-Studio/plugin/DKTS-4200A-native-v0.8.106.dkplugin',pathPrefix+'latest.json']);
 assert.equal(JSON.stringify(catalog),prior);
 const changed=fixture({old,changed:true});
 await assert.rejects(verify({...exact,fetcher:changed.fetcher}),/channel changed/);
});
