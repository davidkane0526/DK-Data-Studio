(() => {
 'use strict';
 const invoke=window.__TAURI__?.core?.invoke, mode=window.__dkdsNativeCssProofCase;
 const check=(v,m)=>{if(!v)throw Error(m);};
 const sentinel=()=>getComputedStyle(document.documentElement).getPropertyValue('--dkds-native-css-proof').trim();
 const report=(passed,message)=>invoke('top_fixture_report',{passed,message});
 void (async()=>{
  check(typeof invoke==='function'&&typeof window.DKDSUIHot?.refresh==='function','missing bundled IPC or CSS renderer');
  const started=performance.timeOrigin, documentAtStart=document;
  const installed=Array.from(document.styleSheets).find(sheet=>sheet.href&&new URL(sheet.href).pathname.endsWith('/core.css'));
  check(installed,'missing loaded bundled Core CSS');
  const rootDisplay=getComputedStyle(document.body).display;
  const status=await invoke('ui_hot_status'),css=await invoke('ui_hot_css');
  check(status.enabled===true&&typeof css==='string','native protected CSS service not enabled');
  // Clear any automatic initial application, then exercise original refresh.
  await window.DKDSUIHot.refresh();
  document.getElementById('dkds-verified-hot-ui')?.remove();
  check(sentinel()==='','sentinel was present in bundled baseline');
  const applied=await window.DKDSUIHot.refresh();
  if(mode==='valid'){
   check(status.applied===true&&status.buildId==='a9001','version-matched signed cache not selected');
   check(css.includes('--dkds-native-css-proof:9001')&&applied===true&&sentinel()==='9001','signed CSS not computed after original refresh');
  }else{
   check(status.status==='error'&&status.applied===false&&status.buildId==='a0','tampered cache not rejected');
   check(css===''&&applied===false&&sentinel()===''&&!document.getElementById('dkds-verified-hot-ui'),'tamper did not fall back to the bundled style');
  }
  check(performance.timeOrigin===started&&document===documentAtStart,'unexpected navigation or renderer restart');
  check(getComputedStyle(document.body).display===rootDisplay,'bundled baseline changed');
  await report(true,'PASS native UI CSS '+mode+': signed cache status/css and original refresh in one document');
 })().catch(e=>void report(false,'FAIL native UI CSS '+mode+': '+String(e?.message||e)));
})();
