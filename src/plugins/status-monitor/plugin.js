(() => {
  DKDSPlugins.define({"id":"builtin.status-monitor","name":"Status Monitor","version":"1.3.9","apiVersion":"1.19.0","requiresCore":["runtime","events","status","services","workspace","ui.dom","ui.status-bar","ui.theme"],"entry":"plugin.js","enabled":true,"order":7,"description":"Unified bottom status bar for theme selection, runtime memory, DevTools, and LAN web service state.","capabilities":["ui.status-bar","system.runtime-status","lan.web-status","ui.theme"],"pluginType":"foundation","systemCritical":true,"platformPresentation":{"desktop":{"mode":"adaptive"},"mobile":{"mode":"adaptive"}},"scripts":["theme-layout.js","plugin.js"]}, async ctx => {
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
    let stopped=false,hotLease=null,inFlight=0,pollInFlight=0;
    const available=()=>!stopped&&!hotLease&&ctx.runtime.hotUpdateStaged!==true;
    function operation(fn,poll=false){
      if(!available())return;
      inFlight++;if(poll)pollInFlight++;
      const finish=()=>{inFlight--;if(poll)pollInFlight--;};
      try{const result=fn();if(result&&typeof result.then==='function')return Promise.resolve(result).finally(finish);finish();return result;}
      catch(error){finish();throw error;}
    }
    let cancelMemoryHide=null;

    const themeMode=()=>String(window.DKDSTheme?.current?.()||'light')==='dark'?'dark':'light';
    const themeProfile=()=>String(window.DKDSTheme?.profile?.()||'builtin.default');
    const themeProfiles=()=>Array.isArray(window.DKDSTheme?.listProfiles?.())?window.DKDSTheme.listProfiles():[];
    const themeLabel=()=>themeProfiles().find(row=>String(row?.id||'')===themeProfile())?.label||themeProfile();

    let themeAnchor=null;
    const themeItem=ctx.ui.statusBar.add({
      id:'theme',side:'right',order:10,icon:'◐',label:'主题',state:'',className:'compact theme-status-item',
      title:'选择主题',onClick:context=>operation(()=>toggleThemePanel(context))
    });

    const language=window.DKDSLanguage;
    if(language){
      const row=()=>language.current()==='en'
        ?{label:'中文',title:'Switch to Chinese'}
        :{label:'EN',title:'切换为英文'};
      const languageItem=ctx.ui.statusBar.add({id:'language',side:'right',order:11,iconName:'translate',state:'',className:'compact',...row(),onClick:()=>operation(()=>language.toggle())});
      language.subscribe(()=>{if(available())languageItem.update(row());});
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
      if(!available())return;
      const button=event.target.closest?.('[data-theme-profile]');if(!button)return;
      const id=String(button.dataset.themeProfile||'');
      try{window.DKDSTheme?.setProfile?.(id);}catch(err){ctx.status.set(`主题切换失败：${err?.message||err}`);}
    });
    ctx.ui.dom.on(themePanel,'click',event=>{
      if(!available())return;
      const button=event.target.closest?.('[data-dkds-theme-mode]');if(!button)return;
      try{window.DKDSTheme?.set?.(button.dataset.dkdsThemeMode);}catch(err){ctx.status.set(`外观切换失败：${err?.message||err}`);}
    });
    ctx.ui.dom.on(themeSettingsBtn,'click',()=>operation(async()=>{await window.DKDSOptionalRuntime?.ensureThemeTooling?.();if(available())window.DKDSThemeSettingsUI?.open?.(themeProfile());}));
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
      if((String(status?.runtime||'')==='desktop'||['host-only','owned-renderers'].includes(status?.memoryScope))&&Number(m.privateBytes)>0)return Number(m.privateBytes)||0;
      return Number(m.workingSetBytes||m.jsHeapUsedBytes)||0;
    }
    function renderMemoryPanel(){
      const status=runtimeStatus||{},desktop=String(status.runtime||'')==='desktop',hostOnly=status.memoryScope==='host-only',ownedRenderers=status.memoryScope==='owned-renderers',jsOnly=status.memoryScope==='js-only';
      const total=primaryMemoryBytes(status,status.memory||{});
      const rows=(Array.isArray(status.components)?status.components:[])
        .map(row=>({...row,_primaryBytes:primaryMemoryBytes(status,row)}))
        .filter(row=>row._primaryBytes>0)
        .sort((a,b)=>b._primaryBytes-a._primaryBytes);
      totalLabel.textContent=total>0?`${desktop?'私有总计':hostOnly?'主进程私有':ownedRenderers?'已归属私有':jsOnly?'JS 堆':'总计'} ${formatBytes(total)}`:'—';
      if(!rows.length){componentList.innerHTML='<div class="dkds-memory-empty">当前运行环境没有提供组件级内存明细。</div>';return;}
      componentList.innerHTML=rows.map(row=>{
        const used=row._primaryBytes;
        const ratio=total>0?Math.max(3,Math.min(100,used/total*100)):0;
        const footprint=(desktop||hostOnly||ownedRenderers)&&Number(row.workingSetBytes)>0?` · 工作集 ${formatBytes(row.workingSetBytes)}`:'';
        const meta=[String(row.type||''),Number(row.pid)>0?`PID ${row.pid}`:''].filter(Boolean).join(' · ')+footprint;
        const releasable=desktop&&!!row.pluginId&&row.visible===false&&typeof runtimeService.releaseActivityWindow==='function';
        const release=releasable?`<button type="button" class="dkds-memory-release danger-soft" data-dkds-component-variant="destructive" data-release-activity="${esc(row.activityId||'')}" data-release-project="${esc(row.projectTabId||'')}" data-release-pid="${Number(row.pid)||0}" title="关闭这个已隐藏插件进程并释放其缓存">释放</button>`:'';
        return `<div class="dkds-memory-component-row${releasable?' is-releasable':''}" data-plugin-id="${esc(row.pluginId||'')}" ${releasable?'tabindex="0"':''} data-memory-ratio="${ratio.toFixed(1)}">
          <div class="dkds-memory-component-main"><span class="dkds-memory-component-name">${esc(row.label||row.type||'组件')}</span><span class="dkds-memory-component-value">${release}<strong class="dkds-memory-component-bytes">${formatBytes(used)}</strong></span></div>
          <div class="dkds-memory-component-meta">${esc(meta)}</div>
          <div class="dkds-memory-meter"><span></span></div>
        </div>`;
      }).join('');
      if(ownedRenderers)componentList.innerHTML+='<div class="dkds-memory-component-meta">仅主进程和已归属的 WebView2 渲染进程；未计入共享浏览器、GPU 等</div>';
      if((hostOnly||ownedRenderers)&&Number(status.memory?.jsHeapUsedBytes)>0)componentList.innerHTML+=`<div class="dkds-memory-component-row"><div class="dkds-memory-component-main"><span class="dkds-memory-component-name">WebView JS 堆（单独统计）</span><strong class="dkds-memory-component-bytes">${formatBytes(status.memory.jsHeapUsedBytes)}</strong></div></div>`;
      ctx.ui.dom.all('[data-memory-ratio]',componentList).forEach(row=>ctx.ui.dom.style(ctx.ui.dom.query('.dkds-memory-meter > span',row),{width:`${Number(row.dataset.memoryRatio)||0}%`}));
    }
    const showMemoryPanel=()=>{renderMemoryPanel();panel.classList.remove('hidden');scheduleMemoryHide();};

    const memoryItem=ctx.ui.statusBar.add({
      id:'memory',side:'right',order:20,icon:'▤',label:'内存 —',state:'',className:'compact memory-status-item',title:'内存占用',
      onClick:()=>operation(()=>{if(panel.classList.contains('hidden'))showMemoryPanel();else hideMemoryPanel();})
    });

    const devToolsItem=ctx.ui.statusBar.add({
      id:'devtools',side:'right',order:25,icon:'⌘',label:'DevTool',state:'',className:'compact devtools-status-item',hidden:ctx.runtime.isWebClient,
      title:'打开当前窗口 DevTools',
      onClick:()=>operation(async()=>{try{if(window.DKDSPluginDevTools?.toggle){await window.DKDSPluginDevTools.toggle();devToolsItem.update({state:'ok',title:'打开 Plugin DevTools；Chromium 可从面板内进入'});return;}const state=await runtimeService.toggleDevTools?.();devToolsItem.update({state:state?.open?'ok':'info',title:state?.open?'关闭当前窗口 DevTools':'打开当前窗口 DevTools'});}catch(err){ctx.status.set(`DevTool：${err?.message||err}`);}})
    });

    const lanItem=lanService.available===false?null:ctx.ui.statusBar.add({
      id:'lan-web',side:'right',order:30,icon:'●',colorPolicy:'semantic',
      label:ctx.runtime.isWebClient?'网页版 已连接':'网页版 检查中',state:ctx.runtime.isWebClient?'running':'checking',
      title:'局域网网页版',
      onClick:()=>operation(()=>{
        if(ctx.runtime.isWebClient){ctx.status.set(`当前就是局域网网页版：${location.origin}`);return;}
        return lanService.openPanel?.();
      })
    });

    function applyTheme(){if(available())renderThemePanel();}
    function applyRuntime(status){
      if(!status||!available())return;
      runtimeStatus=status;
      const m=status.memory||{};
      const used=primaryMemoryBytes(status,m);
      const desktop=String(status.runtime||'')==='desktop';
      memoryItem.update({label:`内存 ${status.memoryScope==='host-only'?'主进程 ':status.memoryScope==='owned-renderers'?'已归属 ':status.memoryScope==='js-only'?'JS 堆 ':''}${formatBytes(used)}`,state:'',title:desktop?`应用私有内存 ${formatBytes(used)}`:status.memoryScope==='host-only'?`Rust 主进程私有内存 ${formatBytes(used)}，不含 WebView2 原生进程`:status.memoryScope==='owned-renderers'?`主进程和已归属 WebView2 渲染进程私有内存 ${formatBytes(used)}，不含未能单独归属的共享浏览器、GPU 等`:status.runtime==='tauri'?`WebView JS 堆约 ${formatBytes(used)}，不含原生进程`:`运行时内存约 ${formatBytes(used)}`});
      if(!panel.classList.contains('hidden'))renderMemoryPanel();
      if(!ctx.runtime.isWebClient&&typeof runtimeService.getDevToolsState==='function')void operation(()=>Promise.resolve(runtimeService.getDevToolsState()).then(state=>{if(available())devToolsItem.update({hidden:state?.available===false,state:'',title:state?.open?'关闭当前窗口 DevTools':'打开当前窗口 DevTools'});}).catch(()=>{}),true);
    }
    function applyLan(status){
      if(!available()||!lanItem)return;
      if(ctx.runtime.isWebClient){lanStatus={running:true,webClient:true,pairedClients:1,urls:[location.origin]};lanItem.update({label:'网页版 已连接',state:'running',title:`当前网页版：${location.origin}`});return;}
      if(!status)return;
      lanStatus=status;
      const running=!!status.running,clients=Number(status.pairedClients)||0;
      const label=status.error?'网页版 异常':running?`网页版 已开启${clients?` · ${clients}`:''}`:'网页版 已关闭';
      lanItem.update({label,state:status.error?'error':running?'running':'stopped',title:status.error?`局域网网页版启动失败：${status.error}`:running?`局域网网页版正在运行${clients?`，已配对 ${clients} 个会话`:''}`:'局域网网页版未运行'});
    }
    function refreshRuntime(){return operation(async()=>{
      try{const status=await runtimeService.getStatus?.();if(status)applyRuntime(status);}
      catch(err){memoryItem.update({label:'内存 —',state:'',title:`无法读取内存状态：${err?.message||err}`});}
    },true);}
    function refreshLan(){return operation(async()=>{
      if(!lanItem)return;
      if(ctx.runtime.isWebClient){applyLan();return;}
      try{const status=await lanService.getStatus?.();if(status)applyLan(status);}
      catch(err){lanItem.update({label:'网页版 状态未知',state:'checking',title:`无法读取局域网网页版状态：${err?.message||err}`});}
    },true);}

    ctx.ui.dom.on(componentList,'click',event=>operation(async()=>{const button=event.target?.closest?.('[data-release-activity]');if(!button)return;event.preventDefault();event.stopPropagation();button.disabled=true;try{const result=await runtimeService.releaseActivityWindow?.({activityId:String(button.dataset.releaseActivity||''),projectTabId:String(button.dataset.releaseProject||''),pid:Number(button.dataset.releasePid)||0});ctx.status.set(result?.released?`已释放 ${result.released} 个隐藏插件进程。`:'没有找到可释放的隐藏插件进程。');await refreshRuntime();renderMemoryPanel();}catch(err){ctx.status.set(`释放插件内存失败：${err?.message||err}`);button.disabled=false;}}));

    const onThemeChanged=()=>applyTheme();
    const onPanelPointerEnter=()=>clearMemoryTimer();
    const onPanelPointerLeave=()=>{if(available())scheduleMemoryHide(2200);};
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
    if(lanItem)ctx.events.on('lanweb:status',applyLan);
    applyTheme();
    await Promise.all([refreshRuntime(),refreshLan()]);
    const stopPolling=ctx.ui.dom.interval(()=>{void refreshRuntime();void refreshLan();},1500);

    return {
      prepareMainHotUpdate(owner){
        if(!available()||owner?.pluginId!==ctx.manifest.id||owner?.version!==ctx.manifest.version)return {ready:false};
        if(inFlight)return {ready:false,...(inFlight===pollInFlight?{reason:'STATUS_POLL_INFLIGHT'}:{})};
        const ticket=hotLease={};clearMemoryTimer();
        return {ready:true,owner,release(){if(hotLease!==ticket)return false;hotLease=null;return true;}};
      },
      deactivate(){stopped=true;stopPolling?.();clearMemoryTimer();themePanel.remove();panel.remove();},
      getState(){return {runtimeStatus,lanStatus,theme:{mode:themeMode(),profile:themeProfile()}};}
    };
  });
})();
