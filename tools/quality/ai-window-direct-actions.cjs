// Three actual Studio renderers and the real Electron broker; only IPC is a
// transport double. Supply an unpacked trusted local plugin and probe JSON.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{EventEmitter}=require('node:events');
const {chromium}=require('playwright'),{installElectron,observerChannels:C}=require('../../desktop/main-modules/ai-window-observer');
const pm=require('../../desktop/plugin-window-manager'),root=process.cwd(),origin='http://127.0.0.1:4173';
const sourcePath=path.resolve(process.env.PLUGIN_PATH||'.'),probe=JSON.parse(fs.readFileSync(process.env.WINDOW_ACTION_PROBE,'utf8'));
const manifest=JSON.parse(fs.readFileSync(path.join(sourcePath,'plugin.json'))),files={};
function add(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
 const f=path.join(dir,entry.name);if(entry.isDirectory())add(f);
 else if(entry.isFile()&&/\.(?:js|css|json)$/i.test(f))files[path.relative(sourcePath,f).replaceAll('\\','/')]=fs.readFileSync(f,'utf8');
}}
add(sourcePath);
const external={manifest,files},plugin=pm.resolvePluginWindow(root,manifest.window.activity,[external]),delay=ms=>new Promise(r=>setTimeout(r,ms));
const expected=(code,value)=>assert.deepEqual(value,{ok:false,code});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--disable-dev-shm-usage']});
 const mainPage=await browser.newPage({viewport:{width:1240,height:790}}),p1=await browser.newPage({viewport:{width:990,height:680}}),p2=await browser.newPage({viewport:{width:1070,height:700}});
 const handlers={},listeners={},provisioned=new Map(),events=[],errors=[],network=[];
 let focus,onPrepared=null,onSending=null;
 const makeWindow=(id,segment,page)=>{
   const w=new EventEmitter();
   Object.assign(w,{dead:false,page,isDestroyed:()=>w.dead,isVisible:()=>!w.dead,webContents:{id,mainFrame:{},getURL:()=> 'file:///package/src/'+segment,
     send:(channel,payload)=>{
      if(channel!==C.request&&channel!==C.activity)throw Error('Unexpected channel '+channel);events.push({id,channel,packet:payload});
      onSending?.(w,payload);void page.evaluate(([ch,row,request])=>window[ch===request?'__inspector':'__activity']?.(row),[channel,payload,C.request]).catch(err=>{if(!w.dead)errors.push(err.message);});
     }}});
   return w;
 };
 const main=makeWindow(1,'index.html',mainPage),a=makeWindow(2,'plugin-window/index.html',p1),b=makeWindow(3,'plugin-window/index.html',p2);
 const event=w=>({sender:w.webContents,senderFrame:w.webContents.mainFrame});
 function setFocus(next){const old=focus;focus=next;if(old&&old!==next)old.emit('blur');}
 setFocus(a);
 const broker=installElectron(()=>main,provisioned,{ipcMain:{handle:(k,fn)=>handlers[k]=fn,on:(k,fn)=>listeners[k]=fn},BrowserWindow:{getFocusedWindow:()=>focus}});
 const view=page=>page.evaluate(({selector,attribute})=>document.querySelector(selector)?.getAttribute(attribute),probe.view);
 const norm=async(name,args)=>mainPage.evaluate(async ([n,p])=>{
   const row=await DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:7,method:'tools/call',params:{name:n,arguments:p}}));
   if(row.error||row.result?.isError)throw Error(JSON.stringify(row.error||row.result.content));
   return row.result.structuredContent;
 },[name,args]);
 const read=()=>norm('dkds_ui_controls_tree',{semantic:probe.control});
 const select=async(w)=>{
   setFocus(w);const tree=await read();assert.equal(tree.frame.kind,'plugin-window');
   const node=tree.nodes.find(n=>n.invoke?.id===probe.control);
   assert.ok(node?.point&&node.invoke.windowId===tree.frame.id&&node.invoke.controlRef===node.ref,JSON.stringify(tree.nodes));
   assert.deepEqual(node.invoke.items.map(item=>item.id),[probe.show,probe.hide]);return node.invoke;
 };
 const mcp=(target,itemId,patch={})=>norm('dkds_ui_action_invoke',{id:target.id,activityId:target.activityId,controlRef:target.controlRef,windowId:target.windowId,itemId,...patch});
 const agent=(target,itemId)=>mainPage.evaluate(([t,item])=>DKDSKernel.call('ui.action.invoke',{id:t.id,activityId:t.activityId,windowId:t.windowId,controlRef:t.controlRef,itemId:item},{source:'ai-agent'}),[target,itemId]);
 const evidence={};
 try{
  for(const p of [mainPage,p1,p2]){
   p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',async r=>{
    const u=new URL(r.request().url()),file=path.resolve(root,'.'+decodeURIComponent(u.pathname));
    if(u.origin!==origin){network.push(u.origin);return r.abort();}
    if(!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile())return r.abort();return r.fulfill({path:file});
   });
  }
  for(const c of ['inspect','prepare','commit'])await mainPage.exposeFunction('__'+c,args=>handlers[C[c]](event(main),args));
  await mainPage.exposeFunction('__announce',row=>listeners[C.activity](event(main),row));
  await mainPage.addInitScript((pkg)=>{
   window.electronAPI={pluginExternalList:async()=>({packages:[pkg],errors:[]}),openActivityWindow:async payload=>{window.__opened=payload;return true;},
    aiControlWindows:{inspect:args=>window.__inspect(args),prepareAction:args=>window.__prepare(args),commitAction:args=>window.__commit(args),
      announce:row=>void window.__announce(row)}};
  },external);
  await mainPage.goto(origin+'/src/index.html');await mainPage.waitForFunction(()=>window.DKDSKernel?.get('ui.controls.tree')&&window.DKDSPlugins&&!DKDSPlugins.startupState().deferredPending);
  const opened=await mainPage.evaluate(async activity=>{await DKDSPlugins.activities.set(activity);return window.__opened;},plugin.activity);
  assert.ok(opened?.projectTabId&&opened.project?.host?.projectId);
  await mainPage.evaluate(async activity=>{await DKDSPlugins.activities.activateEmbedded(activity,{invoke:true});},plugin.activity);
  for(const w of [a,b]){
   const bootstrap={...opened,activityId:plugin.activity,pluginWindow:plugin,ownerWebContentsId:1};
   provisioned.set(w.webContents.id,bootstrap);
   await w.page.exposeFunction('__reply',async(id,snapshot)=>{
    if(snapshot?.state==='prepared'&&onPrepared)await onPrepared(w);
    listeners[C.reply](event(w),{id,snapshot});
   });
   await w.page.addInitScript(info=>{
    const noControl=()=>{throw Error('Unexpected native window operation');};
    window.electronAPI={getActivityWindowBootstrap:async()=>info,markActivityWindowReady:()=>{window.__ready=true;},getCurrentWindowState:async()=>({maximized:false}),
      minimizeCurrentWindow:noControl,toggleMaximizeCurrentWindow:noControl,closeCurrentWindow:noControl,
      aiControlWindows:{listen:fn=>{window.__inspector=fn;return ()=>{};},reply:(i,s)=>window.__reply(i,s),onActivity:fn=>{window.__activity=fn;return ()=>{};}}};
   },bootstrap);
   await w.page.goto(origin+'/src/plugin-window/index.html');
   await w.page.waitForFunction(()=>window.__ready||document.body.dataset.dkdsPluginStartup==='error');
   assert.equal(await w.page.evaluate(()=>!!window.DKDSKernel),false);
   assert.equal(await w.page.evaluate(()=>window.__ready),true,await w.page.locator('body').textContent());
  }
  // Simulate the native window focus flag, independent of Playwright's tab focus.
  for(const p of [mainPage,p1,p2])await p.evaluate(()=>{
   document.hasFocus=()=>true;window.__phases=[];window.__pointer=new Set();window.__clicks=0;
   addEventListener('dkds:ai-operation',e=>__phases.push(e.detail));addEventListener('click',()=>__clicks++,true);
   window.__sample=setInterval(()=>{const pn=document.querySelector('.dkds-ai-point');if(pn&&!pn.hidden)__pointer.add(pn.style.transform);},12);
  });
  const mainInitial=await view(mainPage);assert.equal(mainInitial,probe.hidden);assert.equal(await view(p1),probe.hidden);assert.equal(await view(p2),probe.hidden);
  const one=await select(a),two=await select(b);
  assert.equal(one.id,two.id);assert.notEqual(one.windowId,two.windowId);
  setFocus(a);expected('WINDOW_ACTION_FOCUS_CHANGED',await mcp(two,probe.show));
  expected('WINDOW_ACTION_TARGET_CHANGED',await mcp(one,probe.show,{controlRef:'c999999'}));
  expected('WINDOW_ACTION_TARGET_CHANGED',await mcp(one,'not-declared'));
  const toggle=(page,disabled)=>page.evaluate(({id,disabled})=>{document.querySelector('[data-action-id="'+CSS.escape(id)+'"]').disabled=disabled;},{id:probe.control,disabled});
  await toggle(p1,true);
  assert.equal((await read()).nodes.some(n=>!!n.invoke),false);
  expected('WINDOW_ACTION_TARGET_CHANGED',await mcp(one,probe.show));
  await toggle(p1,false);
  const board=provisioned.get(a.webContents.id),before=board.project;
  board.project={...before,host:{projectId:'another-document'}};
  expected('WINDOW_ACTION_PROJECT_CHANGED',await mcp(one,probe.show));
  board.project=before;
  // Change focus during approach. No effect may fall through to the twin.
  let timer=0;
  onSending=(win,row)=>{if(row.kind==='prepare-action')timer=setTimeout(()=>setFocus(b),75);};
  const changedFocus=await mcp(one,probe.show);expected('WINDOW_ACTION_FOCUS_CHANGED',changedFocus);clearTimeout(timer);onSending=null;
  assert.equal(await view(p1),probe.hidden);assert.equal(await view(p2),probe.hidden);
  // A primary project switch after preparing is rejected despite matching old scope in the target window.
  setFocus(a);
  onPrepared=async()=>{onPrepared=null;await mainPage.evaluate(()=>DKDSKernel.call('project.new',{title:'Test fixture 2'},{source:'user-interface'}));};
  expected('WINDOW_ACTION_PROJECT_CHANGED',await mcp(one,probe.show));
  assert.equal(await view(p1),probe.hidden);
  await mainPage.evaluate(tab=>DKDSKernel.call('project.switch',{id:tab},{source:'user-interface'}),opened.projectTabId);
  const selected=await select(a);
  await p1.evaluate(()=>{__phases.length=0;__pointer.clear();});
  const show=mcp(selected,probe.show);
  await p1.waitForFunction(()=>__pointer.size>=4);
  if(process.env.OUTPUT)await p1.screenshot({path:path.join(process.env.OUTPUT,'dedicated-actions-active-trail.png'),animations:'allow',timeout:3000});
  const done=await show;
  assert.deepEqual(done,{ok:true,windowId:selected.windowId,activityId:selected.activityId,id:selected.id,itemId:probe.show,result:probe.showResult});
  assert.equal(await view(p1),probe.shown);assert.equal(await view(p2),probe.hidden);assert.equal(await view(mainPage),mainInitial);
  if(process.env.OUTPUT)await p1.screenshot({path:path.join(process.env.OUTPUT,'dedicated-actions-settings-open.png')});
  const trace=await p1.evaluate(()=>({phases:__phases.map(p=>p.phase),targets:__phases.filter(p=>p.phase==='target').map(p=>p.target.ref),positions:__pointer.size,clicks:__clicks,rings:document.querySelectorAll('.dkds-ai-ring').length}));
  assert.deepEqual(trace.phases,['start','target','done']);assert.deepEqual(trace.targets,[selected.controlRef]);assert.ok(trace.positions>=4);assert.equal(trace.clicks,0);assert.equal(trace.rings,0);
  expected('WINDOW_ACTION_TARGET_CHANGED',await mcp(selected,probe.hide)); // previous DOM element has been replaced by the renderer
  const close=await agent(await select(a),probe.hide);
  assert.deepEqual(close.result,probe.hideResult);assert.equal(close.ok,true);assert.equal(await view(p1),probe.hidden);
  const dead=await select(a);a.dead=true;a.emit('closed');expected('WINDOW_ACTION_FOCUS_CHANGED',await mcp(dead,probe.show));
  assert.equal(await view(p2),probe.hidden);
  await p1.evaluate(()=>clearInterval(__sample));await p2.evaluate(()=>clearInterval(__sample));await mainPage.evaluate(()=>clearInterval(__sample));
  assert.equal(errors.length,0,errors.join('; '));assert.equal(network.length,0,network.join(';'));
  Object.assign(evidence,{plugin:manifest.id,version:manifest.version,closeResult:close.result,trace,showResult:done.result,mainUnchanged:true,twinUnchanged:true,
    blocking:['stale-frame','wrong-project','wrong-ref','unknown-item','disabled-control','lost-focus-while-preparing','primary-project-changed','closed-renderer'],realNetworkCalls:0,secondKernel:false});
  if(process.env.OUTPUT)fs.writeFileSync(path.join(process.env.OUTPUT,'dedicated-actions-results.json'),JSON.stringify(evidence,null,2));
  console.log('Direct window semantic actions PASS',JSON.stringify(evidence));
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
