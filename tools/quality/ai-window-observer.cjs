// Two actual application renderers, the production observer broker and a local IPC
// transport double. Optional PLUGIN_PATH points to an unpacked trusted plugin.
// PLUGIN_PROBE JSON can supply a test-only local edit/read pair, stable target, and expected readback.
// Keep vendor-specific commands and fields in the plugin's fixture, outside the shared host.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{installElectron,observerChannels:C}=require('../../desktop/main-modules/ai-window-observer');
const pm=require('../../desktop/plugin-window-manager'),root=process.cwd(),origin='http://127.0.0.1:4173';
let external=null;
function spec(){
 if(!process.env.PLUGIN_PATH)return pm.resolveBuiltinPluginWindow(root,'pulse-sampler-tool');
 const dir=path.resolve(process.env.PLUGIN_PATH),manifest=JSON.parse(fs.readFileSync(path.join(dir,'plugin.json'))),files={};
 const add=folder=>{for(const e of fs.readdirSync(folder,{withFileTypes:true})){const f=path.join(folder,e.name);if(e.isDirectory())add(f);else if(e.isFile()&&/\.(?:js|css|json)$/i.test(e.name))files[path.relative(dir,f).replaceAll('\\','/')]=fs.readFileSync(f,'utf8');}};add(dir);
 external={manifest,files};return pm.resolvePluginWindow(root,manifest.window.activity,[external]);
}
(async()=>{
 const plugin=spec(),browser=await chromium.launch({executablePath:process.env.CHROME,args:['--disable-dev-shm-usage']});
 const primary=await browser.newPage({viewport:{width:1240,height:780}}),aux=await browser.newPage({viewport:{width:980,height:670}});
 const handlers={},listeners={},errors=[],events=[];let focused,stale=false;
 const win=(id,segment)=>({webContents:{id,mainFrame:{},getURL:()=> 'file:///package/src/'+segment},isDestroyed:()=>false,isVisible:()=>true});
 const main=win(1,'index.html'),child=win(2,'plugin-window/index.html');focused=child;
 const from=w=>({sender:w.webContents,senderFrame:w.webContents.mainFrame});
 const jobs=[];child.webContents.send=(kind,payload)=>{
   if(kind===C.request)jobs.push(aux.evaluate(req=>window.__inspectCallback(req),payload).catch(e=>errors.push(e.message)));
   else if(kind===C.activity){events.push(payload);jobs.push(aux.evaluate(row=>window.__activityCallback(row),payload).catch(e=>errors.push(e.message)));}
 };
 const owned={ownerWebContentsId:1,projectTabId:'test-project',pluginWindow:plugin};
 const broker=installElectron(()=>main,new Map([[2,owned]]),{
   ipcMain:{handle:(k,fn)=>handlers[k]=fn,on:(k,fn)=>listeners[k]=fn},BrowserWindow:{getFocusedWindow:()=>focused}});
 const info={activityId:plugin.activity,projectTabId:'test-project',ownerWebContentsId:1,pluginWindow:plugin,
   project:{format:'dk-data-studio-project',schemaVersion:3,dataModel:{schema:2,artifacts:[]},plugins:{},host:{projectId:'test-project'}},
   artifactSnapshot:[],artifactRevision:0,prewarm:false};
 try{
  for(const p of [primary,aux]){p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',async r=>{
    const u=new URL(r.request().url()),file=path.resolve(root,'.'+decodeURIComponent(u.pathname));
    if(u.origin!==origin||!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile())return r.abort();return r.fulfill({path:file});
  });}
  await primary.exposeFunction('__inspect',args=>handlers[C.inspect](from(main),args));
  await primary.exposeFunction('__announce',row=>listeners[C.activity](from(main),row));
  await primary.addInitScript(pkg=>{window.electronAPI={...(pkg?{pluginExternalList:async()=>({packages:[pkg],errors:[]}),openActivityWindow:async payload=>{window.__opened=payload;return true;}}:{}),aiControlWindows:{
    inspect:args=>window.__inspect(args),announce:({id,source,phase,operationId,related})=>void window.__announce({id,source,phase,operationId,...(phase==='related'?{related}: {})})}};},external);
  await primary.goto(origin+'/src/index.html');
  await primary.waitForFunction(()=>window.DKDSKernel?.get('ui.controls.tree')&&window.DKDSPlugins&&!DKDSPlugins.startupState().deferredPending);
  const tab=await primary.evaluate(async()=>(await DKDSKernel.call('project.list')).find(row=>row.active).id);
  owned.projectTabId=info.projectTabId=tab;
  if(external){
   const opened=await primary.evaluate(async activity=>{await DKDSPlugins.activities.set(activity);return window.__opened;},plugin.activity);
   assert.equal(opened?.projectTabId,tab,'use the real primary-provided dedicated project scope');assert.ok(opened.project?.host?.projectId);
   owned.project=info.project=opened.project;
  }
  await aux.exposeFunction('__reply',(id,snapshot)=>{if(stale)focused=main;listeners[C.reply](from(child),{id,snapshot});});
  await aux.addInitScript(bootstrap=>{window.electronAPI={getActivityWindowBootstrap:async()=>bootstrap,markActivityWindowReady:()=>{window.__pluginReady=true;},getCurrentWindowState:async()=>({maximized:false}),
    minimizeCurrentWindow:()=>{throw Error('unexpected minimize');},toggleMaximizeCurrentWindow:()=>{throw Error('unexpected maximize');},closeCurrentWindow:()=>{throw Error('unexpected close');},aiControlWindows:{
    listen:fn=>{window.__inspectCallback=fn;return ()=>{};},reply:(id,s)=>window.__reply(id,s),
    onActivity:fn=>{window.__activityCallback=fn;return ()=>{};}
  }};},info);
  await aux.goto(origin+'/src/plugin-window/index.html');
  await aux.waitForFunction(()=>document.body.dataset.dkdsPluginStartup==='error'||window.__pluginReady===true);
  const diag=await aux.evaluate(()=>({state:document.body.dataset.dkdsPluginStartup,error:document.querySelector('#pluginWindowErrorText')?.textContent,
    active:window.DKDSPlugins?.activities?.active?.(),plugin:document.body.dataset.pluginId,secondKernel:!!window.DKDSKernel}));
  assert.equal(diag.active,plugin.activity,JSON.stringify(diag));assert.ok(!diag.error,JSON.stringify(diag));assert.equal(diag.secondKernel,false);
  const call=async opts=>primary.evaluate(async args=>(await DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'dkds_ui_controls_tree',arguments:args}}))).result.structuredContent,opts);
  const current=await call({renderer:'current'}),focusedTree=await call({limit:250});
  assert.equal(current.frame.kind,'main');assert.equal(focusedTree.frame.kind,'plugin-window',JSON.stringify(focusedTree));
  assert.equal(focusedTree.executionOwner,'primary-kernel');assert.notEqual(current.frame.id,focusedTree.frame.id);
  assert.equal(focusedTree.frame.activity,plugin.activity);
  const domain=focusedTree.nodes.filter(n=>n.semantic.pluginTarget),controls=focusedTree.nodes.filter(n=>n.point&&n.role==='button');
  assert.ok(controls.length>2);
  const actual=await aux.evaluate(p=>{const hit=document.elementFromPoint(p.x,p.y);return hit?.closest('button,[role="button"]')?.getBoundingClientRect().toJSON();},controls[0].point);
  assert.equal(controls[0].bounds.x,actual.x);assert.equal(controls[0].bounds.y,actual.y);
  const previous=await aux.evaluate(()=>DKDSAiPresence.recent().map(x=>x.phase));assert.deepEqual(previous.slice(-3),['start','background','done']);
  await primary.evaluate(()=>DKDSKernel.call('project.list',{}, {source:'ai-agent'}));await Promise.all(jobs);
  const badge=await aux.locator('.dkds-ai-status').textContent();assert.match(badge,/主窗口/);
  assert.equal(await aux.locator('.dkds-ai-point').isVisible(),false);assert.ok(events.length>=3);
  let associated=null;
  if(external&&process.env.PLUGIN_PROBE){
   const spec=JSON.parse(fs.readFileSync(process.env.PLUGIN_PROBE,'utf8'));assert.equal(spec.owner,plugin.pluginId);
   const page=domain.map(n=>n.semantic.pluginTarget).find(n=>n===spec.target);
   assert.ok(page,'declared plugin target is not visible');
   const registered=await primary.evaluate(id=>({owner:DKDSCapabilities.get('studio.workflow')?.owner,cmd:DKDSPlugins.commands.get(id)?.pluginId,tool:!!DKDSKernel.get(id)}),spec.write.id);
   assert.deepEqual(registered,{owner:plugin.pluginId,cmd:plugin.pluginId,tool:true});
   await aux.evaluate(()=>{window.__relations=[];window.__presses=0;window.__walk=[];const t=()=>{const point=document.querySelector('.dkds-ai-point');if(point&&!point.hidden)__walk.push(point.style.transform);};
    addEventListener('dkds:ai-related-control',e=>__relations.push(e.detail));addEventListener('click',()=>__presses++,true);window.__watch=setInterval(t,12);});
   const edit=()=>primary.evaluate(async w=>{const out=await DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:5,method:'tools/call',params:{name:w.name,arguments:w.args}}));
    return {error:!!out.result?.isError||!!out.error,text:out.result?.content?.[0]?.text?.slice(0,450)};},spec.write);
   const changed=await edit();assert.equal(changed.error,false,JSON.stringify(changed));
   const value=await primary.evaluate(async r=>r.path.reduce((obj,key)=>obj[key],await DKDSKernel.call(r.id,r.args,{source:'user-interface'})),spec.read);assert.deepEqual(value,spec.read.expected);
   await aux.waitForFunction(()=>__relations.length===1&&new Set(__walk).size>3);
   await Promise.all(jobs);await aux.waitForTimeout(650);
   const walked=await aux.evaluate(()=>({count:__relations.length,ref:__relations[0].ref,positions:new Set(__walk).size,presses:__presses,rings:document.querySelectorAll('.dkds-ai-ring').length,badge:document.querySelector('.dkds-ai-status').textContent}));
   assert.equal(walked.ref,domain.find(n=>n.semantic.pluginTarget===page).ref);assert.equal(walked.presses,0);assert.equal(walked.rings,0);assert.match(walked.badge,/主窗口/);
   const relatedEvents=events.filter(e=>e.phase==='related');assert.equal(relatedEvents.length,1);assert.deepEqual(Object.keys(relatedEvents[0]).sort(),['id','key','operationId','phase','source']);
   // Same visible page ID in a different owner's project is not a valid target.
   owned.projectTabId='other-project';await edit();await Promise.all(jobs);owned.projectTabId=tab;
   const original=owned.project;owned.project={host:{projectId:'replaced-document-in-same-tab'}};await edit();await Promise.all(jobs);owned.project=original;
   assert.equal(events.filter(e=>e.phase==='related').length,1);assert.equal(await aux.evaluate(()=>__relations.length),1);await aux.evaluate(()=>clearInterval(__watch));
   associated={operation:spec.write.id,target:page,positions:walked.positions,clicks:walked.presses,wrongProjectEffects:0,readback:value};
  }
  const forged=from(child);await assert.rejects(()=>handlers[C.inspect](forged,{}),/primary/);
  stale=true;focused=child;const staleTree=await call({});assert.equal(staleTree.state,'unavailable');assert.deepEqual(staleTree.nodes,[]);assert.equal(broker.pending(),0);
  assert.equal(errors.length,0,errors.join(';'));
  const result={plugin:plugin.pluginId,version:plugin.version,activity:diag.active,controls:focusedTree.nodes.length,domainTargets:domain.length,actualFrame:focusedTree.frame.kind,
    mainViewport:current.viewport.width,pluginViewport:focusedTree.viewport.width,stale:staleTree.reason,badge,associated,secondKernel:diag.secondKernel};
  if(process.env.OUTPUT){fs.mkdirSync(process.env.OUTPUT,{recursive:true});fs.writeFileSync(path.join(process.env.OUTPUT,'window-'+plugin.pluginId+'.json'),JSON.stringify(result,null,2));
    await aux.screenshot({path:path.join(process.env.OUTPUT,'window-'+plugin.pluginId+'.png')});}
  console.log('Two-window control observation PASS',JSON.stringify(result));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
