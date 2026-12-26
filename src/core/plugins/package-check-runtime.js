(()=>{
 'use strict';
 // Package version and hash checks for plugins (ctx.packages).
 const versionParts=v=>String(v||'0').split(/[.+-]/).slice(0,3).map(x=>Number.parseInt(x,10)||0);
 const newerVersion=(a,b)=>{const x=versionParts(a),y=versionParts(b);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i];return false;};
 // Fallback for WebViews without crypto.subtle (insecure origin).
 function sha256Bytes(bytes){
  const K=[],H=[];let n=2;
  for(let found=0;found<64;n++){let prime=true;for(let d=2;d*d<=n;d++)if(n%d===0){prime=false;break;}
   if(prime){if(found<8)H[found]=(Math.pow(n,1/2)%1)*2**32|0;K[found++]=(Math.pow(n,1/3)%1)*2**32|0;}}
  const len=bytes.length,total=((len+9+63)>>6)<<6,m=new Uint8Array(total);m.set(bytes);m[len]=0x80;
  const view=new DataView(m.buffer);view.setUint32(total-8,Math.floor(len/2**29));view.setUint32(total-4,(len<<3)>>>0);
  const w=new Int32Array(64),r=(x,k)=>(x>>>k)|(x<<(32-k));
  for(let o=0;o<total;o+=64){
   for(let i=0;i<16;i++)w[i]=view.getInt32(o+i*4);
   for(let i=16;i<64;i++)w[i]=(r(w[i-2],17)^r(w[i-2],19)^(w[i-2]>>>10))+w[i-7]+(r(w[i-15],7)^r(w[i-15],18)^(w[i-15]>>>3))+w[i-16]|0;
   let [a,b,c,d,e,f,g,h]=H;
   for(let i=0;i<64;i++){
    const t1=h+(r(e,6)^r(e,11)^r(e,25))+((e&f)^(~e&g))+K[i]+w[i]|0,t2=(r(a,2)^r(a,13)^r(a,22))+((a&b)^(a&c)^(b&c))|0;
    h=g;g=f;f=e;e=d+t1|0;d=c;c=b;b=a;a=t1+t2|0;
   }
   [a,b,c,d,e,f,g,h].forEach((v,i)=>{H[i]=H[i]+v|0;});
  }
  const out=new Uint8Array(32),dv=new DataView(out.buffer);H.forEach((v,i)=>dv.setUint32(i*4,v>>>0));return out;
 }
 async function sha256Hex(bytes,crypto=globalThis.crypto){
  const digest=crypto?.subtle?new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)):sha256Bytes(bytes);
  return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
 }
 // Both installed hosts consume the same pinned ZIP bytes.
 // Validate bounds and copy the exact subview before crossing the preload bridge.
 function readerFor(pluginId){
  const host=typeof window==='undefined'?null:window.electronAPI;
  if(!(host?.isElectronApp||host?.isNativeClient)||host.isWebClient||typeof host.pluginReadPackage!=='function')return {};
  return {async readPackage(input,expected){
   if(!(input instanceof Uint8Array)||!input.length||input.length>10*1024*1024)
    throw Error('Expected 1 byte to 10 MiB of package data.');
   const {bytes,sha256,id,version,apiVersion,packageFormat}=expected||{};
   if(id!==pluginId||bytes!==input.length||typeof sha256!=='string'||!/^[a-f0-9]{64}$/i.test(sha256)||
      ![id,version,apiVersion].every(value=>typeof value==='string'&&value.length<=1024&&value.trim())||
      (packageFormat!==undefined&&packageFormat!==2))
    throw Error('Expected a pinned update for the calling plugin.');
   const pkg=await host.pluginReadPackage(new Uint8Array(input),{bytes,sha256,id,version,apiVersion,packageFormat});
   if(pkg?.schema!==1||pkg.manifest?.id!==pluginId||pkg.manifest.version!==version||pkg.manifest.apiVersion!==apiVersion)
    throw Error('Package identity mismatch.');
   return pkg;
  }};
 }
 // A plugin may install a new package of itself and of nothing else.
 function forPlugin(pluginId,externalScope=()=>null){
  return Object.freeze({newerVersion,sha256Hex,...readerFor(pluginId),get officialDktsUpdate(){
   if(pluginId!=='com.dkts.keithley-4200')return null;
   const host=window.DKDSTauriPluginStageHost,native=host?.officialDkts;
   if(native)return Object.freeze({check:native.check,install:native.install});
   const scope=externalScope(),pkg=scope?.package,external=host?.externalDktsFor?.(pkg);
   if(!external)return null;
   const current=()=>{const next=externalScope();if(next?.package!==pkg)throw Error('当前外部插件版本已变化。');return next;};
   return Object.freeze({check:()=>{current();return external.check();},install:(args)=>{
    if(current().active!==true)throw Error('只有当前启用的外部插件可以更新。');return external.install(args);
   }});
  },get install(){
   const run=window.DKDSPlugins?.external?.installPackage;
   if(typeof run!=='function')return null;
   return (pkg,options)=>{
    if(pkg?.manifest?.id!==pluginId)throw new Error('A plugin can only update itself: '+pluginId);
    return run(pkg,options);
   };
  }});
 }
 const api=Object.freeze({newerVersion,sha256Hex,forPlugin});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 if(typeof window!=='undefined')window.DKDSPackageCheck=api;
})();
