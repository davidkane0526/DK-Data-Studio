'use strict';
// A verified hot UI bundle must land in the same cascade layer as the file it replaces.
// Injected unlayered, theme component appearance outranks unit-look, plugin-page and
// unit-state rules (pill tabs, unpainted remove buttons in plugin pages).
const assert=require('assert');const fs=require('fs');const path=require('path');const vm=require('vm');const crypto=require('crypto');
const root=path.resolve(__dirname,'..');
const {valid,FILES}=require('../desktop/ui-hot-update');
const style={id:'',textContent:''};
const window={};
const document={getElementById:()=>null,createElement:()=>style,head:{appendChild:()=>{}}};
vm.runInNewContext(fs.readFileSync(path.join(root,'src/core/host/ui-hot-runtime.js'),'utf8'),{window,document});
const importLayers={};
for(const sheet of ['src/core.css','src/mobile.css']){
  for(const m of fs.readFileSync(path.join(root,sheet),'utf8').matchAll(/@import url\("\.\/(styles\/[^"]+)"\) layer\(([^)]+)\)/g))importLayers['src/'+m[1]]=m[2];
}
const files={};
for(const name of FILES){const bytes=fs.readFileSync(path.join(root,name));files[name]={base64:bytes.toString('base64'),bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};}
const desktopCss=valid({schema:'dkds-ui-v2',repository:'davidkane0526/DK-Data-Studio',appVersion:'3.72.0',buildId:'a1234',files},'3.72.0');
const androidCss=FILES.map(name=>'/* verified UI resource: '+name+' */\n'+fs.readFileSync(path.join(root,name),'utf8')+'\n').join('');
for(const [label,css] of [['desktop',desktopCss],['android',androidCss]]){
  assert.strictEqual(window.DKDSUIHot.apply(css),true);
  const out=style.textContent;
  for(const name of FILES){
    assert(importLayers[name],`${name} must be imported into a named layer by core.css or mobile.css`);
    const at=out.indexOf('/* DKDS hot UI: '+name+' */\n@layer '+importLayers[name]+'{\n');
    assert(at>=0,`${label}: ${name} must be wrapped in @layer ${importLayers[name]}`);
  }
  // Nothing may stay outside a layer block: strip each wrapped section and expect only whitespace.
  let rest=out;for(const name of FILES){const head='/* DKDS hot UI: '+name+' */\n@layer '+importLayers[name]+'{\n';const i=rest.indexOf(head);const body=fs.readFileSync(path.join(root,name),'utf8');const j=rest.indexOf(body,i);assert(j>i,`${label}: ${name} body must be copied unchanged`);rest=rest.slice(0,i)+rest.slice(j+body.length).replace(/^\s*\n\}\n/,'');}
  assert.strictEqual(rest.trim(),'',`${label}: hot CSS must not leave unlayered text`);
}
assert.match(window.DKDSUIHot.layered('.x{color:red}'),/^@layer dkds\.theme\{/,'unmarked CSS still goes into a layer');
// A product's plugin sheet (DKTS ships src/plugins/<folder>/ui-shell.css) gets what the plugin
// loader gives the installed copy: Look expansion and the plugin layer.
const lookPath=path.join(root,'src/core/ui/look.js');
const lookWindow={};vm.runInNewContext(fs.readFileSync(lookPath,'utf8'),{window:lookWindow,globalThis:lookWindow});
window.DKDSLook=lookWindow.DKDSLook;
assert(window.DKDSLook?.expand,'DKDSLook must be available to expand plugin sheets');
const hotRuntime=fs.readFileSync(path.join(root,'src/core/host/ui-hot-runtime.js'),'utf8');
const pluginWindow={DKDSLook:lookWindow.DKDSLook};const pluginStyle={id:'',textContent:''};
vm.runInNewContext(hotRuntime,{window:pluginWindow,globalThis:pluginWindow,document:{getElementById:()=>null,createElement:()=>pluginStyle,head:{appendChild:()=>{}}}});
const partSelector=lookWindow.DKDSLook.part('tree-view');
const shell='.dkts-x :dkds(tree-view){color:red}';
for(const marker of ['DKDS hot UI','verified UI resource']){
  const css='/* '+marker+': src/styles/theme/component-appearance.css */\n.a{color:blue}\n'+
    '/* '+marker+': src/plugins/dkts-4200a/ui-shell.css */\n'+shell+'\n'+
    '/* '+marker+': src/plugins/dkts-4200a/ui-page.css */\n.p{color:green}\n';
  const out=pluginWindow.DKDSUIHot.layered(css);
  assert(out.includes('/* DKDS hot UI: src/styles/theme/component-appearance.css */\n@layer dkds.theme{\n.a{color:blue}'),marker+': core sheet stays in its layer');
  const shellAt=out.indexOf('/* DKDS hot UI: src/plugins/dkts-4200a/ui-shell.css */\n@layer dkds.plugin{\n');
  assert(shellAt>0,marker+': plugin sheet goes into dkds.plugin, not into the previous file\'s layer');
  assert(!out.slice(0,shellAt).includes('dkts-x'),marker+': plugin rules are not merged into the theme sheet');
  assert(out.includes('.dkts-x '+partSelector+'{color:red}'),marker+': plugin sheet is Look-expanded like the installed copy');
  assert(out.includes('/* DKDS hot UI: src/plugins/dkts-4200a/ui-page.css */\n@layer dkds.plugin-page{\n.p{color:green}'),marker+': *-page.css goes into dkds.plugin-page');
}
console.log('ui hot layering ok');
