'use strict';
const {bindSortable,movedOrder}=require('../interaction/sortable');

// The encoded profile retains numeric ranks for portable imports; the editor
// projects them as named, draggable rows. No new persistence format or owner.
function navigationSorter(overlay,groups,inputs,en){
  const body=overlay.querySelector('.dkds-settings-body'),search=body.querySelector('input[type=search]');
  const details=[...body.querySelectorAll('[data-interface-section]')],sections=new Map();
  const records=groups.map((g,index)=>{
    let section=sections.get(g.area);
    if(!section){
      section=document.createElement('section');section.dataset.navigationSort=g.area;
      const title=document.createElement('h3');title.textContent=g.area==='activity'?(en?'Workspaces':'工作区'):(en?'Toolbar':'工具栏');
      section.append(title);body.append(section);sections.set(g.area,section);
    }
    const element=document.createElement('div'),detail=details[index],summary=detail.querySelector('summary');
    element.className='dkds-sort-nav-row';element.dataset.sortId=g.id;
    const label=document.createElement('span'),badge=document.createElement('small');
    label.textContent=g.label;badge.dataset.navigationPlacement='';
    summary.replaceChildren(label,badge);
    const handle=document.createElement('button');handle.type='button';handle.className='dkds-sort-grip';handle.dataset.sortHandle='';
    handle.setAttribute('aria-label',(en?'Reorder ':'拖动排序：')+g.label);
    handle.title=en?'Drag to reorder · Alt+↑ / ↓':'拖动排序 · Alt+↑ / ↓';handle.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
    element.append(detail,handle);section.append(element);
    return {id:g.id,label:g.label,area:g.area,element,detail,badge,section,index,
      mode:inputs.get(g.id+':mode'),order:inputs.get(g.id+':order')};
  });
  const priority={pin:0,auto:1,overflow:2};
  const sorted=()=>records.slice().sort((a,b)=>priority[a.mode.value]-priority[b.mode.value]||Number(a.order.value)-Number(b.order.value)||a.index-b.index);
  function visible(){
    const term=(search?.value||'').trim().toLocaleLowerCase();
    for(const r of records){
      const group=r.section.firstElementChild.textContent;
      const match=!term||(group+' '+r.detail.textContent).toLocaleLowerCase().includes(term);
      r.detail.hidden=false;r.element.hidden=!match;if(term&&match)r.detail.open=true;
    }
    for(const section of sections.values())section.hidden=![...section.querySelectorAll('.dkds-sort-nav-row')].some(n=>!n.hidden);
  }
  function sync(){
    const focus=document.activeElement,scroll=body.scrollTop;
    const all=sorted();
    for(const [area,section] of sections){
      let before=section.firstElementChild.nextElementSibling;
      for(const r of all.filter(x=>x.area===area)){
        r.badge.textContent=r.mode.value==='pin'?(en?'Pinned':'固定'):r.mode.value==='overflow'?(en?'Menu':'收纳'):'';
        if(r.element!==before)section.insertBefore(r.element,before);
        before=r.element.nextElementSibling;
      }
    }
    visible();
    if(focus?.isConnected&&overlay.contains(focus)&&focus!==document.activeElement)focus.focus({preventScroll:true});
    body.scrollTop=scroll;
  }
  const groupOf=r=>r.area+'/'+r.mode.value;
  const binding=bindSortable(body,{
    items:()=>sorted().filter(r=>!r.element.hidden).map(r=>({id:r.id,label:r.label,group:groupOf(r),element:r.element})),
    canMove:()=>!overlay.hasAttribute('aria-busy'),
    canStart:(event,r)=>event.pointerType!=='touch'&&event.target.closest?.('summary')===r.element.querySelector('summary'),
    onMove({ids,targetId,after}){
      const source=records.find(r=>r.id===ids[0]);if(!source)return;
      const cohort=sorted().filter(r=>groupOf(r)===groupOf(source)),shown=cohort.filter(r=>!r.element.hidden);
      const order=shown.map(r=>r.id),next=movedOrder(order,ids,targetId,after);if(next===order)return;
      const ranks=cohort.map(r=>Number(r.order.value)),unique=new Set(ranks).size===ranks.length;
      const step=Math.min(10,Math.max(1,Math.floor(9999/cohort.length))),byId=new Map(cohort.map(r=>[r.id,r]));let at=0;
      for(let i=0;i<cohort.length;i++){
        const r=cohort[i],slot=r.element.hidden?r:byId.get(next[at++]);
        slot.order.value=String(unique?ranks[i]:(i+1)*step);
      }
      source.order.dispatchEvent(new Event('input',{bubbles:true}));sync();
    }
  });
  search?.addEventListener('input',visible);overlay.addEventListener('dkds:settings-closed',()=>binding.dispose(),{once:true});
  sync();return {sync};
}
module.exports=Object.freeze({navigationSorter});
