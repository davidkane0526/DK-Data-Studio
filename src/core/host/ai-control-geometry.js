// Read-only observations of this renderer. IDs name elements, not capabilities:
// effects and snapshots use the same hit test; execution stays in Studio Kernel.
(()=>{
 'use strict';
 if(window.DKDSAIControls)return;
 const ids=new WeakMap(),frameId='renderer-'+(globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2));
 let n=0,version=0;
 const landmarks='main,nav,aside,dialog,header,footer,form,fieldset,[role="dialog"],[role="menu"],[role="toolbar"],[role="tablist"],[role="group"],[role="region"],[role="navigation"]';
 const controls='button,a[href],input:not([type="hidden"]),textarea,select,summary,[contenteditable="true"],[tabindex]:not([tabindex="-1"]),[role="button"],[role="menuitem"],[role="tab"],[role="switch"],[role="slider"],[role="checkbox"],[role="radio"],[role="combobox"],[role="textbox"],[data-dkds-ai-target],[data-activity-id],[data-action-id],[data-surface-id],[data-workspace-action-id],[data-item-id]';
 const omit='script,template,style,noscript,option,textarea,input,[contenteditable="true"],[aria-hidden="true"],[hidden]';
 const attrs={'data-dkds-ai-target':'pluginTarget','data-dkds-kernel-action':'kernelAction','data-tab-id':'tab','data-activity-id':'activity','data-action-id':'action','data-workspace-action-id':'workspaceAction','data-surface-id':'surface','data-dkds-presentation-surface-id':'presentationSurface','data-item-id':'item','data-dkds-menu-action':'menuAction'};
 const clean=s=>String(s||'').replace(/\s+/g,' ').trim().slice(0,96);
 const ref=e=>{if(!ids.has(e))ids.set(e,'c'+(++n));return ids.get(e);};
 const bounded=(n,lo,hi,fallback)=>Number.isFinite(Number(n))?Math.min(hi,Math.max(lo,Math.floor(Number(n)))):fallback;
 function viewport(){
   const v=window.DKDSMobileInterfaceViewport?.visual?.()||window.visualViewport;
   return {space:'renderer-layout-viewport-css-px',offsetLeft:v?.offsetLeft||0,offsetTop:v?.offsetTop||0,
     width:v?.width||innerWidth,height:v?.height||innerHeight,layoutWidth:innerWidth,layoutHeight:innerHeight,
     scale:v?.scale||1,devicePixelRatio:window.devicePixelRatio||1,scrollX:window.scrollX||0,scrollY:window.scrollY||0};
 }
 function frame(){
   const host=document.documentElement.dataset.dkdsHost||'web';
   return {id:frameId,host,kind:location.pathname.endsWith('/plugin-window/index.html')?'plugin-window':'main',
     activity:clean(window.DKDSPlugins?.activities?.active?.()),topLevel:window===window.top,
     origin:{x:0,y:0,relativeTo:'this-renderer'},scope:'current-renderer-only'};
 }
 const rect=b=>({x:b.left,y:b.top,width:b.width,height:b.height});
 // A bounding box may be on screen but covered by a sheet or clipped by a scroller.
 // Return an actual hittable point, not an invisible centre behind another control.
 function geometry(e,view=viewport()){
   const none={bounds:null,point:null,visibility:'hidden'};
   if(!e?.isConnected||e.closest('[hidden],[aria-hidden="true"],[inert],.dkds-ai-presence'))return none;
   if(e.checkVisibility&&!e.checkVisibility({opacityProperty:true,visibilityProperty:true,checkOpacity:true,checkVisibilityCSS:true}))return none;
   const b=e.getBoundingClientRect(),style=getComputedStyle(e);
   if(b.width<1||b.height<1||style.visibility==='hidden'||style.visibility==='collapse'||style.display==='none'||Number(style.opacity)===0)return none;
   let l=Math.max(b.left,view.offsetLeft),r=Math.min(b.right,view.offsetLeft+view.width);
   let t=Math.max(b.top,view.offsetTop),d=Math.min(b.bottom,view.offsetTop+view.height);
   if(r<=l||d<=t)return {bounds:rect(b),point:null,visibility:'offscreen'};
   for(let p=e.parentElement;p&&p!==document.documentElement;p=p.parentElement){
     const s=getComputedStyle(p),clipX=/hidden|clip|scroll|auto/.test(s.overflowX),clipY=/hidden|clip|scroll|auto/.test(s.overflowY);
     if(!clipX&&!clipY)continue;
     const a=p.getBoundingClientRect();
     if(clipX){l=Math.max(l,a.left);r=Math.min(r,a.right);}
     if(clipY){t=Math.max(t,a.top);d=Math.min(d,a.bottom);}
     if(r<=l||d<=t)return {bounds:rect(b),point:null,visibility:'clipped'};
   }
   for(const [fx,fy] of [[.5,.5],[.2,.2],[.8,.2],[.2,.8],[.8,.8]]){
     const x=l+(r-l)*fx,y=t+(d-t)*fy,hit=document.elementFromPoint(x,y);
     if(hit&&(hit===e||e.contains(hit)))return {bounds:rect(b),point:{x,y},visibility:'visible'};
   }
   return {bounds:rect(b),point:null,visibility:'covered'};
 }
 const privateName=/password|passphrase|secret|token|api[ _-]?key|credential|one-time-code|cc-number|cc-csc|密码|令牌|密钥|验证码|凭据/i;
 function secret(e){
   if(e.matches('input[type="password"]')||e.closest('[data-sensitive],[data-private]'))return true;
   return privateName.test([e.id,e.getAttribute('name'),e.getAttribute('autocomplete'),e.getAttribute('aria-label'),
     e.getAttribute('aria-labelledby'),e.labels?.[0]&&safeWords(e.labels[0])].join(' '));
 }
 function safeName(s){
   const value=clean(s);
   // Titles can contain project paths; credentials and URL parameters are never UI names.
   return privateName.test(value)||/(?:Bearer\s+|(?:sk-|gh[pousr]_|github_pat_|AKIA)[A-Za-z0-9_-]{6,}|[A-Za-z]:[\\/]|(?:^|\s)\/(?:home|Users|mnt|private|tmp)\/|(?:file|https?):\/\/)/i.test(value)?'Protected control':value;
 }
 function safeWords(e){
   if(!e||e.matches(omit)||e.closest('[contenteditable="true"]'))return '';
   // Do not serialize editable values, selected options, data cells or subtrees.
   const w=document.createTreeWalker(e,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{acceptNode(x){
     return x.nodeType===3?NodeFilter.FILTER_ACCEPT:x.matches(omit+',select,table,[role="grid"],[role="gridcell"],output,pre,code')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_SKIP;
   }});
   let s='',x;while(s.length<96&&(x=w.nextNode()))s+=' '+x.textContent;
   return clean(s);
 }
 function bindings(e){const out={};if(secret(e))return out;
   for(const [a,k] of Object.entries(attrs)){const v=e.getAttribute(a);if(v&&v.length<=180&&safeName(v)!=='Protected control')out[k]=v;}
   if(e.id&&e.id.length<=120&&safeName(e.id)!=='Protected control')out.domId=e.id;return out;
 }
 function role(e){
   const explicit=e.getAttribute('role');if(explicit)return clean(explicit.split(' ')[0]);
   const roles={BUTTON:'button',A:'link',TEXTAREA:'textbox',SELECT:'combobox',SUMMARY:'button',NAV:'navigation',ASIDE:'complementary',HEADER:'banner',FOOTER:'contentinfo',FIELDSET:'group'};
   if(e.tagName==='INPUT'){const type=e.type;return ({checkbox:'checkbox',radio:'radio',range:'slider',number:'spinbutton',button:'button',submit:'button',reset:'button'})[type]||'textbox';}
   return roles[e.tagName]||(e.isContentEditable?'textbox':e.tagName.toLowerCase());
 }
 function label(e){
   if(secret(e))return 'Protected control';
   const linked=(e.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean)
     .map(k=>document.getElementById(k)).filter(x=>x&&!secret(x)).map(safeWords).join(' ');
   if(e.matches('[role="tab"][data-tab-id]'))return 'Project tab';
   const name=safeName(e.getAttribute('aria-label')||linked||safeWords(e.labels?.[0])||
     (e.matches('button,summary,[role="menuitem"],[role="tab"],[role="button"],a[href]')?safeWords(e):'')||Object.values(bindings(e))[0]);
   // Some components mirror the typed value into an accessibility label. Never export it.
   if(e.matches('input:not([type="password"]),textarea')&&name){const value=clean(e.value);if(value&&(name===value||value.length>5&&name.includes(value)))return 'Editable control';}
   return name;
 }
 function state(e){const out={disabled:!!(e.matches(':disabled')||e.closest('[aria-disabled="true"]')),readOnly:e.readOnly===true||e.getAttribute('aria-readonly')==='true'};
   for(const k of ['pressed','expanded','selected','checked']){const v=e.getAttribute('aria-'+k);if(['true','false','mixed'].includes(v))out[k]=v;}
   if(e.matches('input[type="checkbox"],input[type="radio"]'))out.checked=e.checked;return out;
 }
 function identity(e){return {ref:ref(e),role:role(e),name:label(e),semantic:bindings(e)};}
 function find(attributes,values,accept=()=>true){
   for(const v of values.filter(x=>typeof x==='string'&&x&&x.length<=200))
     for(const a of attributes){
       const rows=[];
       for(const node of document.querySelectorAll('['+a+'="'+CSS.escape(v)+'"]')){
         if(!accept(node)||secret(node)||state(node).disabled)continue;
         const g=geometry(node);if(g.point)rows.push({node,...g});
         if(rows.length>1)break;
       }
       // A repeated key in two visible views is ambiguous, not permission to guess.
       if(rows.length>1)return null;
       if(rows.length===1)return rows[0];
     }
   return null;
 }
 function target(id,args={},hint){
   // A different activity's action can have the same name as the mounted one.
   if(args.activityId&&args.activityId!==window.DKDSPlugins?.activities?.active?.())return null;
   if(id==='project.switch')return find(['data-tab-id'],[args.id],node=>node.matches('[role="tab"]'));
   if(['project.new','project.save','history.undo','history.redo'].includes(id))return find(['data-dkds-kernel-action'],[id]);
   if(id==='ui.activity.activate')return find(['data-activity-id'],[args.id]);
   if(id==='ui.action.invoke'){
     if(args.itemId)return find(['data-item-id'],[args.itemId],e=>e.dataset.dkdsMenuAction===args.id);
     return find(['data-action-id','data-workspace-action-id'],[args.id]);
   }
   if(id==='ui.surface.invoke')return find(['data-dkds-presentation-surface-id','data-surface-id','data-workspace-action-id'],[args.id]);
   return hint?.target?find(['data-dkds-ai-target'],[hint.target]):null;
 }
 // Flat, bounded parent edges preserve hierarchy across pages. IDs are stable for the
 // life of the element in this renderer; never plug coordinates into a mutation API.
 function snapshot(args={}){
   const view=viewport(),fr=frame(),offset=bounded(args.offset,0,50000,0),limit=bounded(args.limit,1,300,100);
   const nodes=[],parents=new Map(),rowsOnPage=new Set(),include=!!args.includeOffscreen;
   const filter=String(args.semantic||'').trim().slice(0,180),capturedAt=new Date().toISOString(),revision=++version;
   let seen=0,visited=0,scanned=0,more=false,scanLimited=false;
   const root=document.body,walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT,{acceptNode(e){
     if(++scanned>25000)return NodeFilter.FILTER_ACCEPT;
     if(e.matches('[hidden],[aria-hidden="true"],[inert],script,style,template,noscript,iframe,object,embed,option,.dkds-ai-presence,svg,canvas'))return NodeFilter.FILTER_REJECT;
     return e.matches(controls+','+landmarks)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP;
   }});
   const parent=e=>{for(let p=e.parentElement;p&&p!==root;p=p.parentElement)if(p.matches(landmarks+','+controls)&&!p.closest('[hidden],[aria-hidden="true"],[inert]'))return p;return null;};
   const matches=filter?document.querySelectorAll([...Object.keys(attrs),'id'].map(a=>'['+a+'="'+CSS.escape(filter)+'"]').join(',')).values():null;
   const next=()=>matches?matches.next().value:walker.nextNode();
   for(let e=next();e;e=next()){
     if(scanned>25000){scanLimited=true;break;}
     visited++;if(filter&&(!e.matches(controls+','+landmarks)||!Object.values(bindings(e)).includes(filter)))continue;
     const geo=geometry(e,view);
     if(geo.visibility==='hidden'||(!include&&!geo.point))continue;
     if(seen++<offset)continue;
     if(nodes.length===limit){more=true;break;}
     const p=parent(e),r={...identity(e),parentRef:p?ref(p):null,state:state(e),...geo};
     const local=fr.kind==='plugin-window'?window.DKDSAIWindowActions?.describe?.(e):null;
     if(local&&geo.point&&!r.state.disabled)r.invoke={...local,windowId:fr.id,controlRef:r.ref};
     nodes.push(r);rowsOnPage.add(r.ref);
     for(let a=p;a&&!parents.has(ref(a));a=parent(a)){const b=parent(a);parents.set(ref(a),{...identity(a),parentRef:b?ref(b):null});}
   }
   return {schema:'dkds.ui.controls.v1',frame:fr,viewport:view,revision,capturedAt,
     lifetime:'Sample only; re-read after layout, menu, zoom, scrolling, navigation or resize. Semantic actions remeasure the live target.',
     nodes,ancestors:[...parents.values()].filter(p=>!rowsOnPage.has(p.ref)),offset,nextOffset:more?offset+nodes.length:null,
     truncated:more||scanLimited,scanLimited,visited,coverage:'Mounted renderer controls only; other windows, nested documents and native views are separate coordinate spaces.'};
 }
 function registerKernel(register,getHost){
  register({id:'ui.controls.tree',domain:'ui',title:'Inspect visible control tree',description:'Get a fresh semantic control tree for this renderer with parent references, role, label, state, viewport CSS bounds and verified hit points. Other windows are not projected into it. Use registered UI actions, not coordinates, to execute. Re-read after changes.',readOnly:true,inputSchema:{type:'object',additionalProperties:false,properties:{limit:{type:'integer',minimum:1,maximum:300},offset:{type:'integer',minimum:0,maximum:50000},renderer:{type:'string',enum:['focused','current'],description:'Focused owned plugin window, or the current primary renderer. Defaults to focused on desktop.'},semantic:{type:'string',description:'Exact semantic or DOM key'},includeOffscreen:{type:'boolean'}}},handler:async(args,context)=>{
    if(args.renderer!==undefined&&!['focused','current'].includes(args.renderer))throw Error('Unknown renderer selection');
    const electron=window.electronAPI?.aiControlWindows?.inspect;
    const tauri=window.DKDSTauriTopObservation?.inspect;
    if(args.renderer!=='current'&&(electron||tauri)){
      const answer=electron?await electron({...args,source:context?.source}):await tauri(args,getHost?.());
      if(answer?.state==='observed')return {...answer.snapshot,selection:'focused',executionOwner:'primary-kernel'};
      if(answer?.state!=='use-current')return {schema:'dkds.ui.controls.v1',selection:'focused',state:'unavailable',reason:answer?.reason||'no-verified-response',frame:null,nodes:[]};
    }
    const native=await window.DKDSAiPresence?.nativeControls?.(args);
    const tree=snapshot(args);tree.selection='current';
    if(native){
      tree.native=native;tree.frame.foreground=native.foreground||'unknown';
      if(native.foreground!=='workspace'){
        // DOM hit-testing cannot see a React Native sheet above the WebView.
        const why=native.foreground==='native-sheet'?'native-sheet':'native-foreground-unverified';
        if(args.includeOffscreen){for(const node of tree.nodes){node.point=null;node.visibility=why;}}
        else {tree.nodes=[];tree.ancestors=[];tree.nextOffset=null;tree.truncated=false;}
      }
    }
    return tree;
  }});
 }
 window.DKDSAIControls=Object.freeze({snapshot,frame,geometry,identity,target,find,registerKernel});
})();
