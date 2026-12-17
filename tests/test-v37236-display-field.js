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
assert.match(read('src/styles/theme/component-appearance.css'),/border-radius:var\(--dkui-component-field-radius,7px\);box-shadow:none\}/,'fields and radius-field share one radius');
console.log('display field: ok');
