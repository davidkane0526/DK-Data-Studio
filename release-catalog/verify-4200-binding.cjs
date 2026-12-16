'use strict';
// Release-engineering tool only. It never changes this catalog, schedules a
// build or publishes a file. Use separately reviewed build digests.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {readPinnedPluginPackage}=require('../desktop/plugin-package-reader');
const {externalUpgrades}=require('../scripts/generate-plugin-index');
const origin='https://davidkane0526.github.io/DK-Test-Studio',channel=origin+'/plugin-2/';
const appId='com.dk.datastudio',minimumCore='3.72.42',id='com.dkts.keithley-4200',from='0.8.106',version='0.8.205',apiVersion='1.19.0';
const sourceFingerprint='77a6f2dc172315f0b8b1806f98580cccf2d0a6675878d2a7427c74dda72d66d2';
const oldPin={id,version:from,apiVersion,packageFormat:1,bytes:903469,
 sha256:'076927a026606e40984b591b86a8e0742b6d5ac31993a2c24d50ba6bc4e25b47'};
const file='DKTS-4200A-native-v'+version+'.dkplugin',zipFile='DKTS-4200A-native-v'+version+'-format2.dkplugin';
const maxPackage=10*1024*1024,maxIndex=16*1024;
const digest=b=>createHash('sha256').update(b).digest('hex');
const sha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);

async function read(url,limit,{fetcher=fetch,dup,requireCors=false}){
 const checked=new URL(url);checked.searchParams.set('verify',dup);
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),30000);
 try{
  const res=await fetcher(checked.href,{signal:abort.signal,cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'});
  if(!res.ok||res.redirected||!res.body?.getReader)throw Error('Cannot verify '+checked.pathname+' (HTTP '+res.status+')');
  if(requireCors&&res.headers.get('access-control-allow-origin')!=='*')throw Error('Package cannot be read by an isolated renderer: '+checked.pathname);
  const reader=res.body.getReader(),out=Buffer.alloc(limit);let length=0;
  try{
   for(;;){
    const {done,value}=await reader.read();if(done)break;
    if(length+value.byteLength>limit){abort.abort();throw Error('Release response exceeds the verification limit: '+checked.pathname);}
    out.set(value,length);length+=value.byteLength;
   }
  }finally{reader.releaseLock();}
  if(!length)throw Error('Empty release response: '+checked.pathname);
  return out.subarray(0,length);
 }finally{clearTimeout(timer);}
}
function descriptor(data,expected,format,name){
 if(!data||data.id!==id||data.version!==version||data.apiVersion!==apiVersion||data.file!==name||
    (format===2?data.packageFormat!==2:data.packageFormat!==undefined&&data.packageFormat!==1)||
    !Number.isSafeInteger(data.bytes)||data.bytes<1||data.bytes>maxPackage||data.sha256!==expected)
  throw Error('Unexpected published package descriptor: '+name);
 return {id,version,apiVersion,packageFormat:format,bytes:data.bytes,sha256:expected};
}
async function verify({commit,jsonSha256,zipSha256,catalog,fetcher}){
 if(!/^[a-f0-9]{40}$/.test(String(commit||''))||!sha(jsonSha256)||!sha(zipSha256)||jsonSha256===zipSha256)
  throw Error('Expected a reviewed DKTS commit and independent SHA-256 values for both approved release packages.');
 if(require('../package.json').version!==minimumCore)throw Error('Use the prepared V'+minimumCore+' full host.');
 externalUpgrades(catalog,appId);
 const row=catalog.upgrades.find(candidate=>candidate.id===id&&candidate.from===from&&candidate.appId===appId);
 if(!row||row.minimumCore!==minimumCore||row.apiVersion!==apiVersion||row.installedSha256!==sourceFingerprint||
    (row.availability==='available'&&(row.version!==version||row.sha256!==jsonSha256)))
  throw Error('Unexpected source migration row; refusing to overwrite another release binding.');

 const nonce=require('node:crypto').randomUUID();
 const get=(asset,limit,dup,requireCors)=>read(asset,limit,{fetcher,dup:nonce+dup,requireCors});
 const latest=channel+'latest.json',before=await get(latest,maxIndex,'-1'),pub=JSON.parse(before);
 if(pub?.schema!=='dkts-plugin-channel-v1'||pub.commit!==commit||
    typeof pub.publishedAt!=='string'||!/Z$/.test(pub.publishedAt)||!Number.isFinite(Date.parse(pub.publishedAt)))
  throw Error('The reviewed DKTS commit has not reached the public update index.');
 const pin=descriptor(pub,jsonSha256,1,file),archive=descriptor(pub.format2,zipSha256,2,zipFile);
 const json=await get(channel+file,pin.bytes,'-json',true),zip=await get(channel+zipFile,archive.bytes,'-zip',true);
 const old=await get(origin+'/plugin/DKTS-4200A-native-v'+from+'.dkplugin',oldPin.bytes,'-old');
 const original=readPinnedPluginPackage(old,oldPin);
 const normalized={...original.manifest,window:{...original.manifest.window,scripts:original.manifest.window.scripts??[]}};
 assert.equal(digest(JSON.stringify({schema:original.schema,manifest:normalized,files:original.files})),sourceFingerprint);
 // The current host reader independently verifies size/digest/identity before
 // comparing the original JSON and STORE text files. Nothing is executed.
 const pkg=readPinnedPluginPackage(json,pin);
 assert.deepEqual(pkg,readPinnedPluginPackage(zip,archive),'Published JSON/ZIP differ.');
 if(!(await get(latest,maxIndex,'-2')).equals(before))throw Error('The channel changed during readback; check again.');

 const next={schema:catalog.schema,upgrades:catalog.upgrades.map(item=>item!==row?item:{
  ...row,version,url:channel+file,bytes:pin.bytes,sha256:pin.sha256,availability:'available',
  notice:'此版本保留支持的旧原生采样时序和超限保护。请先另存现有工程并导出旧插件。升级后先离线核对设置与方案，再连接仪器；无法验证的旧方案不会直接执行。'
 })};
 externalUpgrades(next,appId);
 return {catalog:next,evidence:{commit,publishedAt:pub.publishedAt,json:pin,zip:archive,sourceFiles:Object.keys(pkg.files).length,original:oldPin}};
}
if(require.main===module){
 const argv=process.argv.slice(2);
 if(argv.length!==3||argv.some(a=>a.startsWith('-'))){
  console.error('Usage: node release-catalog/verify-4200-binding.cjs <reviewed-commit> <approved-JSON-SHA256> <approved-ZIP-SHA256>');
  process.exitCode=2;
 }else verify({commit:argv[0],jsonSha256:argv[1],zipSha256:argv[2],catalog:require('./plugin-upgrades.json')})
  .then(result=>{console.error(JSON.stringify(result.evidence));process.stdout.write(JSON.stringify(result.catalog,null,2)+'\n');})
  .catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports=Object.freeze({verify,read,descriptor});
