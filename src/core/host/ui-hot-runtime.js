(() => {
  const styleId='dkds-verified-hot-ui';
  // A hot bundle replaces files that core.css / mobile.css import into named cascade layers.
  // Unlayered CSS outranks every layer, so injecting the bundle as-is lets theme component
  // appearance beat unit-look, plugin-page and unit-state rules. Put each file back into the
  // layer it normally lives in.
  const LAYER_BY_GROUP=Object.freeze({foundation:'dkds.foundation',structure:'dkds.structure',
    presentation:'dkds.presentation',theme:'dkds.theme',motion:'dkds.motion',platform:'dkds.platform',
    utility:'dkds.utility'});
  const MARKER=/\/\* (?:DKDS hot UI|verified UI resource): (src\/[A-Za-z0-9._\/-]+\.css) \*\/\n/g;
  const PLUGIN_FILE=/^src\/plugins\/[A-Za-z0-9._-]+\/([A-Za-z0-9._-]+\.css)$/;
  // A product may ship a plugin sheet (src/plugins/<folder>/<file>.css) in its hot bundle.
  // It gets what the plugin loader gives the installed copy: Look expansion and the
  // plugin layer (dkds.plugin, or dkds.plugin-page for *-page.css).
  function placement(name){
    const styles=/^src\/styles\/([a-z-]+)\//.exec(name);
    if(styles)return {layer:LAYER_BY_GROUP[styles[1]]||'dkds.theme',plugin:false};
    const plugin=PLUGIN_FILE.exec(name);
    if(plugin){
      const look=globalThis.DKDSLook;
      const layer=look?.layerOf?look.layerOf(plugin[1]):(plugin[1].endsWith('-page.css')?'dkds.plugin-page':'dkds.plugin');
      return {layer,plugin:true};
    }
    return {layer:'dkds.theme',plugin:false};
  }
  function body(text,plugin){
    if(!plugin)return text;
    const look=globalThis.DKDSLook;
    try{return look?.expand?look.expand(text):text;}catch{return text;}
  }
  function layered(css){
    const parts=[];let match,last=null;
    MARKER.lastIndex=0;
    while((match=MARKER.exec(css))){
      if(last)parts.push({...last,body:css.slice(last.start,match.index)});
      last={name:match[1],...placement(match[1]),start:MARKER.lastIndex};
    }
    if(!last)return '@layer dkds.theme{\n'+css+'\n}\n';
    parts.push({...last,body:css.slice(last.start)});
    return parts.map(part=>'/* DKDS hot UI: '+part.name+' */\n@layer '+part.layer+'{\n'+body(part.body,part.plugin)+'\n}\n').join('');
  }
  // Plugin sheets are added to <head> as plugins load. A hot plugin sheet shares their layer,
  // so it must stay after them to replace the installed copy.
  let observer=null;
  function keepLast(style){
    if(observer||typeof MutationObserver!=='function')return;
    observer=new MutationObserver(records=>{
      if(!style.isConnected)return;
      for(const record of records)for(const node of record.addedNodes){
        if(node!==style&&(node.nodeName==='STYLE'||node.nodeName==='LINK')&&style.compareDocumentPosition(node)&Node.DOCUMENT_POSITION_FOLLOWING){document.head.appendChild(style);return;}
      }
    });
    observer.observe(document.head,{childList:true});
  }
  function apply(css){
    const value=String(css||'');if(!value)return false;
    let style=document.getElementById(styleId);
    if(!style){style=document.createElement('style');style.id=styleId;}
    style.textContent=layered(value);
    document.head.appendChild(style);
    keepLast(style);
    return true;
  }
  function clearNativeStyle(){
    const style=document.getElementById(styleId);
    if(style)style.remove();
    observer?.disconnect();
    observer=null;
    return false;
  }
  async function refresh(){
    const native=window.DKDSTauriUiHotHost;
    if(native){
      // A native rejection/transport exception retains the last verified
      // style. An explicit disabled channel or empty verified cache reverts.
      const status=await native.status();
      if(status?.enabled===false)return clearNativeStyle();
      if(status?.enabled!==true)return false;
      const css=await native.css();
      if(typeof css!=='string')return false;
      return css.length>0?apply(css):clearNativeStyle();
    }
    const css=await window.electronAPI?.uiHotCss?.();return apply(css);
  }
  window.DKDSUIHot=Object.freeze({apply,refresh,layered});
  if(window.DKDSTauriUiHotHost||window.electronAPI?.uiHotCss)void refresh().catch(()=>{});
})();
