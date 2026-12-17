'use strict';
// Opt-in popover bodyGeometry (spec §3.4): Core lays out its own popover body through the identity Layout
// variant before the first position pass. Leaving the keys out changes nothing.
const assert=require('assert'),fs=require('fs'),path=require('path');
const Module=require('module');const root=path.resolve(__dirname,'..');process.env.NODE_PATH=[path.join(root,'src/core'),process.env.NODE_PATH||''].filter(Boolean).join(path.delimiter);Module._initPaths();const read=file=>fs.readFileSync(path.join(root,file),'utf8');
function fakeElement(tagName){const children=[];const node={tagName:String(tagName).toUpperCase(),nodeType:1,dataset:{},className:'',children,attributes:{},parentNode:null,
 classList:{add(...names){for(const n of names)if(n&&!node.className.split(/\s+/).includes(n))node.className=(node.className+' '+n).trim();}},
 setAttribute(k,v){node.attributes[k]=String(v);},getAttribute(k){return node.attributes[k];},
 appendChild(child){child.parentNode=node;children.push(child);return child;},append(...rows){for(const row of rows)node.appendChild(row);},
 get parentElement(){return node.parentNode;},querySelector(){return null;},addEventListener(){},remove(){},contains(){return false;},offsetWidth:0,offsetHeight:0};return node;}
global.document={createElement:fakeElement,body:fakeElement('body'),addEventListener(){},removeEventListener(){},createTextNode:text=>({nodeType:3,text})};
globalThis.DKDSStyleGate={KINDS:{RUNTIME_INLINE:'runtime',CONFIG_TOKEN:'token'},set(){},remove(){},setToken(){},snapshot(){return{};}};global.window=global;global.addEventListener=()=>{};global.removeEventListener=()=>{};global.queueMicrotask=global.queueMicrotask||(fn=>Promise.resolve().then(fn));
const {FoundationUnitRuntime}=require(path.join(root,'src/core/ui/modules/composition/unit-template-foundation.js'));
function runtime(){const calls=[];const r=Object.create(FoundationUnitRuntime.prototype);r.scope={track(){}};r.createHeader=(host)=>{const h=fakeElement('header');host.appendChild(h);return {element:h};};r.applyLayout=(node,spec)=>{calls.push({node,spec});node.dataset.dkdsUnitLayoutDecorator='true';return node;};return {r,calls};}

{const {r,calls}=runtime();const pop=r.createPopover(null,{variant:'picker',title:'T'});
 assert.strictEqual(calls.length,0,'no bodyGeometry, no Layout call');
 assert.strictEqual(pop.body.dataset.dkdsUnitPopoverBodyGeometry,undefined,'no marker by default');}
{const {r,calls}=runtime();const geometry={display:'grid',gap:'8px',padding:'10px'};
 const pop=r.createPopover(null,{variant:'picker',title:'T',bodyGeometry:geometry,bodyResponsiveGeometry:[{maxWidth:460,geometry:{gap:'4px'}}]});
 assert.strictEqual(calls.length,1);assert.strictEqual(calls[0].node,pop.body,'geometry goes on the body, not the popover root');
 assert.strictEqual(calls[0].spec.variant,'identity');assert.deepStrictEqual(calls[0].spec.geometry,geometry);
 assert.deepStrictEqual(calls[0].spec.responsiveGeometry,[{maxWidth:460,geometry:{gap:'4px'}}]);
 assert.strictEqual(pop.body.dataset.dkdsUnitPopoverBodyGeometry,'core');
 assert.strictEqual(pop.body.parentNode,pop.element,'body is inside the popover when its geometry is applied');}
{const {r}=runtime();assert.throws(()=>r.createPopover(null,{header:false,bodyGeometry:{display:'grid'}}),/UNIT_POPOVER_BODY_GEOMETRY_REQUIRES_HEADER/);}
{const {r}=runtime();delete r.applyLayout;r.applyLayout=undefined;assert.throws(()=>r.createPopover(null,{title:'T',bodyGeometry:{display:'grid'}}),/UNIT_POPOVER_BODY_GEOMETRY_RUNTIME_UNAVAILABLE/);}
// The geometry is applied before the node is attached and positioned, so the first reposition measures the final size.
const foundation=read('src/core/ui/modules/composition/unit-template-foundation.js');
const at=foundation.indexOf("body.dataset.dkdsUnitPopoverBodyGeometry='core'"),attach=foundation.indexOf('parent.appendChild(node);let disposed=false');
assert(at>0&&attach>at,'bodyGeometry is applied before the popover is attached and positioned');
// The real Layout runtime keeps the accepted vocabulary for this path too.
const {LayoutUnitRuntime}=require(path.join(root,'src/core/ui/modules/composition/unit-template-layout.js'));
assert.strictEqual(typeof LayoutUnitRuntime.prototype.applyLayout,'function');
assert.match(read('sdk/plugin-api.d.ts'),/bodyGeometry\?:DKDSUnitLayoutGeometry;bodyResponsiveGeometry\?:readonly DKDSUnitLayoutResponsiveGeometry\[\]/);
assert.match(read('sdk/UNIT_TEMPLATES.md'),/bodyGeometry, bodyResponsiveGeometry/);
console.log('ok popover bodyGeometry opt-in');
