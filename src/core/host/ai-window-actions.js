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
   if(!bridge?.prepareAction||!bridge?.commitAction)return denied('WINDOW_ACTIONS_UNAVAILABLE');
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
 window.DKDSAIWindowActions=Object.freeze({bind,describe,localTarget,receipt,invoke,routes,tool});
})();
