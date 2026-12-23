// Shows when the built-in AI or an MCP client is operating this window:
// light along the screen edges, and a glowing touch point that leaves a trail.
// It only draws. It never takes clicks, and a failure here never blocks a call.
// In the Android app the page does not draw: it reports to the native shell, which
// plays this same file in a layer over the whole screen.
(()=>{
 'use strict';
 if(window.DKDSAiPresence)return;
 // The light stays between steps: it goes out only after the AI has done nothing for this long.
 const IDLE_MS=20000,HIDE_MS=700,TRAIL_MS=1000,MAX_TRAVEL_MS=480,PAUSE_MS=140,MAX_STEPS=40,STEP_HOOK_MS=4000,STOP=/(^|[.\-_])(stop|abort|cancel|emergency)/i;
 const UI_TOOLS=new Set(['ui.activity.activate','ui.action.invoke','ui.surface.invoke','project.new','project.switch','project.save','history.undo','history.redo']);
 const styleSet=(element,property,value)=>window.DKDSStyleGate.set(element,property,value,{owner:'core.ai-presence',component:'ai-presence',kind:'motion',source:'src/core/host/ai-presence.js'});
 const reduced=()=>window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches===true;
 let root=null,point=null,canvas=null,pen=null,frame=0,idleTimer=0,hideTimer=0,active=0;
 let at=null,travel=null,trail=[],legs=0,related=null;
 let lit=false,sequence=0,runs=0,dispatching=null,badge=null;
 const activeRuns=new Map(),recent=[];
 const controls=()=>window.DKDSAIControls;
 const beforeVisible=()=>document.visibilityState==='visible';
 function boundedName(v){return String(v||'').replace(/[^a-zA-Z0-9_.:-]/g,'').slice(0,100);}
 function caption(op){const side=op.mode==='other-window'?'主窗口':op.mode==='ui'?'界面':'后台';return (op.source.startsWith('mcp')?'MCP':'AI')+' · '+op.id+' · '+
   ({start:op.mode==='other-window'?'主窗口处理中':op.mode==='background'?'后台处理中':'开始',target:op.mode==='other-window'?'操作主窗口':'界面操作',background:op.mode==='other-window'?'主窗口后台':'后台（没有可见目标）',
     done:side+'完成',error:side+'未完成',pending:side+'等待',cancelled:side+'已取消'}[op.phase]||op.phase);}
 function visualState(status){if(!status)return;
   if(shell()){send({kind:'status',text:caption(status),phase:status.phase});return;}
   if(!root)return;badge.textContent=caption(status);root.dataset.phase=status.phase;
 }
 function emit(op,phase,detail={}){
   try{
     Object.assign(op,{phase},detail);const {id,source,operationId,mode}=op;
     const event={operationId,id,source,phase,mode,windowId:controls()?.frame().id||'',at:Date.now()};
     if(op.target)event.target={...op.target};if(op.reason)event.reason=op.reason;
     recent.push(event);if(recent.length>64)recent.shift();
     window.dispatchEvent(new CustomEvent('dkds:ai-operation',{detail:event}));
     if(!location.pathname.endsWith('/plugin-window/index.html'))window.electronAPI?.aiControlWindows?.announce?.(event);
     const live=[...activeRuns.values()].filter(r=>r!==op);
     if(beforeVisible())visualState(live.length&&['done','error','pending','cancelled'].includes(phase)?live.at(-1):op);
   }catch(error){console.warn('[AI] scope display',error);}
 }
 function resetPoint(){if(!root||travel)return;point.hidden=true;at=null;trail=[];}
 function background(op,reason){op.target=null;emit(op,'background',{mode:'background',reason});
   if(![...activeRuns.values()].some(other=>other!==op&&other.mode==='ui')){
     if(shell())send({kind:'clear-point'});else resetPoint();}
 }
 function about(op,hit){
   const {ref,role,name}=controls().identity(hit.node);
   emit(op,'target',{mode:'ui',reason:'',target:{ref,role,name,point:hit.point,bounds:hit.bounds,space:'renderer-layout-viewport-css-px'}});
 }

 const waiting=new Map(),stage=window.DKDSAiStageMode===true;
 const send=data=>window.ReactNativeWebView.postMessage(JSON.stringify({type:'dkdsAi',...data}));
 const shell=()=>!stage&&window.DKDSAiNative===true&&!!window.ReactNativeWebView;

 function build(){
  if(root?.isConnected)return;
  root=document.createElement('div');
  root.className='dkds-ai-presence';
  for(const side of ['top','right','bottom','left']){
   const edge=document.createElement('div');edge.className='dkds-ai-edge';edge.dataset.side=side;
   edge.appendChild(document.createElement('i'));root.appendChild(edge);
  }
  canvas=document.createElement('canvas');canvas.className='dkds-ai-trail';pen=canvas.getContext('2d');
  point=document.createElement('div');point.className='dkds-ai-point';point.hidden=true;
  badge=document.createElement('div');badge.className='dkds-ai-status';badge.setAttribute('role','status');badge.setAttribute('aria-live','polite');badge.setAttribute('aria-atomic','true');
  root.append(canvas,point,badge);document.body.appendChild(root);
 }
 function show(){
  lit=true;
  if(shell()){clearTimeout(idleTimer);send({kind:'on'});return;}
  build();clearTimeout(idleTimer);clearTimeout(hideTimer);
  root.hidden=false;void root.offsetWidth;root.dataset.on='true';
 }
 function fade(){
  if(!root)return;
  root.dataset.on='false';
  hideTimer=setTimeout(()=>{
   if(active)return;
   root.hidden=true;point.hidden=true;at=null;travel=null;trail=[];
   cancelAnimationFrame(frame);frame=0;
  },HIDE_MS);
 }
 function idle(){
  clearTimeout(idleTimer);clearTimeout(hideTimer);
  idleTimer=setTimeout(()=>{
   if(active||!lit)return;
   lit=false;
   if(shell())send({kind:'off'});else fade();
  },IDLE_MS);
 }

 // --- Where is the AI about to touch? Only a control that is really visible. ---
 // A workflow plugin may say which of its controls a command really operates:
 // presenceTarget(commandId, input) returns {target, press} or null for none.
 // press:false points at the control without pressing it. An absent target stays background-only.
 function pointed(id,args){
  if(UI_TOOLS.has(id))return undefined;
  try{
   const flow=window.DKDSCapabilities?.localProxy?.('studio.workflow');
   if(typeof flow?.presenceTarget!=='function')return undefined;
   const command=id==='commands.run'?String(args.id||''):id,input=id==='commands.run'?args.payload||{}:args;
   const value=flow.presenceTarget(command,input);
   if(value===null)return null;
   // {steps:[{target,press}]} walks several controls in order. Before each stop the plugin may
   // prepare the view (presenceStep: open a tab, scroll the control in); after it lands the plugin
   // may show the change (presenceArrived: type the new value). Both are display only.
   if(value&&Array.isArray(value.steps)&&value.steps.length){
    const steps=value.steps.slice(0,MAX_STEPS).filter(step=>step&&typeof step.target==='string'&&step.target)
     .map(step=>({target:step.target,press:step.press!==false}));
    if(steps.length)return {target:steps[0].target,press:steps[0].press,steps,flow,command,input};
   }
   if(value&&typeof value.target==='string'&&value.target)return {target:value.target,press:value.press!==false};
  }catch(error){console.warn('[AI] AI presence target',error);}
  return undefined;
 }
 // A plugin hook that never answers must not hold the command back.
 function bounded(value){
  let timer;return Promise.race([Promise.resolve(value),new Promise(resolve=>{timer=setTimeout(resolve,STEP_HOOK_MS);})]).finally(()=>clearTimeout(timer));
 }
 async function walk(op,hint){
  const {flow,command,input}=hint;
  for(const [index,step] of hint.steps.entries()){
   try{
    if(typeof flow.presenceStep==='function')await bounded(flow.presenceStep(command,input,index));
    const hit=controls().find(['data-dkds-ai-target'],[step.target]);
    if(hit)await indicate(op,hit,step.press);
    else background(op,'unmounted-or-obscured');
    if(typeof flow.presenceArrived==='function')await bounded(flow.presenceArrived(command,input,index));
   }catch(error){console.warn('[AI] AI presence step',error);}
  }
 }
 function nativeKey(id,args){
  if(id==='project.new')return 'header:new';
  if(id==='history.undo')return 'header:undo';
  if(id==='history.redo')return 'header:redo';
  if(id==='ui.activity.activate')return 'activity:'+args.id;
  if(id==='ui.action.invoke')return args.itemId?'item:'+encodeURIComponent(args.id)+'/'+encodeURIComponent(args.itemId):'action:'+args.id;
  if(id==='ui.surface.invoke')return 'surface:'+args.id;
  return '';
 }
 // --- Touch point and trail ---
 function place(){styleSet(point,'transform','translate3d('+at.x.toFixed(1)+'px,'+at.y.toFixed(1)+'px,0)');}
 function moveTo(spot,done,observe=null){
  if(travel){const previous=travel;travel=null;previous.done(false);}
  const first=!at;
  at=at||{x:innerWidth/2,y:innerHeight*.62};
  point.hidden=false;place();
  if(reduced()){at={...spot};place();done(true);return;}
  const from={...at},dx=spot.x-from.x,dy=spot.y-from.y,far=Math.hypot(dx,dy);
  if(far<3){done(true);return;}
  // No two journeys look the same: the bend, its side and the hand's sway vary a little.
  const bend=Math.min(110,far*(.1+Math.random()*.14))*(Math.random()<.5?1:-1),sway=Math.min(5,far*.012)*(Math.random()<.5?1:-1);
  travel={from,to:spot,done,observe,leg:++legs,seen:0,start:performance.now(),ms:Math.min(MAX_TRAVEL_MS,first?320:180+far*.4),
   nx:-dy/far,ny:dx/far,sway,mid:{x:(from.x+spot.x)/2-dy/far*bend,y:(from.y+spot.y)/2+dx/far*bend}};
  if(!frame)frame=requestAnimationFrame(draw);
 }
 function along(trip,t){
  const k=t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2,q=1-k,shake=trip.sway*Math.sin(k*Math.PI*2)*Math.sin(k*Math.PI);
  return {x:q*q*trip.from.x+2*q*k*trip.mid.x+k*k*trip.to.x+trip.nx*shake,y:q*q*trip.from.y+2*q*k*trip.mid.y+k*k*trip.to.y+trip.ny*shake};
 }
 // Slow is broad and violet-blue, fast is fine and cyan, like a pen stroke.
 function tint(speed,light){
  const f=Math.min(1,speed/2.6),mix=(x,y)=>Math.round(x+(y-x)*f),lift=v=>Math.round(v+(255-v)*light);
  return [lift(mix(109,34)),lift(mix(84,211)),lift(mix(246,238))].join(',');
 }
 function ribbon(points,now,scale,alpha,light){
  const left=[],right=[],last=points.length-1;
  points.forEach((p,i)=>{
   const from=points[Math.max(0,i-1)],to=points[Math.min(last,i+1)],dx=to.x-from.x,dy=to.y-from.y,len=Math.hypot(dx,dy)||1;
   const life=Math.max(0,1-(now-p.now)/TRAIL_MS),half=scale*p.width*life*Math.min(1,(i+1)/6)/2;
   left.push([p.x-dy/len*half,p.y+dx/len*half]);right.push([p.x+dy/len*half,p.y-dx/len*half]);
  });
  const head=points[last],tail=points[0],vx=head.x-tail.x,vy=head.y-tail.y,size=vx*vx+vy*vy||1;
  const paint=pen.createLinearGradient(tail.x,tail.y,head.x,head.y),every=Math.max(1,Math.floor(last/10));
  let stop=0;
  for(let i=0;i<=last;i+=every){
   const p=points[i],life=Math.max(0,1-(now-p.now)/TRAIL_MS);
   stop=Math.min(1,Math.max(stop,((p.x-tail.x)*vx+(p.y-tail.y)*vy)/size));
   paint.addColorStop(stop,'rgba('+tint(p.speed,light)+','+(alpha*life).toFixed(3)+')');
  }
  pen.fillStyle=paint;pen.beginPath();
  for(const [i,[x,y]] of left.concat(right.reverse()).entries())i?pen.lineTo(x,y):pen.moveTo(x,y);
  pen.closePath();pen.fill();
 }
 function draw(now){
  frame=0;
  if(travel?.observe){
   const p=travel.observe();
   if(!p){const end=travel.done;travel=null;point.hidden=true;at=null;trail=[];end(false);}
   else if(Math.hypot(p.x-travel.to.x,p.y-travel.to.y)>.5){travel.to=p;travel.mid={x:(travel.from.x+p.x)/2,y:(travel.from.y+p.y)/2};}
  }
  if(travel){
   const t=Math.min(1,Math.max(0,(now-travel.start)/travel.ms)),step=Math.min(.05,8/travel.ms);
   // Sample evenly in time, so the stroke stays smooth on slow screens as well.
   while(travel.seen<t){
    const next=Math.min(t,travel.seen+step),p=along(travel,next),before=trail.at(-1),same=before?.leg===travel.leg;
    const raw=same?Math.hypot(p.x-before.x,p.y-before.y)/Math.max(1,(next-travel.seen)*travel.ms):0;
    const speed=same?before.speed*.7+raw*.3:raw;
    trail.push({...p,leg:travel.leg,speed,width:3.2+8.8/(1+speed*1.5),now:travel.start+next*travel.ms});
    travel.seen=next;at=p;
   }
   place();
   if(t===1){const done=travel.done;travel=null;done(true);}
  }
  trail=trail.filter(item=>now-item.now<TRAIL_MS);
  const ratio=stage?Math.min(2,(devicePixelRatio||1)*(window.DKDSMobileInterfaceViewport?.visual?.()?.scale||1)):
    Math.min(1.5,devicePixelRatio||1),w=Math.round(innerWidth*ratio),h=Math.round(innerHeight*ratio);
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  pen.setTransform(ratio,0,0,ratio,0,0);pen.clearRect(0,0,innerWidth,innerHeight);
  for(const leg of new Set(trail.map(item=>item.leg))){
   const points=trail.filter(item=>item.leg===leg);
   if(points.length>2)for(const [scale,alpha,light] of [[2.6,.16,0],[1.5,.3,0],[.8,.75,.1],[.3,.9,.65]])ribbon(points,now,scale,alpha,light);
  }
  if(travel||trail.length)frame=requestAnimationFrame(draw);
 }
 function tap(spot){
  for(let i=0;i<2;i++){
   const ring=document.createElement('span');ring.className='dkds-ai-ring';
   styleSet(ring,'left',spot.x+'px');styleSet(ring,'top',spot.y+'px');styleSet(ring,'animation-delay',i*130+'ms');
   ring.addEventListener('animationend',()=>ring.remove(),{once:true});
   root.appendChild(ring);setTimeout(()=>ring.remove(),1400);
  }
 }
 // Wait briefly so the point lands before the control reacts. Timers, not frames,
 // end the wait: a hidden window draws no frames.
 function reach(hit,press=true){
  return new Promise(resolve=>{
   let ended=false;
   const finish=v=>{if(ended)return;ended=true;clearTimeout(limit);resolve(v);};
   const live=()=>controls().geometry(hit.node).point;
   const limit=setTimeout(()=>finish(false),MAX_TRAVEL_MS+PAUSE_MS+90);
   moveTo(hit.point,arrived=>{if(!arrived||ended){finish(false);return;}
    const latest=live();if(!latest){finish(false);return;}if(press)tap(latest);
    setTimeout(()=>finish(true),PAUSE_MS);
   },live);
  });
 }
 function nativeRequest(data,ms){
   return new Promise(resolve=>{
    const n=++sequence,done=value=>{clearTimeout(timer);waiting.delete(n);resolve(value);};
    const timer=setTimeout(()=>done(null),ms);waiting.set(n,done);
    try{send({...data,n});}catch{done(null);}
   });
 }
 function nativeControls(args){if(!shell())return null;
   return nativeRequest({kind:'tree',semantic:args.semantic||'',limit:Math.min(300,Math.max(1,Number(args.limit)||100))},600)
    .then(result=>result||{space:'android-window-dp',status:'unavailable',nodes:[]});
 }
 function reachShell(hit,key,press){return nativeRequest({kind:'move',key,press,x:hit?.point.x,y:hit?.point.y,
   viewport:window.DKDSMobileInterfaceViewport?.visual?.(),width:innerWidth},MAX_TRAVEL_MS+PAUSE_MS+350);}
 async function indicate(op,hit,press){
    const native=shell();
    if(!native)about(op,hit);
    const arrived=native?await reachShell(hit,'',press):await reach(hit,press);
    if(native&&arrived&&activeRuns.has(op.operationId))about(op,hit);
    if(!arrived&&activeRuns.has(op.operationId))background(op,'target-moved-or-not-presented');
    return !!arrived;
 }
 const outcome=(v,ui)=>['pending','awaiting-user'].includes(v?.state)?'pending':
   ['cancelled','aborted','canceled'].includes(v?.state)?'cancelled':ui&&v===false||v?.ok===false||v?.success===false||v?.isError===true||['failed','error','rejected'].includes(v?.state)?'error':'done';
 function visibleLocalOverlay(){
   if(!root?.isConnected||root.hidden||root.dataset.on!=='true'||!canvas?.isConnected||!pen||!badge?.textContent||!beforeVisible())return false;
   const style=getComputedStyle(root),r=root.getBoundingClientRect();
   return style.display!=='none'&&style.visibility==='visible'&&Number(style.opacity)>0&&r.width>0&&r.height>0;
 }
 async function run(id,args={},readOnly,work,source='ai-agent',preflight=null,windowScope=null,resolveTarget=null,{requireArrival=false}={}){
  const ui=UI_TOOLS.has(id),command=id==='commands.run'?args.id:id;
  const op={operationId:++runs,id:boundedName(resolveTarget&&args.id||command),source:source==='mcp-resource'?'mcp-resource':source==='mcp'?'mcp':'ai-agent',
    mode:readOnly?'background':ui?'ui':'background',target:null};
  activeRuns.set(op.operationId,op);active++;
  try{
   try{if(beforeVisible())show();}catch{}
   emit(op,'start');preflight?.();
   if(requireArrival){
    // Explicit local semantic hook: no mobile delegate, no native cursor and
    // absolutely no callback on hidden, unmatched, moved or timed-out targets.
    const target=beforeVisible()&&!readOnly&&!shell()?resolveTarget?.():null;
    let arrived=false;
    try {if(target?.press===false)arrived=await indicate(op,target,false);} catch {}
    const current=arrived&&visibleLocalOverlay()?resolveTarget?.():null;
    if(!current||current.node!==target.node||point?.hidden||!at||Math.hypot(at.x-current.point.x,at.y-current.point.y)>1){
      background(op,'required-visible-arrival-unavailable');
      const refused={ok:false,code:'WINDOW_ACTION_ARRIVAL_REQUIRED'};
      emit(op,outcome(refused,ui));return refused;
    }
   }else try{
    const hint=!readOnly?pointed(id,args):null;
    // The workflow provider owns its target names. For a multi-step walk only the
    // initial stable object is shareable; following edit indices belong to this renderer.
    // No input, output, page text, coordinates, prepare hook or click is forwarded.
    if(hint?.target&&window.electronAPI?.aiControlWindows&&!location.pathname.endsWith('/plugin-window/index.html')){
     const owner=window.DKDSPlugins?.commands?.get?.(command)?.pluginId;
     const scope=windowScope?.();
     if(owner&&scope?.tab&&scope.project&&owner===window.DKDSCapabilities?.get?.('studio.workflow')?.owner)
      window.electronAPI.aiControlWindows.announce({id:op.id,source:op.source,operationId:op.operationId,phase:'related',related:{owner,tab:scope.tab,project:scope.project,key:hint.target}});
    }
    if(!beforeVisible())background(op,'renderer-not-visible');
    else if(readOnly)background(op,'read-only');
    else {
     const urgent=[id,args.id,args.itemId].some(v=>STOP.test(String(v||'')));
     if(hint?.steps&&!urgent)await walk(op,hint);
     else {
      const hit=resolveTarget?resolveTarget():controls()?.target(id,args,hint),key=ui&&shell()&&(!args.activityId||args.activityId===window.DKDSPlugins?.activities?.active?.())?nativeKey(id,args):'';
      if(hit){const task=indicate(op,hit,hit.press!==false&&hint?.press!==false);if(!urgent)await task;}
      else if(key&&!urgent){const result=await reachShell(null,key,true);
       if(result&&typeof result==='object')emit(op,'target',{mode:'ui',target:result});
       else background(op,'no-measured-native-control');}
      else background(op,ui||hint?'no-visible-control':'no-ui-target');
     }
    }
   }catch(error){background(op,'presentation-unavailable');console.warn('[AI] AI presence',error);}
   // Attribute only synchronous synthetic clicks inside this invocation, never human input or another concurrent call.
   const previous=dispatching;let pending;
   try{dispatching=op;pending=work();}finally{dispatching=previous;}
   const result=await pending;emit(op,outcome(result,ui));return result;
  }catch(error){emit(op,error?.name==='AbortError'?'cancelled':error?.code==='FILE_GRANT_PENDING'?'pending':'error');throw error;}
  finally{activeRuns.delete(op.operationId);active--;if(lit&&!active)idle();}
 }
 document.addEventListener('click',event=>{
  const op=dispatching;if(event.isTrusted||!op||!lit)return;
  const node=event.target?.closest?.('button,[role="button"],[role="menuitem"],[data-action-id],[data-dkds-ai-target]');if(!node)return;
  const g=controls()?.geometry(node);if(g?.point&&controls().identity(node).ref!==op.target?.ref)void indicate(op,{node,...g},true);
 },true);
 document.addEventListener('visibilitychange',()=>{if(beforeVisible()&&activeRuns.size){show();visualState([...activeRuns.values()].at(-1));}});
 if(stage){
  window.DKDSAiStage=Object.freeze({
   on(from){show();if(from&&!at){at=from;point.hidden=false;place();}},
   off(){lit=false;clearTimeout(hideTimer);fade();},
   clearPoint:resetPoint,status(text,phase){build();badge.textContent=String(text||'');root.dataset.phase=String(phase||'');},
   move(spot,n,press=true){show();moveTo(spot,ok=>{if(ok&&press)tap(spot);setTimeout(()=>send({kind:'arrived',n,ok}),PAUSE_MS);});}
  });
  send({kind:'stage'});
  return;
 }
 function clearRelated(){
   if(!related)return;related=null;if(travel){const t=travel;travel=null;t.done(false);}resetPoint();
 }
 window.addEventListener('blur',clearRelated);
 function otherWindow(op){
   if(!beforeVisible()||!op)return;
   try{
    show();
    if(op.phase==='related'){
     const hit=controls()?.find(['data-dkds-ai-target'],[op.key]);
     if(!hit)return;
     clearRelated();const owner={id:op.operationId};related=owner;
     const ref=controls().identity(hit.node).ref;
     window.dispatchEvent(new CustomEvent('dkds:ai-related-control',{detail:{operationId:op.operationId,ref,point:hit.point,space:'renderer-layout-viewport-css-px',owner:'primary-kernel'}}));
     badge.textContent=(op.source==='ai-agent'?'AI':'MCP')+' · '+op.id+' · 主窗口执行 · 对应控件';root.dataset.phase='target';
     // No synthetic event, native press, tap ripple, scroll or plugin hook in this window.
     void reach(hit,false).finally(()=>{if(related===owner){related=null;resetPoint();if(owner.status)visualState(owner.status);if(!active)idle();}});
     return;
    }
    const status={...op,mode:'other-window'};
    if(related?.id===op.operationId){related.status=status;return;}
    clearRelated();resetPoint();visualState(status);if(!active)idle();
   }catch{}
 }
 window.DKDSAiPresence=Object.freeze({run,nativeControls,otherWindow,arrived:(n,result)=>waiting.get(n)?.(result),recent:()=>structuredClone(recent)});
 // ?ai-demo=1 plays the effect for review. It moves over visible controls and runs none of them.
 async function demo(){
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  for(let i=0;i<150&&!document.querySelector('[data-dkds-ai-target]');i++)await wait(100);
  await wait(1200);
  for(let round=0;round<4;round++){
   const spots=[...document.querySelectorAll('[data-action-id],[data-activity-id]')].filter(node=>controls()?.geometry(node).point)
    .map(node=>node.dataset.actionId||node.dataset.activityId);
   const step=Math.max(1,Math.floor(spots.length/6));
   for(let i=round%step;i<spots.length;i+=step){
    const id=spots[i];
    await run('ui.action.invoke',{id},false,()=>wait(350));
    await wait(350);
   }
  }
 }
 try{if(new URLSearchParams(location.search).get('ai-demo')==='1')demo().catch(error=>console.warn('[AI] AI presence demo',error));}catch{}
})();
