'use strict';
// A display field shows content without taking input and lines up with the fields beside it: it is a
// .dkds-field-control with the same label row, one control tall. size:'content' sizes a field by its content.
const assert=require('assert'),fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const foundation=read('src/core/ui/modules/composition/unit-template-foundation.js');
assert.match(foundation,/display=spec\.kind==='display',tag=display\?'div'/);
assert.match(foundation,/control\.dataset\.dkdsFieldDisplay='true'/);
assert.match(foundation,/if\(spec\.size==='content'\|\|spec\.widthPolicy\)wrap\.dataset\.dkdsFieldSize='content'/);
assert.match(foundation,/control\.className='dkds-field-control'/,'a display field is a field control, painted like one');
assert.match(read('src/core/ui/modules/composition/unit-template-spec.js'),/'textarea','display'/);
const css=read('src/styles/structure/sdk-semantic-surfaces.css');
assert.match(css,/\.dkds-field-control\[data-dkds-field-display\]\{[^}]*--dkds-field-control-padding-block:0px;/);
assert.match(css,/data-dkds-field-display\]\{[^}]*max-height:var\(--dkds-field-control-min-height/,'never taller than the selects beside it');
assert.match(css,/\.dkds-field\[data-dkds-field-size="content"\]>\.dkds-field-control\{field-sizing:content/);
const parts=read('src/core/ui/parts-runtime.js');
assert.match(parts,/function createDisplayField\(units,host,spec\)\{\s*return createCompactField\(units,host,\{\.\.\.spec,kind:'display',variant:'display'\}\);/);
assert.match(parts,/createCompactField,createDisplayField,/);
const text=read('src/core/ui/look.js');
assert.match(text,/'radius-field':'border-radius:var\(--dkui-component-field-radius,7px\)'/);
assert.match(read('src/styles/theme/component-appearance.css'),/border-radius:var\(--dkui-component-field-radius,7px\);box-shadow:var\(--dkui-component-field-shadow,none\)\}/,'fields and radius-field share one radius');
// Theme Contract 3.10 declares depth on all fields. The Core consumer must
// distinguish the color-valued indicator from the literal shadow layer(s).
const fieldCss=read('src/styles/theme/component-appearance.css');
const base='body.dkds-modern-ui [data-dkds-component-identity="field"]';
const fieldBlock=suffix=>{const start=fieldCss.indexOf(base+suffix+'{');assert(start>=0,suffix);return fieldCss.slice(start,fieldCss.indexOf('}',start)+1);};
const slot='var(--dkui-component-field-shadow,none)';
assert(fieldBlock('').includes('box-shadow:'+slot));
assert(fieldBlock(':hover:not(:disabled)').includes('box-shadow:var(--dkui-component-field-shadow-hover,'+slot+')'));
assert(fieldBlock(':is(.active,[aria-pressed="true"],[data-state="active"],[data-selected="true"]):not(:disabled)').includes('box-shadow:var(--dkui-component-field-shadow-active,'+slot+')'));
assert(fieldBlock(':is(.selected,[aria-selected="true"],[aria-checked="true"]):not(:disabled)').includes('box-shadow:var(--dkui-component-field-shadow-selected,'+slot+')'));
const focused=fieldBlock(':focus-visible');
assert(focused.includes('outline:2px solid var(--dkui-component-field-indicator,var(--dkui-accent))'));
assert(focused.includes('box-shadow:var(--dkui-component-field-shadow-active,'+slot+')'));
assert(!focused.includes('box-shadow:var(--dkui-component-field-indicator'));
const integrated='[data-dkds-field-layout="integrated"]';
assert(fieldBlock(integrated).includes('border-radius:0;box-shadow:none'));
assert(fieldBlock(integrated+':focus-visible').includes('box-shadow:none;outline-offset:-2px'));
const owner=require('../src/core/contracts/style-ownership-semantics');
for(const state of ['hover','pressed','selected','focus-visible']){
 assert(owner.EXPECTATIONS.some(row=>row.identity==='field'&&row.state===state&&row.slot==='box-shadow'&&row.owner==='src/styles/theme/component-appearance.css'),state+' field depth owner');
}
console.log('display field: ok');
