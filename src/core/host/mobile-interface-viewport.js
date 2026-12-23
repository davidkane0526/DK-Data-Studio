'use strict';
// Android's browser viewport is the zoom surface. Native DP stays native DP;
// CSS layout/gestures/menus stay CSS coordinates; only the bridge maps them.
(() => {
  if(!window.ReactNativeWebView?.postMessage||
     !(window.__DKDS_HOST_KIND__==='mobile'||window.DKDSAiStageMode===true))return;
  const meta=document.querySelector('meta[name="viewport"]');
  if(!meta)return;
  const original=meta.content;
  let bounds=null,epoch=0;
  const validBox=box=>['x','y','width','height'].every(key=>Number.isFinite(box?.[key]))&&box.width>1&&box.height>1;
  const visual=()=>{
    const view=window.visualViewport;
    return {width:view?.width||innerWidth,height:view?.height||innerHeight,
      offsetLeft:view?.offsetLeft||0,offsetTop:view?.offsetTop||0,scale:view?.scale||1};
  };
  const toLocal=box=>{
    if(!validBox(bounds)||!Number.isFinite(box?.x)||!Number.isFinite(box?.y))return null;
    const v=visual(),sx=v.width/bounds.width,sy=v.height/bounds.height;
    const x=(box.x-bounds.x)*sx+v.offsetLeft,y=(box.y-bounds.y)*sy+v.offsetTop;
    const width=(box.width||0)*sx,height=(box.height||0)*sy;
    return {x:x+width/2,y:y+height/2,left:x,top:y,right:x+width,bottom:y+height,width,height};
  };
  function updateBounds(next){if(validBox(next))bounds={...next};}
  async function settle(scale,box){
    if(!validBox(box)||!Number.isFinite(scale)||scale<.8||scale>1.5)throw Error('INTERFACE_PROFILE_SHAPE');
    const sequence=++epoch,start=performance.now();
    const logicalWidth=Math.max(200,Math.floor((box.width+.01)/scale));
    const content=scale===1?original:
      'width='+logicalWidth+',initial-scale='+scale+',minimum-scale='+scale+',maximum-scale='+scale+',user-scalable=no';
    if(meta.content!==content){
      meta.content=content;
      // Android compositor and responsive CSS settle on separate ticks.
      await new Promise(resolve=>setTimeout(resolve,32));
    }
    do{
      // WebView can quantize the requested scale to fill the viewport at an
      // integral CSS layout width. Test geometry, not the unrounded getter.
      const v=visual(),layoutWidth=innerWidth,layoutHeight=innerHeight;
      if(Math.abs(v.scale-scale)<=.012&&Math.abs(v.width*v.scale-box.width)<=2&&
         Math.abs(v.height*v.scale-box.height)<=2&&Math.abs(layoutWidth-v.width)<=2&&Math.abs(layoutHeight-v.height)<=2){
        if(sequence!==epoch)throw Error('INTERFACE_REQUEST_REPLACED');
        updateBounds(box);
        const profile=window.DKDSPlatform?.profile;
        if(profile&&(profile.width!==layoutWidth||profile.height!==layoutHeight))window.DKDSPlatform.refresh();
        return {view:visual(),width:layoutWidth,height:layoutHeight};
      }
      await new Promise(resolve=>setTimeout(resolve,24));
      if(sequence!==epoch)throw Error('INTERFACE_REQUEST_REPLACED');
    }while(performance.now()-start<1450);
    throw Error('INTERFACE_ZOOM_NOT_APPLIED');
  }
  window.DKDSMobileInterfaceViewport=Object.freeze({settle,toLocal,visual,updateBounds});
})();
