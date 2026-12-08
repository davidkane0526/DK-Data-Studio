(() => {
  const title='截屏和录屏';
  const manifest={"id":"builtin.screen-capture","name":"截屏和录屏","version":"1.0.0","apiVersion":"1.19.0","entry":"plugin.js","enabled":true,"order":380,"description":"通过框架采集当前窗口，并设置文件名前缀、录制帧率和画质。","pluginType":"extension","requiresCore":["runtime","io","status","ui.dom","ui.menus","ui.unit-templates"],"capabilities":["ui.unit-templates"],"platformPresentation":{"desktop":{"mode":"adaptive"},"mobile":{"mode":"adaptive"}}};
  DKDSPlugins.define(manifest, ctx => {
    if(ctx.runtime.isAuxiliaryWindow)return;
    const capture=ctx.io.capture;
    const units=ctx.ui.unitTemplates;
    let prefix='',frameRate=30,bitRate=4;
    let panel=null,cancelTick=null,renderRecording=null;
    let starting=false,saving=false,ownsRecording=false,disposed=false,screenshotPending=false;

    function report(label,result){
      if(disposed||!result)return;
      ctx.status.set(result.downloaded?`${label}已下载 ${result.path}`:`${label}已保存到 ${result.path||''}`);
    }

    async function takeScreenshot(){
      if(screenshotPending)return;
      screenshotPending=true;
      panel?.close();
      try{report('截屏',await capture.screenshot({prefix}));}
      catch(error){
        if(!disposed&&error.name!=='NotAllowedError')ctx.status.set(`截屏失败：${error.message}`);
      }finally{screenshotPending=false;}
    }

    function recordingEnded(result,error){
      saving=false;
      ownsRecording=false;
      if(disposed)return;
      if(error)ctx.status.set(`录屏保存失败：${error.message}`);
      else report('录屏',result);
      renderRecording?.();
    }

    async function toggleRecording(){
      if(starting||saving)return;
      if(capture.recording()){
        saving=true;
        renderRecording?.();
        try{await capture.stopRecording();}
        catch{/* The completion callback reports recording and save errors. */}
        return;
      }
      starting=true;
      panel?.close();
      try{
        ownsRecording=await capture.startRecording(recordingEnded,{frameRate,videoBitsPerSecond:bitRate*1000000});
        if(ownsRecording&&disposed)await capture.stopRecording();
        else if(ownsRecording)ctx.status.set('正在录屏 · 从工具菜单停止录屏');
      }catch(error){
        if(!disposed&&error.name!=='NotAllowedError')ctx.status.set(`录屏未开始：${error.message}`);
      }finally{
        starting=false;
        renderRecording?.();
      }
    }

    function open(event){
      panel?.close();
      const bounds=event.currentTarget.getBoundingClientRect();
      panel=units.popover.detached({
        variant:'picker',title,point:{x:bounds.left,y:bounds.bottom+4},
        onClose(){
          cancelTick?.();
          cancelTick=null;
          renderRecording=null;
          panel=null;
        }
      });
      const body=units.layout.create(panel.body,{variant:'scroll-stack',geometry:{
        width:'calc(100vw - 16px)',maxWidth:'320px',maxHeight:'calc(100vh - 105px)',boxSizing:'border-box'
      }});
      const support=capture.support();
      const shot=units.panel.create(body,{title:'截屏'});
      units.layout.apply(shot.body,{variant:'stack',geometry:{padding:'10px',gap:'8px'}});
      units.field.create(shot.body,{
        id:'screenCapturePrefix',label:'文件名前缀',inputType:'text',value:prefix,placeholder:'截屏',
        attributes:{maxlength:40},onInput:event=>{prefix=event.target.value;}
      });
      units.action.create(shot.body,{
        id:'screen-capture-shot',variant:'secondary',direct:true,label:'截取当前窗口',enabled:!support.screenshot,
        onInvoke:takeScreenshot
      });
      if(support.screenshot)units.note.create(shot.body,{variant:'meta',text:support.screenshot});

      const recording=units.panel.create(body,{title:'录屏'});
      units.layout.apply(recording.body,{variant:'stack',geometry:{padding:'10px',gap:'8px'}});
      const frame=units.field.create(recording.body,{
        id:'screenCaptureFrameRate',label:'帧率',kind:'select',value:String(frameRate),
        options:[15,30,60].map(value=>({value:String(value),label:`${value} fps`})),
        onChange:event=>{frameRate=Number(event.target.value);}
      });
      const quality=units.field.create(recording.body,{
        id:'screenCaptureQuality',label:'画质',kind:'select',value:String(bitRate),
        options:[2,4,8].map(value=>({value:String(value),label:`${value} Mbps`})),
        onChange:event=>{bitRate=Number(event.target.value);}
      });
      const {button}=units.action.create(recording.body,{
        id:'screen-capture-recording',variant:'primary',direct:true,label:'开始录屏',onInvoke:toggleRecording
      });
      if(support.recording)units.note.create(recording.body,{variant:'meta',text:support.recording});
      renderRecording=()=>{
        cancelTick?.();
        cancelTick=null;
        const session=capture.recording();
        const seconds=Math.max(0,Math.floor((Date.now()-(session?.startedAt??Date.now()))/1000));
        const elapsed=`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
        button.textContent=saving?'保存中':starting?'正在启动':session?`停止录屏 ${elapsed}`:'开始录屏';
        button.disabled=!!support.recording||starting||saving;
        frame.control.disabled=quality.control.disabled=button.disabled||!!session;
        if(session&&!saving)cancelTick=ctx.ui.dom.timeout(renderRecording,1000);
      };
      renderRecording();
      panel.reposition();
      ctx.ui.dom.query('[data-dkds-unit-close]',panel.element)?.focus({preventScroll:true});
    }

    ctx.ui.menus.add({id:'screen-capture-tool',menu:'tools',label:title,order:380,onClick:open});
    return {
      async deactivate(){
        disposed=true;
        panel?.close();
        if(ownsRecording&&capture.recording()){
          try{await capture.stopRecording();}
          catch(error){console.error('[screen-capture]',error);}
        }
      }
    };
  });
})();
