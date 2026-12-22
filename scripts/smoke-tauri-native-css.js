(() => {
 'use strict';
 const invoke=window.__TAURI__?.core?.invoke, mode=window.__dkdsNativeCssProofCase;
 const check=(v,m)=>{if(!v)throw Error(m);};
 const sentinel=()=>getComputedStyle(document.documentElement).getPropertyValue('--dkds-native-css-proof').trim();
 const report=(passed,message)=>invoke('top_fixture_report',{passed,message});
 const nativeMain=()=>{
  const {protocol,hostname,pathname,port,search,hash}=window.location;
  return window.top===window&&pathname==='/src/index.html'&&!port&&!search&&!hash&&
   ((protocol==='tauri:'&&hostname==='localhost')||(protocol==='http:'&&hostname==='tauri.localhost'));
 };
 const one=id=>{
  const nodes=document.querySelectorAll('#'+id);
  check(nodes.length===1,'missing or duplicate fixed update control '+id);
  return nodes[0];
 };
 const visible=node=>{
  const r=node.getBoundingClientRect(),css=getComputedStyle(node);
  return r.width>0&&r.height>0&&css.display!=='none'&&css.visibility==='visible';
 };
 async function witnessSignedUpdater(expectedVersion){
  check(nativeMain(),'not exact bundled main WebView2 document');
  const host=window.DKDSTauriPreviewUpdateHost;
  check(['status','check','download','install'].every(key=>typeof host?.[key]==='function'),'actual updater bridge missing');
  const waiting=window.__dkdsSignedUpdaterEnableWitness;
  check(typeof waiting?.then==='function','original updater enablement witness missing');
  check(await waiting===true,'original updater enablement rejected configured signed host');
  const status=await host.status(); // check:false only
  check(nativeMain(),'document origin changed during updater witness');
  check(status.enabled===true&&status.status==='idle'&&status.version===expectedVersion&&
   /^\d+\.\d+\.\d+$/.test(expectedVersion),'configured native updater is not idle at actual app version');
  const badge=one('appVersionBtn'),menu=one('updateBtn'),dock=one('updatePanel'),checkBtn=one('onlineUpdateCheckBtn'),install=one('onlineUpdateInstallBtn');
  check(badge instanceof HTMLButtonElement&&visible(badge)&&!badge.disabled&&badge.getAttribute('aria-controls')==='updatePanel'&&
   badge.querySelector('.version')?.textContent==='v'+expectedVersion,'visible original version badge not enabled at actual version');
  check(menu instanceof HTMLButtonElement&&!menu.disabled&&!menu.classList.contains('hidden'),'original Manage update entry not enabled');
  check(dock.classList.contains('hidden')&&[dock,checkBtn,install].every(node=>!visible(node))&&
   install.classList.contains('hidden'),'unopened updater dock exposed controls');
  return expectedVersion;
 }

 void (async()=>{
  check(typeof invoke==='function'&&typeof window.DKDSUIHot?.refresh==='function','missing bundled IPC or CSS renderer');
  const started=performance.timeOrigin, documentAtStart=document;
  const installed=Array.from(document.styleSheets).find(sheet=>sheet.href&&new URL(sheet.href).pathname.endsWith('/core.css'));
  check(installed,'missing loaded bundled Core CSS');
  const rootDisplay=getComputedStyle(document.body).display;
  const status=await invoke('ui_hot_status'),css=await invoke('ui_hot_css');
  check(status.enabled===true&&typeof css==='string','native protected CSS service not enabled');
  const appVersion=await witnessSignedUpdater(status.appVersion);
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
  await report(true,'PASS native UI CSS '+mode+': signed cache status/css and original refresh in one document; PASS signed updater DOM idle v'+appVersion+' (no check or install)');
 })().catch(e=>void report(false,'FAIL native UI CSS '+mode+': '+String(e?.message||e)));
})();
