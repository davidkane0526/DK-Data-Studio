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
 const UI_TOOLS=new Set(['ui.activity.activate','ui.action.invoke','ui.surface.invoke']);
 const styleSet=(element,property,value)=>window.DKDSStyleGate.set(element,property,value,{owner:'core.ai-presence',component:'ai-presence',kind:'motion',source:'src/core/host/ai-presence.js'});
 const reduced=()=>window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches===true;
 let root=null,point=null,canvas=null,pen=null,frame=0,idleTimer=0,hideTimer=0,active=0,uiCalls=0;
 let at=null,travel=null,trail=[],legs=0;
 let lit=false,sequence=0;
 const waiting=new Map(),stage=window.DKDSAiStageMode===true;
 const send=data=>window.ReactNativeWebView.postMessage(JSON.stringify({type:'dkdsAi',...data}));
 const shell=()=>!stage&&window.DKDSAiNative===true&&!!window.ReactNativeWebView;

 function build(){
  if(root?.isConnected)return;
  root=document.createElement('div');
  root.className='dkds-ai-presence';root.setAttribute('aria-hidden','true');
  for(const side of ['top','right','bottom','left']){
   const edge=document.createElement('div');edge.className='dkds-ai-edge';edge.dataset.side=side;
   edge.appendChild(document.createElement('i'));root.appendChild(edge);
  }
  canvas=document.createElement('canvas');canvas.className='dkds-ai-trail';pen=canvas.getContext('2d');
  point=document.createElement('div');point.className='dkds-ai-point';point.hidden=true;
  root.append(canvas,point);document.body.appendChild(root);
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
 function centre(node){
  const box=node?.getBoundingClientRect?.();
  if(!box||box.width<2||box.height<2||getComputedStyle(node).visibility==='hidden')return null;
  const x=box.left+box.width/2,y=box.top+box.height/2;
  const view=window.DKDSMobileInterfaceViewport?.visual?.();
  const left=view?.offsetLeft||0,top=view?.offsetTop||0, right=left+(view?.width||innerWidth),bottom=top+(view?.height||innerHeight);
  return x<left||y<top||x>right||y>bottom?null:{x,y};
 }
 function find(attributes,values){
  for(const raw of values){
   const value=String(raw||'');if(!value)continue;
   for(const name of attributes)
    for(const node of document.querySelectorAll('['+name+'="'+CSS.escape(value)+'"]')){
     const spot=centre(node);if(spot)return spot;
    }
  }
  return null;
 }
 // A workflow plugin may say which of its controls a command really operates:
 // presenceTarget(commandId, input) returns {target, press} or null for none.
 // press:false points at the control without pressing it. Anything else falls back to the guess below.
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
 function target(id,args,hint){
  if(id==='ui.activity.activate')return find(['data-activity-id'],[args.id]);
  if(id==='ui.action.invoke')return find(['data-action-id','data-workspace-action-id','data-item-id','id'],[args.itemId,args.id]);
  if(id==='ui.surface.invoke')return find(['data-surface-id','data-action-id','data-workspace-action-id','id'],[args.id]);
  if(hint!==undefined)return hint?find(['data-dkds-ai-target'],[hint.target]):null;
  const input=id==='commands.run'?args.payload||{}:args,page=input.pageId||input.testId||'';
  return page?find(['data-dkds-ai-target'],['run:'+page,page]):null;
 }
 // A plugin hook that never answers must not hold the command back.
 function bounded(value){
  return Promise.race([Promise.resolve(value),new Promise(resolve=>setTimeout(resolve,STEP_HOOK_MS))]);
 }
 async function walk(hint){
  const {flow,command,input}=hint;
  for(const [index,step] of hint.steps.entries()){
   try{
    if(typeof flow.presenceStep==='function')await bounded(flow.presenceStep(command,input,index));
    const spot=find(['data-dkds-ai-target'],[step.target]);
    if(shell())await reachShell(spot,'step:'+step.target);
    else if(spot)await reach(spot,step.press);
    if(typeof flow.presenceArrived==='function')await bounded(flow.presenceArrived(command,input,index));
   }catch(error){console.warn('[AI] AI presence step',error);}
  }
 }

 // Names the native shell uses for its own buttons in the header and status bar.
 function nativeKey(id,args){
  if(id==='ui.activity.activate')return 'activity:'+args.id;
  if(id==='ui.action.invoke')return 'action:'+args.id;
  if(id==='ui.surface.invoke')return 'surface:'+args.id;
  return 'tool:'+(id==='commands.run'?args.id:id);
 }

 // --- Touch point and trail ---
 function place(){styleSet(point,'transform','translate3d('+at.x.toFixed(1)+'px,'+at.y.toFixed(1)+'px,0)');}
 function moveTo(spot,done){
  const first=!at;
  at=at||{x:innerWidth/2,y:innerHeight*.62};
  point.hidden=false;place();
  if(reduced()){at={...spot};place();done();return;}
  const from={...at},dx=spot.x-from.x,dy=spot.y-from.y,far=Math.hypot(dx,dy);
  if(far<3){done();return;}
  // No two journeys look the same: the bend, its side and the hand's sway vary a little.
  const bend=Math.min(110,far*(.1+Math.random()*.14))*(Math.random()<.5?1:-1),sway=Math.min(5,far*.012)*(Math.random()<.5?1:-1);
  travel={from,to:spot,done,leg:++legs,seen:0,start:performance.now(),ms:Math.min(MAX_TRAVEL_MS,first?320:180+far*.4),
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
   if(t===1){const done=travel.done;travel=null;done();}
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
 function reach(spot,press=true){
  return new Promise(resolve=>{
   const limit=setTimeout(resolve,MAX_TRAVEL_MS+PAUSE_MS);
   moveTo(spot,()=>{if(press)tap(spot);setTimeout(()=>{clearTimeout(limit);resolve();},PAUSE_MS);});
  });
 }

 function reachShell(spot,key){
  return new Promise(resolve=>{
   const n=++sequence,done=()=>{clearTimeout(limit);waiting.delete(n);resolve();};
   const limit=setTimeout(done,MAX_TRAVEL_MS+PAUSE_MS+250);
   waiting.set(n,done);
   send({kind:'move',n,key,x:spot?.x,y:spot?.y,viewport:window.DKDSMobileInterfaceViewport?.visual?.(),width:innerWidth});
  });
 }

 async function run(id,args,readOnly,work){
  // Reading data is not operating the interface: it keeps a running glow alive, nothing more.
  if(readOnly){
   if(lit&&!active)idle();
   return work();
  }
  const ui=UI_TOOLS.has(id);
  active++;if(ui)uiCalls++;
  try{
   try{
    if(document.visibilityState==='visible'){
     show();
     const hint=pointed(id,args||{}),spot=target(id,args||{},hint);
     // Stops and measurement commands are never held back by the animation.
     const name=[id,args?.id,args?.itemId].map(value=>String(value||'')).join(' ');
     if(hint?.steps&&!name.split(' ').some(part=>STOP.test(part)))await walk(hint);
     // A plugin command that presses a control waits for the press, as a UI command does, so touch and action line up.
     else if(spot||shell()){const arrived=shell()?reachShell(spot,nativeKey(id,args||{})):reach(spot,hint?.press!==false);if((ui||hint?.press===true&&!!spot)&&!name.split(' ').some(part=>STOP.test(part)))await arrived;}
    }
   }catch(error){console.warn('[AI] AI presence',error);}
   return await work();
  }finally{active--;if(ui)uiCalls--;if(lit&&!active)idle();}
 }
 // Clicks a UI command makes itself are shown too. Real user input is trusted and ignored.
 document.addEventListener('click',event=>{
  if(event.isTrusted||!uiCalls||!lit)return;
  const spot=centre(event.target);
  if(shell()){if(spot)void reachShell(spot,'');return;}
  if(spot&&!(at&&Math.hypot(at.x-spot.x,at.y-spot.y)<6))moveTo(spot,()=>tap(spot));
 },true);
 if(stage){
  window.DKDSAiStage=Object.freeze({
   on(from){show();if(from&&!at){at=from;point.hidden=false;place();}},
   off(){lit=false;clearTimeout(hideTimer);fade();},
   move(spot,n){show();moveTo(spot,()=>{tap(spot);setTimeout(()=>send({kind:'arrived',n}),PAUSE_MS);});}
  });
  send({kind:'stage'});
  return;
 }
 window.DKDSAiPresence=Object.freeze({run,arrived:n=>waiting.get(n)?.()});
 // ?ai-demo=1 plays the effect for review. It moves over visible controls and runs none of them.
 async function demo(){
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  for(let i=0;i<150&&!document.querySelector('[data-dkds-ai-target]');i++)await wait(100);
  await wait(1200);
  for(let round=0;round<4;round++){
   const spots=[...document.querySelectorAll('[data-action-id],[data-activity-id]')].filter(centre)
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
