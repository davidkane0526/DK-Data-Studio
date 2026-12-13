'use strict';
// V3.72.39: scientific plot axis labels never overlap each other or the axis titles, at any width.
// A small SVG stand-in measures text like a 11px/12px UI font, so the Core layout code runs as in the app.
const fs=require('fs'),path=require('path'),assert=require('assert');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const d3=require('d3');
const layout=require('../src/core/ui/modules/scientific-curve/axis-layout.js');

const SVG='http://www.w3.org/2000/svg';
class Node{
  constructor(tag,doc){this.tagName=tag;this.nodeName=tag;this.localName=tag;this.namespaceURI=SVG;this.ownerDocument=doc;this.childNodes=[];this.parentNode=null;this.attrs=new Map();this.__text='';this.nodeType=1;}
  get children(){return this.childNodes;}
  get firstChild(){return this.childNodes[0]||null;}
  get nextSibling(){const p=this.parentNode;if(!p)return null;const i=p.childNodes.indexOf(this);return p.childNodes[i+1]||null;}
  appendChild(child){return this.insertBefore(child,null);}
  insertBefore(child,ref){if(child.parentNode)child.parentNode.removeChild(child);const i=ref?this.childNodes.indexOf(ref):-1;if(i<0)this.childNodes.push(child);else this.childNodes.splice(i,0,child);child.parentNode=this;return child;}
  removeChild(child){const i=this.childNodes.indexOf(child);if(i>=0)this.childNodes.splice(i,1);child.parentNode=null;return child;}
  remove(){this.parentNode?.removeChild(this);}
  setAttribute(k,v){this.attrs.set(k,String(v));}
  getAttribute(k){return this.attrs.has(k)?this.attrs.get(k):null;}
  removeAttribute(k){this.attrs.delete(k);}
  hasAttribute(k){return this.attrs.has(k);}
  get textContent(){return this.__text+this.childNodes.map(c=>c.textContent).join('');}
  set textContent(v){this.__text=String(v??'');this.childNodes=[];}
  get style(){return this.__style||(this.__style={setProperty(){},removeProperty(){},getPropertyValue(){return '';}});}
  matches(sel){return sel.split(',').some(one=>{one=one.trim();if(one.startsWith('.'))return String(this.getAttribute('class')||'').split(/\s+/).includes(one.slice(1));return one===this.tagName;});}
  querySelectorAll(sel){const out=[];const walk=n=>{for(const c of n.childNodes){if(c.matches(sel))out.push(c);walk(c);}};walk(this);return out;}
  querySelector(sel){return this.querySelectorAll(sel)[0]||null;}
  getBBox(){
    if(this.tagName!=='text')throw new Error('only text is measured here');
    const title=String(this.getAttribute('class')||'').includes('axis-title'),size=title?12:11,text=this.textContent;
    const width=[...text].reduce((sum,ch)=>sum+size*(/[.,\s]/.test(ch)?.3:/[-−]/.test(ch)?.5:/[0-9]/.test(ch)?.56:/[一-鿿]/.test(ch)?1:.62),0);
    const x=Number(this.getAttribute('x')||0),y=Number(this.getAttribute('y')||0),dy=String(this.getAttribute('dy')||'0');
    const dyPx=dy.endsWith('em')?parseFloat(dy)*size:Number(dy)||0,anchor=this.getAttribute('text-anchor')||this.parentNode?.getAttribute?.('text-anchor')||'start';
    const left=anchor==='end'?x-width:anchor==='middle'?x-width/2:x,base=y+dyPx;
    return {x:left,y:base-size*.92,width,height:size*1.16};
  }
}
const doc={createElementNS:(ns,tag)=>new Node(tag,doc),createElement:tag=>new Node(tag,doc),documentElement:null};
global.document=doc;

