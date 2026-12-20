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
  Object.defineProperty(win,'DKDSTauriMainWindowChrome',{value:Object.freeze({
    enable:()=>command('enable'),state:()=>command('state'),minimize:()=>command('minimize'),
    close:()=>command('close'),bindCaption
  })});
})();
