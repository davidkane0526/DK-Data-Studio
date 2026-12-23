'use strict';

// Sorting is a projection, not an edit: no model/DOM order changes before the
// release is validated. Consumers own model IDs, selection, and persistence.
function movedOrder(order,ids,targetId,after){
  const picked=new Set(ids),block=order.filter(id=>picked.has(id));
  if(!block.length||picked.has(targetId)||!order.includes(targetId))return order;
  const rest=order.filter(id=>!picked.has(id)),index=rest.indexOf(targetId)+(after?1:0);
  rest.splice(index,0,...block);
  return rest.every((id,i)=>id===order[i])?order:rest;
}
const HANDLE='[data-sort-handle]',SURFACE='[data-sort-surface]';
const CONTROL='button,input,textarea,select,a,label,summary,[contenteditable]:not([contenteditable="false"]),[role="button"],[role="checkbox"],[role="switch"]';
const TOUCH_HOLD=300,MOVE_SLOP=7;
function bindSortable(root,spec={}){
  const StyleGate=require('ui/style-ownership-gate');
  const geometry=(el,slot,value)=>StyleGate.set(el,slot,value,{owner:'core.ui.sortable',scope:'runtime-sort-proxy',source:'src/core/ui/modules/interaction/sortable.js'});
  const doc=root.ownerDocument,win=doc.defaultView;
  const axis=spec.axis==='x'?'x':'y',horizontal=axis==='x',rowSurface=spec.rowSurface===true;
  const keyboardSelector=rowSurface?HANDLE+','+SURFACE:HANDLE;
  const rows=()=>Array.from(spec.items()||[]).filter(r=>r?.element?.isConnected&&root.contains(r.element)&&!r.element.hidden);
  const ready=()=>root.isConnected&&spec.canMove?.()!==false;
  const sameGroup=(a,b)=>(a.group??'')===(b.group??'');
  const from=(el,list)=>{const byElement=new Map(list.map(r=>[r.element,r]));for(let n=el;n&&root.contains(n);n=n.parentElement){const row=byElement.get(n);if(row)return row;}return null;};
  const selected=(s,list)=>{const sel=new Set(spec.selectedIds?.(s.id)||[s.id]);if(!sel.has(s.id))return [s.id];return list.filter(r=>sameGroup(s,r)&&sel.has(r.id)).map(r=>r.id);};
  let drag=null,disposed=false,frame=0,cleanupNextClick=null,live=null,animations=new Set();
  const motion=win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const stopAnimations=()=>{for(const a of animations)a.cancel();animations.clear();};
  const motionChanged=()=>{if(motion?.matches)stopAnimations();};
  motion?.addEventListener?.('change',motionChanged);
  function announce(value){
    if(!live){live=doc.createElement('span');live.className='dkds-sort-announcement';live.setAttribute('role','status');live.setAttribute('aria-live','polite');root.append(live);}
    live.textContent=value;
  }
  const english=()=>win.DKDSLanguage?.current?.()==='en';
  function setPoint(el,x,y){geometry(el,'transform','translate3d('+Math.round(x)+'px,'+Math.round(y)+'px,0)');}
  function spawn(){
    const d=drag;d.active=true;d.ids=selected(d.source,d.list);
    d.groupOrder=d.list.filter(r=>sameGroup(r,d.source)).map(r=>r.id);
    d.marked=d.list.filter(r=>d.ids.includes(r.id)).map(r=>r.element);
    d.marked.forEach(n=>n.dataset.sortSource='true');
    d.ghost=doc.createElement('div');d.ghost.className='dkds-sort-ghost';d.ghost.setAttribute('aria-hidden','true');
    if(d.surface)d.ghost.dataset.sortSurfaceProxy='';
    const title=doc.createElement('span');title.textContent=String(d.source.label??d.source.id);d.ghost.append(title);
    if(d.ids.length>1){const count=doc.createElement('b');count.textContent=String(d.ids.length);d.ghost.append(count);}
    d.line=doc.createElement('div');d.line.className='dkds-sort-insert';d.line.dataset.axis=axis;d.line.hidden=true;d.line.setAttribute('aria-hidden','true');
    doc.body.append(d.ghost,d.line);d.gw=d.ghost.offsetWidth;d.gh=d.ghost.offsetHeight;
    const scroll=[];for(let n=d.source.element.parentElement;n;n=n.parentElement){
      const cs=win.getComputedStyle(n);
      if(/(auto|scroll)/.test(horizontal?cs.overflowX:cs.overflowY))scroll.push(n);
    }
    d.scroll=scroll;try{root.setPointerCapture(d.pid);}catch{}
  }
  function stop(){
    if(!drag)return;const d=drag;drag=null;
    if(frame)win.cancelAnimationFrame(frame);frame=0;d.listeners?.abort();win.clearTimeout(d.hold);
    try{if(root.hasPointerCapture(d.pid))root.releasePointerCapture(d.pid);}catch{}
    d.marked?.forEach(n=>delete n.dataset.sortSource);
    d.ghost?.remove();d.line?.remove();
  }
  function guardClick(d){
    cleanupNextClick?.();
    const blocker=e=>{if(e.detail===0)return;if(e.pointerId>=0&&e.pointerId!==d.pid)return;e.preventDefault();e.stopImmediatePropagation();clean();};
    const clean=()=>{win.removeEventListener('click',blocker,true);win.removeEventListener('pointerdown',clean,true);win.clearTimeout(timer);if(cleanupNextClick===clean)cleanupNextClick=null;};
    const timer=win.setTimeout(clean,420);
    cleanupNextClick=clean;win.addEventListener('click',blocker,true);win.addEventListener('pointerdown',clean,true);
  }
  // An existing host may attach a meaningful side/lane change to an otherwise
  // equal sequence. Protected transitions are validated again on release.
  const distinct=(source,target,after,order,ids)=>spec.placementChanged?
    !!spec.placementChanged(source,target,after,movedOrder(order,ids,target.id,after)!==order):movedOrder(order,ids,target.id,after)!==order;
  function targetAt(d,list){
    const el=doc.elementFromPoint(d.x,d.y);if(!el||!root.contains(el))return null;
    let row=from(el,list);
    if(!row){ // Flat list gaps only. Never infer a target from an unrelated group or a blank panel.
      if(el!==root&&el.children.length===0)return null;
      let distance=7;for(const r of list){
        if(r.element.parentElement!==el||!sameGroup(d.source,r))continue;
        const b=r.element.getBoundingClientRect();
        const lane=horizontal?d.y>=b.top&&d.y<=b.bottom:d.x>=b.left&&d.x<=b.right;
        const gap=horizontal?Math.max(b.left-d.x,d.x-b.right,0):Math.max(b.top-d.y,d.y-b.bottom,0);
        if(lane&&gap<distance){distance=gap;row=r;}
      }
    }
    if(!row||!sameGroup(d.source,row)||d.ids.includes(row.id))return null;
    const rect=row.element.getBoundingClientRect(),ratio=horizontal?(d.x-rect.left)/rect.width:(d.y-rect.top)/rect.height;
    const after=ratio>.58||(ratio>=.42&&d.groupOrder.indexOf(row.id)>d.groupOrder.indexOf(d.source.id));
    if(!distinct(d.source,row,after,d.groupOrder,d.ids))return null;
    return {row,after,rect};
  }
  function scrollAtEdge(d){
    for(const n of d.scroll){
      const r=n.getBoundingClientRect();if(d.x<r.left||d.x>r.right||d.y<r.top||d.y>r.bottom)continue;
      const p=horizontal?d.x:d.y,lo=horizontal?r.left:r.top,hi=horizontal?r.right:r.bottom;
      const edge=Math.min(36,(hi-lo)/4),dir=p<lo+edge?-1:p>hi-edge?1:0;
      if(!dir)continue;
      const prop=horizontal?'scrollLeft':'scrollTop',before=n[prop],amount=Math.ceil(1+10*(1-Math.min(p-lo,hi-p)/edge));
      n[prop]+=dir*amount;if(before!==n[prop])return true;
    }
    return false;
  }
  function paint(auto=true){
    const d=drag;if(!d?.active)return;
    if(!ready()||!d.source.element.isConnected){stop();return;}
    const list=rows(),group=list.filter(r=>sameGroup(r,d.source));
    if(group.length!==d.groupOrder.length||group.some((r,i)=>r.id!==d.groupOrder[i])){stop();return;}
    setPoint(d.ghost,Math.max(2,Math.min(d.x+13,win.innerWidth-d.gw-3)),Math.max(2,Math.min(d.y+16,win.innerHeight-d.gh-3)));
    const t=targetAt(d,list);d.target=t;d.line.hidden=!t;
    if(t){const b=t.rect;
      if(horizontal){geometry(d.line,'height',Math.round(b.height)+'px');setPoint(d.line,(t.after?b.right:b.left)-1,b.top);}
      else{geometry(d.line,'width',Math.round(b.width)+'px');setPoint(d.line,b.left,(t.after?b.bottom:b.top)-1);}
    }
    if(auto&&scrollAtEdge(d))schedule();
  }
  function schedule(){if(!frame)frame=win.requestAnimationFrame(()=>{frame=0;paint();});}
  function commit(source,ids,targetId,after,keyboard=false){
    if(!ready())return;const list=rows(),peers=list.filter(r=>sameGroup(source,r)),old=peers.map(r=>r.id),next=movedOrder(old,ids,targetId,after);
    const target=peers.find(r=>r.id===targetId);if(!target||!distinct(source,target,after,old,ids))return;
    // A preference change can arrive between consecutive moves, before its DOM event.
    if(motion?.matches)stopAnimations();
    const before=motion?.matches?null:new Map(peers.map(r=>[r.id,r.element.getBoundingClientRect()]));
    spec.onMove({ids:old.filter(id=>ids.includes(id)),targetId,after});
    const current=rows(),moved=current.find(r=>r.id===source.id);
    if(before)for(const r of current){
      const prev=before.get(r.id);if(!prev||!r.element.animate)continue;
      const now=r.element.getBoundingClientRect(),dx=prev.left-now.left,dy=prev.top-now.top;
      // Don't fling off-screen rows into view after an intentional scroll.
      if((Math.abs(dx)<1&&Math.abs(dy)<1)||Math.abs(dy)>win.innerHeight||Math.abs(dx)>win.innerWidth)continue;
      const a=r.element.animate([{transform:'translate('+dx+'px,'+dy+'px)'},{transform:'none'}],{duration:145,easing:'cubic-bezier(.2,.7,.2,1)'});
      animations.add(a);a.onfinish=a.oncancel=()=>animations.delete(a);
    }
    if(keyboard&&moved){
      const focus=moved.focusElement||(moved.element.matches(keyboardSelector)?moved.element:moved.element.querySelector(keyboardSelector));
      focus?.focus({preventScroll:true});focus?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    announce(english()?'Moved '+ids.length+' to position '+(next.indexOf(source.id)+1):'已移动 '+ids.length+' 项，当前位置 '+(next.indexOf(source.id)+1));
  }
  function begin(e){
    if(disposed||e.button!==0||e.isPrimary===false||drag||!ready())return;
    const list=rows(),source=from(e.target,list);if(!source)return;
    const h=e.target.closest?.(HANDLE),s=rowSurface&&e.target.closest?.(SURFACE);
    const handle=h&&source.element.contains(h),surface=!handle&&s&&source.element.contains(s);
    if(handle){if(h.disabled)return;}
    else if(surface){
      // The marked surface may itself be the existing button/summary. A
      // different interactive descendant still owns its own full gesture.
      const control=e.target.closest?.(CONTROL);
      if(s.disabled||(control&&control!==s&&s.contains(control))||spec.canStart?.(e,source)===false)return;
      if(!list.some(r=>r!==source&&sameGroup(r,source)))return;
    }else if(rowSurface||!spec.canStart?.(e,source))return;
    const hold=surface&&e.pointerType==='touch';
    const d=drag={pid:e.pointerId,x:e.clientX,y:e.clientY,ox:e.clientX,oy:e.clientY,list,source,surface,hold,listeners:new win.AbortController()};
    const observe=(target,name,fn)=>target.addEventListener(name,fn,{capture:true,signal:d.listeners.signal});
    if(hold)d.hold=win.setTimeout(()=>{
      if(d!==drag)return;
      if(!ready()||!source.element.isConnected){stop();return;}
      spawn();schedule();
    },TOUCH_HOLD);
    observe(win,'contextmenu',event=>{if(d.hold&&d.active){event.preventDefault();event.stopImmediatePropagation();}});
    observe(win,'pointermove',m=>{
      if(d!==drag||m.pointerId!==d.pid)return;d.x=m.clientX;d.y=m.clientY;
      if(!d.active){if(Math.hypot(d.x-d.ox,d.y-d.oy)<(m.pointerType==='touch'?MOVE_SLOP:5))return;
        if(d.hold){stop();return;} // a normal swipe remains a native scroll
        if(!ready()||!source.element.isConnected){stop();return;}spawn();}
      m.preventDefault();schedule();
    });
    observe(win,'pointerup',u=>{if(d!==drag||u.pointerId!==d.pid)return;
      if(!d.active){stop();return;}d.x=u.clientX;d.y=u.clientY;paint(false);const t=drag===d&&d.target;
      guardClick(d);stop();if(t)commit(source,d.ids,t.row.id,t.after);});
    const cancel=()=>{if(d.active)guardClick(d);stop();};
    observe(win,'pointercancel',cancel);observe(win,'blur',e=>{if(e.target===win)cancel();});
    observe(win,'pointerdown',n=>{if(n.pointerId!==d.pid)cancel();});
    observe(root,'lostpointercapture',n=>{if(n.target===root&&n.pointerId===d.pid&&d.active)cancel();});
    observe(win,'keydown',k=>{if(k.key==='Escape'&&d.active){k.preventDefault();k.stopImmediatePropagation();cancel();}});
  }
  function key(e){
    if(drag||!ready()||!e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const direction=horizontal?['ArrowLeft','ArrowRight']:['ArrowUp','ArrowDown'];
    if(!direction.includes(e.key))return;
    const list=rows(),source=from(e.target,list);if(!source)return;
    if(e.target!==source.focusElement&&!e.target.matches?.(keyboardSelector))return;
    const ids=selected(source,list),peers=list.filter(r=>sameGroup(r,source)),forward=e.key===direction[1];
    const sequence=forward?peers:peers.slice().reverse(),edge=sequence.findLastIndex(r=>ids.includes(r.id));
    const target=sequence[edge+1];e.preventDefault();e.stopPropagation();
    if(target)commit(source,ids,target.id,forward,true);
  }
  // Touch Events keep the start target even after pointer capture. Register
  // before touch starts so the browser can cancel a pan only after the hold;
  // changing touch-action after pointerdown would take effect next gesture.
  const preventHeldPan=e=>{if(drag?.hold&&drag.active&&e.cancelable)e.preventDefault();};
  if(rowSurface)root.addEventListener('touchmove',preventHeldPan,{capture:true,passive:false});
  root.addEventListener('pointerdown',begin);root.addEventListener('keydown',key);
  return {get active(){return !!drag?.active;},cancel(){if(drag?.active)guardClick(drag);stop();},dispose(){if(disposed)return;disposed=true;stop();root.removeEventListener('pointerdown',begin);root.removeEventListener('touchmove',preventHeldPan,true);root.removeEventListener('keydown',key);live?.remove();motion?.removeEventListener?.('change',motionChanged);stopAnimations();}};
}
module.exports=Object.freeze({bindSortable,movedOrder});
