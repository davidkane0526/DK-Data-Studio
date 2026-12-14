'use strict';
const fs=require('fs');
const path=require('path');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const assert=(ok,msg)=>{if(!ok)throw new Error(msg);};

const ui=read('src/generated/runtime/ui-infrastructure.js');
const sdk=read('sdk/plugin-api.d.ts');
const docs=read('sdk/README.md');
const resonance=read('src/plugins/resonance-workbench/feature-main-plot-runtime.js');

// D3 computes drag.x/y from the subject and pointer deltas. The subject
// must use the rendered SVG centre even for reversed or logarithmic axes.
{
  const Module=require('module');
  process.env.NODE_PATH=[path.join(root,'src/core'),process.env.NODE_PATH||''].filter(Boolean).join(path.delimiter);
  Module._initPaths();
  require('../src/core/theme/style-ownership-gate-runtime.js');
  // Two overlapping hit circles may share one painted point, even when their
  // scientific coordinates differ. Only physical-nearest is allowed to edit;
  // ties with no unique explicit selection must not pick a DOM order winner.
  const {resolveMarkerHit}=require('../src/core/ui/modules/scientific-curve/render.js');
  assert(typeof resolveMarkerHit==='function','Overlap targeting must use resolved marker centres.');
  const layer={},doc={elementsFromPoint:()=>stack};
  const circle=(id,x,parent=layer)=>({id,parentNode:parent,ownerDocument:doc,
    classList:{contains:k=>k==='dkds-scientific-marker-hit'},
    getBoundingClientRect:()=>({left:x-10,top:30,width:20,height:20})});
  const far=circle('far',107),near=circle('near',100),foreign=circle('foreign',100,{});
  const stack=[foreign,far,near];
  const datum=node=>({id:node.id,locked:node===near});
  const hit=(x,chosen=[],more={})=>resolveMarkerHit(
    {type:'mousedown',currentTarget:far,clientX:x,clientY:40,...more},datum(far),new Set(chosen),datum);
  assert(hit(100,['far']).marker.locked,'Never redirect a nearer locked point to its neighbour.');
  assert(hit(106,['near']).node===far,'Selection must not override a nearer point.');
  assert(!hit(103.5)&&!hit(103.5,['near','far']),'Equidistant unresolved points cannot be edited.');
  assert(hit(103.5,['near']).node===near,'A unique explicit selection resolves a tie.');
  assert(hit(100,[],{type:'click',detail:0}).node===far,'Keyboard clicks preserve explicit targets.');
  stack.pop();
  assert(hit(100).node===far,'Never cross layer boundaries or select a clipped marker.');
  const {markerDragSubject}=require('../src/core/ui/modules/scientific-curve/render.js');
  assert(typeof markerDragSubject==='function'&&ui.includes('.subject(markerDragSubject)'), 'Marker drag requires a projected subject.');
  for(const [x,y,cx,cy] of [[-.43,1.38e-7,271.21,95.8],[.2,-.001,370.4,220.75],[0,0,40,380]]){
    const hit={getAttribute:name=>String({cx,cy}[name])};
    const start={x:cx+3,y:cy-4},subject=markerDragSubject.call(hit,start,{x,y});
    assert(subject.x===cx&&subject.y===cy,'Do not use data values or off-centre pointer as the subject.');
    const pointerEnd={x:start.x+12,y:start.y-8};
    assert(Math.abs(pointerEnd.x+subject.x-start.x-(cx+12))<1e-9&&Math.abs(pointerEnd.y+subject.y-start.y-(cy-8))<1e-9,'Drag offset must survive projection.');
  }
}

for(const kind of ["kind==='point'","kind==='axis'","kind==='range'"])
  assert(ui.includes(kind),`Core generic manipulation primitive missing ${kind}`);
for(const hook of ['getManipulators','onManipulationStart','onManipulationPreview','onManipulationCommit','onManipulationReset'])
  assert(ui.includes(hook),`Core generic manipulation lifecycle missing ${hook}`);
assert(ui.includes("snap?.kind!=='curve'")&&ui.includes('this.nearestIndex(points,x.invert(event.x))'),'Generic manipulators must reuse Core curve snapping rather than feature-owned nearest-point loops.');
assert(ui.includes("emitManipulation('preview'")&&ui.includes("emitManipulation('commit'"),'Core must separate pointer-rate preview from one semantic commit.');
for(const legacyHook of ['onMarkerDragStart','onMarkerDragPreview','onMarkerDragCommit','onMarkerDragEnd','onWidthDragStart','onWidthDragPreview','onWidthWindowCommit','onWidthDragEnd'])
  assert(!ui.includes(legacyHook),`Legacy feature-named manipulation hook must be absent from Core runtime: ${legacyHook}`);

for(const token of ['DKDSPlotManipulator','kind:\'point\'','kind:\'axis\'','kind:\'range\'','getManipulators?:()=>DKDSPlotManipulator[]','onManipulationCommit?'])
  assert(sdk.includes(token),`Standalone SDK generic manipulation declaration missing ${token}`);
assert(docs.includes('threshold line')&&docs.includes('fit/integration interval')&&docs.includes('FWHM analysis window'),'SDK docs must explain that domain features are interpretations of generic manipulation primitives.');

assert(resonance.includes('getManipulators:()=>manipulators()'),'Reference Resonance main-plot owner must declare generic manipulators.');
assert(resonance.includes("action:'peak-position'")&&resonance.includes("kind:'point'"),'Peak movement must map to a generic point manipulator.');
assert(resonance.includes("action:'analysis-window'")&&resonance.includes("kind:'range'"),'FWHM analysis-window editing must map to a generic range manipulator.');
assert(resonance.includes('onManipulationCommit:')&&resonance.includes('onManipulationReset:'),'Reference Resonance main-plot owner must map generic commits/resets to domain state.');
for(const forbidden of ['onMarkerDragCommit:','onMarkerDragPreview:','onWidthWindowCommit:','onWidthDragPreview:'])
  assert(!resonance.includes(forbidden),`Reference Resonance main-plot owner must not depend on deprecated feature-named interaction hook ${forbidden}`);

console.log('Generic direct-manipulation Core/SDK contract checks passed.');
