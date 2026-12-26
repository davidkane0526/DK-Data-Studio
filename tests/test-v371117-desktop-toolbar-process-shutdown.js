'use strict';

const assert=require('assert');
const fs=require('fs');
const path=require('path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');

async function assertRendererSmoke(source,{preloadFlag,getter,active}){
  const nodes=new Map(), scheduled=[];
  const document={documentElement:{dataset:{}}};
  let closes=0;
  const electronAPI={
    shutdownSmokeMode:preloadFlag,
    minimizeCurrentWindow(){},
    toggleMaximizeCurrentWindow(){},
    closeCurrentWindow(){closes++;},
    getCurrentWindowState(){return {maximized:false};}
  };
  if(getter)electronAPI.getShutdownSmokeMode=getter;
  const module={exports:{}};
  vm.runInNewContext(source,{
    module,
    document,
    window:{electronAPI},
    require:id=>{
      assert.strictEqual(id,'./context');
      return {$:selector=>{
        if(!nodes.has(selector))nodes.set(selector,{
          classList:{remove(){}},setAttribute(){},removeAttribute(){}
        });
        return nodes.get(selector);
      }};
    },
    setTimeout(fn,delay){scheduled.push({fn,delay});}
  });
  assert.strictEqual(await module.exports.initializeWindowChrome(),true);
  assert.strictEqual(document.documentElement.dataset.dkdsShutdownSmokeMode,active?'active':undefined);
  assert.deepStrictEqual(scheduled.map(x=>x.delay),active?[1500]:[]);
  assert.strictEqual(closes,0);
  for(const task of scheduled)task.fn();
  assert.strictEqual(closes,active?1:0,'Smoke must take the exact closeCurrentWindow command, not close by PID.');
  nodes.get('#windowCloseBtn').onclick();
  assert.strictEqual(closes,active?2:1,'The real titlebar button must share that renderer command.');
}

