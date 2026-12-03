(() => {
  'use strict';
  if(window.DKDSChartHost)return;
  // What a chart host carries besides the drawing: its events, two-finger zoom and the plot background.
  function ensureEmitter(el){
    if(el.__dkdsChartEmitter)return el.__dkdsChartEmitter;
    const handlers=new Map();
    const emitter={
      on(name,handler){const key=String(name||'');if(!handlers.has(key))handlers.set(key,new Set());handlers.get(key).add(handler);return el;},
      removeListener(name,handler){handlers.get(String(name||''))?.delete(handler);return el;},
      removeAllListeners(name){if(name===undefined)handlers.clear();else handlers.delete(String(name||''));return el;},
      emit(name,payload){for(const handler of [...(handlers.get(String(name||''))||[])])try{handler(payload);}catch(err){console.warn('[DKDS D3 renderer event]',err);}return el;},
      clear(){handlers.clear();}
    };
    if(typeof el.on!=='function')el.on=(name,handler)=>emitter.on(name,handler);
    if(typeof el.removeListener!=='function')el.removeListener=(name,handler)=>emitter.removeListener(name,handler);
    if(typeof el.removeAllListeners!=='function')el.removeAllListeners=name=>emitter.removeAllListeners(name);
    Object.defineProperty(el,'__dkdsChartEmitter',{value:emitter,configurable:true});
    return emitter;
  }

  const drawn=trace=>trace?.visible!==false&&trace?.visible!=='legendonly'&&[trace?.x,trace?.y,trace?.z].some(rows=>rows?.length);
  // A chart without data shows the page behind it instead of a grey box.
  const plotFill=(state,paint)=>state?.data?.some(drawn)?paint:'transparent';
  const prepare=el=>window.DKDSPlotPinch?.chart(el);
  window.DKDSChartHost=Object.freeze({ensureEmitter,plotFill,prepare});
})();
