'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),p=require('node:path');
process.env.NODE_PATH=[p.resolve(__dirname,'../src/core'),process.env.NODE_PATH].filter(Boolean).join(p.delimiter);
require('node:module').Module._initPaths();
global.window=global;global.DKDSStyleGate={};global.document={addEventListener(){}};global.addEventListener=()=>{};global.removeEventListener=()=>{};
const {setActionPresentation:action,setRowActionChrome:row,setPopoverChrome:popover,setPlotLegendChrome:legend,
 setFieldSelectFit:fit,setPanelFillColumn:column}=require('../src/core/ui/modules/composition/unit-control-chrome');
function spec(tagName,template,classes=[]){
 const attr=new Map([['data-dkds-unit-template',template]]);
 const n={tagName,nodeType:1,children:[],classList:{contains:k=>classes.includes(k)},
  getAttribute:key=>attr.get(key)??null,setAttribute:(key,v)=>attr.set(key,v),removeAttribute:k=>attr.delete(k),
  contains(node){return node===this||this.children.some(c=>c.contains(node));},
  append(child){this.children.push(child);child.parentElement=this;}};
 return n;
}
const btn=spec('BUTTON','action-v2'),wrap=spec('SPAN','action-v2'),a={element:btn},group={element:wrap};
btn.disabled=true;btn.tabIndex=-1;btn.setAttribute('aria-label','Existing command');
for(const n of ['choice-start','choice-center','stretch','shrink','center-text']){
 assert.equal(action(a,n),a);assert.equal(btn.getAttribute('data-dkds-action-presentation'),n);
}
assert.throws(()=>action(a,'compact-row'),/INVALID/);btn.setAttribute('data-dkds-row-button','remove');
action(a,'compact-row');action(a,null);assert.equal(btn.getAttribute('data-dkds-action-presentation'),null);
assert.deepEqual([btn.disabled,btn.tabIndex,btn.getAttribute('aria-label')],[true,-1,'Existing command']);
assert.throws(()=>action(group,'choice-start'),/INVALID/);action(group,'stretch');
const pair=spec('DIV','layout-v2');row(pair,'cluster');row(pair,'cell');row(pair,null);
assert.equal(pair.getAttribute('data-dkds-row-action-chrome'),null);assert.throws(()=>row(btn,'cluster'),/INVALID/);
const panel=spec('DIV','layout-v2');panel.setAttribute('data-dkds-unit-panel-body','true');
column(panel,true);assert.equal(panel.getAttribute('data-dkds-panel-fill-column'),'true');column(panel,null);
assert.equal(panel.getAttribute('data-dkds-panel-fill-column'),null);assert.throws(()=>column(btn,true),/INVALID/);
const select=spec('SELECT','field-v2',['dkds-field-control']),field={element:select,control:select};
select.value='Exact choice';select.disabled=true;
fit(field,'bounded');fit(field,'unbounded');fit(field,null);
assert.deepEqual([select.value,select.disabled,select.getAttribute('data-dkds-field-select-fit')],['Exact choice',true,null]);
assert.throws(()=>fit(field,'other'),/INVALID/);
const pop=spec('SECTION','popover-v2'),header=spec('HEADER','panel-header-v2',['dkds-fixed-popover-header']);
const handle={element:pop,header:{element:header}};pop.append(header);
assert.throws(()=>popover(handle,{stack:'foreground-picker'}),/INVALID/);
pop.setAttribute('data-dkds-unit-variant','picker');
popover(handle,{stack:'foreground-picker',fixedHeader:true});assert.equal(pop.getAttribute('data-dkds-popover-chrome'),'foreground-picker fixed-header');
popover(handle,{fixedHeader:true});assert.equal(pop.getAttribute('data-dkds-popover-chrome'),'fixed-header');
const body=spec('DIV','layout-v2');body.setAttribute('data-dkds-unit-popover-body','true');pop.append(body);handle.body=body;
popover(handle,{compactBody:true});assert.equal(pop.getAttribute('data-dkds-popover-chrome'),'compact-body');
popover(handle,null);assert.equal(pop.getAttribute('data-dkds-popover-chrome'),null);
const plot=()=>spec('DIV','layout-v2',['dkds-plot-view-content']),card=spec('SECTION','panel-v2');
const view={plot:plot(),card};const old=view.plot;card.append(old);
legend(view,'fixed-items');view.plot=plot();card.append(view.plot);legend(view,'fixed-items');
assert.equal(old.getAttribute('data-dkds-plot-legend-chrome'),null);legend(view,null);
assert.equal(view.plot.getAttribute('data-dkds-plot-legend-chrome'),null);
const css=['parts-base','parts-look'].map(name=>fs.readFileSync(p.join(__dirname,'../src/styles/unit',name+'.css'),'utf8')).join('\n');
assert.doesNotMatch(css,/row-action-chrome="cell"[^{}]+:has\(>button:disabled\)\{opacity:[^}]+\}/);
const paint=fs.readFileSync(p.join(__dirname,'../src/styles/theme/component-appearance.css'),'utf8');
assert.match(paint,/\[data-dkds-component-identity="toolbarAction"\]\[data-dkds-component-variant\]:is\(:disabled,[^{]+\{\s*background:var\(--dkui-disabled-surface\);color:var\(--dkui-disabled-text\);/);
assert.doesNotMatch(css,/dkts-|keithley|4200/);
console.log('Opt-in standard chrome validates anatomy, scopes/reset markers and leaves native state untouched.');
