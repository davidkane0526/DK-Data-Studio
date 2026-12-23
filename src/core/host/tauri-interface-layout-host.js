(()=>{
  'use strict';
  const invoke=window.__TAURI__?.core?.invoke;
  const path=window.location?.pathname;
  if(typeof invoke!=='function'||(path!=='/src/index.html'&&path!=='/src/plugin-window/index.html'))return;
  // The native event is only a wake signal. Every message comes from the scoped
  // IPC and is answered once, so page script cannot forge a scale change.
  let listener=null,busy=false,again=false,textScale=1,unzoomed=null;
  // Windows "text size" enlarges the page in addition to monitor scale and zoom.
  function learn(row){
    const extra=window.devicePixelRatio/(row.scaleFactor*row.applied);
    textScale=Number.isFinite(extra)&&extra>=1.02&&extra<=2.3?extra:1;
    unzoomed={width:window.innerWidth*row.applied,height:window.innerHeight*row.applied};
  }
  function message(row){
    if(row.phase==='prepare'){learn(row);return {phase:row.phase,value:row.value};}
    // A minimized window has no native content size; compare with its own page size.
    const size=row.width>0&&row.height>0?
      {width:row.width/row.scaleFactor/textScale,height:row.height/row.scaleFactor/textScale}:unzoomed;
    return {phase:row.phase,value:row.value,...size};
  }
  async function drain(){
    if(!listener)return;
    if(busy){again=true;return;}
    busy=true;
    try{
      do{
        again=false;
        for(let row=await invoke('interface_layout_next');row;row=await invoke('interface_layout_next')){
          let ok=false;
          try{ok=(await listener(message(row)))===true;}catch{}
          await invoke('interface_layout_ack',{id:row.id,ok});
        }
      }while(again);
    }catch{}finally{busy=false;again=false;}
  }
  window.addEventListener('dkds:tauri-interface-layout',()=>{void drain();});
  window.DKDSTauriInterfaceLayout=Object.freeze({
    request:(action,value)=>invoke('interface_layout_request',{action,value}),
    listen(callback){
      if(typeof callback!=='function'||listener)return;
      listener=callback;
      void drain();
    }
  });
})();
