// Focused native observation plus privately negotiated Data Center selection modes.
// No native witness, ticket, arbitrary UI target or coordinate is exposed to tools.
(()=>{
 'use strict';
 const win=window,invoke=win.__TAURI__?.core?.invoke,{protocol,hostname,pathname,port,search,hash}=win.location;
 const exactLanOwner=protocol==='http:'&&hostname==='tauri.localhost'&&pathname==='/src/index.html'&&search==='?dkdsNativeOwner=1';
 const exactStandardOwner=protocol==='http:'&&hostname==='tauri.localhost'&&pathname==='/src/index.html'&&!search&&win.__DKDSStandardPresentationMount===true;
 const canNegotiate=exactLanOwner||exactStandardOwner;
 if(win!==win.top||typeof invoke!=='function'||port||hash||(search&&!exactLanOwner)||
    !((protocol==='tauri:'&&hostname==='localhost')||(['http:','https:'].includes(protocol)&&hostname==='tauri.localhost')))return;
 if(pathname==='/src/index.html'){
   const unavailable=reason=>({state:'unavailable',reason});
   const fixed='data-center.selection.multi',activity='data-center';
   const items=Object.freeze([{id:'enable',label:'Enable multi-select'},{id:'disable',label:'Disable multi-select'}]);
   let negotiated=null,inspection=0;
   const anonymous=nonce=>typeof nonce==='string'&&/^[a-f0-9]{32}$/.test(nonce);
   const nodeRef=ref=>typeof ref==='string'&&/^c[1-9][0-9]{0,11}$/.test(ref);

   Object.defineProperty(win,'DKDSTauriTopObservation',{value:Object.freeze({
     async inspect(args,host){
       negotiated=null;const turn=++inspection;
       const current=host?.captureAiWindowScope?.(),scope=host?.aiWindowScope?.();
       if(!current?.()||!scope?.tab||!scope.project)return unavailable('no-verified-project-scope');
       try{
         const result=await invoke('activity_controls_inspect',{projectId:scope.project,tabId:scope.tab,args:{
           limit:args.limit??null,offset:args.offset??null,semantic:args.semantic??null,includeOffscreen:args.includeOffscreen===true
         }});
         const after=host?.aiWindowScope?.();
         if(turn!==inspection||!current()||after?.tab!==scope.tab||after?.project!==scope.project)
           return unavailable('project-scope-changed');
         if(result?.state!=='observed')return result;
         const {snapshot,presentationLease}=result;
         if(canNegotiate&&anonymous(presentationLease)&&snapshot?.frame?.activity===activity){
           const hits=snapshot.nodes.filter(node=>node.semantic?.staticControl===fixed&&node.role==='button'&&
             node.visibility==='visible'&&node.state?.disabled===false&&nodeRef(node.ref));
           if(hits.length===1){
             const node=hits[0],windowId=snapshot.frame.id;
             negotiated={witness:presentationLease,ref:node.ref,windowId,scope:{tab:scope.tab,project:scope.project},current,expires:performance.now()+2800};
             node.invoke={tool:'ui.action.invoke',id:fixed,activityId:activity,items:items.map(row=>({...row})),windowId,controlRef:node.ref};
           }
         }
         return {state:'observed',snapshot};
       }catch{return unavailable('native-observer-unavailable');}
     },
     ...(canNegotiate?{async invoke(args,getScope){
       const deny=code=>({ok:false,code});
       if(!negotiated||args?.id!==fixed||args?.activityId!==activity||!items.some(row=>row.id===args?.itemId)||
          args?.windowId!==negotiated?.windowId||args?.controlRef!==negotiated?.ref)return deny('WINDOW_ACTION_UNAVAILABLE');
       const lease=negotiated,item=args.itemId;negotiated=null;
       const same=getScope?.();
       if(performance.now()>lease.expires||!lease.current()||same?.tab!==lease.scope.tab||same?.project!==lease.scope.project)
         return deny('WINDOW_ACTION_PROJECT_CHANGED');
       const command=item==='enable'?'activity_presentation_enable':'activity_presentation_disable';
       try{return await invoke(command,{projectId:same.project,tabId:same.tab,
         controlRef:lease.ref,witness:lease.witness});}
       catch{return deny('WINDOW_ACTION_OUTCOME_UNKNOWN');}
     }}:{})
   })});
   return;
 }
 if(pathname!=='/src/plugin-window/index.html'||win.electronAPI?.aiControlWindows||!win.DKDSAIControls)return;
 // No timer or observation IPC before positive native Ready admission.
 let eligible=false,retired=false,busy=false,transport=false,timer,focusEpoch={},readWindowScope=()=>null;
 Object.defineProperty(win,"DKDSTauriTopPresentationChild",{value:Object.freeze({configure(read){if(typeof read==="function"&&!retired)readWindowScope=read;}})});
 const active=()=>eligible&&!retired&&document.hasFocus()&&document.visibilityState==='visible';
 const stop=()=>{clearTimeout(timer);timer=undefined;};
 const again=ms=>{if(active()&&!busy&&timer===undefined)timer=setTimeout(poll,ms);};
 const ref=v=>typeof v==='string'&&/^c[1-9][0-9]{0,11}$/.test(v);
 const roles=new Set(['button','link','textbox','checkbox','radio','slider','spinbutton','combobox','switch','tab','menuitem',
   'menuitemcheckbox','menuitemradio','summary','navigation','banner','contentinfo','main','aside','dialog','alertdialog',
   'form','group','region','toolbar','tablist','menu','listbox','option','separator','section','header','footer','control']);
 const row=(n,known,byDom,byRef)=>{
   const role=roles.has(n.role)?n.role:'control';
   // No DOM text, arbitrary accessibility label, item ID, semantic binding or user value crosses this seam.
   const registered=byRef.get(n.ref)||byDom.get(n.semantic?.domId);
   return {ref:n.ref,parentRef:known.has(n.parentRef)?n.parentRef:null,role,
     staticKey:registered?.role===role?registered.semanticId:null};
 };
 async function present(request,stillFocused){
   const validTicket=t=>typeof t==='string'&&/^[a-f0-9]{32}$/.test(t);
   if(request?.phase!=='prepare'||!validTicket(request.ticket)||!ref(request.controlRef)||
      request.actionId!=='data-center.selection.multi'||!['enable','disable'].includes(request.itemId))return;
   const ticket=request.ticket,reply=(phase,ok)=>invoke('activity_presentation_reply',{ticket,phase,ok});
   const local=readWindowScope();
   const same=()=>{const current=readWindowScope();return stillFocused()&&Array.isArray(current)&&
     current[0]===local?.[0]&&current[1]===local?.[1];};
   const scope=()=>{
     if(!same())return null;
     const [bootstrap,project]=local;
     return {project:project.host?.projectId,tab:bootstrap.projectTabId,owner:bootstrap.pluginWindow?.pluginId,activity:bootstrap.activityId};
   };
   const seal=win.DKDSAIWindowActions?.prepareNativeTop?.({
     actionId:request.actionId,itemId:request.itemId,controlRef:request.controlRef
   },scope,same);
   if(!seal){await reply('prepared',false);return;}
   let prepared=false,commitTaken=false;
   try{
     const result=await seal.present(async()=>{
       if(!same()||await reply('prepared',true)!==true)return false;
       prepared=true;
       const end=performance.now()+2400;
       while(same()&&performance.now()<end){
         const grant=await invoke('activity_presentation_take');
         if(grant){
           if(grant.phase!=='commit'||grant.ticket!==ticket)return false;
           commitTaken=true;return same()&&performance.now()<end;
         }
         await new Promise(resolve=>setTimeout(resolve,60));
       }
       return false;
     });
     if(commitTaken)await reply('finished',result?.ok===true);
     else if(!prepared)await reply('prepared',false);
   }finally{seal.cancel();}
 }
 async function poll(){
   timer=undefined;
   if(!active()||busy)return;
   busy=true;
   const started=focusEpoch,stillFocused=()=>focusEpoch===started&&active();
   try{
     if(transport){
       const task=await invoke('activity_presentation_take');
       if(task){if(stillFocused())await present(task,stillFocused);return;}
     }
     const request=await invoke('activity_controls_take');
     if(!stillFocused()||!request||typeof request.id!=='string')return;
     transport=request.presentation===true;
     if(!Array.isArray(request.registry)||request.registry.length>32)return;
     const byDom=new Map(),byRef=new Map(),filters=new Map(),keys=new Set(),missing=new Set();
     const idPattern=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
     const uniqueLiveId=domId=>document.querySelectorAll('[id="'+domId+'"]').length===1;
     // Existing signed Pulse packages have stable direct Unit action IDs but
     // generated field IDs. Resolve only the native-issued fixed Unit labels
     // on the actual Pulse Sampler page; no arbitrary selector or field value.
     const local=win.DKDSAIControls,typed=request.registry.some(r=>r?.actionId||r?.fieldLabel);
     const root=typed&&local.frame?.().activity==='pulse-sampler-tool'&&
       uniqueLiveId('pulseSamplerToolPage')?document.getElementById('pulseSamplerToolPage'):null;
     if(typed&&!root)return;
     for(const r of request.registry){
       if(!r||typeof r.semanticId!=='string'||keys.has(r.semanticId))return;
       keys.add(r.semanticId);
       const kinds=[r.domId,r.actionId,r.fieldLabel].filter(x=>typeof x==='string');
       if(kinds.length!==1)return;
       if(r.domId){
         if(!idPattern.test(r.domId)||byDom.has(r.domId))return;
         byDom.set(r.domId,r);filters.set(r.semanticId,r.domId);continue;
       }
       if(!r.semanticId.startsWith('pulse-sampler.'))return;
       let node,filter;
       if(r.actionId){
         if(!idPattern.test(r.actionId)||r.role!=='button')return;
         const matches=document.querySelectorAll('[data-action-id="'+r.actionId+'"]');
         if(matches.length>1)return;
         if(matches.length===0){missing.add(r.semanticId);continue;}
         node=matches[0];
         if(!node||!root.contains(node)||!node.matches('button[data-dkds-unit-template="action-v2"]'))continue;
         filter=r.actionId;
       }else{
         if(!r.fieldLabel||r.fieldLabel.length>32||typeof r.fieldLabelEn!=='string'||!r.fieldLabelEn||r.fieldLabelEn.length>48||
            !['spinbutton','combobox'].includes(r.role))return;
         const labels=[...root.querySelectorAll('label.dkds-field-label')].filter(l=>l.textContent===r.fieldLabel||l.textContent===r.fieldLabelEn);
         if(labels.length>1)return;
         if(labels.length===0){missing.add(r.semanticId);continue;}
         const label=labels[0],wrap=label?.closest('[data-dkds-unit-template="field-v2"]');
         node=label?.control;
         if(!wrap||!node||!root.contains(wrap)||node.parentElement!==wrap||
            !node.matches('.dkds-field-control')||label.htmlFor!==node.id||
            !idPattern.test(node.id)||!uniqueLiveId(node.id))continue;
         filter=node.id;
       }
       const identity=local.identity(node);
       if(!ref(identity?.ref)||identity.role!==r.role||byRef.has(identity.ref))return;
       byRef.set(identity.ref,r);filters.set(r.semanticId,filter);
     }
     const args=request.args;
     const exact=args.semantic?request.registry.find(r=>r.semanticId===args.semantic):null;
     const absent=exact&&missing.has(exact.semanticId);
     if(args.semantic&&(!exact||(!filters.has(exact.semanticId)&&!absent)))return;
     const s=local.snapshot({...args,semantic:exact?(filters.get(exact.semanticId)||exact.actionId||exact.fieldLabel):''});
     // A valid static control may not be mounted yet (e.g. collapsed PRIME).
     // Report a real empty observation, not an unavailable/timeout or stale
     // geometry. Ambiguous and wrong-template/owner identities still fail.
     if(absent){s.nodes=[];s.ancestors=[];s.nextOffset=null;s.truncated=false;s.scanLimited=false;}
     if(!stillFocused())return;
     const parents=s.ancestors.slice(0,160);
     const members=[...s.nodes,...parents].map(n=>n.ref);
     const known=new Set(members);
     if(known.size!==members.length||!members.every(ref))return;
     const nodeRows=s.nodes.map(n=>({...row(n,known,byDom,byRef),state:n.state,bounds:n.bounds,point:n.point,visibility:n.visibility}));
     const ancestorRows=parents.map(n=>row(n,known,byDom,byRef));
     const issuedKeys=new Set();
     // Check whole-document uniqueness, not merely the filtered page.
     if(exact?.domId&&!uniqueLiveId(exact.domId))return;
     for(const n of [...s.nodes,...parents]){
       const registered=byRef.get(n.ref)||byDom.get(n.semantic?.domId);
       if(!registered)continue;
       if(issuedKeys.has(registered.semanticId)||(registered.domId&&!uniqueLiveId(registered.domId)))return;
       issuedKeys.add(registered.semanticId);
     }
     // Do not relabel another action's matching attribute as a Pulse control.
     if(exact&&!exact.domId&&nodeRows.some(n=>n.staticKey!==exact.semanticId))return;
     const snapshot={schema:s.schema,locale:win.DKDSLanguage?.current?.()==='en'?'en':'zh-CN',frame:{kind:s.frame.kind,activity:s.frame.activity},
       viewport:{offsetLeft:s.viewport.offsetLeft,offsetTop:s.viewport.offsetTop,width:s.viewport.width,height:s.viewport.height,
         layoutWidth:s.viewport.layoutWidth,layoutHeight:s.viewport.layoutHeight,scale:s.viewport.scale,devicePixelRatio:s.viewport.devicePixelRatio,
         scrollX:s.viewport.scrollX,scrollY:s.viewport.scrollY},
       nodes:nodeRows,
       ancestors:ancestorRows,nextOffset:s.nextOffset,truncated:s.truncated,
       scanLimited:s.scanLimited};
     if(!stillFocused())return;
     await invoke('activity_controls_reply',{ticket:request.id,snapshot});
   }catch{}finally{busy=false;again(360);}
 }
 win.addEventListener('focus',()=>{focusEpoch={};again(0);});
 win.addEventListener('blur',()=>{focusEpoch={};stop();});
 document.addEventListener('visibilitychange',()=>{focusEpoch={};if(active())again(0);else stop();});
 win.addEventListener('pagehide',()=>{focusEpoch={};retired=true;stop();},{once:true});
 void win.DKDSTauriActivityHost?.observationEligible?.then(allowed=>{
   if(allowed===true&&!retired){eligible=true;again(0);}
 });
})();
