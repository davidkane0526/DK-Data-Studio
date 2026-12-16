'use strict';
// Release-engineering tool only. It never changes this catalog, schedules a
// build or publishes a file. Use separately reviewed build digests.
const {readPinnedPluginPackage}=require('../desktop/plugin-package-reader');
const {externalUpgrades}=require('../scripts/generate-plugin-index');
const origin='https://davidkane0526.github.io/DK-Test-Studio',channel=origin+'/plugin-2/';
const appId='com.dk.datastudio',minimumCore='3.72.43',id='com.dkts.keithley-4200',from='0.8.106',version='0.8.206',apiVersion='1.19.0';
const file='DKTS-4200A-native-v'+version+'.dkplugin';
const maxPackage=10*1024*1024,maxIndex=16*1024;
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
function descriptor(data,expected){
 if(!data||data.id!==id||data.version!==version||data.apiVersion!==apiVersion||data.file!==file||
    data.url!==channel+file||data.packageFormat!==2||data.format2!==undefined||
    !Number.isSafeInteger(data.bytes)||data.bytes<1||data.bytes>maxPackage||data.sha256!==expected)
  throw Error('Unexpected published ZIP descriptor: '+file);
 return {id,version,apiVersion,packageFormat:2,bytes:data.bytes,sha256:expected};
}
async function verify({commit,zipSha256,catalog,fetcher}){
 if(!/^[a-f0-9]{40}$/.test(String(commit||''))||!sha(zipSha256))
  throw Error('Expected a reviewed DKTS commit and ZIP SHA-256.');
 const hostAtLeast=(a,b)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i];return true;};
 if(!hostAtLeast(String(require('../package.json').version||'0.0.0'),minimumCore))throw Error('Use the prepared V'+minimumCore+' full host.');
 externalUpgrades(catalog,appId);
 const row=catalog.upgrades.find(candidate=>candidate.id===id&&candidate.from===from&&candidate.appId===appId);
 if(!row||row.minimumCore!==minimumCore||row.apiVersion!==apiVersion||
    (row.availability==='available'&&(row.version!==version||row.sha256!==zipSha256)))
  throw Error('Unexpected source migration row; refusing to overwrite another release binding.');
 const nonce=require('node:crypto').randomUUID();
 const get=(asset,limit,dup,requireCors)=>read(asset,limit,{fetcher,dup:nonce+dup,requireCors});
 const latest=channel+'latest.json',before=await get(latest,maxIndex,'-1'),pub=JSON.parse(before);
 if(pub?.schema!=='dkts-plugin-channel-v1'||pub.commit!==commit||
    typeof pub.publishedAt!=='string'||!/Z$/.test(pub.publishedAt)||!Number.isFinite(Date.parse(pub.publishedAt)))
  throw Error('The reviewed DKTS commit has not reached the public update index.');
 const pin=descriptor(pub,zipSha256);
 const zip=await get(channel+file,pin.bytes,'-zip',true);
 const pkg=readPinnedPluginPackage(zip,pin);
 if(!before.equals(await get(latest,maxIndex,'-2')))throw Error('Update channel changed during verification.');
 const next={...catalog,upgrades:catalog.upgrades.map(r=>r!==row?r:{...r,...pin,url:channel+file,availability:'available'})};
 externalUpgrades(next,appId);
 return {catalog:next,evidence:{commit,publishedAt:pub.publishedAt,zip:pin,sourceFiles:Object.keys(pkg.files).length}};
}
if(require.main===module){
 const argv=process.argv.slice(2);
 if(argv.length!==2||argv.some(a=>a.startsWith('-'))){
  console.error('Usage: node release-catalog/verify-4200-binding.cjs <reviewed-commit> <approved-ZIP-SHA256>');
  process.exitCode=2;
 }else verify({commit:argv[0],zipSha256:argv[1],catalog:require('./plugin-upgrades.json')})
  .then(result=>{console.error(JSON.stringify(result.evidence));process.stdout.write(JSON.stringify(result.catalog,null,2)+'\n');})
  .catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports=Object.freeze({verify,read,descriptor});
