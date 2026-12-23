'use strict';
// Anchored popovers are above the window chrome, and the Data Center header shows no internal IDs.
const assert=require('assert');
const fs=require('fs');
const path=require('path');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const z=(css,selector)=>Number((new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\{[^}]*?z-index:(\\d+)').exec(css)||[])[1]);
const surfaces=read('src/styles/structure/sdk-semantic-surfaces.css');
const popover=z(surfaces,'.dkds-fixed-popover');
const tabs=Number(/\.project-tabs-bar\{[^}]*?z-index:(\d+)/.exec(read('src/styles/structure/schema-and-plugin-ui.css'))[1]);
const topbar=Number(/body\.dkds-modern-ui \.topbar\{[^}]*?z-index:(\d+)/.exec(read('src/styles/structure/shell-navigation.css'))[1]);
assert(popover>tabs&&popover>topbar,'a popover header must not be covered by the project tabs or the topbar');
assert(popover<z(surfaces,'.dkds-overlay[data-dkds-overlay-stack="foreground"]'),'foreground overlays stay above popovers');
const dc=read('src/plugins/data-center/feature-runtime.js');
assert(!dc.includes("textContent=meta?`${meta.kind} · ${meta.id}`"),'the Data Center header does not print the artifact kind and ID');
assert(dc.includes("line.title=meta?`${meta.kind} · ${meta.id}`:''"),'the internal identity stays available on hover');
console.log('ok popover above chrome; Data Center header readable');