function frame(width,height,xDomain,yDomain,{xFormat=null,yFormat=null,xTitle='时间 (s)',yTitle='电流 (A)'}={}){
  const svgNode=new Node('svg',doc),svg=d3.select(svgNode);
  const margin={top:40,right:24,bottom:50,left:72};
  const x=d3.scaleLinear().domain(xDomain).range([margin.left,width-margin.right]),y=d3.scaleLinear().domain(yDomain).range([height-margin.bottom,margin.top]);
  const fit=layout.fitPlotAxes({d3,svg,x,y,margin,width,height,spec:{xTickFormat:xFormat,yTickFormat:yFormat,xTitle,yTitle}});
  assert(!svgNode.childNodes.length,'Measuring leaves nothing behind in the SVG.');
  return {svg,svgNode,x,y,margin,fit};
}
const si=d3.format('.3~s');
let checked=0;
for(const width of [220,320,480,671,900,1440])for(const [xd,fmt] of [[[0,1e-6],v=>si(v)],[[0,25000],null],[[-1.5e-3,1.5e-3],v=>si(v)],[[0,100],null]]){
  const height=Math.max(150,Math.round(width*.55)),f=frame(width,height,xd,[-2e-3,8e-3],{xFormat:fmt,yFormat:v=>si(v)});
  const {xFit,yFit,xTitleBox,yTitleBox}=f.fit;
  assert(xFit.measured&&yFit.measured,'Labels are measured.');
  assert(xFit.measured.gap>=layout.AXIS_LABEL_GAP||xFit.measured.boxes.length<=2,`X labels keep ${layout.AXIS_LABEL_GAP}px apart at width ${width} (${xd}): gap ${xFit.measured.gap.toFixed(1)}`);
  assert(yFit.measured.gap>=layout.AXIS_LABEL_GAP||yFit.measured.boxes.length<=2,`Y labels keep apart at height ${height}.`);
  const bottomUse=xFit.measured.outer+layout.AXIS_TITLE_GAP+xTitleBox.height;
  assert(f.margin.bottom>=bottomUse,`Bottom band holds labels + gap + X title at width ${width}: ${f.margin.bottom} < ${bottomUse.toFixed(1)}`);
  const leftUse=yFit.measured.outer+layout.AXIS_TITLE_GAP+yTitleBox.height;
  assert(f.margin.left>=leftUse,`Left band holds labels + gap + Y title at width ${width}.`);
  assert(f.fit.innerW===Math.max(24,width-f.margin.left-f.margin.right)&&f.x.range()[0]===f.margin.left,'Scales follow the grown margins.');
  checked+=1;
}
// A long Y label (e.g. -1.25m) widens the left band instead of running into the title.
const wide=frame(671,370,[0,10],[-1.25e-3,1.25e-3],{yFormat:v=>d3.format('.4~s')(v)});
assert(wide.margin.left>=wide.fit.yFit.measured.outer+layout.AXIS_TITLE_GAP+wide.fit.yTitleBox.height,'Wide Y labels widen the left band.');
// No layout engine: measuring returns null and the renderer keeps its fixed placement.
const bare={append:()=>{throw new Error('no layout');}};
assert(layout.measureAxis(bare,d3.axisBottom(d3.scaleLinear()),'x')===null,'Without layout the measurement gives up quietly.');

const render=read('src/core/ui/modules/scientific-curve/render.js');
assert(render.includes("require('./axis-layout')")&&render.includes('fitPlotAxes({d3,svg,x,y,margin,width,height'),'The renderer fits axes through the shared layout helper.');
assert(render.includes('xFit.measured.outer+AXIS_TITLE_GAP-xTitleBox.y')&&render.includes('margin.left-yFit.measured.outer-AXIS_TITLE_GAP-(yTitleBox.y+yTitleBox.height)'),'Axis titles sit one gap beyond the measured labels.');
assert(render.includes('.call(xFit.generator)')&&render.includes('const yAxisGenerator=yFit.generator'),'Axes draw with the fitted tick counts.');
const composition=read('src/core/ui/composition/composition.json');
assert(composition.indexOf('ui/scientific-curve/axis-layout')>0&&composition.indexOf('ui/scientific-curve/axis-layout')<composition.indexOf('ui/scientific-curve/render"'),'The helper is bundled before the renderer.');
console.log(`V3.72.39 axis spacing PASS (${checked} frames)`);
