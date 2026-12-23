(function(){
 'use strict';
 // Two fingers zoom every data plot around its centre: curve surfaces and charts alike.
 // Each move is measured from the start of the pinch, so moves that arrive between two drawn
 // frames cost nothing and lose no zoom.
 const distance=touches=>Math.hypot(touches[0].clientX-touches[1].clientX,touches[0].clientY-touches[1].clientY);
 function attach(host,{begin,zoom,end}){
  if(!host?.addEventListener)return null;
  let start=null,gap=0,held=[];
  const move=event=>{
   if(event.touches.length!==2||!start)return;
   event.preventDefault();event.stopPropagation();
   const now=distance(event.touches);
   if(now)zoom(start,gap/now);
  };
  const leave=event=>{if(event.touches.length<2)stop();};
  const EVENTS=[['touchmove',move],['touchend',leave],['touchcancel',leave]];
  function stop(){
   for(const node of held)for(const [name,handler] of EVENTS)node.removeEventListener(name,handler);
   const pinched=start!==null;
   held=[];start=null;
   if(pinched)end?.();
  }
  function touch(event){
   if(event.touches.length!==2)return;
   stop();
   gap=distance(event.touches);start=gap?begin():null;
   if(!start)return;
   event.preventDefault();
   // A redraw replaces what is under the fingers; the browser goes on sending the moves to those
   // removed nodes, where they no longer reach the plot. So listen on the nodes themselves.
   held=[...new Set([...event.touches].map(item=>item.target))];
   for(const node of held)for(const [name,handler] of EVENTS)node.addEventListener(name,handler,{passive:false});
  }
  host.addEventListener('touchstart',touch,{passive:false});
  return Object.freeze({active:()=>start!==null,dispose(){stop();host.removeEventListener('touchstart',touch);}});
 }
 function curve(surface,host){
  return attach(host,{
   begin:()=>surface.lastRender?{x:surface.lastRender.x.domain(),y:surface.lastRender.y.domain(),y2:surface.lastRender.y2?.domain?.()||null}:null,
   zoom(start,factor){
    const log=surface.displayYAxisType==='log',[y0,y1]=start.y.map(Number);
    const next={xDomain:surface.scaleDomainAround(start.x,(start.x[0]+start.x[1])/2,factor),
     yDomain:surface.scaleDomainAround(start.y,log?Math.sqrt(y0*y1):(y0+y1)/2,factor,log?1e-6:1e-12,log?'log':'linear')};
    if(start.y2){const [a,b]=start.y2.map(Number);next.y2Domain=surface.scaleDomainAround(start.y2,log?Math.sqrt(a*b):(a+b)/2,factor,log?1e-6:1e-30,log?'log':'linear');}
    surface.setView(next,{reason:'pinch'});
    surface.requestRender('pinch');
   },
   end:()=>surface.requestRender('pinch-end')
  });
 }
 const charts=new WeakMap();
 function chart(host){
  if(charts.has(host))return charts.get(host);
  let wanted=null,frame=0;
  const draw=()=>{frame=0;const patch=wanted;wanted=null;if(patch)void window.DKDSD3Renderer?.relayout?.(host,patch);};
  const handle=attach(host,{
   begin(){
    const axes=['xaxis','yaxis','yaxis2'].map(key=>[key,(host._fullLayout?.[key]?.range||[]).map(Number)])
     .filter(([,range])=>range.length===2&&range.every(Number.isFinite));
    return axes.length?axes:null;
   },
   zoom(axes,factor){
    wanted={};
    for(const [key,[a,b]] of axes){const middle=(a+b)/2;wanted[key+'.range']=[middle+(a-middle)*factor,middle+(b-middle)*factor];wanted[key+'.autorange']=false;}
    frame=frame||requestAnimationFrame(draw);
   },
   end(){if(frame)cancelAnimationFrame(frame);draw();}
  });
  charts.set(host,handle);
  return handle;
 }
 window.DKDSPlotPinch=Object.freeze({attach,curve,chart});
})();
