'use strict';
// Run from the repo root after staging the Android assets. This test executes
// the React component tree and its actual bridge against Chromium with touch.
// The Android native primitives are doubles, NOT an emulator or device.
// Requires TypeScript, React and react-test-renderer matching mobile/package.json,
// Playwright, and CHROME pointing to Chromium. No network or user profile.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const React=require('react'),renderer=require('react-test-renderer'),ts=require('typescript');
const assets=path.resolve(process.argv[2]||'mobile/assets/web');
const pause=delay=>new Promise(resolve=>setTimeout(resolve,delay));
async function until(get,label){
  for(let i=0;i<150;i++){
    const state=get();
    if(state)return state;
    await pause(30);
  }
  throw Error('Timed out waiting for '+label);
}

function android(){
  const noop=()=>{},listen=()=>({remove:noop}),notices=[];
  let dimensions={width:Number(process.env.WIDTH)||360,height:Number(process.env.HEIGHT)||710};
  const rn={
    View:'View',Text:'Text',Pressable:'Pressable',ScrollView:'ScrollView',ActivityIndicator:'ActivityIndicator',
    Animated:{View:'Animated.View',Value:class{},timing:()=>({start:noop})},Easing:{out:noop,cubic:noop},
    StyleSheet:{create:value=>value,absoluteFill:{},hairlineWidth:.5},Alert:{alert:noop},
    Modal:({visible,children})=>visible?children:null,
    NativeModules:{DkdsNativeHost:{captureScreen:async(name,directory)=>{rn.lastScreenshot={name,directory};return {path:name};}}},Linking:{addEventListener:(key,fn)=>{rn.link=fn;return listen();}},DeviceEventEmitter:{addListener:listen},
    AppState:{currentState:'active',addEventListener:(key,fn)=>{rn.appState=fn;return listen();}},
    BackHandler:{addEventListener:(key,fn)=>{rn.back=fn;return listen();}},
    useWindowDimensions:()=>dimensions,resize:(value)=>{dimensions=value;},
    PixelRatio:{get:()=>Number(process.env.DPR)||2},ToastAndroid:{show:text=>notices.push(text)},
  };
  const libs={react:React,'react-native':rn,'react-native-webview':{WebView:'WebView'},
    'react-native-safe-area-context':{SafeAreaProvider:'SafeAreaProvider',SafeAreaView:'SafeAreaView'},
    'expo-status-bar':{StatusBar:'StatusBar'},'expo-navigation-bar':{NavigationBar:Object.assign(()=>null,{setHidden:noop})}};
  const modules=new Map();
  function load(request,base){
    if(libs[request])return libs[request];
    if(request.startsWith('expo-'))return {};
    if(!request.startsWith('.'))return require(request);
    const file=['.ts','.tsx','.js'].map(ext=>path.resolve(base,request+ext)).find(name=>fs.existsSync(name));
    if(!file)throw Error('Unknown module: '+request);
    if(modules.has(file))return modules.get(file).exports;
    const module={exports:{}};
    modules.set(file,module);
    const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,compilerOptions:{
      jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true
    }}).outputText;
    vm.runInNewContext(code,{module,exports:module.exports,require:q=>load(q,path.dirname(file)),
      setInterval,setTimeout,clearInterval,clearTimeout,console,Promise},{filename:file});
    return module.exports;
  }
  const App=load('./App',path.resolve('mobile')).default;
  return {App,rn,notices,styles:load('./src/styles/shell-styles',path.resolve('mobile')).shellStyles};
}
async function run(browser){
  const {App,rn,notices,styles}=android();
  let physical={width:Number(process.env.WIDTH)||360,height:Number(process.env.HEIGHT)||710};
  const dpr=Number(process.env.DPR)||2;
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:physical,deviceScaleFactor:dpr,
    userAgent:'Mozilla/5.0 (Linux; Android 16; WebView) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36'});
  const errors=[],requests=[],acks=[],stages=[],moves=[];
  page.setDefaultTimeout(4800);
  page.on('pageerror',err=>errors.push(err.message));
  await page.route(/^https?:/,route=>route.abort());
  let mounted=0,drop=false,ref,rootStage,app;
  const attachStage=async(node,html,index)=>{
    const frame=await browser.newPage({isMobile:true,hasTouch:true,reducedMotion:'reduce',viewport:{width:physical.width,height:physical.height+64},deviceScaleFactor:dpr});
    node.page=frame;frame.on('pageerror',err=>errors.push(err.message));
    await frame.exposeFunction('androidStagePost',data=>{
      const views=app.root.findAllByType('WebView').filter(v=>v.props.source.html);
      const current=index===0?views.at(-1):(views.length>1&&index===stages.length-1?views[0]:null);
      current?.props.onMessage({nativeEvent:{data}});
    });
    await frame.addInitScript(()=>{window.ReactNativeWebView={postMessage:data=>void window.androidStagePost(data)};});
    await frame.goto('data:text/html;charset=utf-8,'+encodeURIComponent(html));
  };
  app=renderer.create(React.createElement(App),{createNodeMock:el=>{
    if(el.type==='WebView'&&el.props.source?.uri){
      mounted++;
      ref={postMessage:raw=>{
        const msg=JSON.parse(raw);
        if(msg.__dkdsNativeResponse&&msg.value?.density){
          acks.push(msg.value);
          if(drop){drop=false;msg.value.density='wrong';}
        }
        void page.evaluate(value=>document.dispatchEvent(new MessageEvent('message',{data:value})), JSON.stringify(msg)).catch(e=>errors.push(e.message));
      },injectJavaScript:script=>void page.evaluate(script).catch(e=>errors.push(e.message))};
      return ref;
    }
    if(el.type==='WebView'&&el.props.source?.html){
      const index=stages.length,node={injectJavaScript:script=>{
        if(script.includes('window.DKDSAiStage.move('))moves.push({index,script});
        void node.page?.evaluate(script).catch(e=>errors.push(e.message));
      }};
      stages.push(node);
      void attachStage(node,el.props.source.html,index).catch(e=>errors.push(e.message));
      return node;
    }
    if(el.props.collapsable===false&&el.props.pointerEvents==='none'){
      return {measureInWindow:fn=>fn(0,0,physical.width,physical.height+64)};
    }
    return {scrollTo(){},measureInWindow:fn=>fn(0,40,physical.width,physical.height)};
  }});
  try{
    await until(()=>ref,'workspace mount');
    const views=()=>app.root.findAllByType('WebView');
    const main=()=>views().find(v=>v.props.source.uri);
    const stage=()=>views().find(v=>v.props.source.html);
    rootStage=stage();
    const nativeGap=style=>app.root.findAllByType('View').find(v=>{
      const base=v.props.style?.[0];
      return base&&Object.keys(base).join()===Object.keys(style).join()&&
        Object.keys(style).filter(k=>typeof style[k]!=='number').every(k=>base[k]===style[k]);
    })?.props.style[1].gap;
    const layoutUpdate=async(width,height)=>{
      physical={width,height};rn.resize(physical);
      await page.setViewportSize(physical);
      for(const frame of stages.filter(node=>node.page&&!node.page.isClosed()))await frame.page.setViewportSize({width,height:height+64});
      app.update(React.createElement(App));
      await pause(45);
      const event={nativeEvent:{layout:{width,height}}};
      app.root.findAllByType('View').filter(n=>n.props.collapsable===false&&n.props.onLayout).forEach(node=>node.props.onLayout(event));
    };
    const viewportSnapshot=()=>page.evaluate(()=>[innerWidth,innerHeight,visualViewport.width,visualViewport.height,visualViewport.scale]);
    const gaps=()=>[nativeGap(styles.pluginButtonGroup),nativeGap(styles.pluginMeasureLayer),
      nativeGap(styles.nativeStatusItems),nativeGap(styles.nativeStatusMeasureLayer)];
    const open=async(category)=>{
      const tab=await until(()=>app.root.findAllByType('Pressable').find(p=>p.props.accessibilityRole==='tab'),'native project tab');
      tab.props.onPress();
      const button=await until(()=>app.root.findAllByType('Pressable').find(n=>n.props.accessibilityLabel==='界面管理'),'native interface hub');
      assert.equal(app.root.findAllByType('Pressable').filter(n=>n.props.accessibilityLabel==='界面管理').length,1);
      button.props.onPress();
      await page.waitForSelector('[data-interface-hub=overview]');
      if(category){
        await page.locator('[data-interface-hub-advanced]>summary').tap();
        await page.locator('[data-interface-category='+category+']').tap();
        await page.waitForSelector('.dkds-settings-overlay:not([hidden]):not([data-interface-hub])');
      }
    };
    await page.exposeFunction('androidPost',data=>{
      const row=JSON.parse(data);
      if(row.type==='interfacePresentation')requests.push(row.payload);
      main().props.onMessage({nativeEvent:{data}});
    });
    await page.addInitScript(()=>{
      window.DKDSAiNative=true;
      window.ReactNativeWebView={postMessage:data=>void window.androidPost(data)};
    });
    const url=pathToFileURL(path.join(assets,'index.html'))+'?reactNative=1';
    const launch=async()=>{
      main().props.onLoadStart();
      await page.goto(url);
      main().props.onLoadEnd();
      const ready=await page.evaluate(()=>window.DKDSUI.host.interfaceAppearance.ready);
      assert.equal(ready.primary,true);
      await until(()=>main().parent.parent.props.shell.ready,'rendered native shell');
    };
    const overlay=page.locator('.dkds-settings-overlay[data-dkds-profile]:not([hidden])');
    const button=action=>overlay.locator('[data-action="'+action+'"]');
    const density=overlay.locator('[data-setting-id="density"]');
    const percent=overlay.locator('[data-setting-id="percent"]');
    const zoom=async value=>{
      await percent.fill(String(value));
      await percent.dispatchEvent('change');
      await percent.blur();
    };
    const settled=async (value,ratio=1)=>{
      await page.waitForFunction(s=>Math.abs(visualViewport.scale-s)<.012,ratio);
      const stageFrame=await until(()=>stages[0]?.page,'root stage browser');
      await stageFrame.waitForFunction(s=>Math.abs(visualViewport.scale-s)<.012,ratio);
      await page.waitForFunction(d=>(document.documentElement.dataset.dkdsInterfaceDensity||'default')===d,value);
      const [plugin,status]=({compact:[3,10],default:[5,14],spacious:[7,18]})[value];
      assert.deepEqual(gaps(),[plugin,plugin,status,status].map(v=>v*ratio));
      assert.equal(mounted,1);
      assert.equal(stage(),rootStage);
      assert.equal(stage().props.textZoom,100);
      assert.equal(main().props.textZoom,100);
    };
    const storage=()=>page.evaluate(()=>Object.fromEntries(Object.entries(localStorage)
      .filter(([k])=>k.includes('@core/interface.')).map(([k,v])=>[k.split('.').at(-1),JSON.parse(v)])));
    const close=async(action,{keepHub=false}={})=>{
      const actual=await overlay.elementHandle();
      const advanced=await actual.evaluate(node=>!node.hasAttribute('data-interface-hub')&&!!document.querySelector('[data-interface-hub=overview]'));
      await button(action).tap();
      await page.waitForFunction(node=>!node.isConnected,actual);
      if(advanced){
        const hub=page.locator('[data-interface-hub=overview]:not([hidden])');
        await hub.waitFor({state:'visible'});
        if(keepHub)return;
        await hub.locator('[data-action=cancel]').tap();
      }
      await overlay.waitFor({state:'hidden'});
    };
    await launch();
    assert.equal(await page.evaluate(()=>window.DKDSUI.host.interfaceAppearance.supportsScale),true);
    await settled('default');
    const project=()=>page.evaluate(()=>{
      const s=window.DKDSMobileHost.snapshot();
      return {projects:s.projects,active:s.activityId,viewport:[innerWidth,innerHeight,visualViewport.scale],touch:window.DKDSPlatform.profile.interaction.targetMinPx};
    });
    // Cold start loads several plugins AFTER the initial blank tab's
    // fingerprint. Use a fresh clean tab once the authoritative catalog is
    // ready; don't confuse that asynchronous startup edit with a preview.
    await page.waitForFunction(()=>!DKDSPlugins.startupState().deferredPending);
    app.root.findAllByType('Pressable').find(p=>p.props.accessibilityLabel==='新建项目').props.onPress();
    await page.waitForFunction(()=>DKDSMobileHost.snapshot().projects.length===2);
    const before=await project();
    assert.equal(before.projects.find(p=>p.active).dirty,false);
    if(process.env.DKDS_HUB_TEST==='1'){
      const hub=page.locator('[data-interface-hub=overview]');
      await open();
      const constraints=()=>hub.locator('.dkds-settings-body').evaluate(el=>[el.clientWidth,el.scrollWidth]);
      const width=await constraints();
      assert.ok(width[1]-width[0]<=1,JSON.stringify(width));
      assert.equal(await hub.locator('[data-interface-search]:visible').count(),0);
      assert.equal(await hub.locator('[data-interface-category]:visible').count(),0);
      assert.deepEqual(await hub.locator('[data-setting-preset]').allTextContents(),['80%','90%','100%','110%','125%','150%']);
      const presetRows=await hub.locator('[data-setting-preset]').evaluateAll(nodes=>{
        const counts=new Map();
        for(const node of nodes){const y=Math.round(node.getBoundingClientRect().top);counts.set(y,(counts.get(y)||0)+1);}
        return [...counts.values()];
      });
      assert.deepEqual(presetRows,physical.width<=420?[3,3]:[6]);
      if(process.env.OUTPUT)await hub.locator('.dkds-settings-dialog').screenshot({path:path.join(process.env.OUTPUT,'interface-hub-'+physical.width+'.png')});
      await density.selectOption('compact');await settled('compact');
      const details=hub.locator('[data-interface-hub-advanced]>summary');
      await details.tap();
      const advancedWidth=await constraints();
      assert.ok(advancedWidth[1]-advancedWidth[0]<=1,JSON.stringify(advancedWidth));
      if(process.env.OUTPUT)await hub.locator('.dkds-settings-dialog').screenshot({path:path.join(process.env.OUTPUT,'interface-advanced-'+physical.width+'.png')});
      await hub.locator('[data-interface-category=navigation]').tap();
      assert.equal(await hub.evaluate(node=>node.inert),true);
      await overlay.getByRole('button',{name:'返回界面管理'}).waitFor();
      await page.keyboard.press('Escape');
      await hub.waitFor({state:'visible'});
      assert.equal(await density.inputValue(),'compact');
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.interfaceCategory),'navigation');
      assert.deepEqual(await storage(),{});
      await close('apply');await settled('compact');
      assert.equal((await storage()).mobileAppearance.density,'compact');
      await open();await density.selectOption('spacious');await settled('spacious');
      await close('cancel');await settled('compact');
      await open();await details.tap();await hub.locator('[data-interface-reset]').tap();
      await close('cancel',{keepHub:true});await settled('compact');
      await hub.locator('[data-interface-reset]').tap();
      await close('apply');await settled('default');
      assert.deepEqual(await storage(),{});
      assert.deepEqual(await project(),before);
      assert.deepEqual(notices,[]);assert.deepEqual(errors,[]);
      console.log('Mobile interface hub PASS',JSON.stringify({width,advancedWidth,profile:before.viewport,
        nativeDrawerEntries:1,presetRows,focusReturned:true,previewSavedOnlyOnApply:true,resetPreservedProject:true,realBridge:true,nativePrimitives:'test renderer'}));
      return;
    }
    await page.evaluate(async()=>{
      const chart=document.createElement('div');
      chart.style.cssText='position:fixed;bottom:0;left:0;width:188px;height:124px;pointer-events:none';
      document.body.append(chart);
      await DKDSCharts.react(chart,[{x:[0,1,2],y:[1.2345678901234567,1e-19,-3.1],type:'scatter',mode:'lines'}],
        {showlegend:false},{displayModeBar:false});
      window.probe={node:document.querySelector('.analysis-page:not(.hidden)'),chart,ticks:0};
      window.probe.timer=setInterval(()=>window.probe.ticks++,10);
      window.readChart=async()=>{
        const image=async options=>{
          const img=new Image();
          img.src=await DKDSCharts.toImage(chart,options);
          await img.decode();
          const canvas=document.createElement('canvas');
          canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
          const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
          const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
          const hash=await crypto.subtle.digest('SHA-256',rgba);
          return [canvas.width,canvas.height,[...new Uint8Array(hash)].map(v=>v.toString(16).padStart(2,'0')).join('')];
        };
        return {auto:await image({format:'png'}),explicit:await image({format:'png',width:300,height:180,scale:2}),
          raw:DKDSChartExport.sourceData(chart)[0].y};
      };
    });
    const readChart=()=>page.evaluate(()=>window.readChart());
    const baseline=await readChart();
    assert.deepEqual(baseline.raw,[1.2345678901234567,1e-19,-3.1]);
    assert.deepEqual(baseline.explicit.slice(0,2),[600,360]);
    await open();
    assert.equal(await percent.count(),1);
    assert.deepEqual(await overlay.locator('[data-setting-preset]').allTextContents(),
      ['80%','90%','100%','110%','125%','150%']);
    const [physicalWidth,physicalHeight]=[physical.width,physical.height];
    const maxPercent=Math.min(150,Math.floor(physicalWidth/240*100));
    const high=Math.min(150,maxPercent);
    if(maxPercent<150){
      await overlay.locator('[data-setting-preset="150"]').tap();
      await overlay.getByRole('alert').filter({hasText:String(maxPercent)+'%'}).waitFor();
      await settled('default');
      assert.deepEqual(await storage(),{});
      await zoom(high);
    }else await overlay.locator('[data-setting-preset="150"]').tap();
    await settled('default',high/100);
    assert.deepEqual(await readChart(),baseline);
    const [w1,h1,vw1,vh1,ratio1]=await viewportSnapshot();
    assert.ok(Math.abs(vw1*ratio1-physicalWidth)<=2&&Math.abs(vh1*ratio1-physicalHeight)<=2);
    assert.ok(w1<physicalWidth&&h1<physicalHeight);
    if(process.env.OUTPUT)await page.screenshot({path:path.join(process.env.OUTPUT,'scale-mobile.png')});
    // The form is still reachable at the narrow effective scale. Preview,
    // numeric entry, presets, and action footer use the same logical viewport.
    const footer=await overlay.locator('footer').evaluate(node=>{
      const b=node.getBoundingClientRect();return [b.left,b.top,b.right,b.bottom,visualViewport.width,visualViewport.height];
    });
    assert.ok(footer[0]>=0&&footer[1]>=0&&footer[2]<=footer[4]+2&&footer[3]<=footer[5]+2,JSON.stringify(footer));
    await zoom(80);
    await settled('default',.8);
    assert.deepEqual(await readChart(),baseline);
    await zoom(110);
    await settled('default',1.1);
    assert.deepEqual(await storage(),{});
    await close('cancel');
    await settled('default');
    // Persist scaled appearance, then simulate an Android keyboard-height
    // change followed by a smaller window and a return to the original frame.
    await open();
    await zoom(high);
    await settled('default',high/100);
    await close('apply');
    assert.deepEqual(await storage(),{mobileAppearance:{schema:1,uiScale:high/100,density:'default'}});
    await page.evaluate(()=>{
      const pad=document.createElement('div'),handle=document.createElement('span'),target=document.createElement('button');
      pad.id='qaZoomPad';handle.id='qaZoomHandle';target.id='qaZoomAction';
      pad.style.cssText='position:fixed;left:22px;top:16px;width:110px;height:76px;z-index:4400;background:white';
      handle.style.cssText='display:block;height:29px';
      target.dataset.actionId='qaZoomAction';target.textContent='Menu';
      pad.append(handle,target);document.body.append(pad);
      const scope=DKDSUI.createScope('qa-interface-gestures');
      window.qaZoom={pad,target,trace:[],scope,
        mover:new DKDSUI.MovableSurface(scope,{target:pad,handle,persist:false}),
        tooltip:new DKDSUI.TooltipService(scope)};
      const menu=new DKDSUI.ContextMenu('qa-interface-gestures',{anchor:target});
      target.onclick=()=>{const r=target.getBoundingClientRect();menu.open({x:r.left,y:r.bottom+3,items:[
        {id:'actual',label:'Choose',onInvoke:({event})=>qaZoom.trace.push({kind:'menu',x:event.clientX,y:event.clientY,pointer:event.isTrusted})}
      ]});};
    });
    const surface=page.locator('#qaZoomPad');
    const handle=page.locator('#qaZoomHandle');
    const initial=await surface.boundingBox();
    const h=await handle.boundingBox(),[mx,my]=[h.x+12,h.y+12],cdp=await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:mx,y:my,id:1}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:mx+29,y:my+18,id:1}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await cdp.detach();
    const moved=await surface.boundingBox();
    assert.ok(Math.abs(moved.x-initial.x-29)<=2&&Math.abs(moved.y-initial.y-18)<=2,JSON.stringify([initial,moved]));
    const anchor=page.locator('#qaZoomAction');
    // A drag never becomes the tap immediately after it.
    await pause(470);
    const menu=page.getByRole('menuitem',{name:'Choose'});
    await anchor.tap();
    // The production Mobile presenter can consume one outside tap solely to
    // dismiss its previously open parameter drawer. Never send a synthetic
    // click through that gesture boundary.
    if(!await menu.count())await anchor.tap();
    const [targetBox,menuBox]=await Promise.all([anchor.boundingBox(),page.locator('.dkds-context-menu').boundingBox()]);
    assert.ok(Math.abs(menuBox.x-targetBox.x)<2&&Math.abs(menuBox.y-targetBox.y-targetBox.height-3)<2,JSON.stringify([targetBox,menuBox]));
    await menu.tap();
    assert.equal(await page.evaluate(()=>qaZoom.trace[0].pointer),true);
    const tip=await page.evaluate(()=>{
      const r=qaZoom.target.getBoundingClientRect();
      return qaZoom.tooltip.show({text:'UI zoom',point:{x:r.right,y:r.top}}).getBoundingClientRect().toJSON();
    });
    assert.ok(tip.x>=8&&tip.right<=w1+1);
    await page.evaluate(()=>qaZoom.tooltip.hide());
    const popup=await page.evaluate(async ({width,height})=>{
      const pane=document.querySelector('#dkdsThemePanel');
      const anchor={space:'window-dp',x:width*.74,y:height+40,width:18,height:18};
      await DKDSMobileHost.invoke('status',{pluginId:'builtin.status-monitor',id:'theme',anchor});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const r=pane.getBoundingClientRect(),v=visualViewport;
      const expectedCenter=(anchor.x+anchor.width/2)*v.width/width+v.offsetLeft;
      const expectedLeft=Math.max(8,Math.min(innerWidth-r.width-8,expectedCenter-r.width/2));
      const result={shown:!pane.classList.contains('hidden'),top:r.top,left:r.left,right:r.right,bottom:r.bottom,max:innerWidth,height:innerHeight,expectedLeft};
      await DKDSMobileHost.invoke('status',{pluginId:'builtin.status-monitor',id:'theme',anchor});
      return result;
    },physical);
    assert.ok(popup.shown&&Math.abs(popup.left-popup.expectedLeft)<2&&popup.right<=popup.max+1&&
      popup.bottom<=popup.height+1,JSON.stringify(popup));
    // The AI light converts the workspace CSS target to window DPs, then
    // into the overlay viewport CSS coordinates. It does not multiply by DPR.
    const tab=app.root.findAllByType('Pressable').find(node=>node.props.accessibilityRole==='tab');
    const previousStages=stages.length;
    tab.props.onPress();
    const modal=await until(()=>stages.length>previousStages&&stages.at(-1)?.page,'modal stage page');
    await modal.waitForFunction(s=>Math.abs(visualViewport.scale-s)<.012,high/100,{timeout:4600});
    const beforeMotion=moves.length;
    const covered=await page.evaluate(async()=>{
      const tree=await DKDSKernel.call('ui.controls.tree',{semantic:'qaZoomAction'},{source:'mcp'});
      await DKDSAiPresence.run('ui.action.invoke',{id:'qaZoomAction'},false,()=>true);
      return {frame:tree.frame.foreground,nodes:tree.nodes,phase:DKDSAiPresence.recent().at(-1).mode};
    });
    assert.deepEqual(covered,{frame:'native-sheet',nodes:[],phase:'background'});
    assert.equal(moves.length,beforeMotion,'do not point through a native modal');
    app.root.findAllByType('Pressable').find(node=>node.props.accessibilityLabel==='关闭项目管理').props.onPress();
    await pause(100);
    const nativeTree=await page.evaluate(()=>DKDSKernel.call('ui.controls.tree',{semantic:'header:new'},{source:'mcp'}));
    assert.equal(nativeTree.native.foreground,'workspace');assert.equal(nativeTree.native.space,'android-window-dp');
    assert.ok(nativeTree.native.nodes.some(n=>n.ref==='header:new'&&n.point&&n.bounds.width>0));
    await page.evaluate(()=>DKDSAiPresence.run('ui.action.invoke',{id:'qaZoomAction'},false,()=>true));
    const motion=await until(()=>moves.length>beforeMotion&&moves.at(-1),'AI light movement on the visible workspace');
    assert.equal(motion.index,0);
    const point=JSON.parse(motion.script.match(/\.move\((\{[^}]+\}),/)[1]);
    const expected=await page.evaluate(()=>{
      const r=qaZoom.target.getBoundingClientRect(),v=visualViewport;
      return {x:(r.left+r.width/2-v.offsetLeft)*innerWidth/v.width,
        y:(r.top+r.height/2-v.offsetTop)*innerHeight/v.height+40};
    });
    const modalDims=await stages[0].page.evaluate(()=>[visualViewport.width,visualViewport.height,visualViewport.scale]);
    const pointDp=[point.x*physical.width/modalDims[0],point.y*(physical.height+64)/modalDims[1]];
    assert.ok(Math.abs(pointDp[0]-expected.x*physical.width/w1)<2&&Math.abs(pointDp[1]-(expected.y-40)*physical.height/h1-40)<2,
      JSON.stringify({point,pointDp,expected}));
    rn.link({url:'ai-light://tap?x='+Math.round(116*dpr)+'&y='+Math.round(92*dpr)});
    const pixelMove=await until(()=>moves.length>beforeMotion+1&&moves.at(-1),'physical-pixel indicator');
    const pixelPoint=JSON.parse(pixelMove.script.match(/\.move\((\{[^}]+\}),/)[1]);
    const restoredDp=[pixelPoint.x*physical.width/modalDims[0],pixelPoint.y*(physical.height+64)/modalDims[1]];
    assert.ok(Math.abs(restoredDp[0]-116)<.7&&Math.abs(restoredDp[1]-92)<.7,JSON.stringify({dpr,pixelPoint,restoredDp}));
    rn.link({url:'ai-light://end'});
    await pause(100);
    await page.evaluate(()=>{qaZoom.mover.dispose();qaZoom.tooltip.dispose();qaZoom.scope.dispose();qaZoom.pad.remove();});
    // Native screenshot requests retain the original physical-window contract.
    await page.evaluate(()=>electronAPI.captureScreenshot({name:'qa-interface.png',directoryId:'qa-destination'}));
    assert.deepEqual(rn.lastScreenshot,{name:'qa-interface.png',directory:'qa-destination'});
    assert.deepEqual(await readChart(),baseline);
    await layoutUpdate(physicalWidth,Math.max(230,physicalHeight-180));
    await page.waitForFunction(h=>Math.abs(visualViewport.height*visualViewport.scale-h)<=2,physical.height);
    await settled('default',high/100);
    await layoutUpdate(288,physicalHeight);
    const effective=Math.min(high,120);
    await settled('default',effective/100);
    assert.equal((await storage()).mobileAppearance.uiScale,high/100);
    await layoutUpdate(physicalHeight,physicalWidth);
    const rotated=Math.min(high,Math.floor(physicalHeight/240*100));
    await settled('default',rotated/100);
    assert.equal((await storage()).mobileAppearance.uiScale,high/100);
    await layoutUpdate(physicalWidth,physicalHeight);
    await settled('default',high/100);
    rn.appState('background');
    rn.appState('active');
    await settled('default',high/100);
    await open();
    await button('reset').tap();
    await close('apply');
    await settled('default');
    assert.deepEqual(await storage(),{});
    await open();
    const width=await overlay.locator('.dkds-settings-body').evaluate(node=>[node.clientWidth,node.scrollWidth]);
    const fieldBox=await density.boundingBox();
    assert(fieldBox.x+fieldBox.width <= page.viewportSize().width-24&&fieldBox.height>=43,JSON.stringify(fieldBox));
    assert.ok(width[0]>=220&&width[1]-width[0]<=1,JSON.stringify(width));
    await density.selectOption('compact');
    await settled('compact');
    assert.deepEqual(await storage(),{});
    const metrics=()=>page.evaluate(()=>{
      const s=getComputedStyle(document.documentElement);
      return ['--plugin-control-height','--plugin-action-gap','--dkds-visual-gap','--dkds-visual-pad-x'].map(k=>s.getPropertyValue(k).trim());
    });
    assert.deepEqual(await metrics(),['30px','4px','6px','8px']);
    assert.deepEqual(await readChart(),baseline);
    if(process.env.OUTPUT)await page.screenshot({path:path.join(process.env.OUTPUT,'density-mobile.png')});
    await close('cancel');
    await settled('default');
    assert.deepEqual(await storage(),{});
    assert.deepEqual(await project(),before);
    await open();
    await density.selectOption('spacious');
    await settled('spacious');
    assert.deepEqual(await metrics(),['34px','8px','10px','12px']);
    assert.deepEqual(await readChart(),baseline);
    rn.back();
    await overlay.waitFor({state:'hidden'});
    await settled('default');
    await open();
    await density.selectOption('compact');
    await settled('compact');
    await zoom(110);
    await settled('compact',1.1);
    await close('apply');
    assert.deepEqual(await storage(),{mobileAppearance:{schema:1,uiScale:1.1,density:'compact'}});
    assert.deepEqual((await project()).projects,before.projects);
    const live=await page.evaluate(()=>({
      node:probe.node?.isConnected&&probe.node===document.querySelector('.analysis-page:not(.hidden)'),
      chart:probe.chart.isConnected,ticks:probe.ticks
    }));
    assert(live.node&&live.chart&&live.ticks>1);
    assert.deepEqual(await readChart(),baseline);
    await launch(); // explicit restart is only for the recovery test
    await settled('compact',1.1);
    await open();
    await button('reset').tap();
    await settled('default');
    await close('cancel');
    await settled('compact',1.1);
    await open();
    drop=true;
    await density.selectOption('spacious');
    await overlay.locator('[role="alert"]').first().waitFor();
    await settled('compact',1.1);
    await close('cancel');
    await open();
    await page.evaluate(()=>{
      window.saveSetItem=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){
        if(k.endsWith('.mobileAppearance'))throw Error('quota');
        return window.saveSetItem.call(this,k,v);
      };
    });
    await density.selectOption('spacious');
    await settled('spacious',1.1);
    await zoom(90);
    await settled('spacious',.9);
    await button('apply').tap();
    await overlay.locator('[role="alert"]').first().waitFor();
    await settled('compact',1.1);
    assert.deepEqual((await storage()).mobileAppearance,{schema:1,uiScale:1.1,density:'compact'});
    await page.evaluate(()=>{Storage.prototype.setItem=window.saveSetItem;});
    await close('cancel');
    await open();
    await button('reset').tap();
    await close('apply');
    await settled('default');
    assert.deepEqual(await storage(),{});
    await open('status');
    const statusWidth=await overlay.locator('.dkds-settings-body').evaluate(node=>[node.clientWidth,node.scrollWidth]);
    assert.ok(statusWidth[1]-statusWidth[0]<=1,JSON.stringify(statusWidth));
    const fields=await overlay.locator('[data-setting-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.settingId));
    assert(fields.length>0&&!fields.some(k=>/stop|run-status|abort/.test(k)));
    const item=fields.find(k=>k.endsWith(':visible')),statusId=item.split('/').at(-1).split(':')[0];
    const showsStatus=()=>page.evaluate(id=>DKDSMobileHost.snapshot().statusItems.some(n=>n.id===id),statusId);
    assert.equal(await showsStatus(),true);
    await overlay.locator('[data-setting-id="'+item+'"]').uncheck();
    await close('cancel');
    assert.equal(await showsStatus(),true);
    assert.deepEqual(await storage(),{});
    await open('status');
    await overlay.locator('[data-setting-id="'+item+'"]').uncheck();
    await close('apply');
    assert.equal(await showsStatus(),false);
    assert((await storage()).statusBar);
    await open('status');
    await button('reset').tap();
    await close('apply');
    assert.equal(await showsStatus(),true);
    assert.deepEqual(await storage(),{});
    if(process.env.DKDS_LAYOUT_TEST)await require('./mobile-workspace-layout.cjs')({app,page,until,open,close,button,overlay,project,main,storage});
    assert.deepEqual(notices,[]);
    assert.deepEqual(errors,[]);
    assert.ok(acks.every(ack=>ack.stages>=1));
    assert.equal(requests.length-acks.length,maxPercent<150?1:0);
    console.log('Mobile interface zoom PASS',JSON.stringify({requests,acks,width,before,fields,mounted,live,baseline,gestureEvidence:{dpr,high,pointDp,restoredDp,popup,moved:[moved.x-initial.x,moved.y-initial.y]}}));
  }catch(error){
    console.error('Context:',{notices,errors,requests,acks,mounted});
    if(process.env.OUTPUT)await page.screenshot({path:path.join(process.env.OUTPUT,'density-error.png')});
    throw error;
  }finally{app.unmount();await pause(50);await Promise.allSettled(stages.map(node=>node.page?.close()));await page.close();}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--disable-dev-shm-usage','--allow-file-access-from-files']});
  try{await run(browser);}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
