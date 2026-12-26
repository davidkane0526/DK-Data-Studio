'use strict';
const {state}=require('../context');
const StyleGate=globalThis.DKDSStyleGate||null;
const OVERFLOW_DISMISS_OWNER='core.context-overflow.dismiss';
const OVERFLOW_DISMISS_SOURCE='src/core/plugins/kernel/modules/shell/context-toolbar.js';
function setTopbarBlankDismissible(enabled){
  const topbar=document.querySelector?.('.topbar-primary');
  if(!topbar||!StyleGate?.set||!StyleGate?.remove)return;
  if(enabled)StyleGate.set(topbar,'-webkit-app-region','no-drag',{owner:OVERFLOW_DISMISS_OWNER,scope:'context-overflow-dismiss',source:OVERFLOW_DISMISS_SOURCE});
  else StyleGate.remove(topbar,'-webkit-app-region',{owner:OVERFLOW_DISMISS_OWNER,scope:'context-overflow-dismiss',source:OVERFLOW_DISMISS_SOURCE});
}

function markToolbarSections(hostEl){
  if(!hostEl)return;
  const buttons=[...hostEl.querySelectorAll(':scope > .plugin-toolbar-btn')].filter(b=>!b.classList.contains('plugin-activity-hidden'));
  let lastSection=null;
  for(const button of buttons){
    const section=button.dataset.pluginSection||'',isStart=!!section&&section!==lastSection;
    button.classList.toggle('plugin-section-start',isStart);
    // Section names organize the toolbar; visible buttons do not need duplicate tooltips.
    lastSection=section||lastSection;
  }
}
function closeContextOverflowPopup(){
  state.contextOverflowPopup?.dispose?.();state.contextOverflowPopup=null;
  document.querySelector('#contextOverflowBtn')?.setAttribute('aria-expanded','false');
  // The DOM menu is an overflow membership store, not a second visible layer.
  // It is shown only as a no-ContextMenu fallback and must always collapse here.
  document.querySelector('#contextOverflowMenu')?.classList.add('hidden');
  setTopbarBlankDismissible(false);
}
function contextOverflowItems(container){
  const buttons=[...container.children].filter(button=>button.matches?.('.plugin-toolbar-btn,.activity-tab[data-dkds-context-overflow-activity="1"]')&&!button.classList.contains('plugin-activity-hidden'));
  const items=[];let lastSection='',lastKind='';
  for(const button of buttons){
    const activity=button.matches?.('.activity-tab[data-dkds-context-overflow-activity="1"]'),section=activity?'primary-activity':String(button.dataset.pluginSection||'');
    if(items.length&&((activity&&lastKind!=='activity')||(!activity&&lastKind==='activity')||(section&&lastSection&&section!==lastSection)))items.push({type:'separator'});
    items.push({id:button.id||button.dataset.activityId||`overflow-${items.length}`,label:String(button.getAttribute?.('aria-label')||button.textContent||button.title||'功能').trim(),enabled:()=>!button.disabled,onInvoke:()=>button.click()});
    if(section)lastSection=section;lastKind=activity?'activity':'command';
  }
  return items;
}
function openContextOverflowPopup(button,container,{closeOtherMenus}={}){
  if(!button||!container)return;
  if(state.contextOverflowPopup?.element){closeContextOverflowPopup();return;}
  const items=contextOverflowItems(container);if(!items.length)return;
  closeOtherMenus?.();
  document.querySelectorAll('[aria-expanded="true"]').forEach(node=>{if(node!==button)node.setAttribute('aria-expanded','false');});
  const Menu=window.DKDSUI?.ContextMenu;
  if(!Menu){
    const willOpen=container.classList.contains('hidden');
    container.classList.toggle('hidden',!willOpen);
    button.setAttribute('aria-expanded',willOpen?'true':'false');
    return;
  }
  const rect=button.getBoundingClientRect();
  const menu=state.contextOverflowPopup=new Menu('core.shell',{anchor:button,onClose:()=>{button.setAttribute('aria-expanded','false');setTopbarBlankDismissible(false);if(state.contextOverflowPopup===menu)state.contextOverflowPopup=null;}});
  button.setAttribute('aria-expanded','true');
  const opened=menu.open({x:Math.max(6,rect.right-184),y:rect.bottom+4,items});
  if(opened||menu.element)setTopbarBlankDismissible(true);
  else closeContextOverflowPopup();
}
function reflowContextToolbar(){
  const toolbar=document.querySelector('#pluginToolbarAnalysis'),overflow=document.querySelector('#contextOverflowMenu'),overflowBtn=document.querySelector('#contextOverflowBtn'),row=document.querySelector('.context-commandbar'),primary=document.querySelector('#primaryActivityBar');
  if(!toolbar||!overflow||!overflowBtn||!row)return;
  const buttonKey=(button,index)=>String(button?.dataset?.dkdsPresentationSurfaceId||button?.dataset?.activityId||button?.id||`${button?.dataset?.pluginId||''}:${button?.dataset?.pluginSection||''}:${String(button?.textContent||'').trim()}:${index}`);
  const overflowRows=()=>[...overflow.children].filter(node=>node.matches?.('.plugin-toolbar-btn,.activity-tab[data-dkds-context-overflow-activity="1"]'));
  const before=overflowRows().map(buttonKey).join('|');
  const popupOpen=!!state.contextOverflowPopup?.element;

  // Re-evaluate from the complete current-contract set on every real shell
  // resize. Whole commands and primary activities move into the same More
  // menu, with no half-visible primary activity labels.
  for(const child of [...overflow.querySelectorAll(':scope > .plugin-toolbar-btn')])toolbar.appendChild(child);
  if(primary)for(const child of [...overflow.querySelectorAll(':scope > .activity-tab[data-dkds-context-overflow-activity="1"]')]){delete child.dataset.dkdsContextOverflowActivity;primary.appendChild(child);}

  const sort=host=>{const rows=[...host.children].filter(el=>el.matches?.('.plugin-toolbar-btn,.plugin-main-tool-btn,.plugin-menu-item'));rows.sort((a,b)=>Number(b.dataset.interfacePinned==='1')-Number(a.dataset.interfacePinned==='1')||(Number(a.dataset.pluginOrder)||100)-(Number(b.dataset.pluginOrder)||100)||String(a.id||'').localeCompare(String(b.id||'')));for(const item of rows)host.appendChild(item);};
  const sortPrimary=()=>{if(!primary)return;const rows=[...primary.querySelectorAll(':scope > .activity-tab')].sort((a,b)=>Number(b.dataset.interfacePinned==='1')-Number(a.dataset.interfacePinned==='1')||(Number(a.dataset.activityOrder)||100)-(Number(b.dataset.activityOrder)||100)||String(a.dataset.activityId||'').localeCompare(String(b.dataset.activityId||'')));for(const item of rows)primary.appendChild(item);};
  sort(toolbar);sortPrimary();markToolbarSections(toolbar);
  // #contextOverflowMenu is storage only. The visible popup is owned by Core ContextMenu.
  // Keeping the storage container visible produced a second menu layer and made the
  // dropdown appear impossible to dismiss after the ContextMenu itself closed.
  overflow.classList.add('hidden');overflowBtn.classList.add('hidden');
  const px=value=>Number.parseFloat(value)||0,outerWidth=button=>{const rect=button.getBoundingClientRect(),style=getComputedStyle(button);return Math.ceil(rect.width+px(style.marginLeft)+px(style.marginRight));};
  const visible=[...toolbar.querySelectorAll(':scope > .plugin-toolbar-btn')].filter(b=>!b.classList.contains('plugin-activity-hidden'));
  const folded=visible.filter(b=>b.dataset.interfaceMore==='1');
  for(const button of folded)overflow.appendChild(button);
  const candidates=visible.filter(b=>b.dataset.interfaceMore!=='1');
  const priority=button=>Number(button.dataset.pluginPriority)||0,order=button=>Number(button.dataset.pluginOrder)||100;
  const ranked=candidates.slice().sort((a,b)=>priority(b)-priority(a)||order(a)-order(b));
  const primaryButtons=()=>primary?[...primary.querySelectorAll(':scope > .activity-tab')]:[];
  const activeId=String(state.activeActivityId||''),superId=String(state.superPluginId||'');
  const activeSuper=!!superId&&!!activeId&&!state.host?.isAuxiliaryWindow&&primaryButtons().some(button=>
    button.classList.contains('active')&&button.classList.contains('super-workspace-tab')&&
    button.dataset.activityId===activeId&&button.dataset.pluginId===superId);
  // The current SUPER's two highest-priority positive commands may reserve
  // space ahead of inactive unpinned tabs. Explicit More always wins, and
  // user-pinned commands retain their priority even outside this reserve.
  const reserve=activeSuper?ranked.filter(button=>priority(button)>0&&button.dataset.pluginId===superId&&
    button.dataset.pluginActivity===activeId).slice(0,2):[];
  const protectedCommands=new Set(reserve.length?[...reserve,...candidates.filter(b=>b.dataset.interfacePinned==='1')]:[]);

  let layout=null,overflowWidth=null,primaryFit=null,roomFit=null;
  // Reuse lane results while the DOM membership is unchanged. Every real
  // reparent or trigger visibility change invalidates both measurements.
  const changed=()=>{primaryFit=null;roomFit=null;};
  function showOverflow(measure=false){
    if(overflowBtn.classList.contains('hidden')){overflowBtn.classList.remove('hidden');changed();}
    if(layout&&overflowWidth===null&&(measure||reserve.length))overflowWidth=outerWidth(overflowBtn);
  }
  if(folded.length)showOverflow();
  if(candidates.length){
    const rowStyle=getComputedStyle(row),toolbarStyle=getComputedStyle(toolbar);
    const padding=px(rowStyle.paddingLeft)+px(rowStyle.paddingRight),rowGap=px(rowStyle.columnGap||rowStyle.gap);
    const gap=px(toolbarStyle.columnGap||toolbarStyle.gap);
    const widths=new Map(candidates.map(button=>[button,outerWidth(button)]));
    const widthOf=buttons=>buttons.reduce((sum,button)=>sum+(widths.get(button)||0),0)+Math.max(0,buttons.length-1)*gap;
    const available=()=>Math.max(0,row.clientWidth-padding);
    const target=()=>Math.max(0,available()-(overflowBtn.classList.contains('hidden')?0:(overflowWidth||0)+rowGap));
    layout={widthOf,target};
    const initialAvailable=available();
    if(widthOf(candidates)>initialAvailable||folded.length){
      showOverflow(true);
      const limit=reserve.length?target():Math.max(0,initialAvailable-overflowWidth-rowGap),keep=new Set(protectedCommands);
      let used=widthOf([...keep]);
      for(const button of ranked){
        if(keep.has(button))continue;
        const width=widths.get(button)||0,next=used+(keep.size?gap:0)+width;
        if(next<=limit){keep.add(button);used=next;}
      }
      for(const button of candidates)if(!keep.has(button))overflow.appendChild(button);
    }
  }

  const primaryClipped=()=>primaryFit??=(!!primary&&primary.scrollWidth>primary.clientWidth+1);
  const commandsInToolbar=()=>candidates.filter(button=>button.parentNode===toolbar);
  // Only the active-owner reserve changes the fit policy. Use the existing
  // measured command widths and actual row width, not guessed tab widths.
  const contextClipped=()=>reserve.length>0&&layout&&layout.widthOf(commandsInToolbar())>layout.target();
  const needsRoom=()=>roomFit??=(primaryClipped()||contextClipped());
  const removeCommands=protectedOnly=>{
    const commands=commandsInToolbar().filter(button=>protectedCommands.has(button)===protectedOnly)
      .sort((a,b)=>priority(a)-priority(b)||order(b)-order(a));
    for(const button of commands){if(!needsRoom())break;overflow.appendChild(button);changed();}
  };
  const movePrimary=button=>{button.dataset.dkdsContextOverflowActivity='1';overflow.appendChild(button);changed();};
  if(needsRoom()){
    showOverflow();
    removeCommands(false);
    if(reserve.length&&needsRoom()){
      // These complete tab buttons remain available through the same More menu.
      // Keep the active tab and user-pinned tabs ahead of this bounded reserve.
      const inactive=primaryButtons().filter(button=>!button.classList.contains('active')&&button.dataset.interfacePinned!=='1')
        .sort((a,b)=>(Number(b.dataset.activityOrder)||100)-(Number(a.dataset.activityOrder)||100));
      for(const button of inactive){if(!needsRoom())break;movePrimary(button);}
      if(needsRoom())removeCommands(true);
    }
    if(primaryClipped()){
      showOverflow();
      const buttons=primaryButtons(),selected=String(buttons.find(button=>button.classList.contains('active'))?.dataset?.activityId||'');
      const rankedTabs=buttons.slice().sort((a,b)=>{
        const aa=String(a.dataset.activityId||'')===selected?1:0,bb=String(b.dataset.activityId||'')===selected?1:0;
        return aa-bb||Number(a.dataset.interfacePinned==='1')-Number(b.dataset.interfacePinned==='1')||(Number(b.dataset.activityOrder)||100)-(Number(a.dataset.activityOrder)||100);
      });
      for(const button of rankedTabs){if(!primaryClipped())break;movePrimary(button);}
    }
  }
  if(primary?.scrollLeft)primary.scrollLeft=0;

  const hasOverflow=overflowRows().length>0;
  // Storage remains hidden regardless of membership; only the trigger visibility changes.
  // openContextOverflowPopup() materializes one transient ContextMenu from these rows.
  overflow.classList.add('hidden');overflowBtn.classList.toggle('hidden',!hasOverflow);
  markToolbarSections(toolbar);markToolbarSections(overflow);
  const after=overflowRows().map(buttonKey).join('|');
  // A ResizeObserver may fire immediately after the popup opens. Preserve the
  // popup when the overflow membership did not change; closing/reopening here
  // was the visible one-frame flash reported on Desktop.
  if(popupOpen&&before!==after)closeContextOverflowPopup();
}
module.exports=Object.freeze({markToolbarSections,closeContextOverflowPopup,contextOverflowItems,openContextOverflowPopup,reflowContextToolbar});
