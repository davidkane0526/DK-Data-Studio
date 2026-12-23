'use strict';
const {ContextMenu}=require('../interaction/context-actions');

// The primary and dedicated hosts use the same contribution controllers.
// Never relocate, unregister or copy a service just to fit a shorter row.
const installed=new WeakSet();
function installStatusOverflow(){
  if(!['desktop','web'].includes(globalThis.__DKDS_HOST_KIND__)||typeof ResizeObserver!=='function')return;
  const cluster=document.querySelector('#statusBar .statusbar-command-cluster');
  if(!cluster||installed.has(cluster))return;
  installed.add(cluster);
  const more=document.createElement('button');
  more.type='button';more.className='plugin-status-item quiet';more.textContent='…';
  more.dataset.dkdsStatusOverflow='';
  more.setAttribute('aria-label','更多状态');more.setAttribute('aria-haspopup','menu');
  more.setAttribute('aria-expanded','false');
  const menu=new ContextMenu('core.status-overflow',{anchor:more,onClose:()=>more.setAttribute('aria-expanded','false')});
  more.addEventListener('click',()=>{
    if(menu.element){menu.close();return;}
    const service=window.DKDSPlugins?.statusBar;
    if(!service)return;
    const bounds=more.getBoundingClientRect();
    const live=new Map(service.list().map(row=>[row.pluginId+'/'+row.id,row.value]));
    const items=[];
    for(const button of cluster.querySelectorAll('.plugin-status-item:not(.hidden)')){
      const {pluginId,pluginStatusId:id}=button.dataset,key=pluginId+'/'+id;
      const value=live.get(key);
      if(!value||value.hidden||value.presentationOnly)continue;
      items.push({id:key,label:value.title||value.label||id,enabled:!value.disabled&&typeof value.onClick==='function',
        onInvoke:()=>service.invoke(pluginId,id,{anchorRect:bounds})});
    }
    const element=menu.open({x:bounds.right,y:bounds.top,maxHeight:Math.floor(window.innerHeight*0.75),items});
    if(!element)return;
    more.setAttribute('aria-expanded','true');
    element.querySelector('button:enabled')?.focus();
  });
  let frame=0;
  function measure(){
    frame=0;
    const reserved=more.isConnected?more.offsetWidth+(parseFloat(getComputedStyle(cluster.parentElement).columnGap)||0):0;
    if(cluster.scrollWidth>cluster.clientWidth+reserved+1){
      if(!more.isConnected)cluster.after(more);
    }else if(more.isConnected){
      menu.close();more.remove();cluster.scrollLeft=0;
    }
  }
  // Never change the observed flex budget in its own ResizeObserver pass.
  const observer=new ResizeObserver(()=>{if(!frame)frame=requestAnimationFrame(measure);});
  observer.observe(cluster);
  for(const zone of cluster.querySelectorAll('.statusbar-plugin-zone'))observer.observe(zone);
}
module.exports=Object.freeze({installStatusOverflow});
