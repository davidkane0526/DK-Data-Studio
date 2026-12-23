// Offline end-to-end: real Studio page, real Kernel/Agent and MCP request handlers.
// Transport of the model's two replies (not the Studio actions) is a fixture.
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=process.cwd(),out=process.env.OUTPUT,origin='http://127.0.0.1:4173';
async function profile(browser,touch){
 const page=await browser.newPage({viewport:touch?{width:390,height:844}:{width:1360,height:880},hasTouch:touch,isMobile:touch,deviceScaleFactor:touch?2:1});
 const errors=[],network=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url()),file=path.resolve(root,'.'+decodeURIComponent(u.pathname));
  if(u.origin!==origin||!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile()){if(u.origin!==origin)network.push(u.origin);return route.abort();}
  return route.fulfill({path:file});
 });
 try {
  await page.goto(origin+'/src/index.html');
  await page.waitForFunction(()=>!!window.DKDSKernel?.get('ui.controls.tree')&&!!window.DKDSPlugins&&!DKDSPlugins.startupState().deferredPending);
  const startup=await page.evaluate(async()=>{
   window.rpc=async(method,params)=>JSON.parse((await DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:1,method,params}))).result?.content?.[0]?.text||'null');
   window.mcp=(name,args)=>rpc('tools/call',{name,arguments:args});
   window.tree=(args={})=>mcp('dkds_ui_controls_tree',args);
   window.trace=[];window.addEventListener('dkds:ai-operation',e=>trace.push(e.detail));
   const tools=(await DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'}))).result.tools;
   const snapshot=await tree(),active=DKDSPlugins.activities.active();
   const button=snapshot.nodes.find(r=>r.semantic.activity&&r.semantic.activity!==active&&r.point&&!r.state.disabled)||
                snapshot.nodes.find(r=>r.semantic.activity&&r.point&&!r.state.disabled);
   return {button,tool:tools.some(r=>r.name==='dkds_ui_controls_tree'),snapshot};
  });
  assert.ok(startup.tool);assert.ok(startup.button,JSON.stringify(startup.snapshot.nodes.map(r=>[r.role,r.semantic])));
  assert.ok(startup.snapshot.nodes.length>3);assert.ok(startup.snapshot.frame.id);
  assert.ok(startup.snapshot.nodes.every(r=>!r.parentRef||[...startup.snapshot.nodes,...startup.snapshot.ancestors].some(p=>p.ref===r.parentRef)));
  const measured=await page.evaluate(async row=>{
   const old=await tree({semantic:row.semantic.activity}),p=old.nodes.find(n=>n.ref===row.ref);
   const hit=document.elementFromPoint(p.point.x,p.point.y).closest('[data-activity-id]');
   const r=hit.getBoundingClientRect();
   const samples=[];let frames=0;function sample(){
    const point=document.querySelector('.dkds-ai-point');
    if(point&&!point.hidden){const t=new DOMMatrix(getComputedStyle(point).transform);samples.push(t.e+','+t.f);}
    if(frames++<50)requestAnimationFrame(sample);
   }requestAnimationFrame(sample);
   const result=await mcp('dkds_ui_activity_activate',{id:row.semantic.activity});
   const activity=DKDSPlugins.activities.active();
   const mine=trace.filter(e=>e.id==='ui.activity.activate').slice(-3);
   return {activity,result,expected:row.semantic.activity,bounds:JSON.stringify(p.bounds)===JSON.stringify({x:r.left,y:r.top,width:r.width,height:r.height}),
    point:p.point,target:mine.find(e=>e.phase==='target')?.target,phases:mine.map(e=>e.phase),sources:mine.map(e=>e.source),
    uniquePositions:new Set(samples).size,edgeCount:document.querySelectorAll('.dkds-ai-edge').length,pointerTransparent:getComputedStyle(document.querySelector('.dkds-ai-presence')).pointerEvents};
  },startup.button);
  assert.deepEqual(measured.phases,['start','target','done']);assert.ok(measured.sources.every(s=>s==='mcp'));
  assert.equal(measured.activity,measured.expected);assert.ok(measured.bounds);
  assert.deepEqual(measured.point,measured.target.point);
  assert.ok(measured.uniquePositions>=2,JSON.stringify(measured));assert.equal(measured.edgeCount,4);assert.equal(measured.pointerTransparent,'none');
  if(out)await page.screenshot({path:path.join(out,(touch?'touch':'desktop')+'-operation.png')});
  const actor=await page.evaluate(async()=>{
   const name='dkds_ui_controls_tree';let rounds=0,returned=null,advertised=false;
   const old=window.electronAPI;window.electronAPI={...old,agentGetSecret:()=> 'local-fixture-not-a-real-key',agentHttpJson:({body})=>{
    if(++rounds===1){advertised=body.tools.some(t=>t.function?.name===name);return {ok:true,body:{choices:[{message:{role:'assistant',content:null,
      tool_calls:[{id:'ctl',type:'function',function:{name,arguments:'{"limit":4}'}}]}}]}};}
    returned=JSON.parse(body.messages.findLast(m=>m.role==='tool').content);return {ok:true,body:{choices:[{message:{role:'assistant',content:'done'}}]}};
   }};
   try {const res=await DKDSConnectivity.agent.run('Read four controls.',{provider:'openai-compatible',presetId:'custom',model:'offline',endpoint:'offline:memory',accessMode:'read-only'});
    return {rounds,advertised,text:res.text,returned:returned?.nodes?.length,phases:trace.filter(e=>e.source==='ai-agent').map(e=>e.phase),badge:document.querySelector('.dkds-ai-status')?.textContent};}
   finally{window.electronAPI=old;}
  });
  assert.equal(actor.rounds,2);assert.ok(actor.advertised);assert.equal(actor.returned,4);
  assert.deepEqual(actor.phases,['start','background','done']);assert.match(actor.badge,/后台完成/);
  const edges=await page.evaluate(async()=>{
   const box=document.createElement('section');box.id='geometry-fixture';box.setAttribute('role','region');box.setAttribute('aria-label','Controls fixture');
   box.style.cssText='position:fixed;left:12px;top:90px;width:260px;height:230px;z-index:2100000;background:white';
   box.innerHTML='<button id="alpha" data-action-id="alpha" aria-label="Alpha">A</button><button id="beta" data-action-id="beta" disabled>Beta</button><input type="password" id="test-password" aria-label="redacted-fixture-token"><textarea id="test-note">redacted-fixture-token</textarea><button id="away" style="position:absolute;left:-4000px">Away</button><button id="occluded" style="position:absolute;top:90px;left:12px;width:76px;height:36px">Covered</button><div id="opaque" style="position:absolute;top:90px;left:12px;width:76px;height:36px;background:red"></div><div id="clip" style="position:absolute;top:150px;width:60px;height:30px;overflow:hidden"><button id="clipped" style="position:absolute;left:100px">Clipped</button></div>';
   document.body.append(box);box.querySelector('input').value='redacted-fixture-token';
   const get=async key=>(await tree({semantic:key,includeOffscreen:true})).nodes[0];
   const a=await get('alpha'),b=await get('beta'),oc=await get('occluded'),off=await get('away'),clip=await get('clipped');
   const raw=await tree({limit:300,includeOffscreen:true});const s=JSON.stringify(raw);
   const echo=document.createElement('button');echo.id='fixture-private-caption';echo.title='file:///private/fixture-should-not-leak';echo.setAttribute('aria-label','Bearer fixture-should-not-leak');box.append(echo);echo.textContent='View';
   const reflected=document.createElement('input');reflected.id='plain-field';reflected.value='fixture-reflected-value';reflected.setAttribute('aria-label','Edit '+reflected.value);box.append(reflected);
   const protectedCaption=JSON.stringify([await get('fixture-private-caption'),await get('plain-field')]);
   const old=a.point.x;box.style.left='36px';const next=await get('alpha'); const stableRef=a.ref===next.ref;
   const p1=await tree({limit:2}),p2=await tree({limit:2,offset:p1.nextOffset});
   const missing=await DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'kernel_call',arguments:{tool:'fixture.unknown'}}}));
   const err=trace.filter(e=>e.id==='fixture.unknown').map(e=>e.phase);
   const hidden=document.createElement('div');hidden.innerHTML='<button data-dkds-ai-target="run:guessed">Guessed</button>';box.append(hidden);
   const start=trace.length;await DKDSAiPresence.run('fixture.background',{pageId:'guessed'},false,()=>true,'mcp');
   const phases=trace.slice(start).map(e=>e.phase);const beforeUser=trace.length;box.querySelector('#alpha').click();
   const humanNotAttributed=trace.length===beforeUser;
   return {disabled:b.state.disabled,oc:oc.visibility,off:off.visibility,clip:clip.visibility,points:[oc.point,off.point,clip.point],privateSafe:!s.includes('redacted-fixture-token')&&!protectedCaption.includes('fixture-should-not-leak')&&!protectedCaption.includes('fixture-reflected-value'),
    old,nextX:next.point.x,stableRef,page1:p1.nodes.map(n=>n.ref),page2:p2.nodes.map(n=>n.ref),revision:p2.revision>p1.revision,
    error:missing.result.isError,err,phases,humanNotAttributed,backgroundHidesPoint:document.querySelector('.dkds-ai-point').hidden};
  });
  assert.ok(edges.disabled&&edges.privateSafe&&edges.stableRef&&edges.revision&&edges.humanNotAttributed&&edges.backgroundHidesPoint);
  assert.equal(edges.oc,'covered');assert.equal(edges.off,'offscreen');assert.equal(edges.clip,'clipped');assert.deepEqual(edges.points,[null,null,null]);
  assert.equal(edges.nextX-edges.old,24);assert.ok(edges.page1.every(id=>!edges.page2.includes(id)));
  assert.ok(edges.error);assert.deepEqual(edges.err,['start','background','error']);assert.deepEqual(edges.phases,['start','background','done']);
  const menu=await page.evaluate(async()=>{
   const box=document.querySelector('#geometry-fixture'),host=document.createElement('div');box.prepend(host);
   box.style.zIndex='2800'; // The real popover (3900) must paint above its fixture anchor.
   const scope=DKDSUI.createScope('qa-control-observer'),activity=DKDSPlugins.activities.active();
   let calls=0;const group=scope.actions.mount(host,{activity,actions:[
    {id:'qa-menu',label:'QA menu',menu:true,items:[{id:'qa-item',label:'Inspect item',onInvoke:()=>calls++}]}
   ]});
   try{
    const invoke=()=>mcp('dkds_ui_action_invoke',{id:'qa-menu',itemId:'qa-item',activityId:activity});
    const before=trace.length;await invoke();const closed=trace.slice(before);
    host.querySelector('[data-action-id="qa-menu"]').click();
    const target=(await tree({semantic:'qa-item'})).nodes.find(r=>r.semantic.menuAction==='qa-menu');
    const opened=trace.length;await invoke();const open=trace.slice(opened);
    // A distinct menu can contain an identically named item; it is NOT our control.
    group.menu?.dispose();const decoy=document.createElement('button');
    decoy.dataset.itemId='qa-item';decoy.dataset.dkdsMenuAction='different';decoy.textContent='Decoy';host.append(decoy);
    const after=trace.length;await invoke();const other=trace.slice(after);
    return {calls,closed:closed.map(e=>e.phase),opened:open.map(e=>e.phase),matches:!!target&&open.find(e=>e.phase==='target')?.target.ref===target.ref,
      other:other.map(e=>e.phase)};
   }finally{scope.dispose();host.remove();}
  });
  assert.equal(menu.calls,3);assert.ok(menu.matches);assert.deepEqual(menu.closed,['start','background','done']);
  assert.deepEqual(menu.opened,['start','target','done']);assert.deepEqual(menu.other,['start','background','done']);
  const beforeWidth=await page.evaluate(()=>innerWidth);const size=page.viewportSize();
  await page.setViewportSize({width:size.width-48,height:size.height});
  const width=await page.evaluate(async()=>(await tree({limit:1})).viewport.layoutWidth);
  assert.notEqual(width,beforeWidth,'a resized renderer must remeasure its own viewport');
  await page.setViewportSize(size);
  await page.emulateMedia({reducedMotion:'reduce'});
  const reduced=await page.evaluate(async()=>{
   const start=trace.length;await DKDSAiPresence.run('ui.action.invoke',{id:'alpha'},false,()=>true,'ai-agent');
   const phases=trace.slice(start).map(e=>e.phase),edge=document.querySelector('.dkds-ai-edge'),status=document.querySelector('.dkds-ai-status');
   const urgent=document.createElement('button');urgent.textContent='Stop';urgent.dataset.actionId='qa-emergency-stop';document.querySelector('#geometry-fixture').prepend(urgent);
   const t=performance.now();let time=0;await DKDSAiPresence.run('ui.action.invoke',{id:'qa-emergency-stop'},false,()=>{time=performance.now()-t;return true;},'mcp');
   boxRemove();function boxRemove(){document.querySelector('#geometry-fixture').remove();}
   return {phases,edge:getComputedStyle(edge).animationName,role:status.getAttribute('role'),time};
  });
  assert.equal(reduced.edge,'none');assert.equal(reduced.role,'status');assert.ok(reduced.time<100);assert.deepEqual(reduced.phases,['start','target','done']);
  const project=await page.evaluate(async()=>{
   const before=DKDSPresentation.model.project().items.length,n=trace.length;
   await mcp('dkds_project_new',{title:'Offline observer fixture'});const phases=trace.slice(n).filter(e=>e.id==='project.new').map(e=>e.phase);
   return {delta:DKDSPresentation.model.project().items.length-before,phases};
  });
  assert.equal(project.delta,1);
  // A responsive layout may deliberately hide the desktop Add control in favor of native chrome.
  assert.ok(project.phases.includes('target')||touch&&project.phases.includes('background'));
  const result={menu,project,profile:touch?'touch':'desktop',count:startup.snapshot.nodes.length,windowKind:startup.snapshot.frame.kind,measured,actor,edges,reduced,errors,network};
  assert.equal(errors.length,0,JSON.stringify(errors));assert.equal(network.length,0);
  return result;
 }finally{await page.close();}
}
(async()=>{if(out)fs.mkdirSync(out,{recursive:true});const b=await chromium.launch({executablePath:process.env.CHROME,headless:true,args:['--disable-dev-shm-usage']});
try{const results=[];for(const t of [false,true])results.push(await profile(b,t));const data=JSON.stringify(results,null,2);
 if(out)fs.writeFileSync(path.join(out,'results.json'),data);console.log('AI control tree and operation presence PASS:',results.map(r=>[r.profile,r.count,r.measured.uniquePositions,r.actor.rounds,r.edges.phases.join('/')]));
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
