'use strict';
// Data point hover tip for the scientific curve: the number, x and y of the point under the pointer.
// spec.formatPointTooltip({curve,point,index}) may return the lines; spec.pointTooltip===false turns it off.
// The tip never takes pointer events, so box zoom, wheel zoom and curve clicks are unchanged.
function installPointTip({surface,svg,node,d3,margin,innerW,innerH,curves,normalized,x,y,yFor,colorById,paint,present}){
  const tip=svg.append('g').attr('class','dkds-scientific-point-tip').call(present,'pointer-events','none').call(present,'visibility','hidden');
  const ring=tip.append('circle').attr('class','dkds-scientific-point-tip-dot').attr('r',4);
  const box=tip.append('rect').attr('class','dkds-scientific-point-tip-box').attr('rx',4);
  const label=tip.append('text').attr('class','dkds-scientific-point-tip-text');
  const fmt=(f,v)=>{try{return f?String(f(v)):String(Number(Number(v).toPrecision(5)));}catch{return String(v);}};
  const hide=()=>tip.call(present,'visibility','hidden');
  svg.on('pointermove.dkdssci',event=>{
    const [px,py]=d3.pointer(event,node);
    if(px<margin.left||px>margin.left+innerW||py<margin.top||py>margin.top+innerH){hide();return;}
    const reach=event.pointerType==='touch'?16:9;let best=null;
    for(const curve of curves){const scale=yFor(curve),points=normalized.get(String(curve.id))||[];
      for(let i=0;i<points.length;i++){const p=points[i];if(!surface.finite(p?.x)||!surface.yDisplayable(p?.y))continue;
  const cx=x(p.x),cy=scale(surface.yDisplayValue(p.y)),d=Math.hypot(cx-px,cy-py);
  if(d<=reach&&(!best||d<best.d))best={d,cx,cy,curve,point:p,index:i,right:scale!==y};}}
    if(!best){hide();return;}
    const custom=surface.spec.formatPointTooltip?.({curve:best.curve,point:best.point,index:best.index});
    const lines=Array.isArray(custom)&&custom.length?custom.map(String):[
      ...(best.curve.label?[String(best.curve.label)]:[]),'#'+(best.index+1),
      'x = '+fmt(surface.spec.xTickFormat,best.point.x),'y = '+fmt(best.right?(surface.spec.y2TickFormat||surface.spec.yTickFormat):surface.spec.yTickFormat,best.point.y)];
    label.selectAll('tspan').data(lines).join('tspan').attr('x',0).attr('dy',(d,i)=>i?'1.3em':'0').text(d=>d);
    ring.attr('cx',best.cx).attr('cy',best.cy).call(paint,'stroke',colorById.get(String(best.curve.id))||'currentColor','scientific-point-tip');
    tip.call(present,'visibility','visible');
    let w=90,h=lines.length*14+6;try{const b=label.node().getBBox();w=b.width+12;h=b.height+8;}catch{}
    const left=best.cx+10+w>margin.left+innerW?best.cx-10-w:best.cx+10,above=best.cy-h-8,top=Math.min(above>=margin.top+30?above:best.cy+10,margin.top+innerH-h);
    box.attr('x',left).attr('y',top).attr('width',w).attr('height',h);
    label.attr('transform',`translate(${left+6},${top+14})`);
  }).on('pointerleave.dkdssci',hide);
}
module.exports=Object.freeze({installPointTip});
