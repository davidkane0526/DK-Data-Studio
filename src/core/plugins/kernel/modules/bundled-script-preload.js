'use strict';
// Just a browser resource hint. Actual classic script insertion and execution
// keep their existing await, retries, verification and registration order.
const WINDOW=4;
function approvedAsset(doc,src){
 if(typeof src!=='string'||src.length>240)return null;
 const parts=src.replace(/^\.\//,'').split('/');
 if(parts[0]!=='plugins'||parts.length<3||
    !parts.every(p=>p!=='.'&&p!=='..'&&/^[\w.-]+$/.test(p))||!parts.at(-1).endsWith('.js'))return null;
 try{
  const origin=new URL(doc.URL);
  const base=new URL(doc.baseURI);
  if(new URL('.',origin).href!==new URL('.',base).href)return null;
  // Preserve classic no-CORS identity by requesting the same unmodified URL
  // from the same document. No external/native package overlay or retry hints.
  if(origin.protocol==='file:'){
   if(base.protocol!=='file:'||origin.hostname||base.hostname)return null;
  }else if(!(
   (origin.protocol==='tauri:'&&origin.hostname==='localhost')||
   (['http:','https:'].includes(origin.protocol)&&['tauri.localhost','127.0.0.1','localhost','[::1]'].includes(origin.hostname))
  )||origin.protocol!==base.protocol||origin.host!==base.host)return null;
  const folder=new URL('plugins/',base);
  const target=new URL(src,base);
  return target.href.startsWith(folder.href)&&!target.hash&&!target.search?target.href:null;
 }catch{return null;}
}
function warmBundledScriptWindow(doc,row,scripts){
 if(!row?.id||row.source!=='builtin'||!doc?.head||scripts.length<2)return null;
 const pending=new Map(),seen=new Set();
 return {
  advance(index){
   for(const [j,link] of pending)if(j<index){link.remove?.();pending.delete(j);}
   for(let j=index;j<Math.min(index+WINDOW,scripts.length);j++){
    const href=approvedAsset(doc,scripts[j]);
    if(!href||seen.has(href))continue;
    try{
     const link=doc.createElement('link');
     if(link.relList?.supports&&!link.relList.supports('preload'))return;
     link.rel='preload';link.as='script';link.href=href;
     doc.head.appendChild(link);
     seen.add(href);pending.set(j,link);
    }catch{/* Preloading is optional; normal script load owns all errors. */}
   }
  },
  dispose(){for(const link of pending.values())link.remove?.();pending.clear();},
 };
}
module.exports={warmBundledScriptWindow};
