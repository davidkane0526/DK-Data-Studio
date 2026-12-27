'use strict';
const {state, commandMenuPortals}=require('../context');
const {closeContextOverflowPopup,openContextOverflowPopup,reflowContextToolbar}=require('../shell/context-toolbar');
const {listContributions}=require('../contributions/typed');
const {renderActivityBar}=require('../activity/shell');
const {pluginHostView}=require('../host-facade');
const StyleGate=globalThis.DKDSStyleGate;
if(!StyleGate)throw new Error('DKDSStyleGate must initialize before plugin command menus.');
const STYLE_OWNER='core.plugin-command-menu';
const STYLE_SOURCE='src/core/plugins/kernel/modules/shortcuts/menu.js';
const menuSet=(el,prop,value)=>StyleGate.set(el,prop,value,{owner:STYLE_OWNER,component:'command-menu',kind:'runtime-inline',source:STYLE_SOURCE});
const menuRemove=(el,prop)=>StyleGate.remove(el,prop,{owner:STYLE_OWNER,component:'command-menu',kind:'runtime-inline',source:STYLE_SOURCE});
// Each showing is distinct: an old command cannot dismiss a newly reopened menu.
const menuOpenings=new WeakMap(),clickOpenings=new WeakMap();
  function isTypingTarget(target){
    if(!target)return false;
    const tag=String(target.tagName||'').toLowerCase();
    return ['input','textarea','select'].includes(tag)||!!target.isContentEditable;
  }
  function dispatchPluginShortcut(event){
    if(!event||event.defaultPrevented||(event.target?.closest?.('.dkds-settings-overlay[data-dkds-profile]')||event.target?.closest?.('[data-dkds-status-editor]')||event.target?.closest?.('[data-dkds-modal-keyboard]')))return false;
    const rows=listContributions('ui.shortcuts')
      .filter(row=>!row.value?.activity||row.value.activity===state.activeActivityId)
      .sort((a,b)=>(Number(b.value?.priority)||0)-(Number(a.value?.priority)||0)||(Number(a.value?.order)||100)-(Number(b.value?.order)||100));
    for(const row of rows){
      const spec=row.value||{};
      if(isTypingTarget(event.target)&&!spec.allowTyping)continue;
      let match=false;
      try{match=typeof spec.match==='function'?!!spec.match(event,{host:pluginHostView(),activityId:state.activeActivityId,pluginId:row.pluginId}):false;}
      catch(err){console.error(`[DKDS shortcut match:${row.pluginId}/${row.id}]`,err);continue;}
      if(!match)continue;
      try{
        const handled=spec.handler?.({event,host:pluginHostView(),activityId:state.activeActivityId,pluginId:row.pluginId})!==false;
        if(handled){
          event.preventDefault?.();
          event.stopImmediatePropagation?.();
          event.stopPropagation?.();
          return true;
        }
      }catch(err){
        console.error(`[DKDS shortcut:${row.pluginId}/${row.id}]`,err);
        state.host?.setStatus?.(`插件快捷键执行失败：${err.message}`);
        event.preventDefault?.();
        event.stopImmediatePropagation?.();
        return true;
      }
    }
    return false;
  }
  const TRANSLUCENT_COMMAND_MENU_RECIPES=new Set(['thin-glass','soft-glass','liquid-glass']);
  function commandMenuPortalEnabled(){
    const recipe=String(globalThis.DKDSTheme?.recipePolicy?.()?.popover||'').trim();
    return TRANSLUCENT_COMMAND_MENU_RECIPES.has(recipe);
  }
  function prepareCommandMenuForPaint(menu){
    if(!menu)return null;
    globalThis.DKDSMaterialSurface?.apply?.(menu,'popover');
    for(const item of menu.querySelectorAll?.('button,[role="menuitem"],[role="option"],.plugin-menu-item,.menu-item')||[]){
      if(!item.dataset?.dkdsComponentIdentity){item.dataset.dkdsComponentIdentity='menuItem';item.dataset.dkdsComponentIdentityOwner='core-command-menu';}
    }
    globalThis.DKDSThemeComponentAppearance?.assign?.(menu);
    return menu;
  }
  function commandMenuAnchorButton(menu){
    return commandMenuPortals.get(menu)?.button||menu?.closest?.('.menu-anchor')?.querySelector?.('[aria-expanded]')||null;
  }
  function shellCommandMenus(){
    const menus=new Set(document.querySelectorAll('.menu-anchor .command-menu'));
    document.querySelectorAll('.command-menu.dkds-command-menu-portal').forEach(menu=>menus.add(menu));
    return [...menus];
  }
  function positionCommandMenuPortal(button,menu){
    if(!button||!menu||menu.classList.contains('hidden'))return;
    const rect=button.getBoundingClientRect?.();if(!rect)return;
    const margin=8,gap=5,viewportWidth=Math.max(document.documentElement?.clientWidth||0,globalThis.innerWidth||0),viewportHeight=Math.max(document.documentElement?.clientHeight||0,globalThis.innerHeight||0);
    const menuRect=menu.getBoundingClientRect?.()||{width:0,height:0};
    const width=Math.max(178,menuRect.width||menu.offsetWidth||0),height=Math.max(0,menuRect.height||menu.offsetHeight||0);
    const alignLeft=!!button.closest?.('[data-menu-align="left"]');
    let left=alignLeft?rect.left:rect.right-width;
    left=Math.max(margin,Math.min(left,Math.max(margin,viewportWidth-width-margin)));
    let top=rect.bottom+gap;
    if(height&&top+height>viewportHeight-margin&&rect.top-height-gap>=margin)top=rect.top-height-gap;
    top=Math.max(margin,Math.min(top,Math.max(margin,viewportHeight-Math.min(height,viewportHeight-margin*2)-margin)));
    menuSet(menu,'left',`${Math.round(left)}px`);menuSet(menu,'top',`${Math.round(top)}px`);menuSet(menu,'right','auto');
  }
  function portalCommandMenu(button,menu){
    if(!button||!menu||!commandMenuPortalEnabled())return false;
    let state=commandMenuPortals.get(menu);
    if(!state){
      const placeholder=document.createComment(`dkds-command-menu:${menu.id||'anonymous'}`);
      menu.parentNode?.insertBefore?.(placeholder,menu);
      state={placeholder,button};commandMenuPortals.set(menu,state);
    }else state.button=button;
    if(menu.parentNode!==document.body)document.body.appendChild(menu);
    menu.classList.add('dkds-command-menu-portal');
    // Resolve portal geometry while hidden from paint. Removing `.hidden` before
    // setting visibility allowed a transient frame at the menu's old flow
    // position on some Chromium builds, which looked like the menu flew upward.
    menuSet(menu,'visibility','hidden');
    menu.classList.remove('hidden');
    prepareCommandMenuForPaint(menu);
    positionCommandMenuPortal(button,menu);
    menuRemove(menu,'visibility');
    return true;
  }
  function restoreCommandMenu(menu){
    if(!menu)return false;
    const state=commandMenuPortals.get(menu);
    if(state?.placeholder?.parentNode){
      state.placeholder.parentNode.insertBefore(menu,state.placeholder.nextSibling);
      state.placeholder.remove();
    }
    menu.classList.remove('dkds-command-menu-portal');
    for(const property of ['left','top','right','visibility'])menuRemove(menu,property);
    commandMenuPortals.delete(menu);
    return !!state;
  }
  function closeCommandMenu(menu){
    if(!menu)return false;
    const button=commandMenuAnchorButton(menu);
    menuOpenings.delete(menu);
    menu.classList.add('hidden');
    button?.setAttribute?.('aria-expanded','false');
    restoreCommandMenu(menu);
    return true;
  }
  function closeOtherCommandMenus(except=null){
    shellCommandMenus().forEach(menu=>{if(menu!==except)closeCommandMenu(menu);});
  }
  function repositionPortaledCommandMenus(){
    document.querySelectorAll('.command-menu.dkds-command-menu-portal:not(.hidden)').forEach(menu=>positionCommandMenuPortal(commandMenuAnchorButton(menu),menu));
  }
  function bindShellOnce() {
    if(state.shellBound)return;
    state.shellBound=true;
    const overflowBtn=document.querySelector('#contextOverflowBtn');
    const overflowMenu=document.querySelector('#contextOverflowMenu');
    const activityMoreBtn=document.querySelector('#activityMoreBtn');
    const activityMoreMenu=document.querySelector('#activityMoreMenu');
    const pending=window.DKDSShellMenuReadiness?.take?.();let finishPending=null;
    const toggle=(button,menu)=>{
      if(!button||!menu)return;
      const apply=()=>{
        const willOpen=menu.classList.contains('hidden');
        closeOtherCommandMenus(menu);
        document.querySelectorAll('[aria-expanded="true"]').forEach(b=>{if(b!==button)b.setAttribute('aria-expanded','false');});
        if(willOpen){
          menuOpenings.set(menu,{});
          menu.dispatchEvent(new CustomEvent('dkds:menu-will-open',{bubbles:false}));
          if(commandMenuPortalEnabled())portalCommandMenu(button,menu);
          else{
            menuSet(menu,'visibility','hidden');menu.classList.remove('hidden');prepareCommandMenuForPaint(menu);menuRemove(menu,'visibility');
          }
          button.setAttribute('aria-expanded','true');
        }else closeCommandMenu(menu);
      };
      button.addEventListener('click',event=>{event.stopPropagation();apply();});
      if(button===pending)finishPending=()=>{if(menu.classList.contains('hidden'))apply();};
    };
    // Ordinary shell menus declare their target in HTML, keeping the shell
    // extensible without hard-coding one JavaScript branch per menu.
    document.querySelectorAll('[data-menu-target]').forEach(button=>{
      const menu=document.getElementById(button.dataset.menuTarget||'');
      toggle(button,menu);
    });
    if(overflowBtn&&overflowMenu){
      overflowBtn.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();openContextOverflowPopup(overflowBtn,overflowMenu,{closeOtherMenus:closeOtherCommandMenus});});
    }
    toggle(activityMoreBtn,activityMoreMenu);
    document.querySelectorAll('.menu-anchor .command-menu').forEach(menu=>{
      // Ordinary leaf clicks dismiss immediately on bubbling. A lazy command may
      // consume its trusted event at the target; finish that same opening after
      // dispatch without removing the button before its real handler runs.
      const leaf=event=>{
        const button=event.target?.closest?.('button');
        return button&&button.closest('.command-menu')===menu&&!button.matches(':disabled,[aria-disabled="true"]')&&!button.closest('[data-menu-target]');
      };
      menu.addEventListener('click',event=>{
        const opening=menuOpenings.get(menu);
        if(!opening||!leaf(event))return;
        clickOpenings.set(event,opening);
        setTimeout(()=>{if(menuOpenings.get(menu)===opening)closeCommandMenu(menu);},0);
      },true);
      menu.addEventListener('click',event=>{const opening=clickOpenings.get(event);if(opening&&menuOpenings.get(menu)===opening)closeCommandMenu(menu);});
    });
    window.addEventListener?.('keydown',dispatchPluginShortcut,{capture:true});
    document.addEventListener?.('click',event=>{
      if(!event.target.closest('.menu-anchor')&&!event.target.closest('.command-menu.dkds-command-menu-portal')){
        closeOtherCommandMenus();
        document.querySelectorAll('.menu-anchor [aria-expanded]').forEach(b=>b.setAttribute('aria-expanded','false'));
      }
      if(!event.target.closest('.context-overflow-anchor')&&!event.target.closest('.dkds-context-menu'))closeContextOverflowPopup();
      if(!event.target.closest('.activity-more-anchor')&&!event.target.closest('.activity-more-menu'))closeCommandMenu(activityMoreMenu);
    });
    document.addEventListener?.('scroll',event=>{
      // Menus/dropdowns are anchored to the control's viewport position. Once
      // the owning page scrolls, close them rather than leaving a detached
      // popup behind. Internal scrolling inside the menu remains available.
      if(event.target?.closest?.('.command-menu,.dkds-context-menu'))return;
      closeOtherCommandMenus();
      closeContextOverflowPopup();
    },true);
    globalThis.addEventListener?.('dkds:interface-navigation-changed',()=>{
      closeContextOverflowPopup();renderActivityBar();reflowContextToolbar();
    });
    globalThis.addEventListener?.('dkds:context-toolbar-changed',()=>reflowContextToolbar());
    globalThis.addEventListener?.('dkds:theme-profile-changed',()=>{
      if(commandMenuPortalEnabled())return;
      document.querySelectorAll('.command-menu.dkds-command-menu-portal').forEach(menu=>restoreCommandMenu(menu));
    });
    if(window.ResizeObserver){
      state.shellResizeObserver=new ResizeObserver(()=>{reflowContextToolbar();repositionPortaledCommandMenus();});
      const context=document.querySelector('.context-commandbar');
      const activity=document.querySelector('.activity-switcher');
      const topbar=document.querySelector('.topbar-primary');
      if(context)state.shellResizeObserver.observe(context);
      if(activity)state.shellResizeObserver.observe(activity);
      if(topbar)state.shellResizeObserver.observe(topbar);
    }else{
      window.addEventListener?.('resize',()=>{reflowContextToolbar();repositionPortaledCommandMenus();},{passive:true});
    }
    // Adopt only the trusted pre-bind disclosure. Never synthesize a click or activate a leaf.
    finishPending?.();
  }
module.exports=Object.freeze({isTypingTarget, dispatchPluginShortcut, TRANSLUCENT_COMMAND_MENU_RECIPES, commandMenuPortalEnabled, prepareCommandMenuForPaint, commandMenuAnchorButton, shellCommandMenus, positionCommandMenuPortal, portalCommandMenu, restoreCommandMenu, closeCommandMenu, closeOtherCommandMenus, repositionPortaledCommandMenus, bindShellOnce});
