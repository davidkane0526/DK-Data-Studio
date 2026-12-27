'use strict';
// Project the authoritative enabled workbenches; do not activate plugins,
// reopen the importer, reparse files or change a user's selected routes.
function watchTargetCatalog(events,refresh){
  if(!events?.on)return null;
  let live=true,queued=false;
  const schedule=()=>{
    if(queued||!live)return;
    queued=true;queueMicrotask(()=>{queued=false;if(live)refresh();});
  };
  const off=['plugins:ready','plugin:manager-changed','plugin:state-changed'].map(name=>events.on(name,schedule));
  return ()=>{live=false;for(const unsub of off)unsub();};
}
function reconcileTargetChips(host,targets,selected,onChange){
  const byId=new Map([...host.children].map(label=>[label.firstElementChild.value,label]));
  const document=host.ownerDocument,focused=host.contains(document.activeElement)?document.activeElement:null;
  let cursor=host.firstElementChild;
  for(const row of targets){
    let label=byId.get(row.id);
    if(!label){
      label=document.createElement('label');label.className='import-target-chip';
      const input=document.createElement('input'),icon=document.createElement('span');
      input.type='checkbox';input.value=row.id;icon.className='import-target-icon';
      input.onchange=()=>onChange([...host.querySelectorAll('input:checked')].map(node=>String(node.value)));
      label.append(input,icon,document.createElement('span'));
    }
    byId.delete(row.id);
    const [input,icon,text]=label.children;
    if(input.checked!==selected.has(row.id))input.checked=selected.has(row.id);
    if(icon.textContent!==row.icon)icon.textContent=row.icon;
    if(text.textContent!==row.label)text.textContent=row.label;
    if(label!==cursor)host.insertBefore(label,cursor);
    cursor=label.nextElementSibling;
  }
  for(const stale of byId.values())stale.remove();
  if(focused?.isConnected&&document.activeElement!==focused)focused.focus({preventScroll:true});
}
module.exports=Object.freeze({watchTargetCatalog,reconcileTargetChips});
