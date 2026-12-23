'use strict';
// A packaged plugin running in its own window must get the same page styles,
// popover anchors and dismissal as it gets inside the main window.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const runtime=read('src/plugin-window/runtime.js');
assert.ok(/loadInlineStyle\(externalPackageFile\(spec,file\),`\$\{spec\.pluginId\}\/\$\{file\}`,window\.DKDSLook\.layerOf\(file\)\)/.test(runtime),
 'packaged plugin styles load into the layer their file name selects (page CSS into dkds.plugin-page)');
const api=read('src/core/ui/modules/host/api.js');
assert.ok(/invoke\(activity,id,itemId='',origin=\{\}\)/.test(api)&&api.includes('invokeMobile?.(id,itemId,origin)'),
 'title-bar action invocation passes the clicked control on');
const actions=read('src/core/ui/modules/interaction/context-actions.js');
assert.ok(/invokeMobile\(actionId,itemId='',\{event=null,button=null\}=\{\}\)/.test(actions)&&/ctx=\{action,group:this,state:this\.state,event,button,mobile:true\}/.test(actions),
 'actions invoked from the title bar receive the button as their anchor');
const chrome=read('src/plugin-window/chrome.js');
assert.ok(chrome.includes("invoke?.(activityId,row.id,'',{event,button:event.currentTarget})"),'title-bar click hands over its button');
assert.ok(/if\(shown===pluginActionsShown&&zone\.childElementCount===rows\.length\)return rows;/.test(chrome),
 'unchanged title-bar actions keep their buttons so popovers stay anchored');
const units=read('src/core/ui/modules/composition/unit-template-foundation.js');
const popover=/createPopover\(host,spec=\{\}\)\{[\s\S]*?\n/.exec(units)?.[0]||'';
assert.ok(/const onEscape=event=>\{if\(event\.key!=='Escape'\|\|spec\.dismissOnOutside===false\)return;/.test(popover),'Escape closes a dismissible popover');
assert.equal((popover.match(/removeEventListener\('keydown',onEscape,true\)/g)||[]).length,2,'the Escape listener is removed on close and on scope dispose');
console.log('DKDS plugin window styles, popover anchors and dismissal PASS');
