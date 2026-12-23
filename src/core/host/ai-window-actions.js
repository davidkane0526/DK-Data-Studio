// Opt-in, renderer-local presentation actions bound to live Unit controls.
// A renderer coordinate/DOM id is not an execution capability.
(()=>{
 'use strict';
 if(window.DKDSAIWindowActions)return;
 const buttons=new WeakMap(),idLike=v=>typeof v==='string'&&/^[.a-zA-Z0-9_:-]{1,160}$/.test(v);
 function bind(button,{id,activity,owner,items=[],invoke}={}){
   if(!idLike(id)||!idLike(activity)||!idLike(owner)||typeof invoke!=='function'||!Array.isArray(items)||items.length>12)
     throw Error('WINDOW_ACTION_DECLARATION_INVALID');
   const allowed=new Map();
   for(const row of items){
     if(!idLike(row?.id)||allowed.has(row.id))throw Error('WINDOW_ACTION_ITEM_INVALID');
     allowed.set(row.id,String(row.label||row.id).slice(0,96));
   }
   buttons.set(button,{id,activity,owner,allowed,invoke});
 }
 // Independent, sealed native registry. An admitted child can match only the
 // exact bundled Unit callback below. No action is advertised or transported yet.
 const topButtons=new WeakMap(),topScope=Object.freeze({
   activity:'data-center',owner:'builtin.data-center',id:'data-center.selection.multi',items:Object.freeze(['enable','disable']),domId:'dcMultiSelectBtn'
 });
 let focusEpoch=0,registered=false,admitted=false,retired=false;
 function trackNativeChild(){
   if(registered)return;
   registered=true;
   // The ordinary script loads before the Tauri host adapter; arm only from
   // the later scoped Unit binding, never just from the URL or an attribute.
   void window.DKDSTauriActivityHost?.observationEligible?.then(ok=>{
     if(ok===true&&!retired)admitted=true;
   },()=>{});
   for(const event of ['focus','blur'])window.addEventListener(event,()=>{focusEpoch++;});
   document.addEventListener('visibilitychange',()=>{focusEpoch++;});
   window.addEventListener('pagehide',()=>{focusEpoch++;admitted=false;retired=true;},{once:true});
 }
 function bindNativeTop(button,{id,activity,owner,items,invoke}={}){
   if(window.DKDSTauriActivityHost?.child!==true||window.electronAPI?.aiControlWindows||
      owner!==topScope.owner||activity!==topScope.activity||id!==topScope.domId||
      !Array.isArray(items)||items.length!==2||items[0]?.id!==topScope.items[0]||items[1]?.id!==topScope.items[1]||
      typeof invoke!=='function'||topButtons.has(button))return false;
   trackNativeChild();
   topButtons.set(button,Object.freeze({invoke}));
   return true;
 }
 function prepareNativeTop(request,readScope,isCurrent){
   if(!admitted||!request||Object.keys(request).sort().join(',')!=='actionId,controlRef,itemId'||
      request.actionId!==topScope.id||!topScope.items.includes(request.itemId)||
      typeof request.controlRef!=='string'||!/^c[1-9][0-9]{0,11}$/.test(request.controlRef)||
      typeof readScope!=='function'||typeof isCurrent!=='function')return null;
   const captured=readScope(),epoch=focusEpoch,controlRef=request.controlRef,item=request.itemId;
   if(!captured?.project||!captured.tab||captured.owner!==topScope.owner||captured.activity!==topScope.activity)return null;
   const {project,tab,owner,activity}=captured;
   function live(){
     const now=readScope();
     return isCurrent()&&focusEpoch===epoch&&document.hasFocus()&&document.visibilityState==='visible'&&
       now?.project===project&&now.tab===tab&&now.owner===owner&&now.activity===activity;
   }
   const geometry=window.DKDSAIControls;
   function find(){
     if(!live()||document.querySelectorAll('[id="dcMultiSelectBtn"]').length!==1)return null;
     return geometry?.find(['data-action-id'],[topScope.domId],node=>node.id===topScope.domId&&
       topButtons.has(node)&&geometry.identity(node).ref===controlRef);
   }
   const signature=hit=>{
     if(!hit?.point||!hit.bounds)return null;
     const hitbox=[hit.point.x,hit.point.y,hit.bounds.x,hit.bounds.y,hit.bounds.width,hit.bounds.height];
     return hitbox.every(Number.isFinite)?hitbox:null;
   };
   const start=find(),initialHitbox=signature(start);
   if(!initialHitbox||typeof MutationObserver!=='function')return null;
   const original=topButtons.get(start.node);
   let used=false,changed=false,timer;
   const monitor=new MutationObserver(records=>{if(records.length)changed=true;});
   monitor.observe(start.node,{attributes:true,attributeFilter:['id','aria-pressed','disabled','aria-disabled','data-action-id']});
   const cancel=()=>{used=true;clearTimeout(timer);monitor.disconnect();};
   const target=()=>{
     if(used||changed||monitor.takeRecords().length){changed=true;return null;}
     const hit=find();
     const currentHitbox=signature(hit);
     if(hit?.node!==start.node||topButtons.get(hit.node)!==original||
        !currentHitbox?.every((value,index)=>value===initialHitbox[index])){
       changed=true;
       return null;
     }
     return {...hit,press:false};
   };
   timer=setTimeout(cancel,4200);
   let presentStarted=false;
   return Object.freeze({target,cancel,async present(awaitNativeCommit){
     if(presentStarted||typeof awaitNativeCommit!=='function'||!target())return denied('WINDOW_ACTION_TARGET_CHANGED');
     presentStarted=true;
     const presence=window.DKDSAiPresence;
     if(!presence?.run){cancel();return denied('WINDOW_ACTION_ARRIVAL_REQUIRED');}
     try{
       return await presence.run('ui.action.invoke',{id:topScope.id,itemId:item},false,async()=>{
         // Native's prepare ACK may only be emitted from this hook, after
         // local visible arrival. Native commit remains a distinct one-use phase.
         if(!target()||await awaitNativeCommit()!==true||!target())return denied('WINDOW_ACTION_TARGET_CHANGED');
         cancel();
         return original.invoke(item)===true?{ok:true,result:{enabled:item==='enable'}}:denied('WINDOW_ACTION_REJECTED');
       },'ai-agent',null,null,target,{requireArrival:true});
     }finally{cancel();}
   }});
 }
 function describe(node){
   const row=buttons.get(node);
   return row?{tool:'ui.action.invoke',id:row.id,activityId:row.activity,items:[...row.allowed].map(([id,label])=>({id,label}))}:null;
 }
 function localTarget(request,currentScope){
   const geometry=window.DKDSAIControls,current=currentScope?.();
   if(!current||!document.hasFocus()||document.visibilityState!=='visible'||
      geometry?.frame().id!==request.windowId||current.tab!==request.tab||current.project!==request.project||
      current.activity!==request.activityId||current.owner!==request.owner)return null;
   const hit=geometry.find(['data-action-id'],[request.actionId],node=>{
     const row=buttons.get(node);if(!row||row.owner!==current.owner||row.activity!==current.activity)return false;
     if(row.allowed.size?!row.allowed.has(request.itemId):!!request.itemId)return false;
     return geometry.identity(node).ref===request.controlRef;
   });
   return hit&&{...hit,press:false,row:buttons.get(hit.node)};
 }
 function receipt(value){
   if(value===false)return null;
   if(!value||typeof value!=='object'||Array.isArray(value))return {};
   return Object.fromEntries(Object.entries(value).slice(0,12).filter(([k,v])=>idLike(k)&&(idLike(v)||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))));
 }
 const denied=(code)=>({ok:false,code});
 async function invoke(args,getScope,source){
   const bridge=window.electronAPI?.aiControlWindows;
   if(!bridge?.prepareAction||!bridge?.commitAction)
     return window.DKDSTauriTopObservation?.invoke?.(args,getScope)??denied('WINDOW_ACTIONS_UNAVAILABLE');
   if(![args.id,args.activityId,args.windowId,args.controlRef].every(idLike)||!/^renderer-/.test(args.windowId)||!/^c\d+$/.test(args.controlRef)||
      (args.itemId!==undefined&&!idLike(args.itemId)))return denied('WINDOW_ACTION_TARGET_REQUIRED');
   const scope=getScope?.();
   if(!scope?.tab||!scope?.project)return denied('WINDOW_ACTION_PROJECT_CHANGED');
   let prepared;
   try{
     prepared=await bridge.prepareAction({windowId:args.windowId,controlRef:args.controlRef,activityId:args.activityId,actionId:args.id,itemId:args.itemId||'',
       scope:{tab:scope.tab,project:scope.project},source});
     if(prepared?.state!=='prepared')return denied(prepared?.code||'WINDOW_ACTION_UNAVAILABLE');
     const now=getScope?.();
     const stillCurrent=now?.tab===scope.tab&&now?.project===scope.project;
     return await bridge.commitAction({id:prepared.id,approve:stillCurrent});
   }catch{
     return denied(prepared?.state==='prepared'?'WINDOW_ACTION_OUTCOME_UNKNOWN':'WINDOW_ACTION_UNAVAILABLE');
   }
 }
 const routes=(name,args)=>name==='ui.action.invoke'&&(args?.windowId!==undefined||args?.controlRef!==undefined);
 function tool(action,schema,host){
   return {...action,title:'Invoke UI action',
     description:'Invoke a registered Core/SDK action. For a dedicated window pass the measured windowId, controlRef, activityId and itemId from the control’s invoke descriptor. Never send coordinates.',
     inputSchema:schema({activityId:{type:'string'},id:{type:'string'},itemId:{type:'string'},windowId:{type:'string'},controlRef:{type:'string'}},['id']),
     handler:(args,context)=>{
       if(!routes('ui.action.invoke',args))return action.handler(args);
       const still=host().captureAiWindowScope?.();
       return invoke(args,()=>!still||still()?host().aiWindowScope?.():null,context?.source);
     }};
 }
 window.DKDSAIWindowActions=Object.freeze({bind,bindNativeTop,prepareNativeTop,describe,localTarget,receipt,invoke,routes,tool});
})();