async function main(){
  const css=read('src/styles/structure/schema-and-plugin-ui.css');
  // Desktop authoring actions differ by available host capability and may
  // include JavaScript and export. Keep all visible actions with their group,
  // rather than reserving a stale fixed number of grid tracks.
  assert(
    !css.includes('grid-template-columns:minmax(0,1fr) auto auto auto auto auto;') &&
    /\.plugin-manager-toolbar-card\s*\{[^}]*display:flex;[^}]*flex-wrap:wrap;/.test(css) &&
    /\.plugin-manager-filter-group\s*\{[^}]*grid-template-columns:minmax\(0,1fr\) auto auto;/.test(css) &&
    /\.plugin-manager-action-group\s*\{[^}]*display:flex;[^}]*flex-wrap:wrap;/.test(css),
    'Desktop Plugin Manager must group flexible filters and all currently visible actions instead of relying on a six-slot grid.'
  );
  assert(
    /\.plugin-manager-action-group>button\{[^}]*white-space:nowrap;/.test(css) &&
    /\.plugin-manager-action-group>button:nth-child\(odd of button:not\(\[hidden\]\):not\(\.hidden\)\):nth-last-child\(1 of button:not\(\[hidden\]\):not\(\.hidden\)\)\{grid-column:1\/-1\}/.test(css),
    'Desktop actions must stay compact when space allows and avoid an accidental orphan in the intentional narrow action group.'
  );
  const toolbar=read('src/index.html');
  assert(toolbar.includes('class="plugin-manager-filter-group"')&&toolbar.includes('class="plugin-manager-action-group"')&&
    ['pluginManagerSearch','pluginManagerFilter','pluginManagerTypeFilter','pluginManagerInstallBtn','pluginManagerOpenFolderBtn'].every(id=>toolbar.includes('id="'+id+'"')),
    'Retain canonical Plugin Manager controls while adapting the layout.');


  const desktopMain=read('desktop/main.js');
  assert(
    desktopMain.includes("const { createShutdownRuntime } = require('./main-modules/shutdown-runtime');") &&
    desktopMain.includes("shutdownRuntime.requestQuit('primary-window-close')") &&
    desktopMain.includes("app.on('before-quit', event => shutdownRuntime.beforeQuit(event));"),
    'Desktop lifetime must be owned by the shared shutdown coordinator.'
  );
  assert(
    !desktopMain.includes("try { lanWebServer?.stop(false); }") &&
    !desktopMain.includes("try { mcpServer?.stop?.(); }"),
    'before-quit must not fire-and-forget asynchronous server shutdown.'
  );

  assert(
    desktopMain.includes("if(win===primaryWindow){shutdownRuntime.requestQuit('primary-window-command');return true;}"),
    'The renderer titlebar close command for the primary window must enter the application shutdown coordinator directly instead of round-tripping through BrowserWindow.close().'
  );

  const lan=read('desktop/lan-web-server.js');
  const mcp=read('services/mcp-server.js');
  assert(
    lan.includes('server.closeIdleConnections?.();') && lan.includes('server.closeAllConnections?.();'),
    'LAN Web shutdown must close keep-alive and active HTTP connections.'
  );
  assert(
    mcp.includes('server.closeIdleConnections?.();') && mcp.includes('server.closeAllConnections?.();'),
    'MCP shutdown must close keep-alive and active HTTP connections.'
  );

  const smb=read('services/smb-service.js');
  assert(
    smb.includes('const activeSmbChildren = new Set();') &&
    smb.includes('function spawnSmbChild(') &&
    smb.includes('for (const child of [...activeSmbChildren])') &&
    smb.includes('if (!child.killed) child.kill()'),
    'SMB child processes must be application-owned and terminated during shutdown.'
  );


  const shutdownSource=read('desktop/main-modules/shutdown-runtime.js');
  const auxiliarySource=read('desktop/main-modules/auxiliary-window-runtime.js');
  const updaterSource=read('desktop/update-client.js');
  const discoverySource=read('desktop/lan-discovery-service.js');
  const workflowSource=read('.github/workflows/build-windows.yml');
  const packagedShutdownScript=read('tools/windows/test-packaged-shutdown.ps1');
  const packagedShutdownProbe=read('tools/windows/PackagedShutdownProbe.cs');
  const preloadSource=read('desktop/preload.js');
  const chromeSource=read('src/app/modules/window-chrome.js');
  assert(
    shutdownSource.includes("if(typeof app?.exit==='function')app.exit(0)") &&
    !shutdownSource.includes("queueMicrotask(()=>app?.quit?.())"),
    'After owned resources drain, Desktop shutdown must commit through app.exit(0), not re-enter the cancellable window-close chain.'
  );
  assert(
    auxiliarySource.includes('async function drainAllAuxiliaryWindows') &&
    auxiliarySource.includes('const closed=await Promise.all(waits);'),
    'Desktop shutdown must wait for every auxiliary BrowserWindow to actually close.'
  );
  assert(
    updaterSource.includes('async stop()') &&
    updaterSource.includes('this.closeWebSocket(true);') &&
    updaterSource.includes("socket.once('close',done);"),
    'LAN updater shutdown must await UDP close and terminate its WebSocket transport.'
  );
  assert(
    discoverySource.includes('await Promise.all([closeSocket(ssdp),closeSocket(mdns)]);'),
    'LAN discovery shutdown must await both SSDP and mDNS sockets.'
  );

  assert(
    shutdownSource.includes('drainTimeoutMs=1800') &&
    shutdownSource.includes('Shutdown drain deadline exceeded') &&
    shutdownSource.includes("safeCall('auxiliary-windows-final',drainAuxiliaryWindows,Math.min(750,drainTimeoutMs))"),
    'Desktop shutdown must have a bounded drain deadline so one stuck resource can never keep the process alive forever.'
  );
  assert(
    updaterSource.includes('this.shuttingDown = true;') &&
    updaterSource.includes('if(this.shuttingDown||!this.networkActive)return;') &&
    updaterSource.includes('if(this.shuttingDown||!this.networkActive)return false;'),
    'LAN updater must not resurrect network transports after shutdown begins.'
  );
  assert(
    discoverySource.includes('this.lifecycleEpoch=0;') &&
    discoverySource.includes('async startSsdp(epoch=this.lifecycleEpoch)') &&
    discoverySource.includes('async startMdns(epoch=this.lifecycleEpoch)') &&
    discoverySource.includes('this.lifecycleEpoch+=1;'),
    'LAN discovery must invalidate in-flight restart generations during shutdown.'
  );

  assert(
    preloadSource.includes("shutdownSmokeMode: process.env.DKDS_WINDOW_COMMAND_CLOSE_SMOKE === '1'") &&
    desktopMain.includes("process.env.DKDS_WINDOW_COMMAND_CLOSE_SMOKE === '1'") &&
    packagedShutdownScript.includes("DKDS_WINDOW_COMMAND_CLOSE_SMOKE = '1'"),
    'Windows CI must drive the exact renderer closeCurrentWindow titlebar path through an inherited smoke environment.'
  );
  await assertRendererSmoke(chromeSource,{preloadFlag:true,active:true});
  await assertRendererSmoke(chromeSource,{preloadFlag:false,getter:async()=>true,active:true});
  await assertRendererSmoke(chromeSource,{preloadFlag:true,getter:async()=>false,active:false});
  await assertRendererSmoke(chromeSource,{preloadFlag:true,getter:async()=>{throw Error('Fixture IPC unavailable');},active:true});
  await assertRendererSmoke(chromeSource,{preloadFlag:false,active:false});
  assert(
    workflowSource.includes('Verify packaged Desktop process tree exits') &&
    (workflowSource.match(/test-packaged-shutdown\.ps1' -ExecutablePath/g)||[]).length===3 &&
    workflowSource.includes('-CommandCloseSmoke') &&
    packagedShutdownScript.includes('.RequestClose($window)') &&
    packagedShutdownProbe.includes('PostMessageW(expected.Handle, WmClose') &&
    packagedShutdownProbe.includes('start != expected.CreationTime') &&
    packagedShutdownProbe.includes('IsProcessInJob(process, Job(), out contained) && contained') &&
    packagedShutdownScript.includes('if (-not $probe.WaitForEmpty($ExitTimeoutSeconds * 1000))') &&
    packagedShutdownScript.includes('Residual owned application processes after main-window close:') &&
    packagedShutdownScript.indexOf('WaitForEmpty(')<packagedShutdownScript.indexOf('$probe.Dispose()'),
    'Windows CI must use the owned application window, measure natural tree exit, and fail on residual processes before isolated cleanup.'
  );

  const {createShutdownRuntime}=require('../desktop/main-modules/shutdown-runtime');
  const calls=[];
  let exitCount=0,lanResolve,mcpResolve,rejected=false;
  const pending=new Map([['pending',{
    timer:setTimeout(()=>{},1000),
    reject:()=>{rejected=true;}
  }]]);
  pending.get('pending').timer.unref?.();

  const runtime=createShutdownRuntime({
    app:{exit(code){assert.strictEqual(code,0);exitCount+=1;calls.push('exit');}},
    setAppQuitting:value=>calls.push(`quitting:${value}`),
    drainAuxiliaryWindows:async()=>{calls.push('aux-start');await Promise.resolve();calls.push('aux-done');},
    prepareProjectSafety:reason=>calls.push(`safety:${reason}`),
    stopLanUpdater:()=>calls.push('updater'),
    stopLanWebServer:()=>new Promise(resolve=>{calls.push('lan-start');lanResolve=()=>{calls.push('lan-done');resolve();};}),
    stopMcpServer:()=>new Promise(resolve=>{calls.push('mcp-start');mcpResolve=()=>{calls.push('mcp-done');resolve();};}),
    shutdownSmbSessions:()=>calls.push('smb'),
    pendingRequestMaps:[pending],
    logger:{error(){}}
  });

  const shutdown=runtime.requestQuit('test-close');
  assert.strictEqual(runtime.requestQuit('duplicate-close'),shutdown,'Duplicate close must share the same preflight and shutdown.');
  // The close guard awaits the workspace response before starting the owned drains.
  await new Promise(resolve=>setImmediate(resolve));
  assert(runtime.isShuttingDown(),'Shutdown coordinator must enter one shared in-flight lifecycle.');
  assert.strictEqual(pending.size,0,'Pending host requests must be cleared during shutdown.');
  assert(rejected,'Pending host requests must be rejected during shutdown.');
  assert.strictEqual(exitCount,0,'Electron must not exit before asynchronous services drain.');

  assert(typeof lanResolve==='function'&&typeof mcpResolve==='function','Both asynchronous drains must actually start.');
  lanResolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.strictEqual(exitCount,0,'Electron must still wait while another service is draining.');
  mcpResolve();
  await shutdown;
  await new Promise(resolve=>setImmediate(resolve));

  assert(runtime.isReadyForQuit(),'Shutdown coordinator must publish a final ready state.');
  assert.strictEqual(exitCount,1,'Electron exit must be committed exactly once after all services drain.');
  assert(calls.indexOf('lan-done')<calls.indexOf('exit')&&calls.indexOf('mcp-done')<calls.indexOf('exit'),
    'Service completion must happen before Electron exit.');
  assert(calls.filter(v=>v==='aux-done').length>=2,'Auxiliary windows must be fully drained before and after service shutdown.');

  let deadlineExitCount=0;
  const deadlineRuntime=createShutdownRuntime({
    app:{exit(){deadlineExitCount+=1;}},
    drainAuxiliaryWindows:()=>new Promise(()=>{}),
    stopLanUpdater:()=>new Promise(()=>{}),
    stopLanWebServer:()=>new Promise(()=>{}),
    stopMcpServer:()=>new Promise(()=>{}),
    drainTimeoutMs:20,
    logger:{error(){}}
  });
  const started=Date.now();
  await deadlineRuntime.requestQuit('deadline-regression');
  await new Promise(resolve=>setImmediate(resolve));
  assert.strictEqual(deadlineExitCount,1,'A permanently stuck shutdown resource must not prevent the final Electron exit.');
  assert(Date.now()-started<250,'Bounded shutdown must not inherit the lifetime of a never-resolving resource.');

  console.log('v3.71.120 Desktop renderer-titlebar + packaged process-tree shutdown PASS');
}

// Unref'd service deadlines alone do not hold the Node process open. Keep
// a referenced watchdog so every asynchronous assertion must run or fail.
let watchdog;
Promise.race([main(),new Promise((_,reject)=>{
  watchdog=setTimeout(()=>reject(new Error('Shutdown regression did not reach all assertions.')),4000);
})]).catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>clearTimeout(watchdog));
