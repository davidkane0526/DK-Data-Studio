(()=>{
 'use strict';
 const StyleGate=window.DKDSStyleGate;
 const GATE=Object.freeze({owner:'core.ui-parts',component:'ui-parts',kind:'runtime-inline'});
 const styleSet=(element,property,value)=>value===''?StyleGate.remove(element,property,{...GATE,source:'src/core/ui/parts-runtime.js'}):StyleGate.set(element,property,value,{...GATE,source:'src/core/ui/parts-runtime.js'});
 // Interface parts for plugins (ctx.ui.parts). They know no instrument and no test page.
 // Numeric text is a draft until the whole token parses. Never delete an
 // unrecognised character: e.g. turning a unicode minus into nothing flips polarity.
 const normalizeMinus=value=>String(value??'').replace(/\u2212/g,'-');
 function numericState(value,allowEmpty=false){
  const text=normalizeMinus(value).trim();
  if(!text&&allowEmpty)return 'valid';
  if(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)){
   const n=Number(text);
   // A nonzero mantissa underflowing to zero is not an intentional zero.
   return Number.isFinite(n)&&(n!==0||!/[1-9]/.test(text.split(/e/i)[0]))?'valid':'invalid';
  }
  return /^[+-]?(?:\.?|(?:\d+(?:\.\d*)?|\.\d+)e[+-]?)$/i.test(text)?'draft':'invalid';
 }
 function createNumericPad({units,tr,field}){
  // The draggable number pad: drag bar, sign, exponent, digits, cursor keys. It stays where
  // it was dragged until the application restarts.
  function numericKeyEdit(value,start,end,key){
   const original=String(value??'');
   const left=Math.max(0,Math.min(original.length,Number(start)||0));
   const right=Math.max(left,Math.min(original.length,Number(end)||0));
   const replace=(insert,a=left,b=right)=>{const next=original.slice(0,a)+insert+original.slice(b);
    return {value:next,start:a+insert.length,end:a+insert.length};};
   const keep={value:original,start:left,end:right};
   if(key==='left'||key==='right'){const p=key==='left'?Math.max(0,left-1):Math.min(original.length,right+1);return {value:original,start:p,end:p};}
   if(key==='clear')return replace('',0,original.length);
   if(key==='backspace'){if(left!==right)return replace('');return left?replace('',left-1,left):keep;}
   if(key==='sign'){
    const exp=original.toLowerCase().indexOf('e');
    const index=exp>=0&&left>exp?exp+1:0;
    if(original[index]==='-'||original[index]==='−')return replace('',index,index+1);
    return replace('-',index,index+(original[index]==='+'?1:0));
   }
   const base=original.slice(0,left)+original.slice(right);
   if(key==='exp')return /e/i.test(base)||!/\d/.test(base)?keep:replace('e');
   if(key==='dot')return /e/i.test(base)||base.split(/e/i)[0].includes('.')?keep:replace('.');
   if(!/^[0-9]$/.test(key)||original.length>=48)return keep;
   return replace(key);
  }
  let padPosition=null;
  function open(input,title,commit,{host=null,opened,closed,allowEmpty=true}={}){
   const pop=units.popover.create(host,{
    variant:'picker',title:title||tr('数值','Value'),role:'dialog',className:'dkds-numeric-pad',
    ariaLabel:'科学计数法数字键盘',anchor:padPosition?null:input,placement:'bottom-start',
    dismissOnOutside:true,offset:4,
    onClose:()=>{closed?.(pop);input.classList?.remove?.('dkds-numeric-active');}
   });
   opened?.(pop);
   input.classList?.add?.('dkds-numeric-active');
   const display=field(pop.body,{kind:'input',controlOnly:true,className:'dkds-numeric-display',
    attributes:{'aria-label':title},value:input.value,inputMode:'none'});
   const value=display.control;
   const issue=units.note.create(pop.body,{variant:'warning',text:tr('请输入有效数字，例如 -1e-6','Enter a valid number, such as -1e-6')});
   issue.hidden=true;
   const accept=()=>{
    const draft=normalizeMinus(value.value).trim();
    if(numericState(draft,allowEmpty)!=='valid'){
     issue.hidden=false;value.focus();return;
    }
    commit(draft);
    pop.close();
   };
   value.addEventListener('input',()=>{issue.hidden=true;});
   value.addEventListener('keydown',event=>{
    if(event.key==='Enter'){event.preventDefault();accept();}
    else if(event.key==='Escape'){event.preventDefault();pop.close();}
   });
   const press=key=>{
    if(key==='done'){accept();return;}
    const next=numericKeyEdit(value.value,value.selectionStart??value.value.length,value.selectionEnd??value.value.length,key);
    value.value=next.value;value.focus();value.setSelectionRange?.(next.start,next.end);
    issue.hidden=true;
   };
   const row=(className,keys)=>{
    const group=units.layout.create(pop.body,{variant:'identity',className:'dkds-keypad-row '+className});
    for(const [key,label,aria] of keys)units.action.create(group,{id:'numeric-'+key,label,direct:true,
     variant:key==='done'?'primary':'quiet',title:aria||label,
     className:'dkds-key-'+key,onInvoke:()=>press(key)});
   };
   row('dkds-keypad-functions',[['sign','±','切换正负号'],['exp','×10ⁿ','科学计数法指数'],['clear',tr('清空','Clear'),'清空数值']]);
   row('dkds-keypad-grid',[['7','7'],['8','8'],['9','9'],['4','4'],['5','5'],['6','6'],['1','1'],['2','2'],['3','3'],
    ['dot','.','小数点'],['0','0'],['backspace','⌫','退格']]);
   row('dkds-keypad-foot',[['left','‹','光标左移'],['right','›','光标右移'],['done',tr('完成','Done')]]);
   value.focus();
   value.setSelectionRange?.(0,value.value.length);
   const place=(x,y)=>{padPosition={x,y};pop.reposition({anchor:null,point:{clientX:x,clientY:y}});};
   if(padPosition)place(padPosition.x,padPosition.y);
   else if(host&&pop.element){
    const edited=input.getBoundingClientRect(),area=host.getBoundingClientRect();
    const footer=host.ownerDocument.getElementById('statusBar')?.getBoundingClientRect();
    const box=pop.element.getBoundingClientRect(),height=box.height,width=box.width;
    const bottom=Math.min(area.bottom,footer?.top||area.bottom)-8;
    const below=edited.bottom+4,above=edited.top-height-4;
    // Never cover the field being edited: below, else above, else beside it.
    let x=edited.left,y=below;
    if(below+height>bottom){
     if(above>=area.top+8)y=above;
     else{y=Math.max(area.top+8,Math.min(edited.top,bottom-height));
      x=edited.right+8+width<=area.right?edited.right+8:Math.max(area.left+8,edited.left-width-8);}
    }
    pop.reposition({anchor:null,point:{clientX:x,clientY:y}});
   }
   // Drag from the title bar (not the close button).
   const handle=pop.header?.element;
   if(handle){
    handle.classList?.add?.('dkds-keypad-handle');
    let drag=null;
    handle.addEventListener('pointerdown',event=>{
     if(event.target?.closest?.('[data-dkds-unit-close],button'))return;
     const rect=pop.element.getBoundingClientRect();
     drag={id:event.pointerId,dx:event.clientX-rect.left,dy:event.clientY-rect.top};
     handle.setPointerCapture?.(event.pointerId);event.preventDefault();
    });
    handle.addEventListener('pointermove',event=>{
     if(!drag||event.pointerId!==drag.id)return;
     event.preventDefault();place(event.clientX-drag.dx,event.clientY-drag.dy);
    });
    const end=event=>{if(drag&&event.pointerId===drag.id)drag=null;};
    handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);
   }
  }
  // Number boxes of the host dialogs open the same pad while serveDialogs is in force.
  function serveDialogs(){
   const find=event=>event.target?.closest?.('.dkds-dialog input[type="number"],.dkds-settings-dialog input[type="number"]');
   const before=event=>{const input=find(event);if(input)input.inputMode='none';};
   const tapped=event=>{
    const input=find(event);
    if(!input||input.disabled||input.readOnly)return;
    const label=input.closest('label')?.querySelector('span')?.textContent||'';
    open(input,label,next=>{
     input.value=next;
     for(const type of ['input','change'])input.dispatchEvent(new Event(type,{bubbles:true}));
    },{host:document.body});
   };
   document.addEventListener('pointerdown',before,true);
   document.addEventListener('click',tapped,true);
   return ()=>{document.removeEventListener('pointerdown',before,true);document.removeEventListener('click',tapped,true);};
  }
  return Object.freeze({open,serveDialogs,edit:numericKeyEdit});
 }
 // Anchored popovers toggle: tapping their button again closes them. With
 // dismissOnOutside the press on the button closes the popover first, so a
 // click that immediately follows that dismissal must not reopen it.
 function createPopoverToggle(){
  const rows=new Map();
  function shouldSkip(key,anchor,current){
   const row=rows.get(key);
   if(current){if(row?.anchor===anchor){current.close?.();return true;}return false;}
   return Boolean(row&&row.anchor===anchor&&row.closedAt&&Date.now()-row.closedAt<450);
  }
  const opened=(key,anchor)=>rows.set(key,{anchor,closedAt:0});
  const closed=key=>{const row=rows.get(key);if(row)row.closedAt=Date.now();};
  return Object.freeze({shouldSkip,opened,closed});
 }
 // Mouse: drag a box. Touch: long press, then drag a box (a plain swipe scrolls).
 function attachBandSelect(body,rows,{itemAttribute,selection,select}){
  const markAttribute='data-dkds-banded',boxClass='dkds-band-box';
  // A list that is drawn again must not leave its old box behind.
  for(const old of document.querySelectorAll?.('.'+boxClass)||[])old.remove();
  if(!body?.addEventListener||!rows?.querySelectorAll)return;
  let start=null,armed=false,banding=false,box=null,hits=new Set(),suppressUntil=0;
  const leaves=()=>[...rows.querySelectorAll('['+itemAttribute+']')];
  const reset=()=>{box?.remove();box=null;start=null;armed=banding=false;hits=new Set();
   for(const item of leaves())item.removeAttribute(markAttribute);};
  // A finger held still for 380 ms selects; moving earlier scrolls as usual.
  const arm=()=>{
   armed=true;globalThis.navigator?.vibrate?.(15);
   const item=document.elementFromPoint(start.x,start.y)?.closest?.('['+itemAttribute+']');
   if(item){hits=new Set([item.getAttribute(itemAttribute)]);item.setAttribute(markAttribute,'true');}
  };
  const held=event=>event.timeStamp-start.time>=380;
  body.addEventListener('pointerdown',event=>{
   if(event.button!==0||!rows.contains(event.target))return;
   reset();suppressUntil=0;
   start={x:event.clientX,y:event.clientY,top:body.scrollTop,touch:event.pointerType!=='mouse',id:event.pointerId,time:event.timeStamp};
   if(!start.touch)armed=true;
  });
  body.addEventListener('pointermove',event=>{
   if(!start||event.pointerId!==start.id)return;
   const far=Math.hypot(event.clientX-start.x,event.clientY-start.y)>6;
   if(!armed){if(held(event))arm();else{if(far)reset();return;}}
   if(!banding&&!far)return;
   if(!banding){banding=true;try{body.setPointerCapture(event.pointerId);}catch{}
    box=document.createElement('div');box.className=boxClass;document.body.appendChild(box);}
   const area=body.getBoundingClientRect();
   if(event.clientY>area.bottom-14)body.scrollTop+=10;else if(event.clientY<area.top+14)body.scrollTop-=10;
   const originY=start.y+start.top-body.scrollTop;
   const left=Math.max(area.left,Math.min(start.x,event.clientX)),right=Math.min(area.right,Math.max(start.x,event.clientX));
   const top=Math.min(originY,event.clientY),bottom=Math.max(originY,event.clientY);
   for(const [property,value] of Object.entries({left:left+'px',top:Math.max(area.top,top)+'px',width:Math.max(0,right-left)+'px',height:Math.max(0,Math.min(area.bottom,bottom)-Math.max(area.top,top))+'px'}))styleSet(box,property,value);
   hits=new Set();
   for(const item of leaves()){
    const rect=item.getBoundingClientRect(),hit=rect.bottom>=top&&rect.top<=bottom&&rect.right>=left&&rect.left<=right;
    if(hit){hits.add(item.getAttribute(itemAttribute));item.setAttribute(markAttribute,'true');}
    else item.removeAttribute(markAttribute);
   }
  });
  body.addEventListener('pointerup',event=>{
   if(!start||event.pointerId!==start.id)return;
   if(start.touch&&!armed&&held(event))arm();
   const picked=[...hits],drag=banding,press=start.touch&&armed&&!banding,additive=event.ctrlKey||event.metaKey||event.shiftKey;
   reset();
   if(!drag&&!press)return;
   suppressUntil=event.timeStamp+400;
   const now=selection();
   if(press&&picked.length)select(now.has(picked[0])?[...now].filter(id=>id!==picked[0]):[...now,...picked]);
   else if(drag&&picked.length)select(additive?[...now,...picked]:picked);
  });
  body.addEventListener('pointercancel',reset);
  body.addEventListener('touchmove',event=>{if(armed&&start?.touch)event.preventDefault();},{passive:false});
  body.addEventListener('contextmenu',event=>{if(!start?.touch)return;if(!armed)arm();event.preventDefault();});
  body.addEventListener('click',event=>{if(event.timeStamp<suppressUntil){event.preventDefault();event.stopPropagation();suppressUntil=0;}},true);
 }
 // A tree of branches, groups and leaves. Rows hold one list item and small buttons. Mark any
 // container with data-dkds-nav-rail="true" and the tree inside becomes a narrow icon rail.
 function createTree({units}){
  const part=(name,variant)=>(parent,className='')=>{
   const element=units.layout.create(parent,{variant,className:('dkds-tree'+name+' '+className).trim()});
   // The stylesheet sets the gap: the collapsed rail has none.
   if(/^-(branch|groups?|leaves)$/.test(name)&&element?.style)styleSet(element,'gap','');
   return element;
  };
  const row=part('-row','identity');
  return Object.freeze({root:part('','stack-compact'),branch:part('-branch','stack-compact'),groups:part('-groups','stack-compact'),group:part('-group','identity'),leaves:part('-leaves','identity'),
   row:(parent,{leaf=false,className=''}={})=>leaf?units.layout.create(parent,{variant:'identity',className:'dkds-tree-leaf dkds-tree-row'}):row(parent,className),
   // kind: run (green or red), view or more.
   action:(parent,kind,options)=>units.action.create(parent,{variant:'quiet',direct:true,...options,className:'dkds-tree-'+kind})});
 }
 // The small menu that slides out of a tree rail, exactly over the row that was tapped.
 function createRailDrawer({units}){
  function open(anchor,{label,onClose,collapse,iconFrom}){
   const rect=(anchor?.closest?.('.dkds-tree-row')||anchor)?.getBoundingClientRect?.();
   let watch=null;
   const pop=units.popover.create(null,{variant:'picker',header:false,ariaLabel:label,role:'group',className:'dkds-rail-drawer',anchor,
    point:rect?{clientX:rect.left,clientY:rect.top}:undefined,dismissOnOutside:true,onClose:()=>{watch?.disconnect();onClose?.(pop);}});
   const style=pop.element?.style;
   if(rect&&style?.setProperty){
    style.setProperty('--dkds-rail-width',rect.width+'px');style.setProperty('--dkds-rail-height',rect.height+'px');
    // The popover keeps 8 px from the window edge; this one belongs on the rail.
    const pin=()=>{for(const [key,value] of [['left',rect.left+'px'],['top',rect.top+'px']])if(style[key]!==value)style[key]=value;};
    pin();
    if(typeof MutationObserver==='function'){watch=new MutationObserver(pin);watch.observe(pop.element,{attributes:true,attributeFilter:['style']});}
   }
   const list=units.layout.create(pop.body,{variant:'identity',className:'dkds-rail-drawer-actions'});
   const action=(id,icon,text,invoke,enabled=true,title=text)=>{
    const button=units.action.create(list,{id,label:icon,title,variant:'quiet',direct:true,enabled,
     onInvoke:()=>{pop.close();invoke();}}).element;
    button?.setAttribute?.('aria-label',text);
    return button;
   };
   const lead=action(collapse.id,'',collapse.label,()=>{});
   list?.firstElementChild?.classList?.add('dkds-rail-anchor');
   if(iconFrom&&typeof getComputedStyle==='function')
    list?.firstElementChild?.style?.setProperty('--dkds-unit-icon',getComputedStyle(iconFrom).getPropertyValue('--dkds-unit-icon'));
   return Object.freeze({pop,element:pop.element,action,lead,close:()=>pop.close()});
  }
  return Object.freeze({open});
 }
 // A short notice in the middle of the window.
 function showCompactAlert({units,title,message,ok,id}){
  return new Promise(resolve=>{
   let done=false;const finish=()=>{if(!done){done=true;resolve(true);}};
   const pop=units.popover.create(null,{variant:'picker',title,role:'alertdialog',className:'dkds-compact-alert',dismissOnOutside:true,onClose:finish});
   units.note.create(pop.body,{variant:'meta',className:'dkds-compact-alert-text',text:String(message||'')});
   const row=units.layout.create(pop.body,{variant:'identity',className:'dkds-compact-alert-actions'});
   units.action.create(row,{id,label:ok,variant:'primary',direct:true,onInvoke:()=>{pop.close();finish();}});
   const box=pop.element?.getBoundingClientRect?.();
   if(box)pop.reposition({point:{clientX:Math.max(8,(innerWidth-box.width)/2),clientY:Math.max(8,(innerHeight-box.height)/2-40)}});
  });
 }
 // Records in groups with a check box, child rows and filter buttons in the header.
 // A list with column heads. The user drags a head to move its column and the edge between two
 // heads to change their widths; both are kept for the next start.
 // layout: [{key,width,title}], the column with title:true shows the record name.
 function createGroupedList({units}){
  let current=null;
  function store(id,layout){
   const name='dkds.grouped-list.'+id;
   let order=layout.map(row=>row.key),widths={};
   try{
    const saved=JSON.parse(localStorage.getItem(name)||'null');
    if(Array.isArray(saved?.order)&&saved.order.length===order.length&&order.every(key=>saved.order.includes(key)))order=saved.order;
    if(saved?.widths)widths=saved.widths;
   }catch{}
   for(const row of layout)if(!(widths[row.key]>0))widths[row.key]=row.width;
   return {order,widths,save(){try{localStorage.setItem(name,JSON.stringify({order:this.order,widths:this.widths}));}catch{}}};
  }
  function place(view,cell,key){
   if(!cell)return;
   const at=view.state.order.indexOf(key);
   if(cell.style)styleSet(cell,'order',String(at));
   cell.toggleAttribute?.('data-dkds-grouped-first',at===0);
   cell.toggleAttribute?.('data-dkds-grouped-end',at===view.state.order.length-1);
   view.cells.push([cell,key]);
  }
  function arrange(view){
   view.host.parentElement?.style?.setProperty?.('--dkds-grouped-columns',
    view.state.order.map(key=>'minmax(0,'+view.state.widths[key]+'fr)').join(' '));
   const cells=view.cells;view.cells=[];
   for(const [cell,key] of cells)if(cell.isConnected)place(view,cell,key);
  }
  function heads(view){return view.state.order.map(key=>view.heads.get(key)).filter(Boolean);}
  function dragged(view,head,key,event){
   if(event.button||!event.isPrimary)return;
   const startX=event.clientX,handle=event.target.closest?.('.dkds-grouped-edge');
   const row=heads(view),index=row.indexOf(head),next=row[index+1];
   const size=handle&&next?{a:head.getBoundingClientRect().width,b:next.getBoundingClientRect().width,
    total:view.state.widths[key]+view.state.widths[view.state.order[index+1]],other:view.state.order[index+1]}:null;
   let moved=false,target=index;
   if(handle)event.preventDefault();
   const move=e=>{
    if(e.pointerId!==event.pointerId)return;
    const delta=e.clientX-startX;
    if(!moved&&Math.abs(delta)<(size?2:8))return;
    if(!moved){moved=true;try{head.setPointerCapture(event.pointerId);}catch{}}
    if(size){
     const room=size.a+size.b,width=Math.max(44,Math.min(room-44,size.a+delta));
     view.state.widths[key]=+(size.total*width/room).toFixed(4);
     view.state.widths[size.other]=+(size.total-view.state.widths[key]).toFixed(4);
     arrange(view);
     return;
    }
    head.setAttribute('data-dkds-grouped-drag','true');
    styleSet(head,'--dkds-grouped-shift',delta+'px');
    const boxes=row.map(node=>node.parentElement===view.host?node.offsetLeft+node.offsetWidth/2:0);
    const middle=boxes[index]+delta;
    target=row.filter((node,i)=>i!==index&&boxes[i]<middle).length;
    row.forEach((node,i)=>{
     node.toggleAttribute('data-dkds-grouped-before',i!==index&&target!==index&&i===(target<index?target:-1));
     node.toggleAttribute('data-dkds-grouped-after',i!==index&&target!==index&&i===(target>index?target:-1));
    });
   };
   const end=e=>{
    if(e.pointerId!==event.pointerId)return;
    for(const type of ['pointermove','pointerup','pointercancel'])window.removeEventListener(type,type==='pointermove'?move:end,true);
    head.removeAttribute('data-dkds-grouped-drag');styleSet(head,'--dkds-grouped-shift','');
    for(const node of row){node.removeAttribute('data-dkds-grouped-before');node.removeAttribute('data-dkds-grouped-after');}
    if(!moved)return;
    // The press was a drag, so the menu of the head stays closed.
    const quiet=click=>{click.preventDefault();click.stopPropagation();};
    window.addEventListener('click',quiet,{capture:true,once:true});
    setTimeout(()=>window.removeEventListener('click',quiet,true),60);
    if(e.type==='pointercancel')return;
    if(!size&&target!==index){
     view.state.order.splice(target,0,...view.state.order.splice(index,1));
     arrange(view);
    }
    view.state.save();
   };
   window.addEventListener('pointermove',move,true);
   window.addEventListener('pointerup',end,true);
   window.addEventListener('pointercancel',end,true);
  }
  return Object.freeze({
   columns(parent,{id,layout}){
    const host=units.layout.create(parent,{variant:'identity',className:'dkds-grouped-columns'});
    current={host,layout,state:store(id,layout),heads:new Map(),cells:[]};
    arrange(current);
    return host;
   },
   column(host,{key,id,label,title,active,items}){
    const view=current,button=units.action.create(host,{id,label,title,variant:'quiet',menu:true,items}).element;
    button?.classList?.add('dkds-grouped-column');
    if(active)button?.setAttribute?.('data-dkds-filtered','true');
    // A drag needs the head as a grid cell of its own: the cell also carries the edge.
    const cell=document.createElement('div'),edge=document.createElement('i');
    cell.className='dkds-grouped-head';edge.className='dkds-grouped-edge';
    if(button)cell.appendChild(button);cell.appendChild(edge);host.appendChild(cell);
    if(view.layout.find(row=>row.key===key)?.title)cell.setAttribute('data-dkds-grouped-title','true');
    view.heads.set(key,cell);place(view,cell,key);
    cell.addEventListener?.('pointerdown',event=>dragged(view,cell,key,event));
    return button;
   },
   records:parent=>units.layout.create(parent,{variant:'stack-compact',className:'dkds-grouped-records'}),
   list:parent=>units.list.create(parent,{variant:'compact'}),
   // mark: 'true', 'false' or 'mixed'. trail: one entry for each level above this record,
   // true where the line of that level goes on to a record below.
   record(list,{title,leading,mark,values=[],head=false,trail=[],attributes={},onInvoke}){
    const view=current,depth=trail.length;
    const item=list.item({leading,leadingClassName:'dkds-grouped-check',title,selected:mark==='true',
     attributes:{'aria-pressed':mark,...attributes,'data-dkds-grouped-child':depth?'true':undefined,
      'data-dkds-grouped-last':depth&&!trail[depth-1]?'true':undefined,'data-dkds-grouped-head':head?'true':undefined},onInvoke});
    if(depth)item?.style?.setProperty?.('--dkds-grouped-depth',String(depth));
    if(item?.appendChild)trail.slice(0,-1).forEach((goesOn,level)=>{
     if(!goesOn)return;
     const line=document.createElement('i');line.className='dkds-grouped-line';line.setAttribute('aria-hidden','true');
     styleSet(line,'--dkds-grouped-depth',String(level+1));item.appendChild(line);
    });
    const row=item?.querySelector?.('.dkds-list-item-content');
    if(row){
     const keys=view.layout.filter(column=>!column.title).map(column=>column.key);
     place(view,row.firstElementChild,view.layout.find(column=>column.title)?.key);
     values.forEach((value,i)=>{
      units.note.create(row,{variant:'meta',text:value||'\u00a0'});
      place(view,row.lastElementChild,keys[i]);
     });
    }
    return item;
   }
  });
 }
 // The small + and - at the end of a parameter row.
 function markRowButton(element,kind){
  element?.setAttribute?.('data-dkds-row-button',kind);
  // A row insertion is a secondary action, a removal is destructive; inherit
  // the same semantic state/disabled paint as all other actions.
  if(element?.dataset&&(kind==='add'||kind==='remove')){
   element.dataset.dkdsComponentVariant=kind==='remove'?'destructive':'secondary';
   element.dataset.dkdsComponentVariantOwner='core-component';
  }
  return element;
 }
 // 'line': title and tools share one line, the title shortens first. 'compact': 35 px title bars inside.
 function markHeader(element,kind){element?.setAttribute?.('data-dkds-header',kind);return element;}
 // A parameter field at the dense row height.
 function createCompactField(units,host,spec){
  return units.field.create(host,{...spec,className:['dkds-compact-field',spec.className].filter(Boolean).join(' ')});
 }
 // A dense number box: validate complete tokens without rewriting invalid drafts.
 // numbersOnly:false keeps other text for boxes that also take expressions.
 // On touch screens it never calls up the system keyboard: a tap opens the Core number pad, and the value
 // from the pad is written back with input and change events, then given to onCommit.
 const tr=(zh,en)=>window.DKDSLanguage?.current?.()==='en'?en:zh;
 let numericPad=null,openNumeric=null;
 function createNumericField(units,host,spec={}){
  const {onCommit,padTitle,padHost,numbersOnly=true,allowEmpty=false,...rest}=spec;
  const touch=Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
  const field=createCompactField(units,host,{...rest,kind:'input',inputMode:touch?'none':(rest.inputMode||'decimal')});
  const input=field.control;
  if(!input)return field;
  input.setAttribute?.('data-dkds-numeric','true');
  // onInput is the draft channel. Keep the original draft for validation and
  // block change/commit while invalid. Unit-aware expressions explicitly opt out.
  if(numbersOnly){
   const validate=()=>{
    const raw=String(input.value??''),next=normalizeMinus(raw);
    if(next!==raw){
     const start=input.selectionStart,end=input.selectionEnd,direction=input.selectionDirection;
     input.value=next;
     if(start!=null)input.setSelectionRange?.(start,end??start,direction||'none');
    }
    const state=numericState(next,allowEmpty);
    input.setAttribute?.('data-dkds-numeric-state',state);
    input.setCustomValidity?.(state==='valid'?'':tr('请输入完整数字，不要包含单位或分隔符。','Enter a complete number without units or separators.'));
    return state==='valid';
   };
   input.addEventListener?.('input',event=>{if(!event.isComposing)validate();},{capture:true});
   input.addEventListener?.('compositionend',validate,{capture:true});
   input.addEventListener?.('change',event=>{
    if(!validate()){event.preventDefault?.();event.stopImmediatePropagation?.();}
   },{capture:true});
   if(input.value!==''&&input.value!=null)validate();
  }
  if(touch)input.addEventListener?.('focus',()=>{
   if(input.readOnly||input.disabled)return;
   numericPad||=createNumericPad({units,tr,field:(target,options)=>createCompactField(units,target,options)});
   openNumeric?.close?.();openNumeric=null;
   const title=padTitle||field.label?.textContent||input.getAttribute('aria-label')||'';
   numericPad.open(input,title,next=>{
    input.value=next;
    for(const type of ['input','change'])input.dispatchEvent(new Event(type,{bubbles:true}));
    onCommit?.(next);
   },{host:padHost||null,allowEmpty,opened:pop=>{openNumeric=pop;},closed:pop=>{if(openNumeric===pop)openNumeric=null;}});
  });
  return field;
 }
 // Resolve only inside this particular surface and only while the user has
 // not picked another target. Replacing or dismissing a surface cancels its request.
 const pendingFocus=new WeakMap();
 function focusAfterRender(host,selector,{select=false}={}){
  if(!host?.querySelector||typeof selector!=='string'||!selector)return ()=>{};
  pendingFocus.get(host)?.();
  const doc=host.ownerDocument,view=doc?.defaultView||window;
  const nextFrame=view.requestAnimationFrame?.bind(view);
  let frame=null,stopped=false,observer=null,remaining=4,last=null;
  const stop=()=>{
   if(stopped)return;
   stopped=true;
   if(frame!=null)view.cancelAnimationFrame?.(frame);
   observer?.disconnect();
   for(const type of ['pointerdown','keydown','focusin'])doc?.removeEventListener?.(type,manual,true);
   if(pendingFocus.get(host)===stop)pendingFocus.delete(host);
  };
  function manual(event){if(event.type!=='focusin'||event.target!==last)stop();}
  function resolve(){
   if(stopped||host.isConnected===false){stop();return;}
   const node=host.querySelector(selector);
   if(!node||node.disabled||node.readOnly||node.isConnected===false||node===last||node.closest?.('[hidden],[inert]'))return;
   last=node;
   if(doc?.activeElement!==node){
    node.focus?.({preventScroll:false});
    if(!stopped&&select)node.select?.();
    if(!stopped)node.scrollIntoView?.({block:'nearest'});
   }
  }
  function tick(){
   frame=null;
   resolve();
   if(stopped||!nextFrame||--remaining<=0){stop();return;}
   frame=nextFrame(tick);
  }
  pendingFocus.set(host,stop);
  for(const type of ['pointerdown','keydown','focusin'])doc?.addEventListener?.(type,manual,true);
  if(view.MutationObserver){observer=new view.MutationObserver(resolve);observer.observe(host,{childList:true,subtree:true});}
  if(nextFrame)frame=nextFrame(tick);else tick();
  return stop;
 }
 // A field that shows content (a badge, a name) but takes no input, at the dense row height. It has the same
 // label row, height, radius and surface as the compact fields beside it.
 function createDisplayField(units,host,spec){
  return createCompactField(units,host,{...spec,kind:'display',variant:'display'});
 }
 // Layout Units write display on the element itself, so [hidden] alone does not hide them.
 const shownDisplay=new WeakMap();
 function setShown(element,shown){
  if(!element)return;
  element.hidden=!shown;
  if(!element.style)return;
  if(!shown){if(element.style.display!=='none')shownDisplay.set(element,element.style.display);styleSet(element,'display','none');}
  else if(element.style.display==='none')styleSet(element,'display',shownDisplay.get(element)||'');
 }
 // One of two forms, never both: the full one while it fits in the box, the folded one otherwise.
 function fitOrFold(box,{full,folded}){
  if(!box||!full||!folded)return;
  const apply=()=>{
   if(!box.isConnected||!box.parentElement?.clientWidth)return;
   setShown(full,true);setShown(folded,false);
   const row=box.parentElement,fits=row.scrollWidth<=row.clientWidth+1&&full.scrollWidth<=full.clientWidth+1&&
    [...row.children].every(node=>node.scrollWidth<=node.clientWidth+1);
   setShown(full,fits);setShown(folded,!fits);
  };
  apply();
  if(typeof ResizeObserver==='function'&&box.parentElement)new ResizeObserver(apply).observe(box.parentElement);
 }
 // Show another activity. On Android a window-mode activity only opens embedded, and trying the
 // window first leaves a failure status, so embedded goes first there.
 async function openActivity(activities,id){
  const embedded=async()=>{try{return await activities?.activateEmbedded?.(id)===true;}catch{return false;}};
  const normal=async()=>{try{return await activities?.activate?.(id)===true;}catch{return false;}};
  const order=window.ReactNativeWebView?[embedded,normal]:[normal,embedded];
  for(const attempt of order)if(await attempt())return true;
  return false;
 }
 // A plot window is an SVG plot with an HTML legend; this draws both into one SVG copy.
 function plotImage(host){
  const svg=[...(host?.querySelectorAll?.('svg')||[])].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
  if(!svg||!svg.clientWidth||svg.childElementCount<2)return null;
  const width=svg.clientWidth,height=svg.clientHeight,top=30,space='http://www.w3.org/2000/svg';
  const copy=svg.cloneNode(true),from=[svg,...svg.querySelectorAll('*')],to=[copy,...copy.querySelectorAll('*')];
  const keep=['fill','fill-opacity','stroke','stroke-width','stroke-opacity','stroke-dasharray','opacity','font-family','font-size','font-weight','text-anchor','dominant-baseline','display','visibility'];
  from.forEach((node,i)=>{const style=getComputedStyle(node);to[i].removeAttribute('style');for(const key of keep)styleSet(to[i],key,style.getPropertyValue(key));});
  const root=document.createElementNS(space,'svg');
  const put=(name,values,text='')=>{const node=document.createElementNS(space,name);for(const [key,value] of Object.entries(values))node.setAttribute(key,value);node.textContent=text;root.appendChild(node);};
  for(const [key,value] of Object.entries({xmlns:space,width,height:height+top,viewBox:'0 0 '+width+' '+(height+top)}))root.setAttribute(key,value);
  const entries=[...host.querySelectorAll(window.DKDSLook.part('plot-legend-item'))].map(item=>{
   const swatch=item.querySelector('.dkds-plot-legend-swatch');
   const label=item.textContent.trim();
   return {label,color:swatch?getComputedStyle(swatch).backgroundColor:'black',size:34+[...label].reduce((sum,char)=>sum+(char.charCodeAt(0)>255?12:7),0)};
  });
  let x=Math.max(8,(width-entries.reduce((sum,entry)=>sum+entry.size,0))/2);
  for(const entry of entries){
   put('line',{x1:x,x2:x+16,y1:15,y2:15,stroke:entry.color,'stroke-width':2.5});
   put('text',{x:x+21,y:19,'font-size':12,'font-family':'sans-serif',fill:getComputedStyle(host).color},entry.label);
   x+=entry.size;
  }
  for(const [key,value] of Object.entries({x:0,y:top,width,height}))copy.setAttribute(key,value);
  root.appendChild(copy);
  return root;
 }
 function pageColor(){
  const paper=getComputedStyle(document.body).backgroundColor;
  return /^rgba\(0, 0, 0, 0\)$/.test(paper)?'white':paper;
 }
 const part=name=>window.DKDSLook.part(name);
 // The two plot icons a plugin may add beside placement and file: "view" and "data".
 const plotIcon=(action,name)=>action?.element?.setAttribute?.('data-dkds-plot-icon',name);
 const api=Object.freeze({language:window.DKDSLanguage,plotIcon,part,plotImage,pageColor,openActivity,setShown,fitOrFold,markRowButton,markHeader,createCompactField,createDisplayField,createNumericField,numericState,focusAfterRender,createNumericPad,createPopoverToggle,attachBandSelect,createTree,createRailDrawer,showCompactAlert,createGroupedList});
 window.DKDSUIParts=api;
})();
