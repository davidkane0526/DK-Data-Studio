'use strict';
const assert=require('node:assert/strict');
const host=require('./helpers/project-memory-host.cjs');
(async()=>{
  const f=host(undefined,[{key:'x',dtype:'float64',values:[-0,Math.PI,NaN,1+2**-48]},{key:'y',dtype:'float64',values:[8,9,10,11]}]);
  const {tab,tabs,state,api,id,projects}=f,history=tab.history;
  const value=(key,index)=>api.columnBuffer(id,key).values[index];
  const edit=(key,mutate,opts)=>api.transactColumn(api.columnBuffer(id,key),mutate,opts);
  const dirty=async()=>{await tabs.refreshProjectDirty(tab);return tab.dirty;};
  const original=tab.savedProject;
  try{
    edit('x',v=>{v[0]=+0;v[3]=1+2**-47;});assert(await dirty());assert.equal(history.snapshot().past.length,1);
    assert(await history.undo());assert(Object.is(value('x',0),-0));assert(Number.isNaN(value('x',2)));assert.equal(value('x',3),1+2**-48);assert(!await dirty());
    assert(await history.redo());assert(Object.is(value('x',0),+0));assert(await dirty());
    edit('y',v=>v[1]=90,{history:false});assert(await history.undo());assert.equal(value('y',1),90);assert(await dirty(),'untracked edit of another column survives undo');
    edit('y',v=>v[1]=9,{history:false});assert(!await dirty());
    // A true no-op must not record, a conflicting unrecorded edit must not be overwritten.
    edit('x',v=>v[1]=Math.PI);assert.equal(history.snapshot().past.length,0);
    edit('x',v=>v[1]=12);edit('x',v=>v[1]=13,{history:false});assert(!await history.undo());assert.equal(value('x',1),13);
    assert.equal(history.snapshot().past.length,1);edit('x',v=>v[1]=12,{history:false});assert(await history.undo());assert(!await dirty());
    // Checkpoint is not just a history revision; same-revision replacement stores must compare content.
    const replaced=f.D.restoreStore({schema:2,artifacts:[api.get(id)]});
    state.artifactStore=tab.artifactStore=replaced;assert(!await dirty());
    edit('x',v=>v[2]=0,{history:false});assert(await dirty());edit('x',v=>v[2]=NaN,{history:false});assert(!await dirty());
    const transient=f.D.createTable({id:'preview',transient:true,columns:[]});replaced.add(transient);assert(!await dirty());
    f.plugin.ui.scale=1.25;assert(await dirty());f.plugin.ui.scale=1;assert(!await dirty());
    tab.aiWorkspace={notes:['draft']};assert(await dirty());delete tab.aiWorkspace;assert(!await dirty());
    const first=f.tabs.blankProjectTab('other');first.projectId='another';state.projectTabs.push(first);
    edit('x',v=>v[0]=7);state.activeProjectTabId=first.id;state.artifactStore=first.artifactStore;
    assert(!await history.undo(),'old owner cannot write a column in another tab');assert.equal(first.artifactStore.size(),0);
    state.activeProjectTabId=tab.id;state.artifactStore=tab.artifactStore;assert(await history.undo());
    // A write can finish after the active plugin mutated its own nested object and after cell edits.
    let finish;f.awaitSave=new Promise(r=>finish=r);edit('x',v=>v[1]=2);const inFlight=projects.saveProject({mode:'saveAs'});
    assert.equal(f.writes.length,1);f.plugin.ui.scale=2;edit('x',v=>v[1]=3);finish();await inFlight;
    assert(tab.dirty,'edits during native save must not briefly be declared clean on completion');
    assert.equal(tab.savedProject.plugins.ui.scale,1);assert.equal(tab.savedProject.dataModel.artifacts[0].columns[0].values[1],2);
    assert.equal(f.writes[0].plugins.ui.scale,1);assert(await dirty());
    f.plugin.ui.scale=1;assert(await history.undo());assert(!await dirty(),'undo to actual written content is clean');
    assert.equal(original.plugins.ui.scale,1);assert(f.events.includes('history-column-transaction-undo'));
    // A close/save prompt must not discard later writes or close a different tab.
    window.DKDSUI={dialogs:{show:async()=>'save'}};
    edit('x',v=>v[1]=4);let complete;f.awaitSave=new Promise(r=>complete=r);const closing=tabs.closeProjectTab(tab.id);
    for(let n=0;n<5&&f.writes.length<2;n++)await Promise.resolve();
    assert.equal(f.writes.length,2);edit('x',v=>v[1]=5);complete();
    assert.equal(await closing,false);assert(tab.dirty);assert(state.projectTabs.includes(tab));
    f.awaitSave=null;await projects.saveProject({mode:'saveAs'});
    assert(!await dirty());assert.equal(f.writes.at(-1).dataModel.artifacts[0].columns[0].values[1],5);
    const restored=f.D.restoreStore(f.writes.at(-1).dataModel).get(id);
    assert.equal(restored.columns[0].values[3],1+2**-48);assert(Number.isNaN(restored.columns[0].values[2]));
    console.log('Project memory: compact sparse undo, full precision, Store replacement, save point, nested plugin/AI state and pending save/close PASS.');
  }finally{f.dispose();}
})().catch(err=>{console.error(err);process.exitCode=1;});
