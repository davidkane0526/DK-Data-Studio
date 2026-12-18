'use strict';
const {ContextMenu,dismissAllContextMenus}=require('../interaction/context-actions');
const installed=new WeakSet();
const en=()=>window.DKDSLanguage?.current?.()==='en';
const t=(zh,english)=>en()?english:zh;
const make=(tag,cls)=>{const node=document.createElement(tag);node.className=cls;return node;};
const keyOf=el=>el?.closest?.('[data-status-key]')?.dataset.statusKey;
function installStatusDirectEdit(){
  if(!['desktop','web'].includes(globalThis.__DKDS_HOST_KIND__))return;
  const bar=document.getElementById('statusBar');
  if(!bar||installed.has(bar))return;installed.add(bar);bar.tabIndex=0;
  const prefs=()=>window.DKDSPlugins?.statusBar?.preferences;
  const rows=()=>prefs()?.directRows?.()||[];
  let host=null,list=null,mode='',press=null,drag=null,prior=null,unsubscribe=null,suppress=false,signature='';
  const popup=new ContextMenu('core.status-direct-edit',{onClose:()=>cleanup()});
  const btn=()=>[...list?.querySelectorAll('[data-status-key]')||[]];
  const find=key=>btn().find(node=>node.dataset.statusKey===key);
  function cancelPress(){if(press)clearTimeout(press.timer);press=null;}
  function cancelDrag(){
    if(!drag)return;
    const {node,id}=drag;drag=null;
    if(node.hasPointerCapture?.(id))node.releasePointerCapture(id);
    btn().forEach(el=>{delete el.dataset.drop;delete el.dataset.dragging;});
  }
  function cleanup(restore=false){
    cancelPress();cancelDrag();unsubscribe?.();unsubscribe=null;
    if(mode==='inline')host?.remove();
    bar.removeAttribute('data-status-editing');host=null;list=null;mode='';signature='';
    if(restore)(prior?.isConnected&&!prior.closest?.('.hidden')?prior:bar)?.focus?.({preventScroll:true});
  }
  function close(restore=false){
    const prev=prior;
    if(mode==='menu'){popup.close();if(restore)(prev?.isConnected?prev:bar)?.focus?.({preventScroll:true});}
    else cleanup(restore);
  }
  const hint=()=>t('拖动排序，Alt+方向键移动','Drag to reorder; Alt+arrow to move');
  function paint(node,row){
    const inline=mode==='inline';
    node.dataset.statusKey=row.key;node.dataset.shown=String(row.visible);
    node.dataset.movable=String(row.canMove);node.dataset.mutable=String(row.canHide);
    node.setAttribute(inline?'aria-pressed':'aria-checked',String(row.visible));
    if(!inline)node.setAttribute('role','menuitemcheckbox');
    node.setAttribute('aria-disabled',String(!row.canMove&&!row.canHide));
    const label=inline?(row.label||row.name):row.name;
    const mark=inline?(row.visible?'×':'✓'):(row.visible?'✓':'');
    const verb=row.visible?t('隐藏','Hide'):t('显示','Show');
    node.setAttribute('aria-label',row.canHide?(verb+' '+row.name):row.name);
    node.title=[row.canHide?verb+' '+row.name:row.name,row.canMove?hint():''].filter(Boolean).join(' · ');
    const name=node.querySelector('.status-direct-name'),badge=node.querySelector('.status-direct-badge');
    if(name.textContent!==label)name.textContent=label;
    const icon=inline&&!row.canHide?'':mark;if(badge.textContent!==icon)badge.textContent=icon;
  }
  function initRow(node,row){
    const a=make('span','status-direct-name'),b=make('span','status-direct-badge'),grip=make('span','status-direct-grip');
    grip.setAttribute('aria-hidden','true');b.setAttribute('aria-hidden','true');
    node.type='button';
    // Visibility is a checkbox value, not the visual active-command variant.
    node.dataset.dkdsActionTone='quiet';
    if(mode==='inline'){
      const face=make('span','status-direct-face');
      const original=[...bar.querySelectorAll('.statusbar-plugin-zone .plugin-status-item')].find(el=>el.dataset.pluginId+'/'+el.dataset.pluginStatusId===row.key);
      const glyph=original?.querySelector('.plugin-status-icon:not(.hidden)')?.cloneNode(true);
      if(glyph)face.append(glyph);
      face.append(a,b);node.replaceChildren(face);
    }else node.replaceChildren(b,a,grip);
    paint(node,row);
  }
  function render(){
    if(!list)return;
    // A protected live control stays mounted in the original bar; never draw a
    // second inert copy over an urgent action while editing. In the menu it may
    // still be identified as locked.
    const all=rows().filter(row=>mode!=='inline'||row.canMove||row.canHide);
    const next=JSON.stringify(all.map(r=>[r.key,r.canMove,r.canHide,r.visible,r.side,r.order]));
    if(drag&&next!==signature)cancelDrag();
    if(next!==signature){
      const focus=keyOf(document.activeElement),scroll=list.scrollTop;
      const kept=new Map(btn().map(n=>[n.dataset.statusKey,n]));
      for(const r of all){let n=kept.get(r.key);if(!n){n=make('button',mode==='inline'?'status-direct-chip':'dkds-context-item status-direct-menu-item');initRow(n,r);}else kept.delete(r.key);list.append(n);paint(n,r);}
      for(const n of kept.values())n.remove();
      signature=next;if(focus)find(focus)?.focus?.({preventScroll:true});list.scrollTop=scroll;
    }else for(const row of all){const n=find(row.key);if(n)paint(n,row);}
  }
  function change(input){
    try{prefs().edit(input);}catch(error){
      let feedback=host?.querySelector('.status-direct-feedback');
      if(host&&!feedback){feedback=make('span','status-direct-feedback');feedback.setAttribute('role','alert');host.append(feedback);}
      if(feedback)feedback.textContent=String(error.message||error);
    }
    render();
  }
  function toggle(key){const row=rows().find(r=>r.key===key);if(row?.canHide)change({kind:'visibility',key,visible:!row.visible});}
  function bind(){
    unsubscribe=window.DKDSPlugins?.events?.on?.('status:changed',render)||null;
    list.addEventListener('click',event=>{const key=keyOf(event.target);if(!key)return;event.preventDefault();event.stopPropagation();toggle(key);},true);
    list.addEventListener('pointerdown',event=>{
      const node=event.target.closest?.('[data-status-key]');if(!node||event.button!==0||event.isPrimary===false||node.dataset.movable!=='true')return;
      drag={id:event.pointerId,node,source:node.dataset.statusKey,x:event.clientX,y:event.clientY,active:false,target:null,after:false};
    });
    list.addEventListener('keydown',event=>{
      const key=keyOf(event.target);if(!key||!event.altKey||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
      event.preventDefault();event.stopImmediatePropagation();const items=rows().filter(r=>r.canMove);
      const i=items.findIndex(r=>r.key===key),step=['ArrowRight','ArrowDown'].includes(event.key)?1:-1,target=items[i+step];
      if(i>=0&&target)change({kind:'move',key,target:target.key,after:step>0});
    },true);
  }
  function openInline(){
    if(mode==='inline')return;close();prior=document.activeElement;
    const all=rows();if(!all.some(row=>row.canMove||row.canHide))return;
    mode='inline';bar.dataset.statusEditing='true';host=make('div','status-direct-editor');host.dataset.dkdsStatusEditor='';
    host.setAttribute('role','group');host.setAttribute('aria-label',t('编辑底部状态栏','Edit status bar'));
    list=make('div','status-direct-list');const done=make('button','status-direct-done');done.type='button';done.textContent=t('完成','Done');done.onclick=()=>close(true);
    host.append(list,done);bar.append(host);bind();render();(btn()[0]||done).focus({preventScroll:true});
  }
  function openMenu(x,y){
    close();prior=document.activeElement;dismissAllContextMenus();const all=rows();if(!all.length)return;
    mode='menu';
    host=popup.open({x,y,minWidth:176,maxHeight:Math.max(100,window.innerHeight-16),items:all.map(r=>({id:r.key,label:r.name,icon:r.visible?'✓':'',shortcut:'',closeOnInvoke:false}))});
    if(!host){cleanup();return;}
    host.dataset.dkdsStatusEditor='';host.setAttribute('aria-label',t('自定义底部状态栏','Customize status bar'));list=host;
    [...host.querySelectorAll('button')].forEach((n,i)=>{n.classList.add('status-direct-menu-item');initRow(n,all[i]);});
    bind();render();btn()[0]?.focus({preventScroll:true});
  }
  bar.addEventListener('pointerdown',event=>{
    if(mode==='inline'||event.button!==0||event.isPrimary===false)return;
    const control=event.target.closest?.('[data-plugin-status-id]');
    if(control&&!control.hasAttribute('data-dkds-status-editable'))return;
    cancelPress();const hold={id:event.pointerId,x:event.clientX,y:event.clientY,touch:event.pointerType==='touch'};
    hold.timer=setTimeout(()=>{if(press!==hold)return;openInline();if(mode==='inline')suppress=true;},470);press=hold;
  },true);
  window.addEventListener('pointerdown',event=>{
    suppress=false;
    if(event.isPrimary===false){cancelPress();cancelDrag();return;}
    if(mode==='inline'&&!bar.contains(event.target))close();
  },true);
  window.addEventListener('pointermove',event=>{
    if(press?.id===event.pointerId&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>8)cancelPress();
    const d=drag;if(!d||d.id!==event.pointerId)return;
    if(!d.active&&Math.hypot(event.clientX-d.x,event.clientY-d.y)<5)return;
    if(!d.active){d.active=true;d.node.dataset.dragging='true';d.node.setPointerCapture?.(d.id);}
    const element=document.elementFromPoint(event.clientX,event.clientY)?.closest?.('[data-status-key]');
    const target=list?.contains(element)&&element.dataset.movable==='true'&&element!==d.node?element:null;
    btn().forEach(n=>delete n.dataset.drop);d.target=null;if(!target)return;
    const rect=target.getBoundingClientRect(),p=mode==='menu'?(event.clientY-rect.top)/rect.height:(event.clientX-rect.left)/rect.width;
    d.after=p>.59||(p>=.41&&btn().indexOf(target)>btn().indexOf(d.node));d.target=target.dataset.statusKey;
    target.dataset.drop=d.after?'after':'before';
  },true);
  window.addEventListener('pointerup',event=>{
    if(press?.id===event.pointerId)cancelPress();const d=drag;if(!d||d.id!==event.pointerId)return;
    cancelDrag();if(!d.active)return;suppress=true;
    if(d.target)change({kind:'move',key:d.source,target:d.target,after:d.after});
  },true);
  window.addEventListener('pointercancel',()=>{cancelPress();cancelDrag();},true);
  window.addEventListener('blur',()=>{cancelPress();if(mode)close();});
  window.addEventListener('click',event=>{if(suppress&&event.detail!==0){suppress=false;event.preventDefault();event.stopImmediatePropagation();}},true);
  bar.addEventListener('contextmenu',event=>{
    event.preventDefault();event.stopPropagation();
    if(event.pointerType==='touch'||press?.touch){cancelPress();openInline();suppress=true;}
    else{cancelPress();openMenu(event.clientX,event.clientY);}
  });
  bar.addEventListener('keydown',event=>{
    if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')){
      event.preventDefault();event.stopPropagation();const rect=event.target.getBoundingClientRect();openMenu(rect.left,rect.top);
    }
  });
  window.addEventListener('keydown',event=>{
    if(mode&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();close(true);}
  },true);
}
module.exports=Object.freeze({installStatusDirectEdit});
