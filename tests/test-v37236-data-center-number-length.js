'use strict';
// Data Center preview: every number of a column has the same length (C "%#.7g"); whole-number columns stay integers.
const assert=require('assert');
const fs=require('fs');
const path=require('path');
const dc=fs.readFileSync(path.join(__dirname,'..','src/plugins/data-center/feature-runtime.js'),'utf8');
const source=/const significant=(v=>\{.*?\});\n/.exec(dc);
assert(source,'the preview formats numbers with one helper');
const significant=eval('('+source[1]+')');
assert.deepStrictEqual([-3,-0.95,0.05,0,1.923858e-13,3.368367e-07,12345678].map(significant),
 ['-3.000000','-0.9500000','0.05000000','0.000000','1.923858e-13','3.368367e-07','1.234568e+07']);
assert(!dc.includes('Number(value).toPrecision(7)'),'no variable-length toPrecision cells');
assert(dc.includes('whole[index]?String(Number(value))'),'whole-number columns stay integers');
console.log('ok Data Center preview numbers share one length');
