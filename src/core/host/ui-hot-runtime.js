(() => {
  const styleId='dkds-verified-hot-ui';
  // A hot bundle replaces files that core.css / mobile.css import into named cascade layers.
  // Unlayered CSS outranks every layer, so injecting the bundle as-is lets theme component
  // appearance beat unit-look, plugin-page and unit-state rules. Put each file back into the
  // layer it normally lives in.
  const LAYER_BY_GROUP=Object.freeze({foundation:'dkds.foundation',structure:'dkds.structure',
    presentation:'dkds.presentation',theme:'dkds.theme',motion:'dkds.motion',platform:'dkds.platform',
    utility:'dkds.utility'});
  const MARKER=/\/\* (?:DKDS hot UI|verified UI resource): (src\/styles\/([a-z-]+)\/[A-Za-z0-9._-]+\.css) \*\/\n/g;
  function layered(css){
    const parts=[];let match,last=null;
    MARKER.lastIndex=0;
    while((match=MARKER.exec(css))){
      if(last)parts.push({...last,body:css.slice(last.start,match.index)});
      last={name:match[1],layer:LAYER_BY_GROUP[match[2]]||'dkds.theme',start:MARKER.lastIndex};
    }
    if(!last)return '@layer dkds.theme{\n'+css+'\n}\n';
    parts.push({...last,body:css.slice(last.start)});
    return parts.map(part=>'/* DKDS hot UI: '+part.name+' */\n@layer '+part.layer+'{\n'+part.body+'\n}\n').join('');
  }
  function apply(css){
    const value=String(css||'');if(!value)return false;
    let style=document.getElementById(styleId);
    if(!style){style=document.createElement('style');style.id=styleId;document.head.appendChild(style);}
    style.textContent=layered(value);return true;
  }
  async function refresh(){const css=await window.electronAPI?.uiHotCss?.();return apply(css);}
  window.DKDSUIHot=Object.freeze({apply,refresh,layered});
  if(window.electronAPI?.uiHotCss)void refresh().catch(()=>{});
})();
