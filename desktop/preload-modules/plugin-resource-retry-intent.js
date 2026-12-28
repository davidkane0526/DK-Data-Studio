'use strict';
// Isolated preload: a single actual click on the owning card authorizes the
// retry; dispatchEvent, a different card and repeated IPC cannot replay it.
function create({document,eligible,now=Date.now}){
 let pending=null;
 if(eligible)document.addEventListener('click',e=>{
  pending=null;
  if(!e.isTrusted)return;
  const button=e.target?.closest?.('.plugin-resource-retry-btn');
  const card=button?.closest?.('.plugin-manager-card[data-plugin-id]');
  if(card&&button&&!button.disabled&&card.dataset.pluginId)pending={pluginId:card.dataset.pluginId,expires:now()+1000};
 },true);
 return Object.freeze({consume(pluginId){const item=pending;pending=null;return !!item&&typeof pluginId==='string'&&item.pluginId===pluginId&&now()<=item.expires;}});
}
module.exports={create};
