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

// Classic script execution shares this module with matching preload URLs. Only
// this loader can mark a DOM script as bundled; native/inline paths stay separate.
  function pluginScriptUrl(doc,src,{retry=0}={}) {
    const raw=String(src||'');
    try{
      const url=new URL(raw,doc.baseURI);
      if(retry>0)url.searchParams.set('dkds_retry',`${retry}-${Date.now()}`);
      return url.href;
    }catch{return raw;}
  }
  const bundledScripts=new WeakSet();
  function loadScriptOnce(doc,src,{retry=0}={}) {
    return new Promise((resolve, reject) => {
      const script = doc.createElement('script');
      script.src = pluginScriptUrl(doc,src,{retry});
      script.async = false;
      script.dataset.dkdsPluginEntry = src;
      bundledScripts.add(script);
      script.onload = () => resolve(src);
      script.onerror = () => {script.remove?.();reject(new Error(`Failed to load plugin entry: ${src}`));};
      doc.head.appendChild(script);
    });
  }
  async function loadScript(doc,src,loadInlinePluginScript) {
    let firstError=null;
    for(const [retry,delay] of [[0,0],[1,60],[2,180]]){
      if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
      try{return await loadScriptOnce(doc,src,{retry});}
      catch(err){if(!firstError)firstError=err;}
    }
    const builtinPath=String(src||'').replace(/\\/g,'/').replace(/^\.\//,'');
    if(/^plugins\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.js$/.test(builtinPath)&&window.electronAPI?.pluginReadBuiltinScript){
      try{
        const payload=await window.electronAPI.pluginReadBuiltinScript(builtinPath);
        if(typeof payload?.text==='string')return await loadInlinePluginScript(payload.text,`builtin/${builtinPath}`);
      }catch(err){console.error('[DKDS built-in plugin source fallback]',builtinPath,err);}
    }
    throw firstError||new Error(`Failed to load plugin entry: ${src}`);
  }

async function loadBundledScripts(doc,row,ordered,loadInlinePluginScript){
 const warm=warmBundledScriptWindow(doc,row,ordered);
 try{
  for(const [i,script] of ordered.entries()){
   warm?.advance(i);
   await loadScript(doc,script,loadInlinePluginScript);
  }
 }finally{warm?.dispose();}
}
const isBundledPluginScript=script=>bundledScripts.has(script);
module.exports={warmBundledScriptWindow,loadBundledScripts,isBundledPluginScript};
