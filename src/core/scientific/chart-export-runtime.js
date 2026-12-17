(() => {
  if(window.DKDSChartExport)return;
  const snapshots=new WeakMap(),geometry=new WeakMap();
  // Use the chart's last ordinary rendering as its export viewport. Never
  // multiply screen values by DPR, OS DPI, app zoom or a chart axis scale.
  // New charts first mounted under a custom display use the renderer's
  // intrinsic 640x360 fallback unless a layout explicitly supplies a size.
  function customized(){
    const flags=globalThis.document?.documentElement?.dataset;
    return !!(flags?.dkdsInterfaceTransition||flags?.dkdsInterfaceScale||flags?.dkdsInterfaceDensity);
  }
  function rememberGeometry(state){
    if(state.exportAxisOffset!==undefined||customized())return;
    geometry.set(state.el,{width:state.width,height:state.height,offset:window.devicePixelRatio>1?0:0.5});
  }
  function imageState(source,render){
    if(!source?.svg||!customized())return source;
    const saved=geometry.get(source.el);
    const width=Number(source.layout?.width)||saved?.width||640;
    const height=Number(source.layout?.height)||saved?.height||360;
    const offset=saved?.offset??0.5;
    if(width===source.width&&height===source.height&&offset===(window.devicePixelRatio>1?0:0.5))return source;
    // Detached, never adopted into a scope or attached to the workspace.
    // Current data, ranges, style and selection are used, not a stale bitmap.
    const state={el:document.createElement('div'),data:source.data,config:source.config,
      layout:{...source.layout,width,height},revision:0,selectionOverlays:new Map(source.selectionOverlays),
      exportAxisOffset:offset,emitter:{emit(){}}};
    render(state,'geometry');
    return state;
  }
  const element=value=>{
    if(value?.nodeType===1)return value;
    if(typeof value==='string')return document.getElementById(value)||document.querySelector(value);
    return null;
  };
  const cloneArray=value=>{
    if(Array.isArray(value))return value.map(item=>(Array.isArray(item)||(typeof ArrayBuffer!=='undefined'&&ArrayBuffer.isView?.(item)))?cloneArray(item):item);
    if(typeof ArrayBuffer!=='undefined'&&ArrayBuffer.isView?.(value))return Array.from(value);
    return [];
  };
  const cloneTrace=trace=>Object.freeze({
    name:String(trace?.name||''),
    type:String(trace?.type||'scatter'),
    x:cloneArray(trace?.x),
    y:cloneArray(trace?.y),
    z:cloneArray(trace?.z)
  });
  function adopt(target,data=[]){
    const el=element(target)||target;if(!el)return false;
    snapshots.set(el,(Array.isArray(data)?data:[]).map(cloneTrace));
    return true;
  }
  function sourceData(target){
    const el=element(target)||target;if(!el)return [];
    const rows=snapshots.get(el)||(Array.isArray(el.data)?el.data.map(cloneTrace):[]);
    return rows.map(cloneTrace);
  }
  function purge(target){const el=element(target)||target;if(el)geometry.delete(el);return el?snapshots.delete(el):false;}
  async function toImage(target,{format='png',width,height,scale=2}={}){
    const el=element(target)||target;if(!el)throw new Error('Plot target not found.');
    const renderer=window.DKDSD3Renderer;if(!renderer?.toImage)throw new Error('D3 scientific renderer unavailable.');
    return renderer.toImage(el,{format,width,height,scale});
  }
  // Namespaced opt-in: never infer output dimensions from viewport, UI zoom,
  // DPR or legacy options. Preserve the existing defaults when not requested.
  function pngSaveSize(options){
    const request=options==null?null:Object.getOwnPropertyDescriptor(options,'pngSize');
    if(!request)return null;
    const size=request.value;
    if(!size||typeof size!=='object'||Array.isArray(size)||
       Reflect.ownKeys(size).some(key=>!['width','height','scale'].includes(key)))
      throw new TypeError('PNG_EXPORT_SIZE: expected {width,height,scale?}.');
    const width=Object.getOwnPropertyDescriptor(size,'width')?.value;
    const height=Object.getOwnPropertyDescriptor(size,'height')?.value;
    const multiple=Object.getOwnPropertyDescriptor(size,'scale');
    const scale=multiple?multiple.value:2;
    if(![width,height,scale].every(Number.isSafeInteger)||width<1||height<1||scale<1||scale>4||
       width*scale>8192||height*scale>8192||width*height*scale*scale>16777216)
      throw new RangeError('PNG_EXPORT_SIZE: positive integers, scale 1-4, output up to 8192 px per edge and 16777216 pixels.');
    return {width,height,scale};
  }
  async function saveImage(target,baseName='plot',format='png',options){
    if(typeof window.DKDSIO?.saveBase64!=='function'&&typeof window.DKDSIO?.saveText!=='function')throw new Error('Core I/O runtime unavailable.');
    const type=String(format||'png').toLowerCase();
    if(type==='svg'){
      const uri=await toImage(target,{format:'svg',scale:1});
      const content=decodeURIComponent(String(uri).split(',').slice(1).join(','));
      return window.DKDSIO.saveText({defaultName:`${baseName}.svg`,content,filters:[{name:'SVG',extensions:['svg']}],source:'core.scientific-chart.image.svg'});
    }
    const size=type==='png'?pngSaveSize(options):null;
    const uri=await toImage(target,size?{format:'png',...size}:{format:'png',scale:2});
    if(size&&!/^data:image\/png;base64,[A-Za-z0-9+/]/.test(uri))throw new Error('PNG_EXPORT_EMPTY: no PNG produced.');
    return window.DKDSIO.saveBase64({defaultName:`${baseName}.png`,base64:String(uri).split(',')[1]||'',mimeType:'image/png',filters:[{name:'PNG',extensions:['png']}],source:'core.scientific-chart.image.png'});
  }
  window.DKDSChartExport=Object.freeze({adopt,sourceData,purge,toImage,saveImage,rememberGeometry,imageState});
})();
