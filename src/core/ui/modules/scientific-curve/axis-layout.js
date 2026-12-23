'use strict';
// V3.72.39: axis labels never touch each other or the axis titles. Labels are measured in the SVG (so the
// consumer's tick format and the theme font count); where the SVG cannot measure (no layout), the old fixed
// placement is kept.
const AXIS_LABEL_GAP=8,AXIS_TITLE_GAP=8,AXIS_EDGE=4;
function tickOffset(node,axis){const match=/translate\(\s*([-\d.e]+)[ ,]+([-\d.e]+)/.exec(node?.getAttribute?.('transform')||'');return match?Number(axis==='x'?match[1]:match[2]):0;}
function measureAxis(svg,generator,axis,extraClass=''){
  let group=null;
  try{
    group=svg.append('g').attr('class',`dkds-scientific-axis ${extraClass}`.trim()).call(generator);
    const boxes=[];
    group.selectAll('.tick').each(function(){const text=this.querySelector?.('text');if(!text||!String(text.textContent||'').trim())return;const box=text.getBBox();if(!box||!(box.width>0||box.height>0))return;const at=tickOffset(this,axis);boxes.push(axis==='x'?{start:at+box.x,end:at+box.x+box.width,outer:box.y+box.height,box}:{start:at+box.y,end:at+box.y+box.height,outer:-box.x,box});});
    group.remove();group=null;
    if(!boxes.length)return {boxes,outer:0,gap:Infinity};
    boxes.sort((a,b)=>a.start-b.start);let gap=Infinity;for(let i=1;i<boxes.length;i++)gap=Math.min(gap,boxes[i].start-boxes[i-1].end);
    return {boxes,outer:Math.max(...boxes.map(b=>b.outer)),gap};
  }catch{group?.remove?.();return null;}
}
function measureTitle(svg,text,className){
  let node=null;try{node=svg.append('text').attr('class',className).text(text);const box=node.node().getBBox();node.remove();return box&&box.height>0?box:null;}catch{node?.remove?.();return null;}
}
// Fewer ticks until neighbouring labels keep AXIS_LABEL_GAP apart (d3 counts are approximate, so walk down).
function spacedAxis(svg,scale,make,axis,format,{fixedValues=null,extraClass=''}={}){
  const build=count=>{const generator=make(scale).tickFormat(format||undefined);if(fixedValues)generator.tickValues(fixedValues);else if(count)generator.ticks(count);return generator;};
  let count=null,generator=build(null),measured=measureAxis(svg,generator,axis,extraClass);
  if(fixedValues||!measured)return {generator,measured};
  let shown=scale.ticks?scale.ticks().length:10;
  for(let attempt=0;attempt<8&&measured.gap<AXIS_LABEL_GAP&&shown>2;attempt++){
    const target=Math.max(2,shown-1);let next=target,ticks=scale.ticks(next).length;
    while(ticks>=shown&&next>1){next-=1;ticks=scale.ticks(next).length;}
    if(ticks>=shown)break;
    count=next;shown=ticks;generator=build(count);measured=measureAxis(svg,generator,axis,extraClass)||measured;
  }
  return {generator,measured};
}
// Measures both axes, grows margin.left/bottom (in place) so labels and titles keep their gaps, and returns the fitted
// generators. measured is null where the SVG cannot measure; callers then keep their fixed placement.
function fitPlotAxes({d3,svg,x,y,margin,width,height,spec,yTicksFixed=null,legendLeft=0,legendBottom=0}){
  const xFormat=spec.xTickFormat||null,yFormat=spec.yTickFormat||null;
  let innerW=Math.max(24,width-margin.left-margin.right),innerH=Math.max(24,height-margin.top-margin.bottom);
  let yFit=spacedAxis(svg,y,d3.axisLeft,'y',yFormat,{fixedValues:yTicksFixed}),xFit=spacedAxis(svg,x,d3.axisBottom,'x',xFormat);
  const xTitleBox=spec.xTitle!==false?measureTitle(svg,spec.xTitle||'X','dkds-scientific-axis-title'):null;
  const yTitleBox=spec.yTitle!==false?measureTitle(svg,spec.yTitle||'Y','dkds-scientific-axis-title dkds-scientific-y-axis-title'):null;
  if(yFit.measured&&xFit.measured){
    const needLeft=Math.ceil(yFit.measured.outer+(yTitleBox?AXIS_TITLE_GAP+yTitleBox.height:0)+AXIS_EDGE)+legendLeft;
    const needBottom=Math.ceil(xFit.measured.outer+(xTitleBox?AXIS_TITLE_GAP+xTitleBox.height:0)+AXIS_EDGE)+legendBottom;
    let changed=false;if(needLeft>margin.left){margin.left=needLeft;changed=true;}if(needBottom>margin.bottom){margin.bottom=needBottom;changed=true;}
    if(changed){innerW=Math.max(24,width-margin.left-margin.right);innerH=Math.max(24,height-margin.top-margin.bottom);x.range([margin.left,margin.left+innerW]);y.range([margin.top+innerH,margin.top]);
      yFit=spacedAxis(svg,y,d3.axisLeft,'y',yFormat,{fixedValues:yTicksFixed});xFit=spacedAxis(svg,x,d3.axisBottom,'x',xFormat);}
  }
  return {innerW,innerH,xFit,yFit,xTitleBox,yTitleBox};
}
module.exports=Object.freeze({AXIS_LABEL_GAP,AXIS_TITLE_GAP,AXIS_EDGE,tickOffset,measureAxis,measureTitle,spacedAxis,fitPlotAxes});
