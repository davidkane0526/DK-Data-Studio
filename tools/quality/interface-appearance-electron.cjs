'use strict';
// Real Electron windows, isolated application profile, no hardware or network.
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const assert=require('node:assert/strict');
const {app,BrowserWindow,ipcMain,session}=require('electron');
const root=path.resolve(__dirname,'../..');
const {resolvePluginWindow,listPluginWindows}=require('../../desktop/plugin-window-manager');
const {createAuxiliaryWindowRuntime}=require('../../desktop/main-modules/auxiliary-window-runtime');
const {installInterfaceLayout}=require('../../desktop/main-modules/interface-layout-runtime');
const userData=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-display-'));
app.setPath('userData',userData);
app.commandLine.appendSwitch('disable-background-networking');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const run=(w,js)=>w.webContents.executeJavaScript(js);
const errors=[];
let main,aux;
async function waitFor(js,ms=8500){
  const start=Date.now();
  do{if(await run(main,js))return;await delay(40);}while(Date.now()-start<ms);
  throw new Error('Timed out: '+js+' '+await run(main,'document.querySelector(".dkds-settings-body")?.innerText'));
}
const snapshot=async w=>({zoom:w.webContents.getZoomFactor(),size:w.getContentSize(),visible:w.isVisible(),
  ...await run(w,`({width:innerWidth,height:innerHeight,host:window.__DKDS_HOST_KIND__,dpr:devicePixelRatio,
    profile:window.DKDSPlatform?.profile?.width,ready:window.DKDSUI?.host?.interfaceAppearance?.available,
    density:document.documentElement.dataset.dkdsInterfaceDensity,
    gap:getComputedStyle(document.documentElement).getPropertyValue('--plugin-action-gap')})`)});
