// Compiled into the dedicated Windows test binary only. Uses the actual UI and
// existing application transport. No port, browser debugger, or remote driver.
(async()=>{
  'use strict';
  const activity='pulse-sampler-tool', plugin='com.dkds.tools.pulse-sampler';
  const main=location.pathname==='/src/index.html';
  const channel=new BroadcastChannel('dkds-native-top-ci');
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const events=new Map();
  channel.onmessage=({data})=>{if(data?.type)events.set(data.type,data.message||true);};
  const invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
  const voltage=()=>window.DKDSPlugins?.project?.serialize?.({})?.[plugin]?.[activity]?.channels?.Vd?.params?.voltageMax;
  async function waitFor(label, read){
    const deadline=Date.now()+25000;
    while(Date.now()<deadline){
      if(events.has('failed'))throw Error(String(events.get('failed')));
      const result=read();
      if(result)return result;
      await pause(100);
    }
    throw Error(label+' timed out');
  }
  const field=()=>[...document.querySelectorAll('label')].find(el=>el.textContent?.trim()==='脉冲电压上限')?.control;
  try{
    if(main){
      await waitFor('main project ready',()=>document.querySelector('#projectTabs .project-tab') &&
        window.DKDSTauriActivityHost?.experimentalEnabled &&
        window.DKDSPlugins?.activities?.list?.().some(row=>row.id===activity));
      const phase=globalThis.__dkdsNativeZipQaPhase;
      if(phase==='install'){
        const chrome=await waitFor('original custom chrome visible',()=>{
          const bar=document.querySelector('#windowCommandbar');
          return bar?.classList.contains('hidden')===false ? bar : null;
        });
        if(!chrome)throw Error('the original command bar is missing');
        const snapshot=await invoke('main_window_chrome',{action:'state'});
        if(snapshot.decorated!==false||snapshot.maximized!==false)throw Error('initial native custom chrome state mismatch');
        const button=document.querySelector('#windowMaximizeBtn');
        button.click();
        await waitFor('window maximize control',()=>button.getAttribute('aria-label')==='还原窗口');
        if(!(await invoke('main_window_chrome',{action:'state'})).maximized)throw Error('native window did not maximize');
        button.click();
        await waitFor('window restore control',()=>button.getAttribute('aria-label')==='最大化窗口');
        if((await invoke('main_window_chrome',{action:'state'})).maximized)throw Error('native window did not restore');
      }
      const open=()=>window.DKDSPlugins.activities.set(activity);
      if(await open()!=='window'||await open()!=='window')throw Error('native activity open or reuse was rejected');
      await waitFor('edited child and acknowledged close',()=>events.has('edited') &&
        !window.DKDSTauriActivityHost.hasSessions() && voltage()===7.25);
      if(await open()!=='window')throw Error('native reopen was rejected');
      await waitFor('reopen and second acknowledged close',()=>events.has('reopened') &&
        !window.DKDSTauriActivityHost.hasSessions());
      let chromeProof='';
      if(phase==='install'){
        const discard=()=>document.querySelector('.dkds-dialog[aria-modal="true"] button[data-dialog-action="discard"]');
        document.querySelector('#windowCloseBtn').click();
        await waitFor('self-drawn close requests protected project exit',discard);
        const cancel=discard()?.closest('.dkds-dialog')?.querySelector('button[data-dialog-action="cancel"]');
        if(!cancel)throw Error('unsaved close cancellation is not available');
        cancel.click();
        await waitFor('cancel leaves the dirty project open',()=>!discard()&&voltage()===7.25);
        chromeProof=' Native chrome: custom frame, maximize, restore and protected cancel passed.';
      }
      const id='org.dkds.fixture.nativezip';
      if(phase==='removed'){
        await window.DKDSPlugins.manager.refresh();
        if((await invoke('plugin_zip_list')).packages.some(p=>p.manifest.id===id)||window.DKDSPlugins.manager.get(id))
          throw Error('removed plugin returned after restart');
      }else{
        const expected=['updated','uninstall'].includes(phase)?'1.1.0':'1.0.0';
        await waitFor('native installed ZIP startup activation '+expected,()=>{
          const row=window.DKDSPlugins.manager.get(id);
          return row?.active===true && row.version===expected;
        });
      }
      await invoke('top_fixture_report',{passed:true,message:'Native TOP: open, reuse, scoped IPC, parameter edit, acknowledgment and reopen passed. Native ZIP lifecycle: '+phase+chromeProof});
    }else{
      await waitFor('native plug-in ready',()=>{
        if(document.body?.dataset.dkdsPluginStartup==='error')
          throw Error(document.querySelector('#pluginWindowErrorText')?.textContent||'plug-in startup failed');
        return document.body?.dataset.dkdsNativeTopReady==='true' &&
          window.DKDSPluginWindowDiagnostics?.snapshot()?.visiblePagePluginId===plugin;
      });
      const granted=await invoke('activity_window_catalog').then(()=>true,()=>false);
      if(granted||await invoke('main_window_chrome',{action:'state'}).then(()=>true,()=>false)||
         await invoke('plugin_zip_uninstall',{id:'org.dkds.fixture.nativezip'}).then(()=>true,()=>false))
        throw Error('child unexpectedly received main-only permissions');
      if(voltage()===7.25){
        channel.postMessage({type:'reopened'});
      }else{
        await waitFor('parameter dock mounted',()=>{
          if(field())return true;
          document.querySelector('button[aria-label="参数"]')?.click();
          return field();
        });
        const input=field();
        input.value='7.25';
        input.dispatchEvent(new Event('change',{bubbles:true}));
        await waitFor('the edited parameter reached the plug-in',()=>voltage()===7.25);
        channel.postMessage({type:'edited'});
      }
      document.querySelector('#pluginWindowCloseBtn').click();
    }
  }catch(error){
    if(main)await invoke('top_fixture_report',{passed:false,message:String(error?.message||error).slice(0,1000)});
    else channel.postMessage({type:'failed',message:String(error?.message||error).slice(0,1000)});
  }
})();
