'use strict';
// Run the shipped renderer offline, with its real Unit factories, styles, theme and layout
// engine. No Playwright, downloaded browser, user profile, transferred file or native bridge.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),origin='https://host-unit.invalid';
const tests=['test-action-optical-spacing.js','test-plugin-resource-card-ui.js','test-agent-cloud-unit-mount.js','test-ai-memory-task-unit-mount.js','test-disclosure-native-marker.js','test-layout-alignment-mount.js','test-shared-host-page-header-rhythm.js','test-shared-context-menu-touch-target.js','test-context-menu-slot-keyboard.js','test-content-row-live-language.js','test-host-control-conformance.js','test-host-surface-control-names.js','test-modal-keyboard-ownership.js','test-shell-command-dismissal.js','test-startup-menu-readiness.js','test-import-live-catalog.js','test-scientific-curve-breaks-mount.js'];
function run(file){
  const test=path.basename(file);
  if(!tests.includes(test))throw Error('Unknown host Unit test: '+test);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-host-unit-'));
  try{
    let flags=[];
    if(process.platform==='linux'&&!process.env.DISPLAY){
      flags=['--ozone-platform=headless','--no-sandbox'];
      // CI often mounts a very small /dev/shm. Prefer a healthy shared-memory
      // mount, not a cache/tmp volume that may already hold build artifacts.
      let available=0;try{const x=fs.statfsSync('/dev/shm');available=x.bavail*x.bsize;}catch{}
      if(available<=64*1024*1024)flags.push('--disable-dev-shm-usage');
    }
    const env={...process.env,DKDS_HOST_UNIT_CASE:test,DKDS_HOST_UNIT_DIR:dir};
    delete env.ELECTRON_RUN_AS_NODE;
    const child=spawnSync(require('electron'),[...flags,'--force-device-scale-factor=1','--disable-gpu','--disable-background-networking',__filename],{cwd:root,env,encoding:'utf8',timeout:90000,maxBuffer:1024*1024,windowsHide:true});
    if(child.stdout)process.stdout.write(child.stdout);
    if(child.error||child.status!==0){if(child.stderr)process.stderr.write(child.stderr);throw child.error||Error(test+' failed in the real renderer (exit '+child.status+')');}
  } finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:200});}
}
module.exports={run};
if(process.type==='browser'&&process.versions.electron&&process.env.DKDS_HOST_UNIT_CASE){
  const {app,protocol,BrowserWindow,session}=require('electron');
  const test=process.env.DKDS_HOST_UNIT_CASE,dir=process.env.DKDS_HOST_UNIT_DIR;
  if(!tests.includes(test)||!dir)throw Error('Use the scoped Node test entry point.');
  app.setPath('userData',dir);
  const types={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.ico':'image/x-icon'};
  const allowed=/^\/(?:src|assets|config|sdk|node_modules)\/|^\/(?:build-info|package)\.json$/;
  app.whenReady().then(async()=>{
    let win,rc=0;
    try{
      const suite=require(path.resolve(root,'tests',test));
      // This one allowlisted fixture holds the local kernel response while the real
      // document is already painted. Other tests have no interception or delay.
      const early=test==='test-startup-menu-readiness.js';let kernelPassed=!early;
      let reached,release;const kernelRequest=early&&new Promise(r=>{reached=r;});
      const kernelHold=early&&new Promise(r=>{release=r;});
      await protocol.handle('https',async req=>{
        const url=new URL(req.url),name=decodeURIComponent(url.pathname);
        const file=path.resolve(root,'.'+name);
        if(url.origin!==origin||req.method!=='GET'||!allowed.test(name)||!file.startsWith(root+path.sep))return new Response(null,{status:403});
        if(early&&name==='/src/generated/runtime/plugin-kernel.js'){reached();await kernelHold;}
        try{return new Response(await fs.promises.readFile(file),{headers:{'Content-Type':types[path.extname(file)]||'application/octet-stream'}});}
        catch{return new Response(null,{status:404});}
      });
      session.defaultSession.webRequest.onBeforeRequest((d,done)=>{const u=new URL(d.url);done({cancel:!['data:','blob:','about:'].includes(u.protocol)&&u.origin!==origin});});
      win=new BrowserWindow({show:false,useContentSize:true,width:1280,height:800,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,offscreen:true}});
      const evaluate=async(fn,arg)=>{
        const expression='('+String(fn)+')('+JSON.stringify(arg)+')';
        if(kernelPassed)return win.webContents.executeJavaScript(expression);
        // Electron's executeJavaScript intentionally waits for load completion; the native
        // debugger is the real input/DOM surface during this deliberately held response.
        const debug=win.webContents.debugger;if(!debug.isAttached())debug.attach('1.3');
        const out=await debug.sendCommand('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
        if(out.exceptionDetails)throw Error(out.exceptionDetails.exception?.description||out.exceptionDetails.text);
        return out.result.value;
      };
      const size=async(w,h)=>{win.setContentSize(w,h);await evaluate(async({w,h})=>{for(let i=0;i<100;i++){if(innerWidth===w&&innerHeight===h)return;await new Promise(r=>setTimeout(r,10));}throw Error('Viewport did not reach '+w+'x'+h+'; got '+innerWidth+'x'+innerHeight);},{w,h});};
      const axNames=async selector=>{
        const debug=win.webContents.debugger;if(!debug.isAttached())debug.attach('1.3');
        await debug.sendCommand('Accessibility.enable');
        const {root:doc}=await debug.sendCommand('DOM.getDocument',{depth:0});
        const {nodeIds}=await debug.sendCommand('DOM.querySelectorAll',{nodeId:doc.nodeId,selector});
        const names=[];
        for(const nodeId of nodeIds){
          const {nodes}=await debug.sendCommand('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false});
          names.push(nodes[0]?.ignored?null:(nodes[0]?.name?.value??null));
        }
        return names;
      };
      const coarse=async enabled=>{
        const debug=win.webContents.debugger;if(!debug.isAttached())debug.attach('1.3');
        await debug.sendCommand('Emulation.setTouchEmulationEnabled',enabled?{enabled:true,maxTouchPoints:1}:{enabled:false});
        await evaluate(()=>window.DKDSPlatform.refresh().pointer);
      };
      const tap=async(x,y)=>{
        const debug=win.webContents.debugger;
        if(!debug.isAttached())debug.attach('1.3');
        await debug.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
        try{
          await debug.sendCommand('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
          await debug.sendCommand('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        }finally{await debug.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:false});}
      };
      const click=async(x,y)=>{
        const debug=win.webContents.debugger;if(!debug.isAttached())debug.attach('1.3');
        await debug.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
        await debug.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
      };
      const press=async (code,modifiers=0)=>{
        const debug=win.webContents.debugger;if(!debug.isAttached())debug.attach('1.3');
        const keys={Enter:['Enter',13,'\r'],Space:[' ',32,' '],Tab:['Tab',9,''],Escape:['Escape',27,''],KeyZ:['z',90,'']};
        const [key,windowsVirtualKeyCode,text]=keys[code]||[];
        if(!key)throw Error('Unknown test key: '+code);
        const detail={key,code,windowsVirtualKeyCode,modifiers};
        await debug.sendCommand('Input.dispatchKeyEvent',{type:'rawKeyDown',...detail});
        if(text)await debug.sendCommand('Input.dispatchKeyEvent',{type:'char',...detail,text,unmodifiedText:text});
        await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',...detail});
      };
      const loadHost=async host=>{await win.loadURL(origin+'/src/index.html'+(host==='mobile'?'?reactNative=1':''));await evaluate(async()=>{for(let i=0;i<400;i++){if(window.DKDSUI?.createScope&&window.DKDSMobileHost?.invoke&&window.DKDSConnectivity?.agent)return;await new Promise(r=>setTimeout(r,25));}throw Error('Production renderer host did not mount');});};
      const pixels=async(rect)=>{const image=await win.webContents.capturePage(rect),size=image.getSize();return {...size,bgra:image.toBitmap()};};
      const page={evaluate,size,tap,click,press,axNames,coarse,loadHost,pixels},navigation=win.loadURL(origin+'/src/index.html');
      if(early){
        let timer;try{
          await Promise.race([kernelRequest,new Promise((_ok,fail)=>{timer=setTimeout(()=>fail(Error('Cold host never requested plugin kernel')),10000);})]);
          await suite.beforeReady(page);
        }finally{clearTimeout(timer);kernelPassed=true;release();}
      }
      await navigation;
      await evaluate(async()=>{for(let i=0;i<400;i++){if(window.DKDSUI?.createScope&&document.querySelector('#dkaiAdvanced details')&&window.DKDSConnectivity?.agent)return;await new Promise(r=>setTimeout(r,25));}throw Error('Production host/plugin mount missing');});
      await suite(page);
    }catch(e){console.error(e.stack||e);rc=1;}
    finally{if(win&&!win.isDestroyed())win.destroy();app.exit(rc);}
  }).catch(e=>{console.error(e);app.exit(1);});
}
