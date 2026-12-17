'use strict';
// Native shell, workspace and the root/modal AI stages acknowledge one
// appearance profile. LAN web and ?reactNative preview cannot project it.
(() => {
  if(window.__DKDS_HOST_KIND__!=='mobile'||!window.ReactNativeWebView?.postMessage)return;
  window.DKDSMobileInterfaceLayout=nativeCall=>{
    const root=document.documentElement,viewport=window.DKDSMobileInterfaceViewport;
    if(!viewport)return;
    let applied={schema:1,uiScale:1,density:'default'},render,inFlight=false,frame=null,resize=Promise.resolve();
    const valid=value=>value?.schema===1&&Number.isFinite(value?.uiScale)&&value.uiScale>=.8&&value.uiScale<=1.5&&
      Math.abs(Math.round(value.uiScale*100)-value.uiScale*100)<.00001&&['default','compact','spacious'].includes(value.density);
    const matching=(reply,value)=>valid(reply)&&reply.density===value.density&&reply.uiScale===value.uiScale&&
      Number.isFinite(reply.maxScale)&&reply.stages>=1&&reply.effectiveScale===Math.min(value.uiScale,reply.maxScale);
    function projectOnScreen(value){
      if(value.density==='default')delete root.dataset.dkdsInterfaceDensity;
      else root.dataset.dkdsInterfaceDensity=value.density;
      if(value.effectiveScale===1)delete root.dataset.dkdsInterfaceScale;
      else root.dataset.dkdsInterfaceScale=String(value.effectiveScale);
    }
    async function settle(reply){
      if(reply.effectiveScale!==1||root.hasAttribute('data-dkds-interface-scale'))root.dataset.dkdsInterfaceTransition='true';
      try {
        await viewport.settle(reply.effectiveScale,reply.viewport);
        await render(reply);
        if(frame?.density!==reply.density)window.dispatchEvent(new Event('resize'));
        frame=reply;
      }finally{delete root.dataset.dkdsInterfaceTransition;}
    }
    async function project(mode,profile){
      const reply=await nativeCall('interfacePresentation',{mode,profile},4300);
      if(!matching(reply,profile))throw Error('INTERFACE_WINDOW_NOT_READY');
      await settle(reply);
    }
    let deferred=null;
    function resized(reply){
      if(inFlight){deferred=reply;return;}
      const last=deferred=reply;
      resize=resize.catch(()=>{}).then(async()=>{
        if(deferred!==last||inFlight||!matching(last,applied))return;
        await settle(last);
      });
      resize.catch(error=>console.warn('[DKDS interface viewport]',error));
    }
    window.addEventListener('dkds:native-event',event=>{
      if(event.detail?.event==='interfaceViewport')resized(event.detail.payload);
    });
    async function request(operation,value){
      if(!['register','project'].includes(operation)||!valid(value))throw Error('INTERFACE_PROFILE_SHAPE');
      inFlight=true;
      deferred=null;
      await resize.catch(()=>{});
      try{
        try{await project(operation,value);}
        catch(error){
          // Preflight rejects before any native/renderer layout is touched.
          if(String(error?.message||error).includes('INTERFACE_WINDOW_TOO_SMALL'))throw error;
          try{await project('restore',applied);}
          catch{throw new Error('INTERFACE_RESTORE_FAILED',{cause:error});}
          // A persisted zoom that the current Android WebView cannot project
          // must never prevent opening the settings to reset it.
          if(operation==='register')return {primary:true,value,effectiveScale:frame.effectiveScale,maxScale:frame.maxScale};
          throw new Error('INTERFACE_WINDOW_NOT_READY',{cause:error});
        }
        applied=value;
        return {primary:true,value,effectiveScale:frame.effectiveScale,maxScale:frame.maxScale};
      } finally {
        inFlight=false;
        if(deferred)resized(deferred);
      }
    }
    return Object.freeze({coordinatedMobile:true,supportsScale:true,projectOnScreen,
      listen:handler=>{render=handler;},request,limits:()=>frame?{maxScale:frame.maxScale,effectiveScale:frame.effectiveScale}:null});
  };
})();
