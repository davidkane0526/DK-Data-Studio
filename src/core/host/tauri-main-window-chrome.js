(() => {
  'use strict';
  const win=window,invoke=win.__TAURI__?.core?.invoke,{hostname,protocol,pathname}=win.location;
  if(typeof invoke!=='function'||pathname!=='/src/index.html'||
      !((hostname==='localhost'&&protocol==='tauri:')||(hostname==='tauri.localhost'&&['http:','https:'].includes(protocol))))return;

  const command=action=>invoke('main_window_chrome',{action});
  const interactive='button,a,input,select,textarea,label,summary,[tabindex],[contenteditable],[role="button"],[role="tab"],[role="menu"],[role="menuitem"],[draggable="true"],.menu-anchor,.command-menu,.window-commandbar';
  let bound=false;
  function bindCaption(caption,render){
    if(bound||!caption||typeof render!=='function')return;
    bound=true;
    caption.dataset.dkdsTauriChrome='true';
    let candidate=null,poll=0,revision=0;
    const runToggle=async()=>{
      const seq=++revision;
      const state=await command('toggleMaximize');
      if(seq===revision&&state)render(state.maximized);
    };
    const dragSurface=event=>!event.target?.closest?.(interactive)&&
      caption.style.getPropertyValue('-webkit-app-region').trim()!=='no-drag';
    caption.addEventListener('pointerdown',event=>{
      candidate=null;
      if(!event.isTrusted||event.button!==0||event.pointerType!=='mouse'||!dragSurface(event))return;
      candidate={id:event.pointerId,x:event.screenX,y:event.screenY};
    });
    win.addEventListener('pointermove',event=>{
      if(!candidate||!event.isTrusted||candidate.id!==event.pointerId)return;
      if(!(event.buttons&1)){candidate=null;return;}
      if(Math.hypot(event.screenX-candidate.x,event.screenY-candidate.y)<4)return;
      candidate=null;
      void command('drag').catch(()=>{});
    },true);
    for(const type of ['pointerup','pointercancel','blur'])win.addEventListener(type,()=>{candidate=null;},true);
    caption.addEventListener('dblclick',event=>{
      if(event.isTrusted&&event.button===0&&dragSurface(event)){
        event.preventDefault();
        void runToggle().catch(()=>{});
      }
    });
    // Refresh the symbol after external window changes, not from viewport
    // geometry guesses. Coalesce resize bursts and ignore stale responses.
    const refresh=()=>{
      if(poll)win.clearTimeout(poll);
      poll=win.setTimeout(async()=>{
        poll=0;
        const seq=revision;
        const state=await command('state').catch(()=>null);
        if(seq===revision&&state)render(state.maximized);
      },120);
    };
    win.addEventListener('resize',refresh);
    return runToggle;
  }
  let mounted;
  function mount(doc){
    if(mounted)return mounted;
    const bar=doc?.querySelector?.('#windowCommandbar'),caption=bar?.closest('.topbar-primary');
    const minimize=doc?.querySelector?.('#windowMinimizeBtn'),maximize=doc?.querySelector?.('#windowMaximizeBtn'),close=doc?.querySelector?.('#windowCloseBtn');
    if(!caption||!minimize||!maximize||!close)return Promise.resolve(false);
    const render=active=>{
      maximize.textContent=active?'❐':'□';
      maximize.setAttribute('aria-label',active?'还原窗口':'最大化窗口');
      maximize.removeAttribute('title');
    };
    const toggle=bindCaption(caption,render);
    minimize.onclick=()=>void command('minimize').catch(()=>{});
    maximize.onclick=()=>void toggle?.().catch(()=>{});
    close.onclick=()=>void command('close').catch(()=>{});
    bar.classList.remove('hidden');
    mounted=command('enable').then(chrome=>{
      if(chrome?.decorated!==false){bar.classList.add('hidden');return false;}
      render(chrome.maximized);
      return true;
    }).catch(()=>{bar.classList.add('hidden');return false;});
    return mounted;
  }
  Object.defineProperty(win,'DKDSTauriMainWindowChrome',{value:Object.freeze({
    enable:()=>command('enable'),state:()=>command('state'),minimize:()=>command('minimize'),
    close:()=>command('close'),bindCaption,mount,workspaceReady:startupTimings=>invoke('main_window_chrome',{action:'workspaceReady',startupTimings})
  })});
  if(!win.electronAPI?.minimizeCurrentWindow&&win.document)void mount(win.document);
})();
