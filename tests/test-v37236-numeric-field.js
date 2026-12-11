'use strict';
// A numeric field takes only number characters and, on touch screens, opens the Core number pad instead of the
// system keyboard. A read-only field does not take focus from a tap. A row button in a title bar has a thin tint.
const assert=require('assert'),fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const parts=read('src/core/ui/parts-runtime.js');
assert.match(parts,/function createNumericField\(units,host,spec=\{\}\)\{/);
assert.match(parts,/inputMode:touch\?'none':\(rest\.inputMode\|\|'decimal'\)/,'touch screens never call up the system keyboard');
assert.match(parts,/input\.setAttribute\?\.\('data-dkds-numeric','true'\);/);
assert.match(parts,/clean=raw\.replace\(\/\[\^0-9eE\.\+\\-\]\/g,''\)/,'only number characters are kept');
assert.match(parts,/\},\{capture:true\}\);/,'the filter runs before the plugin input handler');
assert.match(parts,/numbersOnly=true,\.\.\.rest\}=spec;[\s\S]*if\(numbersOnly\)input\.addEventListener\?\.\('input'/,'boxes that take expressions can opt out');
assert.match(parts,/numericPad\.open\(input,title,next=>\{\s*input\.value=next;\s*for\(const type of \['input','change'\]\)input\.dispatchEvent/);
assert.match(parts,/createDisplayField,createNumericField,/);
assert.match(read('src/core/ui/modules/composition/unit-template-foundation.js'),
 /if\(tag!=='select'&&!display\)control\.addEventListener\('pointerdown',event=>\{if\(control\.readOnly\)event\.preventDefault\(\);\}\);/,
 'a read-only box is not focused by a tap, so it does not look editable');
assert.match(read('src/styles/unit/parts-state.css'),/:where\(\.dkds-surface-header\) button:where\(:not\(\.dkds-field-control\)\)\[data-dkds-row-button\]\{--dkds-row-base:transparent\}/);
assert.match(read('src/styles/structure/sdk-semantic-surfaces.css'),/:is\(\.dkds-surface-header,\.dkds-content-header\) \[data-dkds-unit-template="action-v2"\]\[data-dkds-row-button\]\{align-self:center\}/,'a row button in a title bar is centred');
assert.match(read('src/styles/structure/sdk-semantic-surfaces.css'),/--dkds-row-button-size:var\(--dkds-header-row-button-size,20px\);--dkds-row-glyph:8px;/,'title-bar row buttons are smaller');
assert.match(read('src/styles/unit/parts-state.css'),/inline-size:var\(--dkds-row-glyph,10px\);block-size:1px/);
console.log('numeric field: ok');
