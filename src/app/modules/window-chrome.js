'use strict';
const {$}=require('./context');

function renderMaximizedState(maximized){
  const button=$('#windowMaximizeBtn');
  if(!button)return;
  const active=!!maximized;
  button.textContent=active?'❐':'□';
  button.setAttribute('aria-label',active?'还原窗口':'最大化窗口');
  // Native `title` is forbidden: Chromium would paint a second platform tooltip.
  button.removeAttribute('title');
}

async function initializeWindowChrome(){
  const api=window.electronAPI;
  const bar=$('#windowCommandbar');
  const native=window.DKDSTauriMainWindowChrome;
  if(native&&bar&&!api?.minimizeCurrentWindow){
    return native.mount({querySelector:$});
  }
  if(!bar||!api?.minimizeCurrentWindow||!api?.toggleMaximizeCurrentWindow||!api?.closeCurrentWindow)return false;
  bar.classList.remove('hidden');
  $('#windowMinimizeBtn').onclick=()=>void api.minimizeCurrentWindow();
  $('#windowMaximizeBtn').onclick=async()=>{
    const state=await api.toggleMaximizeCurrentWindow();
    renderMaximizedState(state?.maximized);
  };
  $('#windowCloseBtn').onclick=()=>void api.closeCurrentWindow();
  let smokeMode=!!api.shutdownSmokeMode;
  try{if(typeof api.getShutdownSmokeMode==='function')smokeMode=!!(await api.getShutdownSmokeMode());}catch{}
  if(smokeMode){document.documentElement.dataset.dkdsShutdownSmokeMode='active';setTimeout(()=>void api.closeCurrentWindow(),1500);}
  try{renderMaximizedState((await api.getCurrentWindowState?.())?.maximized);}catch{renderMaximizedState(false);}
  api.onCurrentWindowMaximizedChanged?.(renderMaximizedState);
  return true;
}

module.exports=Object.freeze({initializeWindowChrome,renderMaximizedState});
