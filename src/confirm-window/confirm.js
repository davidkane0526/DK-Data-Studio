'use strict';
// Approval page in its own host-owned window. It loads no plugin code, and the
// main page cannot reach it, so only a person can press its buttons.
(()=>{
  const invoke=window.__TAURI__?.core?.invoke;
  const host=typeof invoke==='function'
    ?{view:()=>invoke('confirm_dialog',{request:{op:'view'}}),
      ready:height=>invoke('confirm_dialog',{request:{op:'ready',height}}),
      answer:accepted=>invoke('confirm_dialog',{request:{op:'answer',accepted}})}
    :window.DKDSConfirmHost;
  const $=id=>document.getElementById(id);
  const dark=window.matchMedia('(prefers-color-scheme: dark)');
  const paint=()=>{const theme=dark.matches?'dark':'light';document.documentElement.dataset.dkdsTheme=theme;};
  paint();dark.addEventListener('change',paint);
  // A key already held down or a double click from the main window must not approve.
  let armed=false,settled=false;
  const answer=accepted=>{
    if(settled||(accepted&&!armed))return;
    settled=true;
    Promise.resolve(host.answer(accepted)).catch(()=>{settled=false;});
  };
  async function start(){
    const row=await host.view();
    const dialog=$('confirmDialog'),accept=$('confirmAccept'),cancel=$('confirmCancel');
    const tone=['info','warning','error'].includes(row.tone)?row.tone:'info';
    dialog.classList.add('dkds-dialog-'+tone);
    $('confirmIcon').textContent=tone==='info'?'i':'!';
    document.title=row.title;$('confirmTitle').textContent=row.title;$('confirmMessage').textContent=row.message;
    const meta=$('confirmMeta');
    for(const [label,value] of row.meta||[]){
      const dt=document.createElement('dt'),dd=document.createElement('dd');
      dt.textContent=label;dd.textContent=value;meta.append(dt,dd);
    }
    meta.hidden=!meta.childElementCount;
    accept.textContent=row.accept;
    if(row.cancel)cancel.textContent=row.cancel;else cancel.remove();
    accept.addEventListener('click',event=>{if(event.isTrusted)answer(true);});
    cancel.addEventListener('click',()=>answer(false));
    $('confirmClose').addEventListener('click',()=>answer(false));
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();answer(false);}
      else if(event.key==='Enter'&&event.repeat)event.preventDefault();
    },true);
    await document.fonts?.ready;
    // The layout height: the entrance animation scales what getBoundingClientRect sees.
    await host.ready(Math.ceil(parseFloat(getComputedStyle(dialog).height)));
    accept.focus();
    setTimeout(()=>{armed=true;},350);
  }
  start().catch(()=>answer(false));
})();
