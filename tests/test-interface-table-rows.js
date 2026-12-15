'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
global.window={addEventListener(){}};
const {SettingsSurface}=require('../src/core/ui/modules/dialog/settings');
const {installTableRows}=require('../src/core/ui/modules/host/table-rows');
const key='dkds.ui.layout.v6.settings.v1.@core/interface.tableRows';
const statusKey='dkds.ui.layout.v6.settings.v1.@core/interface.statusBar';
const profile=mode=>JSON.stringify({schema:1,mode});
const saved=new Map([[statusKey,'other'],['project.data','unchanged']]);
let blocked=false,reads=0,writes=0;
window.localStorage=global.localStorage={
  getItem(k){reads++;assert.equal(k,key);return saved.get(k)??null;},
  setItem(k,s){assert.equal(k,key);if(blocked)throw Error('quota');writes++;saved.set(k,s);},
  removeItem(k){assert.equal(k,key);if(blocked)throw Error('quota');writes++;saved.delete(k);}
};
const storageEvents=[];
window.addEventListener=(name,fn)=>{assert.equal(name,'storage');storageEvents.push(fn);};
const start=host=>{
  global.__DKDS_HOST_KIND__=host;
  const dataset={};global.document={documentElement:{dataset}};
  const editor=installTableRows();
  return {dataset,editor};
};
// No desktop controls or even a storage read for an Android or unknown host.
for(const host of ['mobile','future',undefined]){
  const {editor,dataset}=start(host);
  assert.equal(editor,null);assert.deepEqual(dataset,{});
}
assert.equal(reads,0);assert.equal(storageEvents.length,0);
const original=SettingsSurface.prototype.open;
SettingsSurface.prototype.open=function({form}){assert.equal(this.storageKey(),key);return form;};
try{
  const main=start('desktop'),aux=start('desktop');
  const broadcast=(k=key,storageArea=localStorage)=>storageEvents[1]({key:k,storageArea,newValue:profile('spacious')});
  assert.equal(storageEvents.length,2);assert.equal(writes,0);
  for(const raw of ['bad','null','[]','{}','{"mode":"compact"}','{"schema":2,"mode":"compact"}',
    '{"schema":1,"mode":"standard","data":1}',profile('constructor'),profile('__proto__'),profile(['compact'])]){
    saved.set(key,raw);broadcast();
    assert.deepEqual(aux.dataset,{});
    assert.equal(main.editor.open().values.mode,'default');
    assert.equal(saved.get(key),raw);
  }
  saved.delete(key);assert.equal(writes,0);
  const draft=main.editor.open();
  assert.equal(draft.profile,true);assert.deepEqual(draft.defaults,{mode:'default'});
  assert.deepEqual(draft.fields[0].options.map(v=>v.value),['default','compact','standard','spacious']);
  assert.throws(()=>draft.submit({mode:'bad'}),/表格行距/);
  assert.throws(()=>draft.submit({mode:'__proto__'}),/表格行距/);
  blocked=true;assert.throws(()=>draft.submit({mode:'compact'}),/无法保存/);
  assert.deepEqual(main.dataset,{});assert.equal(writes,0);blocked=false;
  const css=fs.readFileSync('src/styles/structure/workbench-components.css','utf8');
  // Updating only the generic token leaves semantic analysis tables at 7px.
  // Keep one semantic owner, the original fallback and nested boundaries.
  const semantic=fs.readFileSync('src/styles/structure/sdk-semantic-surfaces.css','utf8');
  const workbench=fs.readFileSync('src/styles/structure/analysis-workbench.css','utf8');
  assert(!workbench.includes('.dkds-analysis-workbench .dkds-table td'));
  assert(semantic.includes('padding:var(--dkds-semantic-row-pad,7px) 8px'));
  assert(semantic.includes('>tbody{--dkds-semantic-row-pad:var(--dkds-table-cell-padding-block)}'));
  assert(semantic.includes('table{--dkds-semantic-row-pad:initial}'));
  assert(css.includes('table:not(.dkds-managed-table){--dkds-table-cell-padding-block:var(--dkds-table-original-block);'));
  for(const [mode,pad] of [['compact',4],['standard',6],['spacious',8]]){
    const form=main.editor.open(),before=writes;
    assert(form.preview({mode}).includes(String(pad)));
    assert(css.includes('[data-dkds-table-rows="'+mode+'"] .dkds-managed-table>tbody{--dkds-table-cell-padding-block:'+pad+'px;'));
    assert.equal(writes,before);
    const stale=aux.editor.open(),last=aux.dataset.dkdsTableRows;
    form.submit({mode});assert.equal(main.dataset.dkdsTableRows,mode);
    assert.equal(saved.get(key),profile(mode));assert.equal(writes,before+1);
    broadcast(statusKey);broadcast(key,{});assert.equal(aux.dataset.dkdsTableRows,last);
    broadcast();assert.equal(aux.dataset.dkdsTableRows,mode);
    assert.equal(aux.editor.open().values.mode,mode);
    assert.throws(()=>stale.submit({mode:'default'}),/其他窗口/);
    assert.equal(writes,before+1);
  }
  const reopened=start('web');assert.equal(reopened.dataset.dkdsTableRows,'spacious');
  const reset=main.editor.open();blocked=true;
  assert.throws(()=>reset.submit(reset.defaults,true),/无法保存/);
  assert.equal(main.dataset.dkdsTableRows,'spacious');assert.equal(saved.get(key),profile('spacious'));
  blocked=false;reset.submit(reset.defaults,true);assert.deepEqual(main.dataset,{});
  assert.equal(saved.has(key),false);broadcast(null);assert.deepEqual(aux.dataset,{});
  assert.equal(writes,4);assert.equal(saved.get(statusKey),'other');
  assert.equal(saved.get('project.data'),'unchanged');
  assert.deepEqual(start('desktop').dataset,{});
}finally{SettingsSurface.prototype.open=original;}
console.log('Interface table rows PASS: desktop/web, preview, strict writes, reset, stale editor, independent windows, host isolation.');
