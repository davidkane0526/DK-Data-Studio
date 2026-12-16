'use strict';
// The desktop brand block has a fixed width, so the first command group starts at the
// same x whatever the product name and version text are (DKDS and DKTS share one shell).
const assert=require('assert');const fs=require('fs');const path=require('path');
const css=fs.readFileSync(path.resolve(__dirname,'../src/styles/structure/schema-and-plugin-ui.css'),'utf8');
const at=css.indexOf('Spacious plugin-native desktop shell');
assert(at>0,'spacious desktop shell section must exist');
const rule=css.slice(at).match(/\.topbar-primary \.brand\{([^}]*)\}/);
assert(rule,'spacious .topbar-primary .brand rule must exist');
const body=rule[1];
assert(/--dkds-shell-brand-content:203.6px;/.test(body),'brand content slot stays 203.6px (DKTS V0.3.102 brand width on Windows)');
assert(/width:calc\(var\(--dkds-shell-brand-content\) \+ var\(--dkds-shell-brand-padding-end\) \+ 1px\);/.test(body),'brand width is the fixed slot plus trailing padding and divider');
assert(/flex:0 0 auto;/.test(body),'brand keeps flex-basis auto so compact layouts can set width');
assert(/padding-right:var\(--dkds-shell-brand-padding-end\);/.test(body),'trailing padding comes from the token');
assert(/@media\(max-width:1450px\)\{\s*\.topbar-primary \.brand\{min-width:126px;--dkds-shell-brand-padding-end:10px\}/.test(css),'narrow desktop shrinks the trailing padding through the token');
assert(/@media\(max-width:1160px\)\{[^}]*\}\s*\.topbar-primary \.brand\{[^}]*width:auto\}/.test(css),'icon-only brand returns to its natural width');
console.log('DKDS brand slot PASS: command groups start at a fixed x for every product name.');
