'use strict';
const assert=require('node:assert/strict');
global.window={addEventListener(){},dispatchEvent(){}};
const {checked,navigationOf,installNavigation}=require('../src/core/ui/modules/host/interface-navigation');
const {checked:layout,preset}=require('../src/core/ui/modules/host/workspace-profiles');
const {decodeTableRows}=require('../src/core/ui/modules/host/table-rows');
for(const mode of ['default','compact','standard','spacious'])
  assert.deepEqual(decodeTableRows('\ufeff'+JSON.stringify({schema:1,mode})),{mode});
for(const value of [null,{},[],{schema:2,mode:'compact'},{schema:1,mode:'large'},
  {schema:1,mode:'spacious',extra:1},{schema:1,mode:2},{schema:1,mode:'__proto__'}])
  assert.throws(()=>decodeTableRows(JSON.stringify(value)),/表格行距配置/);

const primary={pluginId:'fixture.workbench',activityId:'inspect',order:10,label:'Inspect',isSuper:true,
  surfaces:[{surfaceId:'main',kind:'primary'},{surfaceId:'params',kind:'prime',role:'data-control'},
    {surfaceId:'chart',kind:'prime',priority:40,label:'Chart'},{surfaceId:'inline',embedded:true}],
  actions:[{id:'open',label:'Open'},{id:'danger',variant:'destructive'},{id:'list',menu:true}]};
const other={pluginId:'fixture.other',activityId:'inspect-2',order:30,label:'Inspect',icon:'②'};
const catalog=[primary,other,{...other,activityId:'private',navigation:'hidden'},{...other,activityId:'system',system:true}];
const tabs=navigationOf(catalog,'inspect',true,new Map());
assert.deepEqual([...tabs.keys()],['activity/fixture.workbench/inspect/','activity/fixture.other/inspect-2/',
  'surface/fixture.workbench/inspect/chart','action/fixture.workbench/inspect/open']);
assert.equal(tabs.get('activity/fixture.workbench/inspect/').allowMore,false);
assert.equal(tabs.get('activity/fixture.other/inspect-2/').allowMore,true);
const id='activity/fixture.other/inspect-2/',choice={mode:'pin',order:2,caption:'icon'};
const valid={schema:1,items:{[id]:choice}};
assert.equal(checked(valid),valid);
for(const invalid of [{...valid,schema:2},{...valid,project:{}},{...valid,items:[]},{...valid,items:{unknown:choice}}])
  assert.throws(()=>checked(invalid));
for(const patch of [{mode:'disabled'},{order:0},{order:1.2},{order:10000},{caption:'svg'},{raw:[]}])
  assert.throws(()=>checked({schema:1,items:{[id]:{...choice,...patch}}}));
global.localStorage={getItem:()=>JSON.stringify(valid)};
const nav=installNavigation();
assert.equal(nav.activity(other).order,2);
assert.equal(nav.activity(primary),primary);
assert.equal(nav.activity({...other,label:'Translated'}).interfaceCaption,'icon');
assert.equal(other.order,30);
assert.equal(nav.surface(primary,primary.surfaces[1]),primary.surfaces[1]);
const rows={fields:[{id:'size',type:'number',max:8192},{id:'fold',type:'boolean'},
  {id:'dock',type:'select',options:[{value:'right'},{value:'left'}]}],
  defaults:{size:0,fold:false,dock:'right'},values:{size:240,fold:false,dock:'left'},
  panels:[{fold:'fold'}],splits:[{s:{viewport:()=>({width:1200,height:700}),axis:'x',clampSize:n=>Math.max(200,n)},side:'left',id:'size'}]};
assert.equal(layout(rows.values,rows),rows.values);
for(const patch of [{size:-1},{size:9100},{size:80.5},{dock:'window'},{fold:'false'},{extra:'raw'}])
  assert.throws(()=>layout({...rows.values,...patch},rows));
assert.deepEqual(preset('focus',rows),{size:200,fold:true,dock:'right'});
assert.equal(preset('browse',rows).size,408);
assert.equal(preset('default',rows).size,0);
assert.equal(preset('current',rows).dock,'left');
assert.deepEqual(rows.values,{size:240,fold:false,dock:'left'});
console.log('Interface customization PASS: stable typed contributions, mandatory routes, strict layout schema, scoped presets.');

const {movedOrder}=require('../src/core/ui/modules/interaction/sortable');
const order=['a','b','c','d','e'];
assert.deepEqual(movedOrder(order,['d','b'],'e',true),['a','c','e','b','d']);
assert.strictEqual(movedOrder(order,['b','d'],'d',false),order);
assert.strictEqual(movedOrder(order,['b'],'a',true),order);
assert.strictEqual(movedOrder(order,['unmounted'],'a',true),order);
const {inspectPluginSource}=require('../sdk/source-contract');
const source='ctx.ui.interactions.sortable(root,spec)';
assert.equal(inspectPluginSource(source,{requiresCore:['ui.interaction']}).ok,false);
assert.equal(inspectPluginSource(source,{requiresCore:['ui.interaction','ui.sortable']}).ok,true);
const direct='ctx.ui.interactions.sortable(root,{ rowSurface: true, items, onMove })';
const original=['ui.interaction','ui.sortable'],requirements=[...original,'ui.sortable.row-surface'];
assert.equal(inspectPluginSource(direct,{requiresCore:original}).issues[0].requirement,requirements.at(-1));
assert.equal(inspectPluginSource(direct,{requiresCore:requirements}).ok,true);
