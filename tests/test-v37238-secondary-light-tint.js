'use strict';
// V3.72.38: secondary (green) commands look like the row + button in every Theme:
// one tone as label and edge over a thin tint of the same tone.
const fs=require('fs'),path=require('path'),assert=require('assert');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const css=read('src/styles/theme/component-appearance.css');
const parts=read('src/styles/unit/parts-state.css');
const aurora=read('src/plugins/aurora-pop-theme/plugin.js');

assert(css.includes(':root{--dkds-light-action-tone:rgb(15 159 154)}'),'One Core tone owns the light action look.');
assert(parts.includes('--dkds-row-add:var(--dkds-light-action-tone,'),'The row + button reads the same tone.');
const block=css.slice(css.indexOf('[data-dkds-component-variant="secondary"]{'));
const body=block.slice(0,block.indexOf('}'));
for(const token of [
  '--dkds-ca-action-surface:var(--dkui-component-toolbar-action-variant-secondary-surface,color-mix(in srgb,var(--dkds-light-action-tone) 10%,transparent))',
  '--dkds-ca-action-text:var(--dkui-component-toolbar-action-variant-secondary-text,var(--dkds-light-action-tone))',
  '--dkds-ca-action-border:var(--dkui-component-toolbar-action-variant-secondary-border,var(--dkds-light-action-tone))'
])assert(body.includes(token),`Secondary tint token missing: ${token}`);
assert(!body.includes('accent-alt-soft'),'Secondary no longer falls back to the theme soft fill.');
// Locate complete current contrast rules by selector and declaration boundary,
// not the obsolete hard-coded color declaration (now a derived Theme slot).
const dark=[...css.matchAll(/(?:^|\n)(body\.dkds-modern-ui \[data-dkds-component-identity="toolbarAction"\]\[data-dkds-component-appearance-mode="dark"\][^{\n]*)\{([^}]*)\}/g)];
const contrast=dark.filter(([,selector,declarations])=>declarations.includes('--dkds-ca-dark-contrast:'));
assert.strictEqual(contrast.length,4,'Idle, hover, active and selected dark toolbar contrast rules remain covered.');
for(const [index,state] of ['idle','hover','active','selected'].entries()){
  const [,selector,declarations]=contrast[index];
  assert(!selector.includes('variant="secondary"'),'Dark mode keeps the idle secondary tone instead of forcing contrast paint.');
  assert(declarations.includes('--dkds-ca-dark-contrast:var(--dkui-component-toolbar-action-contrast-'+state+',#fff)'),'Dark toolbar uses the derived '+state+' contrast slot with legacy fallback.');
}
assert(!dark.some(([,selector,declarations])=>selector.includes('variant="secondary"')&&(/color:\s*#fff\b|--dkds-ca-dark-contrast:|color:var\(--dkds-ca-dark-contrast\)/.test(declarations))),'No separate secondary rule may force dark contrast paint.');
assert(contrast[0][2].includes('color:var(--dkds-ca-dark-contrast);-webkit-text-fill-color:currentColor'),'Idle dark contrast paints text through its semantic slot.');
assert(!/secondary\s*:\s*\{/.test(aurora),'Aurora Pop declares no secondary paint of its own.');
assert(!/!important/.test(css),'No !important.');
console.log('V3.72.38 secondary light tint PASS');
