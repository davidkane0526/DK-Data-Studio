(() => {
  DKDSPlugins.define({"id":"builtin.status-monitor","name":"Status Monitor","version":"1.3.6","apiVersion":"1.19.0","requiresCore":["runtime","events","status","services","workspace","io","ui.dom","ui.status-bar","ui.theme"],"entry":"plugin.js","enabled":true,"order":7,"description":"Unified bottom status bar for theme selection, runtime memory, DevTools, and LAN web service state.","capabilities":["ui.status-bar","system.runtime-status","lan.web-status","ui.theme"],"pluginType":"foundation","systemCritical":true,"platformPresentation":{"desktop":{"mode":"adaptive"},"mobile":{"mode":"adaptive"}},"scripts":["theme-layout.js","plugin.js"]}, async ctx => {
    const runtimeService=ctx.services.require('runtime');
    const lanService=ctx.services.require('lanWeb');
    const ThemeLayout=globalThis.DKDSStatusMonitorThemeLayout;
    if(!ThemeLayout?.positionThemePanel)throw new Error('Status Monitor theme-layout.js must load before plugin.js.');
    const formatBytes=value=>{
      const n=Number(value)||0;
      if(n<=0)return '—';
      const units=['B','KB','MB','GB'];
      let x=n,i=0;
      while(x>=1024&&i<units.length-1){x/=1024;i++;}
      const digits=i>=3?2:i>=2?1:0;
      return `${x.toFixed(digits)} ${units[i]}`;
    };
    const esc=value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

    let runtimeStatus=null;
    let lanStatus=null;
    let stopped=false;
    let cancelMemoryHide=null;

    const themeMode=()=>String(window.DKDSTheme?.current?.()||'light')==='dark'?'dark':'light';
    const themeProfile=()=>String(window.DKDSTheme?.profile?.()||'builtin.default');
    const themeProfiles=()=>Array.isArray(window.DKDSTheme?.listProfiles?.())?window.DKDSTheme.listProfiles():[];
    const themeLabel=()=>themeProfiles().find(row=>String(row?.id||'')===themeProfile())?.label||themeProfile();

    let themeAnchor=null;
    const themeItem=ctx.ui.statusBar.add({
      id:'theme',side:'right',order:10,icon:'◐',label:'主题',state:'',className:'compact theme-status-item',
      title:'选择主题',onClick:context=>toggleThemePanel(context)
    });

    const language=window.DKDSLanguage;
    if(language){
      const row=()=>language.current()==='en'?{label:'中文',title:'Switch to Chinese'}:{label:'EN',title:'切换为英文'};
      const languageItem=ctx.ui.statusBar.add({id:'language',side:'right',order:11,icon:'文A',state:'',className:'compact',...row(),onClick:()=>language.toggle()});
      language.subscribe(()=>languageItem.update(row()));
    }
    // R-20261208-007: built-in screenshot and screen recording.
    const Capture=ctx.io?.capture;
    if(Capture){
      const where=result=>result?.downloaded?`已下载 ${result.path}`:`已保存到 ${result?.path||''}`;
      ctx.ui.statusBar.add({id:'screenshot',side:'right',order:12,icon:'▣',label:'截屏',title:'截取当前窗口',state:'',className:'compact',
        onClick:async()=>{try{ctx.status.set(`截屏${where(await Capture.screenshot())}`);}catch(err){ctx.status.set(`截屏失败：${err?.message||err}`);}}});
      let cancelTick=null;
      const idle={icon:'●',label:'录屏',title:'录制当前窗口，再点一次停止',state:''};
      const recordItem=ctx.ui.statusBar.add({id:'screen-recording',side:'right',order:13,colorPolicy:'semantic',className:'compact',...idle,
        onClick:async()=>{
          if(Capture.recording()){recordItem.update({label:'保存中',disabled:true});try{await Capture.stopRecording();}catch{}return;}
          try{
            const started=await Capture.startRecording((result,error)=>{
              cancelTick?.();cancelTick=null;recordItem.update({...idle,disabled:false});
              ctx.status.set(error?`录屏保存失败：${error?.message||error}`:`录屏${where(result)}`);
            });
            if(!started)return;
            const tick=()=>{const s=Math.floor((Date.now()-(Capture.recording()?.startedAt||Date.now()))/1000);
              recordItem.update({icon:'■',label:`停止 ${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`,title:'停止录屏并保存',state:'error'});
              cancelTick=ctx.ui.dom.timeout(tick,1000);};
            tick();
          }catch(err){if(err?.name!=='NotAllowedError')ctx.status.set(`录屏未开始：${err?.message||err}`);}
        }});
    }
    const themePanel=ctx.ui.dom.create('aside',{className:'dkds-theme-panel dkds-fixed-popover dkds-material-role-popover hidden',attrs:{id:'dkdsThemePanel','aria-label':'主题选择','data-dkds-portable-chrome':'false','data-dkds-portable':'false'},html:`
      <div class="dkds-theme-panel-head dkds-fixed-popover-header">
        <div class="dkds-theme-panel-heading"><strong>主题</strong><span id="dkdsThemeCurrentLabel">—</span></div>
        <div class="dkds-theme-panel-head-actions dkds-integrated-action-group">
          <button id="dkdsThemeSettingsBtn" class="dkds-icon-button dkds-theme-plugin-settings hidden" type="button" title="主题参数" aria-label="主题参数">⚙</button>
          <button id="dkdsThemePanelClose" class="dkds-icon-button dkds-panel-close-button" type="button" title="关闭" aria-label="关闭">×</button>
        </div>
      </div>
      <div class="dkds-theme-panel-body">
        <div id="dkdsThemeProfileList" class="dkds-theme-profile-list" role="listbox" aria-label="主题配置"></div>
        <div class="dkds-theme-mode-row">
          <span>外观</span>
          <div class="dkds-integrated-action-group dkds-material-role-control dkds-theme-mode-switch" role="group" aria-label="亮暗模式">
            <button type="button" data-dkds-theme-mode="light">亮色</button>
            <button type="button" data-dkds-theme-mode="dark">暗色</button>
          </div>
        </div>
      </div>`});
    ctx.ui.dom.append(ctx.ui.dom.query('#app')||ctx.ui.dom.root(),themePanel);
    const themeList=ctx.ui.dom.query('#dkdsThemeProfileList',themePanel);
    const themeCurrentLabel=ctx.ui.dom.query('#dkdsThemeCurrentLabel',themePanel);
    const themeSettingsBtn=ctx.ui.dom.query('#dkdsThemeSettingsBtn',themePanel);

    function renderThemePanel(){
      const currentProfile=themeProfile(),mode=themeMode(),rows=themeProfiles();
      if(themeCurrentLabel)themeCurrentLabel.textContent=themeLabel();
      if(themeList)themeList.innerHTML=rows.map(row=>{
        const id=String(row?.id||''),active=id===currentProfile;
        return `<button type="button" class="dkds-theme-profile-option${active?' active':''}" data-theme-profile="${esc(id)}" role="option" aria-selected="${active?'true':'false'}"><span class="dkds-theme-profile-check">${active?'✓':''}</span><span class="dkds-theme-profile-name">${esc(row?.label||id)}</span></button>`;
      }).join('');
      if(themeSettingsBtn)themeSettingsBtn.classList.toggle('hidden',!(window.DKDSTheme?.settings?.(currentProfile)||[]).length);
      for(const button of themePanel.querySelectorAll('[data-dkds-theme-mode]')){
        const active=button.dataset.dkdsThemeMode===mode;
        button.classList.toggle('active',active);button.setAttribute('aria-pressed',active?'true':'false');
      }
      themeItem.update({icon:mode==='dark'?'◐':'☼',label:'主题',title:`主题：${themeLabel()} · ${mode==='dark'?'暗色':'亮色'}`});
    }
    const hideThemePanel=()=>themePanel.classList.add('hidden');
    function positionThemePanel(){
      ThemeLayout.positionThemePanel({dom:ctx.ui.dom,panel:themePanel,anchor:themeAnchor,anchorElement:themeItem.element,viewport:window});
    }
    const showThemePanel=context=>{themeAnchor=context?.anchorRect||null;renderThemePanel();themePanel.classList.remove('hidden');ctx.ui.dom.frame(positionThemePanel);};
    function toggleThemePanel(context){if(themePanel.classList.contains('hidden'))showThemePanel(context);else hideThemePanel();}

    ctx.ui.dom.on(themeList,'click',event=>{
      const button=event.target.closest?.('[data-theme-profile]');if(!button)return;
      const id=String(button.dataset.themeProfile||'');
      try{window.DKDSTheme?.setProfile?.(id);}catch(err){ctx.status.set(`主题切换失败：${err?.message||err}`);}
    });
    ctx.ui.dom.on(themePanel,'click',event=>{
      const button=event.target.closest?.('[data-dkds-theme-mode]');if(!button)return;
      try{window.DKDSTheme?.set?.(button.dataset.dkdsThemeMode);}catch(err){ctx.status.set(`外观切换失败：${err?.message||err}`);}
    });
    ctx.ui.dom.on(themeSettingsBtn,'click',async()=>{await window.DKDSOptionalRuntime?.ensureThemeTooling?.();window.DKDSThemeSettingsUI?.open?.(themeProfile());});
    ctx.ui.dom.on(ctx.ui.dom.query('#dkdsThemePanelClose',themePanel),'click',hideThemePanel);

    const panel=ctx.ui.dom.create('aside',{className:'dkds-memory-panel hidden dkds-material-role-floating',attrs:{id:'dkdsMemoryBreakdownPanel','aria-label':'内存占用明细','data-dkds-portable':'false','data-dkds-portable-chrome':'false'},html:`
      <div class="dkds-memory-panel-head dkds-surface-header">
        <div class="dkds-memory-panel-title"><strong>内存占用</strong><span id="dkdsMemoryPanelTotal">—</span></div>
        <div class="dkds-integrated-action-group"><button id="dkdsMemoryPanelClose" class="dkds-icon-button dkds-panel-close-button" type="button" title="关闭" aria-label="关闭">×</button></div>
      </div>
      <div id="dkdsMemoryComponentList" class="dkds-memory-component-list"></div>`});
    ctx.ui.dom.append(ctx.ui.dom.query('#app')||ctx.ui.dom.root(),panel);
    const componentList=ctx.ui.dom.query('#dkdsMemoryComponentList',panel);
    const totalLabel=ctx.ui.dom.query('#dkdsMemoryPanelTotal',panel);

    const clearMemoryTimer=()=>{cancelMemoryHide?.();cancelMemoryHide=null;};
    const hideMemoryPanel=()=>{clearMemoryTimer();panel.classList.add('hidden');};
    const scheduleMemoryHide=(ms=6500)=>{clearMemoryTimer();cancelMemoryHide=ctx.ui.dom.timeout(()=>{cancelMemoryHide=null;hideMemoryPanel();},ms);};
    function primaryMemoryBytes(status,memory){
      const m=memory||{};
      if(String(status?.runtime||'')==='desktop'&&Number(m.privateBytes)>0)return Number(m.privateBytes)||0;
      return Number(m.workingSetBytes||m.jsHeapUsedBytes)||0;
    }
    function renderMemoryPanel(){
      const status=runtimeStatus||{},desktop=String(status.runtime||'')==='desktop';
      const total=primaryMemoryBytes(status,status.memory||{});
      const rows=(Array.isArray(status.components)?status.components:[])
        .map(row=>({...row,_primaryBytes:primaryMemoryBytes(status,row)}))
        .filter(row=>row._primaryBytes>0)
        .sort((a,b)=>b._primaryBytes-a._primaryBytes);
      totalLabel.textContent=total>0?`${desktop?'私有总计':'总计'} ${formatBytes(total)}`:'—';
      if(!rows.length){componentList.innerHTML='<div class="dkds-memory-empty">当前运行环境没有提供组件级内存明细。</div>';return;}
      componentList.innerHTML=rows.map(row=>{
        const used=row._primaryBytes;
        const ratio=total>0?Math.max(3,Math.min(100,used/total*100)):0;
        const footprint=desktop&&Number(row.workingSetBytes)>0?` · 工作集 ${formatBytes(row.workingSetBytes)}`:'';
        const meta=[String(row.type||''),Number(row.pid)>0?`PID ${row.pid}`:''].filter(Boolean).join(' · ')+footprint;
        const releasable=desktop&&!!row.pluginId&&row.visible===false&&typeof runtimeService.releaseActivityWindow==='function';
        const release=releasable?`<button type="button" class="dkds-memory-release danger-soft" data-dkds-component-variant="destructive" data-release-activity="${esc(row.activityId||'')}" data-release-project="${esc(row.projectTabId||'')}" data-release-pid="${Number(row.pid)||0}" title="关闭这个已隐藏插件进程并释放其缓存">释放</button>`:'';
        return `<div class="dkds-memory-component-row${releasable?' is-releasable':''}" data-plugin-id="${esc(row.pluginId||'')}" ${releasable?'tabindex="0"':''} data-memory-ratio="${ratio.toFixed(1)}">
          <div class="dkds-memory-component-main"><span class="dkds-memory-component-name">${esc(row.label||row.type||'组件')}</span><span class="dkds-memory-component-value">${release}<strong class="dkds-memory-component-bytes">${formatBytes(used)}</strong></span></div>
          <div class="dkds-memory-component-meta">${esc(meta)}</div>
          <div class="dkds-memory-meter"><span></span></div>
        </div>`;
      }).join('');
      ctx.ui.dom.all('[data-memory-ratio]',componentList).forEach(row=>ctx.ui.dom.style(ctx.ui.dom.query('.dkds-memory-meter > span',row),{width:`${Number(row.dataset.memoryRatio)||0}%`}));
    }
    const showMemoryPanel=()=>{renderMemoryPanel();panel.classList.remove('hidden');scheduleMemoryHide();};

    const memoryItem=ctx.ui.statusBar.add({
      id:'memory',side:'right',order:20,icon:'▤',label:'内存 —',state:'',className:'compact memory-status-item',title:'实时内存占用；点击查看组件明细',
      onClick:()=>{if(panel.classList.contains('hidden'))showMemoryPanel();else hideMemoryPanel();}
    });

    const devToolsItem=ctx.ui.statusBar.add({
      id:'devtools',side:'right',order:25,icon:'⌘',label:'DevTool',state:'',className:'compact devtools-status-item',hidden:ctx.runtime.isWebClient,
      title:'打开当前窗口 DevTools',
      onClick:async()=>{try{if(window.DKDSPluginDevTools?.toggle){window.DKDSPluginDevTools.toggle();devToolsItem.update({state:'ok',title:'打开 Plugin DevTools；Chromium 可从面板内进入'});return;}const state=await runtimeService.toggleDevTools?.();devToolsItem.update({state:state?.open?'ok':'info',title:state?.open?'关闭当前窗口 DevTools':'打开当前窗口 DevTools'});}catch(err){ctx.status.set(`DevTool：${err?.message||err}`);}}
    });

    const lanItem=ctx.ui.statusBar.add({
      id:'lan-web',side:'right',order:30,icon:'●',colorPolicy:'semantic',
      label:ctx.runtime.isWebClient?'网页版 已连接':'网页版 检查中',state:ctx.runtime.isWebClient?'running':'checking',
      title:'局域网网页版状态；点击打开/恢复面板',
      onClick:()=>{
        if(ctx.runtime.isWebClient){ctx.status.set(`当前就是局域网网页版：${location.origin}`);return;}
        void lanService.openPanel?.();
      }
    });

    function applyTheme(){renderThemePanel();}
    function applyRuntime(status){
      if(!status||stopped)return;
      runtimeStatus=status;
      const m=status.memory||{};
      const used=primaryMemoryBytes(status,m);
      const desktop=String(status.runtime||'')==='desktop';
      memoryItem.update({label:`内存 ${formatBytes(used)}`,state:'',title:desktop?`应用私有内存 ${formatBytes(used)}；工作集包含共享页，不直接跨进程相加。点击查看 ${Number(status.processCount)||0} 个组件 / 进程明细`:`运行时内存近似值 ${formatBytes(used)}；点击查看组件明细`});
      if(!panel.classList.contains('hidden'))renderMemoryPanel();
      if(!ctx.runtime.isWebClient&&typeof runtimeService.getDevToolsState==='function')void Promise.resolve(runtimeService.getDevToolsState()).then(state=>devToolsItem.update({hidden:state?.available===false,state:'',title:state?.open?'关闭当前窗口 DevTools':'打开当前窗口 DevTools'})).catch(()=>{});
    }
    function applyLan(status){
      if(stopped)return;
      if(ctx.runtime.isWebClient){lanStatus={running:true,webClient:true,pairedClients:1,urls:[location.origin]};lanItem.update({label:'网页版 已连接',state:'running',title:`当前网页版：${location.origin}`});return;}
      if(!status)return;
      lanStatus=status;
      const running=!!status.running,clients=Number(status.pairedClients)||0;
      const label=status.error?'网页版 异常':running?`网页版 已开启${clients?` · ${clients}`:''}`:'网页版 已关闭';
      lanItem.update({label,state:status.error?'error':running?'running':'stopped',title:status.error?`局域网网页版启动失败：${status.error}`:running?`局域网网页版正在运行${clients?`，已配对 ${clients} 个会话`:''}；点击打开面板`:'局域网网页版未运行；点击打开面板'});
    }
    async function refreshRuntime(){
      try{const status=await runtimeService.getStatus?.();if(status)applyRuntime(status);}
      catch(err){memoryItem.update({label:'内存 —',state:'',title:`无法读取内存状态：${err?.message||err}`});}
    }
    async function refreshLan(){
      if(ctx.runtime.isWebClient){applyLan();return;}
      try{const status=await lanService.getStatus?.();if(status)applyLan(status);}
      catch(err){lanItem.update({label:'网页版 状态未知',state:'checking',title:`无法读取局域网网页版状态：${err?.message||err}`});}
    }

    ctx.ui.dom.on(componentList,'click',async event=>{const button=event.target?.closest?.('[data-release-activity]');if(!button)return;event.preventDefault();event.stopPropagation();button.disabled=true;try{const result=await runtimeService.releaseActivityWindow?.({activityId:String(button.dataset.releaseActivity||''),projectTabId:String(button.dataset.releaseProject||''),pid:Number(button.dataset.releasePid)||0});ctx.status.set(result?.released?`已释放 ${result.released} 个隐藏插件进程。`:'没有找到可释放的隐藏插件进程。');await refreshRuntime();renderMemoryPanel();}catch(err){ctx.status.set(`释放插件内存失败：${err?.message||err}`);button.disabled=false;}});

    const onThemeChanged=()=>applyTheme();
    const onPanelPointerEnter=()=>clearMemoryTimer();
    const onPanelPointerLeave=()=>scheduleMemoryHide(2200);
    const onOutsidePointer=event=>{
      if(!themePanel.classList.contains('hidden')&&!themePanel.contains(event.target)&&!themeItem.element?.contains?.(event.target))hideThemePanel();
      if(!panel.classList.contains('hidden')&&!panel.contains(event.target)&&!memoryItem.element?.contains?.(event.target))hideMemoryPanel();
    };
    const onKeyDown=event=>{if(event.key!=='Escape')return;hideThemePanel();hideMemoryPanel();};
    ctx.ui.dom.on(window,'dkds:theme-changed',onThemeChanged);
    ctx.ui.dom.on(window,'resize',positionThemePanel);
    ctx.ui.dom.on(panel,'pointerenter',onPanelPointerEnter);
    ctx.ui.dom.on(panel,'pointerleave',onPanelPointerLeave);
    ctx.ui.dom.on(ctx.ui.dom.query('#dkdsMemoryPanelClose',panel),'click',hideMemoryPanel);
    ctx.ui.dom.on(ctx.ui.dom.root(),'pointerdown',onOutsidePointer,true);
    ctx.ui.dom.on(ctx.ui.dom.root(),'keydown',onKeyDown,true);
    ctx.events.on('lanweb:status',applyLan);
    applyTheme();
    await Promise.all([refreshRuntime(),refreshLan()]);
    const stopPolling=ctx.ui.dom.interval(()=>{void refreshRuntime();void refreshLan();},1500);

    return {
      deactivate(){stopped=true;stopPolling?.();clearMemoryTimer();themePanel.remove();panel.remove();},
      getState(){return {runtimeStatus,lanStatus,theme:{mode:themeMode(),profile:themeProfile()}};}
    };
  });
})();
