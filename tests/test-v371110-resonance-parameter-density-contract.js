'use strict';
const assert=require('assert');
const fs=require('fs');
const path=require('path');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const pkg=JSON.parse(read('package.json'));
const unit=read('src/plugins/resonance-workbench/unit-presentation.js');
const mobile=read('src/plugins/resonance-workbench/mobile.css');
const presenter=read('src/core/ui/modules/presentation/mobile-web-surface.js');

const atLeast=(actual,minimum)=>{const a=String(actual).split('.').map(Number),b=String(minimum).split('.').map(Number);for(let i=0;i<3;i++){if((a[i]||0)>(b[i]||0))return true;if((a[i]||0)<(b[i]||0))return false;}return true;};
assert(atLeast(pkg.version,'3.71.110'),'v3.71.110+ source required.');
assert(unit.includes("const PARAMETER_INLINE_LABEL_LAYOUT=Object.freeze"),'Resonance parameter inline label density must be declared through Unit Layout.');
assert(unit.includes("gridTemplateColumns:'70px minmax(0,1fr)'"),'Wide-enough parameter labels must preserve the accepted inline label/control structure.');
assert(unit.includes("maxWidth:310")&&unit.includes("gridTemplateColumns:'minmax(0,1fr)'"),'Single-column label fallback must remain the Unit last resort.');
assert(unit.includes('geometry,responsiveGeometry,responsiveTarget')&&unit.includes('layoutSpec:nativeMobile?PARAMETER_INLINE_LABEL_LAYOUT:null'),'The plugin helper must pass public Unit responsive geometry instead of writing Mobile CSS.');
assert(!unit.includes("minContentInlinePx:")||!unit.match(/id:'data-control'[^\n]*minContentInlinePx:/),'Resonance data-control must not restore a plugin-specific fixed minimum width.');
assert(!mobile.includes('.respar-select-label{\n  display:grid')&&!mobile.includes('.respar-select-label{grid-template-columns:1fr}'),'Mobile CSS must not remain a second owner of the migrated parameter label layout.');
assert(presenter.includes('resolveInlineConstraintDeficit')&&!presenter.includes('resonance-workbench'),'Presenter must remain domain-blind and consume Unit intrinsic constraints only.');

const layoutRuntime=read('src/core/ui/modules/composition/unit-template-layout.js');
assert(layoutRuntime.includes('function lastResortMaxWidth')&&layoutRuntime.includes('preferredMin=densityFloor>0?densityFloor+1:0'),'Unit Layout must convert the declared last-resort breakpoint into the intrinsic preferred minimum.');
assert(layoutRuntime.includes("kind:'avoid-last-resort'")&&layoutRuntime.includes('minInlinePx:preferredMin'),'Unit Layout must publish that density floor to the shared geometry registry.');

// The existing analysis Check Unit keeps its native input/label. Only the active
// parameter drawer owns grouping of the four choice labels as atomic inline boxes.
for(const id of ['reswinShowRejected','reswinShowWidth','reswinShowPoints','reswinPhysicsLabels']){
  assert(unit.includes("check(units,display,{id:'"+id+"',className:'respar-display-check',label:"),id+' must remain a native Check inside the display group.');
}
assert.equal((unit.match(/className:'respar-display-check'/g)||[]).length,4,'The scoping marker belongs only to the four paired display labels.');
assert(mobile.includes('#resonanceDedicatedPage [data-dkds-mobile-region="drawer"][data-dkds-mobile-active="true"].respar-left-panel .respar-display-check{display:inline-block;max-inline-size:100%}'),'An active mobile drawer may wrap a whole Check to the next row, but text from one control may not flow into the next.');
assert(!read('src/plugins/resonance-workbench/plugin.css').includes('respar-display-check'),'Desktop styles do not own this mobile drawer refinement.');

console.log('v3.71.110 Resonance parameter density contract PASS');
