'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {inspectMountedUnitStyles,inspectPluginCss,unitOwnershipContract}=require('../sdk/visual-contract');
const catalog=require('../sdk/unit-template-catalog.json');
const policy=unitOwnershipContract();
assert.deepEqual(policy.MUST,catalog.geometryOwnershipPolicy.immutable);
assert.deepEqual(policy.MAY,catalog.geometryOwnershipPolicy.boundedTunables);
assert.ok(policy.SHOULD.length);
policy.MAY.length=0;
assert.ok(unitOwnershipContract().MAY.length,'No shared mutations');
assert.equal(inspectPluginCss('button {height:1px}').ok,false,'Static restrictions still apply');
assert.equal(inspectPluginCss('.local {row-gap:4px}').ok,true,'Class alone cannot identify a runtime geometry writer');

// CSSOM supplies longhands. Exercise lifecycle and diagnostics without adding
// browser dependencies to CI; the same API runs in a mounted Chromium harness.
class Style {
  constructor(props={}){this.values=new Map(Object.entries(props));}
  get length(){return this.values.size;}
  item(i){return [...this.values.keys()][i];}
  getPropertyValue(slot){return this.values.get(slot)||'';}
  getPropertyPriority(){return '';}
  setProperty(slot,value){this.values.set(slot,value);}
  removeProperty(slot){this.values.delete(slot);}
}
class CSSStyleRule {
  constructor(selectorText,props){this.selectorText=selectorText;this.style=new Style(props);}
}
class CSSMediaRule {
  constructor(mediaText,...cssRules){this.media={mediaText};this.cssRules=cssRules;}
}
class CSSContainerRule {
  constructor(...cssRules){this.cssRules=cssRules;}
}
const view={
  matchMedia:query=>({matches:query==='screen'}),
  getComputedStyle:el=>({direction:'ltr',writingMode:'horizontal-tb',getPropertyValue:key=>el.style.getPropertyValue(key)})
};
const document={defaultView:view,styleSheets:[],documentElement:{dataset:{}}};
const root={
  id:'fixture',isConnected:true,dataset:{dkdsUnitTemplate:'layout-v2'},nodeType:1,tagName:'DIV',
  style:new Style(),ownerDocument:document,getRootNode:()=>document,
  querySelectorAll:()=>[],matches:s=>s==='.local'
};
const env={document,console};
vm.runInNewContext(fs.readFileSync(require.resolve('../src/core/theme/style-ownership-gate-runtime'),'utf8'),env);
env.module={exports:{}};
vm.runInNewContext(fs.readFileSync(require.resolve('../src/core/ui/style-ownership-gate'),'utf8'),env);
const gate=env.module.exports;
const unit={owner:'core.unit-template.layout',source:'layout.js'};
gate.set(root,'row-gap','4px',unit);
const trace=gate.beginInlineTrace();
function run(...rules){
  document.styleSheets=[{cssRules:rules}];
  return inspectMountedUnitStyles({root,sheets:document.styleSheets,trace});
}
const local=new CSSStyleRule('.local',{'row-gap':'6px'}),other=new CSSStyleRule('.other',{'row-gap':'6px'});
assert.equal(run(local).complete,false,'No retroactive writer claims');
gate.set(root,'row-gap','4px',unit);
assert.equal(run(local).complete,false,'Unchanged writes are not evidence');
const concurrent=gate.beginInlineTrace();
gate.set(root,'row-gap','5px',unit);
gate.set(root,'width','24px',unit);
assert.equal(concurrent.rowsForElement(root).length,2);
assert.equal(concurrent.release(),true);
assert.equal(concurrent.release(),false);
assert.equal(concurrent.rowsForElement(root).length,0);
assert.equal(gate.snapshot().runtimeAuditEnabled,false,'An inline trace must not start the document observer');
assert.equal(gate.snapshot().claims,0,'An inline trace must not register global claims');
assert.equal(run(other,new CSSStyleRule('.local',{'column-gap':'2px'}),new CSSMediaRule('print',local)).ok,true);
assert.equal(run(new CSSContainerRule(other)).ok,true);
assert.equal(run(new CSSContainerRule(local)).complete,false);
const result=run(new CSSMediaRule('screen',local));
assert.equal(result.complete,true);
assert.equal(result.ok,false);
assert.equal(result.findings[0].code,'UNIT_CSS_DUAL_WRITER');
assert.equal(result.findings[0].writer.value,'5px');
assert.equal(result.findings[0].computed,'5px','A declaration conflict is not proof it won');
assert.equal(run(new CSSStyleRule('.local',{'inline-size':'6px'})).ok,false,'Logical/physical collision');
root.dataset.dkdsUnitLayoutGeometry='accepted';
const redundant=run(new CSSStyleRule('.local',{'row-gap':'5px'}));
assert.equal(redundant.ok,true);
assert.deepEqual(redundant.findings.map(f=>f.severity),['WARNING','WARNING','INFO']);
gate.remove(root,'row-gap',unit);
assert.equal(run(local).ok,true,'A released slot is not a writer');
gate.set(root,'row-gap','3px',{owner:'other.domain'});
assert.equal(run(local).ok,true,'Domain-owned style is not a Unit');
assert.equal(inspectMountedUnitStyles({root,trace,sheets:[{}]}).complete,false,'Unattached sheets are not evidence');
assert.equal(inspectMountedUnitStyles({root,trace,sheets:[]}).complete,false);
root.style.setProperty('width','25px');
assert.equal(run(local).complete,false,'Stale inline claim after an out-of-band rewrite');
assert.equal(trace.release(),true);
assert.equal(run(local).complete,false);
assert.equal(root.style.getPropertyValue('width'),'25px','Read-only inspection');
console.log('Mounted Unit visual ownership, trace isolation and severity policy PASS');
