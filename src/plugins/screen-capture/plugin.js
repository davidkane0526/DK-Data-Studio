(() => {
  const title='截屏和录屏';
  const manifest={"id":"builtin.screen-capture","name":"截屏和录屏","version":"1.1.4","apiVersion":"1.19.0","entry":"plugin.js","enabled":true,"order":380,"description":"通过框架采集当前窗口，并设置保存文件夹、文件名前缀、录制帧率和画质。","pluginType":"extension","requiresCore":["runtime","io","status","ui.dom","ui.menus","ui.status-bar","ui.unit-templates"],"capabilities":["ui.status-bar","ui.unit-templates"],"platformPresentation":{"desktop":{"mode":"adaptive"},"mobile":{"mode":"adaptive"}}};
  DKDSPlugins.define(manifest, ctx => {
    if(ctx.runtime.isAuxiliaryWindow)return;
    const capture=ctx.io.capture,supportAtActivation=capture.support();
    if(supportAtActivation.hostUnavailable){let held=null;return {prepareMainHotUpdate(owner){if(held||owner?.pluginId!==manifest.id||owner?.version!==manifest.version)return {ready:false};const ticket=held={};return {ready:true,owner,release(){if(held!==ticket)return false;held=null;return true;}};}};}
    const units=ctx.ui.unitTemplates;
    const frameRates=supportAtActivation.recordingFrameRates||[15,30,60];
    const defaultFrameRate=frameRates.includes(30)?30:frameRates.at(-1);
    let prefix='',frameRate=defaultFrameRate,bitRate=4,directory=null,nativeMode=false,nativeAvailable=false,preferWebm=false,capabilityChecking=false;
    let panel=null,move=null,cancelTick=null;
    let starting=false,ownsRecording=false,disposed=false,screenshotPending=false,directoryPending=false,finishing=false,hotLease=null;
    const blocked=()=>!!hotLease||ctx.runtime.hotUpdateStaged===true;

    function showPanel(visible){
      panel?.element.classList.toggle('hidden',!visible);
      if(visible)move?.clamp();
    }

    function report(label,result){
      if(disposed||!result)return;
      if(result.committed&&!result.path){
        ctx.status.set(`${label}已保存${result.name?`：${result.name}`:''}（无法获取完整路径）`);
      }else ctx.status.set(result.downloaded?`${label}已下载 ${result.path}`:`${label}已保存到 ${result.path}`);
      if(result.cleanupError)ctx.status.set(`${label}已保存${result.path||result.name?`：${result.path||result.name}`:''}，临时文件清理失败`);
    }

    async function takeScreenshot(){
      if(blocked()||screenshotPending)return;
      screenshotPending=true;
      showPanel(false);
      try{report('截屏',await capture.screenshot({prefix,directory}));}
      catch(error){
        if(!disposed&&error.name!=='NotAllowedError')ctx.status.set(`截屏失败：${error.message}`);
      }finally{
        screenshotPending=false;
        if(!disposed)showPanel(true);
      }
    }

    function recordingEnded(result,error){
      ownsRecording=false;
      if(disposed)return;
      renderControls();
      if(error)ctx.status.set(`录屏保存失败：${error.message}`);
      else if(result)report(result.stopReason==='window-resized'?'窗口大小已改变，原尺寸录屏':'录屏',result);
      else ctx.status.set('录屏已中止，未保存');
      showPanel(true);
    }

    async function startRecording(){
      if(blocked()||starting||ownsRecording||screenshotPending||finishing||(capabilityChecking&&!preferWebm))return;
      starting=true;
      showPanel(false);
      try{
        ownsRecording=await capture.startRecording(recordingEnded,{directory,frameRate,videoBitsPerSecond:bitRate*1000000,nativeMode});
        if(ownsRecording&&disposed)await capture.stopRecording();
        else if(ownsRecording)renderControls();
      }catch(error){
        if(!disposed&&error.name!=='NotAllowedError')ctx.status.set(`录屏未开始：${error.message}`);
      }finally{
        starting=false;
        if(!disposed&&!ownsRecording)showPanel(true);
      }
    }

    function togglePause(){
      if(blocked())return;
      if(capture.recording()?.state==='paused')capture.resumeRecording();
      else capture.pauseRecording();
      renderControls();
    }

    function finish(discard){
      if(blocked()||(finishing&&!capture.recording()?.transportError))return;
      finishing=true;let saving;try{saving=capture.stopRecording({discard});}catch(error){finishing=false;throw error;}
      renderControls();
      // The completion callback owns save feedback.
      void saving.catch(error=>{
        if(!disposed&&capture.recording()?.native)ctx.status.set(`录屏操作未确认：${error.message||error}`);
      }).finally(()=>{finishing=false;});
    }

    const joined='dkds-status-item-compact dkds-status-item-joined';
    const timer=ctx.ui.statusBar.add({id:'capture-timer',side:'right',order:6,iconName:'record',className:'dkds-status-item-compact',label:'0:00',title:'录制 0:00',hidden:true});
    const pause=ctx.ui.statusBar.add({id:'capture-pause',side:'right',order:7,iconName:'pause',className:joined,title:'暂停录屏',hidden:true,onClick:togglePause});
    const save=ctx.ui.statusBar.add({id:'capture-save',side:'right',order:8,iconName:'stop',className:joined,title:'停止录屏并保存',hidden:true,onClick:()=>finish(false)});
    const abort=ctx.ui.statusBar.add({id:'capture-abort',side:'right',order:9,iconName:'abort',className:joined,title:'中止录屏并丢弃',hidden:true,onClick:()=>finish(true)});

    function renderControls(){
      cancelTick?.();
      cancelTick=null;
      if(blocked())return;
      const session=ownsRecording?capture.recording():null;
      const paused=session?.state==='paused';
      const transitional=['starting','pausing','resuming','saving','aborting'].includes(session?.state);
      const busy=transitional&&!session?.transportError;
      const seconds=Math.floor((session?.elapsedMs||0)/1000);
      const elapsed=`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
      const title=session?.transportError?'录屏状态暂不可用':busy?({starting:'启动中',pausing:'暂停中',resuming:'继续中',saving:'保存中',aborting:'正在中止'})[session.state]:paused?`已暂停 ${elapsed}`:`录制 ${elapsed}`;
      const timerIcon=busy?(session.state==='saving'?'stop':session.state==='aborting'?'abort':'record'):paused?'pause':'record';
      if(timer.value.title!==title||timer.value.hidden!==!session){
        timer.update({hidden:!session,label:elapsed,title,iconName:timerIcon});
      }
      const controlHidden=!session||busy;
      const pauseIcon=paused?'resume':'pause';
      const pauseHidden=controlHidden||!!session?.transportError;
      if(pause.value.hidden!==pauseHidden||pause.value.iconName!==pauseIcon){
        pause.update({hidden:pauseHidden,iconName:pauseIcon,title:paused?'继续录屏':'暂停录屏'});
      }
      if(save.value.hidden!==controlHidden)save.update({hidden:controlHidden});
      if(abort.value.hidden!==controlHidden)abort.update({hidden:controlHidden});
      if(session?.state==='recording'||session?.native)cancelTick=ctx.ui.dom.timeout(renderControls,500);
    }

    function buildDirectoryControls(host,support){
      const current=units.note.create(host,{variant:'meta',text:'默认保存位置'});
      const actions=units.layout.create(host,{variant:'row',geometry:{gap:'6px',flexWrap:'wrap'}});
      units.action.create(actions,{
        id:'screen-capture-directory',variant:'secondary',direct:true,label:'选择文件夹',
        enabled:support.directory,onInvoke:async()=>{
          if(blocked()||directoryPending)return;directoryPending=true;
          try{
            const next=await capture.chooseDirectory();
            if(next&&!disposed){directory=next;current.textContent=next.name;}
          }catch(error){
            if(!disposed&&error.name!=='AbortError')ctx.status.set(`选择文件夹失败：${error.message}`);
          }finally{directoryPending=false;}
        }
      });
      if(support.directory)units.action.create(actions,{
        id:'screen-capture-directory-reset',variant:'quiet',direct:true,label:'使用默认位置',
        onInvoke:()=>{if(blocked())return;directory=null;current.textContent='默认保存位置';}
      });
      else current.textContent='由浏览器下载设置决定保存位置';
      if(directory)current.textContent=directory.name;
    }

    function open(event){
      if(blocked()||starting||ownsRecording||screenshotPending||finishing)return;
      if(panel){showPanel(true);panel.setCollapsed(false);return;}
      const bounds=event.currentTarget.getBoundingClientRect();
      let collapsed=false;
      const popover=units.popover.detached({
        variant:'picker',title,point:{x:bounds.left,y:bounds.bottom+4},actionHost:true,dismissOnOutside:false,
        onClose(){move?.dispose();move=null;panel=null;capabilityChecking=false;}
      });
      move=units.movableWindow.adopt(popover.element,{id:'capture-window',handle:popover.header.element,persist:false});
      const minimizeIcon=ctx.ui.dom.create('span',{attrs:{'data-dkds-command-icon':'minimize','aria-hidden':'true'}});
      function setCollapsed(next){
        if(collapsed===next)return;
        collapsed=next;
        popover.body.classList.toggle('hidden',collapsed);
        minimizeIcon.dataset.dkdsCommandIcon=collapsed?'expand':'minimize';
        minimize.setAttribute('aria-label',collapsed?'展开窗口':'缩小窗口');
        minimize.setAttribute('aria-expanded',String(!collapsed));
        move.clamp();
      }
      const {button:minimize}=units.action.create(popover.header.actionHost,{
        id:'screen-capture-minimize',variant:'quiet',direct:true,label:'',onInvoke:()=>setCollapsed(!collapsed)
      });
      ctx.ui.dom.append(minimize,minimizeIcon);
      minimize.setAttribute('aria-label','缩小窗口');
      minimize.setAttribute('data-dkds-tooltip-from-label','');
      minimize.setAttribute('aria-expanded','true');
      panel=Object.freeze({...popover,setCollapsed});
      const body=units.layout.create(panel.body,{variant:'scroll-stack',geometry:{
        width:'calc(100vw - 16px)',maxWidth:'320px',maxHeight:'calc(100vh - 105px)',boxSizing:'border-box'
      }});
      const support=capture.support();
      const shot=units.panel.create(body,{title:'截屏'});
      units.layout.apply(shot.body,{variant:'stack',geometry:{padding:'10px',gap:'8px'}});
      units.field.create(shot.body,{
        id:'screenCapturePrefix',label:'文件名前缀',inputType:'text',value:prefix,placeholder:'截屏',
        attributes:{maxlength:40},onInput:event=>{if(!blocked())prefix=event.target.value;}
      });
      units.action.create(shot.body,{
        id:'screen-capture-shot',variant:'secondary',direct:true,label:'截取当前窗口',enabled:!support.screenshot,
        onInvoke:takeScreenshot
      });
      if(support.screenshot)units.note.create(shot.body,{variant:'meta',text:support.screenshot});

      const recording=units.panel.create(body,{title:'录屏'});
      units.layout.apply(recording.body,{variant:'stack',geometry:{padding:'10px',gap:'8px'}});
      // Use native MP4 by default when the host proves availability. An
      // explicit WebM selection remains in force across later probes.
      // The actual FPS still comes from a real native menu selection.
      const rateOptions=()=>frameRates.map(value=>({value:String(value),label:`${value} fps`,disabled:nativeAvailable&&!!support.recording}))
        .concat(nativeAvailable?[{value:'native-mp4',label:'MP4 · 30/15 fps'}]:[]);
      const rates=units.field.create(recording.body,{
        id:'screenCaptureFrameRate',label:'帧率',kind:'select',value:nativeMode?'native-mp4':String(frameRate),disabled:!!support.recording&&!nativeAvailable,
        options:rateOptions(),
        onChange:event=>{
          if(blocked())return;
          nativeMode=nativeAvailable&&event.target.value==='native-mp4';
          preferWebm=!nativeMode;
          if(!nativeMode)frameRate=Number(event.target.value);
          refreshMode();
        }
      });
      const quality=units.field.create(recording.body,{
        id:'screenCaptureQuality',label:'画质',kind:'select',value:String(bitRate),disabled:!!support.recording||nativeMode,
        options:[2,4,8].map(value=>({value:String(value),label:`${value} Mbps`})),
        onChange:event=>{if(!blocked())bitRate=Number(event.target.value);}
      });
      const start=units.action.create(recording.body,{
        id:'screen-capture-recording',variant:'primary',direct:true,label:'开始录屏',enabled:!support.recording||nativeAvailable,onInvoke:startRecording
      });
      const info=support.recording||support.recordingInfo?units.note.create(recording.body,{variant:'meta',text:support.recording||support.recordingInfo}):null;
      function refreshMode(){
        if(quality?.control)quality.control.disabled=!!support.recording||nativeMode;
        if(start?.button)start.button.disabled=(!!support.recording&&!nativeMode)||(capabilityChecking&&!preferWebm);
        if(info)info.textContent=nativeMode?'原生 MP4 · 不含声音':support.recording||support.recordingInfo;
      }
      // Old hosts render the original controls immediately. Do not rebuild
      // the panel or change selected user settings when an async probe ends.
      if(typeof capture.nativeRecordingSupport==='function'){
        const currentPanel=panel;
        capabilityChecking=true;refreshMode();
        const settle=available=>{
          if(disposed||panel!==currentPanel)return;
          capabilityChecking=false;
          if(blocked()||((starting||ownsRecording)&&!preferWebm))return;
          nativeAvailable=available===true;
          if(!nativeAvailable)nativeMode=false;
          else nativeMode=!!support.recording||!preferWebm;
          rates?.setOptions?.(rateOptions(),{value:nativeMode?'native-mp4':String(frameRate)});
          if(rates?.control)rates.control.disabled=!!support.recording&&!nativeAvailable;
          refreshMode();
        };
        void capture.nativeRecordingSupport().then(settle,()=>settle(false));
      }
      const destination=units.panel.create(body,{title:'保存位置'});
      units.layout.apply(destination.body,{variant:'stack',geometry:{padding:'10px',gap:'8px'}});
      buildDirectoryControls(destination.body,support);
      panel.reposition();
      move.clamp();
      ctx.ui.dom.query('[data-dkds-unit-close]',panel.element)?.focus({preventScroll:true});
    }

    ctx.ui.menus.add({id:'screen-capture-tool',menu:'tools',iconName:'screen-capture',label:title,order:380,onClick:open});
    return {
      prepareMainHotUpdate(owner){
        if(blocked()||owner?.pluginId!==manifest.id||owner?.version!==manifest.version||starting||ownsRecording||screenshotPending||directoryPending||finishing||capture.recording()||directory||prefix||frameRate!==defaultFrameRate||(nativeAvailable&&preferWebm)||bitRate!==4||(panel&&!panel.element.classList.contains('hidden')))return {ready:false};
        const ticket=hotLease={};cancelTick?.();cancelTick=null;
        return {ready:true,owner,release(){if(hotLease!==ticket)return false;hotLease=null;return true;}};
      },
      async deactivate(){
        disposed=true;
        cancelTick?.();
        panel?.close();
        if(ownsRecording&&capture.recording()){
          try{await capture.stopRecording();}
          catch(error){console.error('[screen-capture]',error);}
        }
      }
    };
  });
})();