const windows=()=>[main,...aux.auxiliaryWindows.values()];
async function launch(){
  const partition='persist:dkds-interface';
  const store=session.fromPartition(partition);
  store.webRequest.onBeforeRequest((req,done)=>done({cancel:!/^(file:|data:|blob:|about:)/.test(req.url)}));
  store.setPermissionRequestHandler((_wc,_perm,done)=>done(false));
  store.setPermissionCheckHandler(()=>false);
  app.on('web-contents-created',(_event,wc)=>{
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    wc.on('will-navigate',event=>event.preventDefault());
    wc.on('console-message',details=>{if(details.level==='error')errors.push(String(details.message).slice(0,300));});
    wc.on('preload-error',(_event,_path,e)=>errors.push(e.message));
  });
  const common=()=>({preload:path.join(root,'desktop/preload.js'),partition,contextIsolation:true,nodeIntegration:false,
    sandbox:false,backgroundThrottling:false});
  main=new BrowserWindow({width:1680,height:1040,minWidth:1200,minHeight:760,frame:false,webPreferences:common()});
  aux=createAuxiliaryWindowRuntime({app,BrowserWindow,appRoot:root,commonWindowPreferences:common,
    nativeWindowBackground:()=>'#f5f7fb',resolveConfiguredPluginWindow:id=>resolvePluginWindow(root,id),
    listConfiguredPluginWindows:()=>listPluginWindows(root),isAppQuitting:()=>false});
  installInterfaceLayout({ipcMain,BrowserWindow,primary:()=>main,auxiliaryBootstrap:aux.auxiliaryBootstrap});
  ipcMain.handle('windows:getActivityBootstrap',event=>aux.auxiliaryBootstrap.get(event.sender.id));
  ipcMain.on('windows:activityReady',(event,payload)=>aux.markAuxiliaryWindowReady(BrowserWindow.fromWebContents(event.sender),payload));
  ipcMain.on('windows:activityFailed',(event,error)=>aux.markAuxiliaryWindowFailed(BrowserWindow.fromWebContents(event.sender),error));
  for(const [key,value] of Object.entries({
    'windows:getCurrentState':{maximized:false},'windows:listPluginWindows':[],'windows:syncPluginActivities':[],
    'system:getDevToolsState':{available:false,open:false},'system:getRuntimeStatus':{memory:{rss:12582912}},
    'system:getAppearanceTheme':'light','system:setAppearanceTheme':'light','system:getShutdownSmokeMode':false,
    'plugins:listExternal':[],'plugins:listOverrides':[],'plugins:algorithmCatalog':[],
    'uiHot:check':{},'agent:getSecret':'','uiHot:css':'','uiHot:status':{},'onlineUpdate:status':{},'onlineUpdate:check':{},'update:getStatus':{},
    'update:getSettings':{},'lanweb:getStatus':{},'lanweb:getSettings':{},'mcp:getStatus':{},
    'capabilities:publishSnapshot':true,'diagnostics:getEnvironment':{}
  }))ipcMain.handle(key,()=>value);
  await main.loadFile(path.join(root,'src/index.html'));
  await delay(800);
  await run(main,'DKDSUI.host.interfaceAppearance.ready');
  await waitFor('!document.getElementById("interfaceIndexBtn").classList.contains("hidden")');
}
async function openAux(id,prewarm){
  aux.createOrFocusAuxiliaryWindow(main,{activityId:id,projectTabId:'fixture',project:{version:1,name:'Fixture',plugins:{},datasets:[]},
    prewarm,diagnosticRun:true,artifactSnapshot:[]});
  const until=Date.now()+15000;
  while(!aux.auxiliaryFailures.size&&aux.auxiliaryReady.size!==aux.auxiliaryWindows.size&&Date.now()<until)await delay(40);
  if(aux.auxiliaryReady.size!==aux.auxiliaryWindows.size){
    console.log('failed', [...aux.auxiliaryFailures],await Promise.all(windows().map(snapshot)),
      await run(windows().at(-1),'[document.body.innerText.slice(0,650),document.readyState,window.DKDSUI?.host?.interfaceAppearance?.ready?true:false]'));
  }
  assert.equal(aux.auxiliaryReady.size,aux.auxiliaryWindows.size);
  assert.equal(aux.auxiliaryFailures.size,0);
}
const click=selector=>run(main,`document.querySelector(${JSON.stringify(selector)}).click()`);
async function open(){
  await click('#manageMenuBtn');
  await waitFor('document.getElementById("interfaceIndexBtn").getClientRects().length');
  await click('#interfaceIndexBtn');
  await waitFor('!!document.querySelector("[data-setting-id=percent]")');
}
app.whenReady().then(launch).then(check).then(()=>app.exit(0)).catch(error=>{
  console.error(error,errors);app.exit(1);
});
async function pageFixture(){
  const original=document.querySelector('.analysis-page:not(.hidden)');
  const chart=document.createElement('div');
  chart.style.cssText='position:fixed;bottom:0;left:0;width:50vw;height:25vh';
  document.body.append(chart);
  await DKDSCharts.react(chart,[{x:[0,1,2],y:[2,3,4],type:'scatter',mode:'lines'}],{showlegend:false},{displayModeBar:false});
  async function image(options){
    const uri=await DKDSCharts.toImage(chart,options),img=new Image();
    img.src=uri;await img.decode();
    const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
    const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    const sha=await crypto.subtle.digest('SHA-256',rgba);
    return [canvas.width,canvas.height,[...new Uint8Array(sha)].join('.')];
  }
  const pad=document.createElement('button');
  pad.id='display-test-only';
  pad.style.cssText='position:fixed;top:260px;left:305px;width:190px;height:120px;z-index:6000';
  document.body.append(pad);
  const events=[];
  for(const type of ['pointerdown','pointermove','pointerup']){
    pad.addEventListener(type,event=>{
      event.preventDefault();event.stopPropagation();
      if(type==='pointerdown')pad.setPointerCapture(event.pointerId);
      events.push([type,event.clientX,event.clientY,event.isTrusted,event.pointerType]);
    });
  }
  window.__displayTest={events,async verify(){
    DKDSD3Renderer.resize(chart);
    const before=DKDSD3Renderer.state(chart),automatic=await image({format:'png'}),
      fixed=await image({format:'png',width:300,height:180,scale:2}),vector=await image({format:'svg'});
    const tool=new DKDSUI.TooltipService(),menu=new DKDSUI.ContextMenu('display-test');
    const point={x:innerWidth-2,y:innerHeight-2};
    const visible=node=>{const r=node.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;};
    const edges=[visible(tool.show({text:'Corner',point})),visible(menu.open({...point,items:[{id:'noop',label:'No action'}]}))];
    tool.dispose();menu.dispose();
    return {automatic,fixed,vector,edges,sameChart:before.revision===DKDSD3Renderer.state(chart).revision,
      data:DKDSChartExport.sourceData(chart)[0].y,samePage:!!original&&document.querySelector('.analysis-page:not(.hidden)')===original};
  }};
}
async function checkMouse(zoom){
  const send=(type,x,y,extra={})=>main.webContents.sendInputEvent({type,x:Math.round(x*zoom),y:Math.round(y*zoom),...extra});
  await run(main,'__displayTest.events.length=0');
  main.focus();
  send('mouseMove',340,300);await delay(50);
  send('mouseDown',340,300,{button:'left',clickCount:1});await delay(50);
  send('mouseMove',420,335,{modifiers:['leftButtonDown']});await delay(50);
  send('mouseUp',420,335,{button:'left',clickCount:1});await delay(50);
  const events=await run(main,'__displayTest.events');
  for(const [name,x,y] of [['pointerdown',340,300],['pointerup',420,335]]){
    const event=events.find(row=>row[0]===name);
    assert.ok(event?.[3]&&Math.abs(event[1]-x)<=1&&Math.abs(event[2]-y)<=1,JSON.stringify(events));
  }
}
const setField=(id,value)=>run(main,`(()=>{
  const field=document.querySelector('[data-setting-id=${id}]');
  field.value=${JSON.stringify(value)};field.dispatchEvent(new Event("input",{bubbles:true}));
})()`);
async function settled(percent,density='default'){
  await waitFor(`!document.querySelector('.dkds-settings-overlay [aria-busy="true"]')&&
    !document.documentElement.dataset.dkdsInterfaceTransition&&
    (document.documentElement.dataset.dkdsInterfaceDensity||'default')==='${density}'&&
    Math.abs(innerWidth*${percent/100}-${main.getContentSize()[0]})<=2`);
  for(const w of windows())await run(w,'DKDSUI.host.interfaceAppearance.ready');
  await delay(90);
  const seats=await Promise.all(windows().map(snapshot));
  for(const row of seats){
    assert.ok(Math.abs(row.zoom-percent/100)<1e-6,JSON.stringify(row));
    assert.equal(row.width,row.profile);
    assert.equal(row.density||'default',density);
    assert.equal(row.gap.trim(),{default:'6px',compact:'4px',spacious:'8px'}[density]);
    assert.ok(Math.abs(row.width*row.zoom-row.size[0])<=2);
  }
  const png=(await main.webContents.capturePage()).toPNG();
  const size={width:png.readUInt32BE(16),height:png.readUInt32BE(20)};
  const health=await run(main,`DKDSUI.host.interfaceLayout.captureHealth({kind:'full-viewport',cssWidth:innerWidth,cssHeight:innerHeight,pixelWidth:${size.width},pixelHeight:${size.height}})`);
  assert.equal(health.comparable,true,JSON.stringify(health));
  console.log('settled',percent,density,seats.map(x=>x.width),seats[0].dpr);
}
const storage=()=>run(main,`Object.keys(localStorage).filter(k=>k.endsWith('.@core/interface.desktopAppearance')).map(k=>JSON.parse(localStorage.getItem(k)))`);
const finish=async action=>{
  const target='.dkds-settings-overlay:not([hidden])';
  const inAdvanced=await run(main,`(()=>{window.__closingInterface=document.querySelector('${target}');return !window.__closingInterface?.hasAttribute('data-interface-hub')&&!!document.querySelector('[data-interface-hub=overview]');})()`);
  await click(target+' [data-action="'+action+'"]');
  await waitFor('!window.__closingInterface?.isConnected');
  if(inAdvanced){
    await waitFor('!!document.querySelector("[data-interface-hub=overview]:not([hidden]) [data-action=cancel]")');
    await click('[data-interface-hub=overview] [data-action=cancel]');
  }
  await waitFor('!document.querySelector(".dkds-settings-overlay")');
};
async function checkTouch(){
  const dev=main.webContents.debugger;
  dev.attach();
  try{
    await run(main,'__displayTest.events.length=0');
    await dev.sendCommand('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:340,y:300,id:1}]});
    await dev.sendCommand('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await delay(60);
    const events=await run(main,'__displayTest.events');
    const event=events.find(row=>row[0]==='pointerdown');
    assert.ok(event?.[3]&&event[4]==='touch'&&Math.abs(event[1]-340)<=1&&Math.abs(event[2]-300)<=1,JSON.stringify(events));
  }finally{dev.detach();}
}
async function checkOverflow(){
  const count=await run(main,`(()=>{
    const bar=document.getElementById('statusBar');
    bar.style.width='215px';bar.style.right='auto';
    return bar.querySelectorAll('.plugin-status-item:not(.hidden)').length;
  })()`);
  assert.ok(count>0);
  await waitFor('!!document.querySelector("[data-dkds-status-overflow]")');
  await click('[data-dkds-status-overflow]');
  const visible=await run(main,`document.querySelectorAll('.dkds-context-menu[data-owner="core.status-overflow"] .dkds-context-item').length`);
  assert.equal(visible,count);
  await run(main,'document.getElementById("statusBar").removeAttribute("style")');
  await waitFor('!document.querySelector("[data-dkds-status-overflow]")');
}
async function checkFloatingNavigation(){
  main.focus();main.webContents.focus();
  const selector='.dkds-scientific-nav-tools .dkds-scientific-nav-drag';
  function read(selector){
    const drag=[...document.querySelectorAll(selector)].find(el=>el.getClientRects().length);
    const tools=drag.parentElement,rect=tools.getBoundingClientRect(),handle=drag.getBoundingClientRect();
    const keys=Object.keys(localStorage).filter(k=>k.includes('.scientific-nav.')).sort();
    return {
      point:[Math.round(handle.x+handle.width/2),Math.round(handle.y+handle.height/2)],
      rect:[rect.x,rect.y,rect.width,rect.height],moved:tools.dataset.moved==='1',
      anchors:keys.map(k=>[k,localStorage.getItem(k)])
    };
  }
  const nav=()=>run(main,'('+read.toString()+')('+JSON.stringify(selector)+')');
  const mouse=(type,x,y,extra={})=>main.webContents.sendInputEvent({type,x,y,...extra});
  async function capture(){
    mouse('mouseMove',4,4);
    await delay(350);
    const state=await nav();
    const [x,y,width,height]=state.rect;
    const crop=await main.webContents.capturePage({x:Math.floor(x)-2,y:Math.floor(y)-2,
      width:Math.ceil(width)+4,height:Math.ceil(height)+4});
    assert.ok(!crop.isEmpty());
    return {...state,sha256:require('node:crypto').createHash('sha256').update(crop.toPNG()).digest('hex')};
  }
  async function verify(before){
    await open();await setField('percent',125);await setField('density','compact');
    await settled(125,'compact');
    const preview=await nav();
    assert.ok(preview.rect[0]<before.rect[0]-100,JSON.stringify(preview));
    assert.deepEqual(preview.anchors,before.anchors);
    await finish('cancel');await settled(100);
    const after=await capture();
    assert.deepEqual(after,before);
    console.log('floating navigation',before.moved?'dragged':'automatic',before.rect,preview.rect,after.rect,after.sha256);
  }
  const original=await capture();
  assert.equal(original.moved,false);await verify(original);
  const [x,y]=original.point;
  mouse('mouseMove',x,y);await delay(60);
  mouse('mouseDown',x,y,{button:'left',clickCount:1});await delay(60);
  mouse('mouseMove',x-75,y+85,{modifiers:['leftButtonDown']});await delay(60);
  mouse('mouseUp',x-75,y+85,{button:'left',clickCount:1});mouse('mouseMove',4,4);
  await waitFor('!document.querySelector(".dkds-scientific-nav-tools.is-touch-visible")');
  const dragged=await capture();
  assert.equal(dragged.moved,true);
  assert.ok(dragged.anchors.length>0);
  assert.ok(Math.abs(dragged.point[0]-x+75)<=2&&Math.abs(dragged.point[1]-y-85)<=2);
  await verify(dragged);
  await run(main,'[...document.querySelectorAll('+JSON.stringify(selector)+')].find(el=>el.getClientRects().length).focus()');
  main.webContents.sendInputEvent({type:'keyDown',keyCode:'Home'});
  main.webContents.sendInputEvent({type:'keyUp',keyCode:'Home'});
  await waitFor("!document.querySelector('.dkds-scientific-nav-tools[data-moved]')",1800);
  await run(main,'document.activeElement.blur()');
  const reset=await capture();
  assert.equal(reset.moved,false);
  assert.deepEqual(reset.anchors,original.anchors);
  // Home deliberately chooses the current CSS inset (after font metrics have settled).
  assert.ok(Math.abs(reset.rect[0]-original.rect[0])<=8&&Math.abs(reset.rect[1]-original.rect[1])<=1);
}
async function check(){
  if(process.env.DKDS_LAYOUT_TEST)return require('./workspace-profiles-electron.cjs')({main,run,waitFor,click,finish,delay,errors,ipcMain,pageFixture});
  assert.deepEqual(await run(main,'DKDSUI.host.interfaceLayout.preflight().controls'),{uiScale:true,density:true,apply:true});
  await openAux('resonance',false);
  await checkFloatingNavigation();
  await run(main,`(${pageFixture.toString()})()`);
  const baseline=await run(main,'__displayTest.verify()');
  console.log('baseline',baseline.automatic.slice(0,2),baseline.fixed.slice(0,2),baseline.vector.slice(0,2));
  assert.equal(baseline.samePage,true);
  assert.equal(baseline.sameChart,true);
  assert.deepEqual(baseline.edges,[true,true]);
  assert.deepEqual(baseline.data,[2,3,4]);
  await open();
  await click('[data-setting-preset="125"]');
  await settled(125);
  await openAux('ter',true);
  await settled(125);
  await checkMouse(1.25);
  await checkTouch();
  await checkOverflow();
  for(const [percent,density] of [[125,'compact'],[80,'spacious'],[90,'default'],[100,'default'],[110,'compact'],[150,'spacious'],[107,'default']]){
    if(percent===107)await setField('percent',percent);else await click('[data-setting-preset="'+percent+'"]');
    await setField('density',density);
    await settled(percent,density);
    assert.deepEqual(await run(main,'__displayTest.verify()'),baseline);
    assert.deepEqual(await storage(),[]);
  }
  await finish('cancel');
  await settled(100);
  await open();
  await setField('percent',113);await setField('density','compact');await finish('apply');
  await settled(113,'compact');
  const saved=[{schema:1,uiScale:1.13,density:'compact'}];
  assert.deepEqual(await storage(),saved);
  await open();await setField('percent',125);await settled(125,'compact');
  main.focus();
  await run(main,'document.querySelector("[data-setting-id=percent]").focus()');
  main.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  main.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await waitFor('!document.querySelector(".dkds-settings-overlay")');
  await settled(113,'compact');
  await open();await setField('percent',110);await settled(110,'compact');
  await run(main,`window.realSetItem=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){if(k.endsWith('.desktopAppearance'))throw new Error("quota");return window.realSetItem.call(this,k,v);};true`);
  await click('.dkds-settings-overlay [data-action="apply"]');
  await waitFor('!!document.querySelector(".dkds-settings-body [role=alert]")');
  await settled(113,'compact');assert.deepEqual(await storage(),saved);
  await run(main,'Storage.prototype.setItem=window.realSetItem;true');await finish('cancel');
  // Simulate a renderer disappearing mid-preview. The persisted profile,
  // not Chromium's last zoom for the URL, is authoritative after reload.
  await open();await setField('percent',125);await settled(125,'compact');
  const loaded=new Promise(resolve=>main.webContents.once('did-finish-load',resolve));
  main.webContents.reload();await loaded;
  await waitFor('!document.getElementById("interfaceIndexBtn").classList.contains("hidden")');
  await settled(113,'compact');assert.deepEqual(await storage(),saved);
  await open();await click('.dkds-settings-overlay [data-action="reset"]');
  await settled(100);assert.deepEqual(await storage(),saved);
  await finish('cancel');await settled(113,'compact');
  await open();await click('.dkds-settings-overlay [data-action="reset"]');
  await finish('apply');await settled(100);
  assert.deepEqual(await storage(),[]);
  assert.deepEqual(errors,[]);
  console.log('PASS: real settings, main+dedicated+prewarmed, viewport, density, overflow, PNG/SVG, pointer, touch, Esc, save failure, reset, cancel, reload.');
}
