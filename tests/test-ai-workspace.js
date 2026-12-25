'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const {create}=require('../src/app/modules/ai-workspace');
const recovery=require('../src/core/project/recovery-runtime');
const fixture=(db=recovery.memoryStorage())=>{
  const win={crypto:webcrypto,structuredClone,navigator:{onLine:true},console};
  win.window=win;vm.createContext(win);
  for(const file of ['data/artifact-store','data/model','data/statistics','host/studio-kernel-runtime'])
    vm.runInContext(fs.readFileSync('src/core/'+file+'.js','utf8'),win);
  const D=win.DKDSData,K=win.DKDSKernel;
  const table=(id,values=[9.123456789012345,8.123456789012345,null])=>
    D.createTable({id,name:id,columns:[{key:'a',dtype:'float64',unit:'nA',values}]});
  const project=(letter='a')=>({projectId:'project-'+letter.repeat(32),title:letter,
    artifactStore:D.createStore([table('A'),table('B'),table('C')])});
  let current=project(),scope=0,flow=null;
  const history=[],saved=[],calls=[];
  const deps={projectTabs:{activeProjectTab:()=>current,
    captureProjectScope(){const token=scope;return ()=>token===scope;},
    scheduleProjectDirtyCheck:()=>{},recordProjectHistory:h=>history.push(h)}};
  win.DKDSRecovery={indexedDbStorage:()=>db};
  win.DKDSCapabilities={localProxy:()=>flow};
  win.DKDSIO={saveText:async payload=>{saved.push(payload);return 'ok';}};
  const service=create(deps,win);
  service.register(K);K.configure({artifacts:()=>current.artifactStore});
  win.DKDSKernel={call:(op,args,...rest)=>{calls.push([op,args.id]);return K.call(op,args,...rest);}};
  const switchTo=t=>{scope++;current=t;service.projectChanged();};
  const load=async()=>{const s=service.mount();await s.ready();return s;};
  return {win,K,D,project,table,service,load,history,current:()=>current,calls,saved,switchTo,workflow:x=>flow=x,db};
};
const auth={source:'ai-agent'};

test('Notes are explicit, scoped, editable and undoable. Only selected plain text is inherited.',async()=>{
  const x=fixture(),s=await x.load(),original=x.current();
  assert.equal(original.aiWorkspace,undefined);
  assert.throws(()=>s.write({text:'Authorization: Bearer abcdefghi'}));
  assert.throws(()=>s.write({text:'see file:///home/test/private.pdf'}));
  const secret=s.write({kind:'summary',text:'unshared'});
  const item=s.write({kind:'hypothesis',text:'check baseline',shared:true,sourceId:'A'});
  assert.throws(()=>s.write({...item,revision:0,text:'unexpected'}));
  const edited=s.write({...item,text:'verify offset'});
  assert.equal(edited.revision,2);assert.equal(s.search('offset').notes.length,1);
  x.history.at(-1).undo();assert.equal(s.search('offset').notes.length,0);
  x.history.at(-1).redo();assert.equal(s.search('offset').notes.length,1);
  await assert.rejects(x.K.call('project.memory.search',{},auth),/允许/);
  s.allowAgent=true;
  const memory=await x.K.call('project.memory.search',{},auth);
  assert.equal(memory.notes.length,1);assert.equal(memory.notes[0].source.id,'A');
  const draft=await x.K.call('project.memory.propose',{kind:'hypothesis',text:'test idea'},auth);
  assert.equal(draft.shared,false);
  assert.throws(()=>s.write({...draft,kind:'decision',revision:1,text:'not checked'}),/假设/);
  await s.exportData({noteIds:[edited.id]});assert(!x.saved[0].content.includes(secret.text));
  assert.equal(s.stage([item.id]),1);assert.throws(()=>s.inherit());
  x.switchTo(x.project('b'));const dest=await x.load();
  assert.equal(dest.allowAgent,false);assert.equal(dest.search().notes.length,0);
  assert.equal(dest.inherit(),1);assert.throws(()=>dest.inherit());
  const copied=dest.search().notes[0];
  assert.equal(copied.kind,'hypothesis');assert(!copied.shared);assert.equal(copied.text,edited.text);
  assert(!copied.source&&!copied.taskId);assert.equal(copied.from.projectId,original.projectId);
  assert.throws(()=>s.write({text:'wrong project'}));dest.removeNote(copied.id,1);
  assert.equal(dest.search().notes.length,0);
  x.switchTo(original);const back=await x.load();
  assert.equal(back.allowAgent,false);assert.equal(back.search().notes.length,3);
});

test('A durable single step survives a new host; resume never recomputes a confirmed table',async()=>{
  const x=fixture(),s=await x.load();
  const input={ids:['A','B','C'],requestId:'once',oneStep:true};
  const start=await s.submit(input);
  await s.tasks.idle();
  const t=s.tasks.get(start.id);
  assert.equal(t.status,'requires-user');assert.equal(t.outputs.length,1);
  assert.equal(t.outputs[0].columns[0].stats.max,9.123456789012345);
  assert.equal(t.outputs[0].columns[0].unit,'nA');
  const again=await s.submit(input);assert.equal(again.id,t.id);
  await assert.rejects(s.submit({...input,ids:['B','A']}),/请求 ID/);
  const y=fixture(x.db),next=await y.load();
  assert(next.recovered);
  next.tasks.resume(start.id);next.tasks.resume(start.id);
  await next.tasks.idle();
  assert.equal(next.tasks.get(start.id).status,'completed');
  assert.deepEqual(y.calls,[['data.artifacts.stats','B'],['data.artifacts.stats','C']]);
  next.tasks.resume(start.id);await next.tasks.idle();assert.equal(y.calls.length,2);
  assert.equal(y.current().artifactStore.size(),3);
  await next.shareTask(start.id,true);next.allowAgent=true;
  const out=await y.K.call('project.tasks.get',{id:start.id,index:2},auth);
  assert.equal(out.output.input.artifactId,'C');
  await next.tasks.remove(start.id);
  assert.equal((await fixture(x.db).load()).model.tasks.length,0);
});

test('A changed revision, even with the same ID, requires manual review. No stale results are promoted.',async()=>{
  const x=fixture(),s=await x.load();
  const {id}=await s.submit({ids:['A','B'],oneStep:true});await s.tasks.idle();
  s.store.upsert(x.table('A',[50,51]));
  s.tasks.resume(id);await s.tasks.idle();
  assert.equal(s.tasks.get(id).status,'requires-user');assert.match(s.tasks.get(id).error,/输入/);
  assert.equal(s.tasks.get(id).outputs.length,1);assert.equal(x.calls.length,1);
  s.tasks.stop(id);s.tasks.resume(id);assert.equal(s.tasks.get(id).status,'cancelled');
});

test('Cancelling, pausing or switching away and back blocks an in-flight response from a previous mount',async()=>{
  for(const action of ['pause','cancel','switch']){
    const x=fixture(),s=await x.load(),tab=x.current();
    let resolve,entered;
    const waiting=new Promise(r=>entered=r),hold=new Promise(r=>resolve=r);
    const call=x.win.DKDSKernel.call;
    x.win.DKDSKernel.call=async(...args)=>{const result=await call(...args);entered();await hold;return result;};
    const {id}=await s.submit({ids:['A','B']});await waiting;
    if(action==='switch'){x.switchTo(x.project('b'));const other=await x.load();assert(!other.model.tasks.length);x.switchTo(tab);}
    else s.tasks.stop(id,action==='pause');
    resolve();await s.tasks.idle();
    const current=await x.load(),task=current.tasks.get(id);
    assert.equal(task.outputs.length,0);
    assert.equal(task.status,action==='cancel'?'cancelled':'interrupted');
    if(action==='cancel')continue;
    current.tasks.resume(id);await current.tasks.idle();assert.equal(current.tasks.get(id).outputs.length,2);
  }
});

test('Cloud response metadata is allow-listed; one transient GET retry, no prompt replay or private answer persistence',async()=>{
  const x=fixture(),s=await x.load();
  const ref={provider:'openai',model:'test-model',baseUrl:'https://api.openai.com/v1',
    projectId:s.model.projectId,responseId:'resp_ok',background:true,apiKey:'secret-fake',filename:'unsent.pdf',compute:true};
  const track=resume=>x.service.methods.trackResponse({token:s.token,resume,status:'queued'});
  await assert.rejects(track({...ref,projectId:'other'}));
  await assert.rejects(track({...ref,baseUrl:'https://example.com/?secret=fake'}));
  const {id}=await track(ref);assert.equal((await track(ref)).id,id);
  let lookups=0,cancels=0;const result={responseId:'resp_ok',status:'completed',text:'never save this answer'};
  x.win.DKDSConnectivity={agent:{prepareDocument:()=>({
    retrieve:r=>{assert.equal(r.compute,true);if(!lookups++)throw Error('Network timeout');return result;},
    cancelRemote:r=>{cancels++;return {status:'cancelled',responseId:r.responseId};}
  })}};
  const received=await s.tasks.remote(id);assert.equal(received.result,result);assert.equal(lookups,2);
  await assert.rejects(s.tasks.remote(id,'cancel'));
  const task2=await track({...ref,responseId:'resp_2'});await s.tasks.remote(task2.id,'cancel');
  assert.equal(cancels,1);assert.equal(s.tasks.get(task2.id).status,'cancelled');
  await s.exportData({taskIds:[id]});
  assert(!x.saved[0].content.includes('resp_ok'));
  const serialized=JSON.stringify([s.model,await x.db.get('tasks:'+s.model.projectId)]);
  for(const field of ['unsent.pdf','secret-fake',result.text])assert(!serialized.includes(field));
});

test('A completion event needs the matching saved run, fresh project, data and authorization; duplicates never replay',async()=>{
  const x=fixture(),s=await x.load(),flow={runs:[]};
  let active=true;
  x.workflow({context:()=>flow,scopeMatches:t=>t==='live',authorization:()=>({active,remaining:1})});
  const event={token:'live',runId:'r',artifactIds:['A']};
  const admit=x.service.methods.admitCompletion;
  assert(!await admit(event));flow.runs.push({id:'r',state:'completed',artifactIds:['A']});
  assert(!await admit({...event,token:'stale'}));assert(!await admit({...event,artifactIds:['C']}));
  const decisions=await Promise.all([admit(event),admit(event)]);assert.deepEqual(decisions,[true,false]);
  assert(!x.service.methods.finishCompletion({...event,token:'stale',ok:true}));
  assert(x.service.methods.finishCompletion({...event,ok:true}));assert(!await admit(event));
  active=false;flow.runs.push({id:'r2',state:'completed',artifactIds:['A']});
  assert(!await admit({...event,runId:'r2'}));
  assert.equal(s.model.tasks[0].status,'requires-user');
  active=true;x.win.navigator.onLine=false;flow.runs.push({id:'r3',state:'completed',artifactIds:['B']});
  assert(!await admit({...event,runId:'r3',artifactIds:['B']}));assert(!x.calls.length);
  const reboot=fixture(x.db),restored=await reboot.load();
  assert(restored.recovered);assert(!reboot.calls.length);assert(!restored.allowAgent);
});

test('AI origin survives inheritance. Undo on a remounted tab preserves both project scopes and source revisions.',async()=>{
  const x=fixture(),s=await x.load(),a=x.current();
  const note=s.write({text:'Source data: https://doi.org/10.1000/test',kind:'hypothesis',sourceId:'A'},'agent');
  const before=note.source.fingerprint;
  s.store.upsert(x.table('A',[3,4]));
  const changed=s.write({...note,text:'Revised wording',sourceId:'A'});
  assert.equal(changed.source.fingerprint,before);
  const edit=x.history.at(-1);
  s.stage([note.id]);x.switchTo(x.project('b'));
  const b=await x.load();b.inherit();
  const copy=b.model.notes[0];
  assert.throws(()=>b.write({...copy,kind:'decision'}),/假设/);
  x.switchTo(a);const restored=await x.load();
  edit.undo();assert.equal(restored.model.notes[0].text,note.text);
  edit.redo();assert.equal(restored.model.notes[0].text,changed.text);
  assert.equal(b.model.notes[0].text,changed.text);
});

test('A selected-column workflow pins registered provider versions and only runs on detached project data.',async()=>{
  const x=fixture(),s=await x.load(),D=x.D;
  vm.runInContext(fs.readFileSync('src/core/workflow/engine.js','utf8'),x.win);
  const W=x.win.DKDSWorkflow,steps=[];
  const providers={
    'table.select-columns':{id:'table.select-columns',pluginId:'builtin.data-center',version:'1',run({inputs,parameters}){
      steps.push('select');assert.equal(parameters.columns[0],'a');
      return D.createTable({id:'derived-view',columns:inputs.input.columns});
    }},
    'table.summary':{id:'table.summary',pluginId:'builtin.data-center',version:'1',run({inputs,parameters}){
      steps.push('summary');return D.createAnalysisResult({tables:[{rows:D.statistics.summaryRows(inputs.input,parameters.columns)}]});
    }}
  };
  W.configure({getProvider:(_,id)=>providers[id]});
  await assert.rejects(s.submit({ids:['A'],columns:['missing']}),/列/);
  const {id}=await s.submit({ids:['A','B'],columns:['a'],oneStep:true});
  await s.tasks.idle();
  assert.deepEqual(steps,['select','summary']);
  assert.equal(s.tasks.get(id).outputs[0].rows[0].max,9.123456789012345);
  assert.equal(s.store.size(),3);
  providers['table.summary'].version='2';
  s.tasks.resume(id);await s.tasks.idle();
  assert.equal(s.tasks.get(id).status,'requires-user');
  assert.deepEqual(steps,['select','summary']);
});

test('Stopping a local wait never masquerades as verified service cancellation or promotes a late answer',async()=>{
  const x=fixture(),s=await x.load(),resume={provider:'openai',model:'test-model',baseUrl:'https://api.openai.com/v1',
    projectId:s.model.projectId,responseId:'resp_slow',background:true};
  const {id}=await s.tasks.trackResponse({token:s.token,resume,status:'in_progress'});
  let enter,finish,aborts=0;
  const started=new Promise(r=>enter=r),wait=new Promise(r=>finish=r);
  x.win.DKDSConnectivity={agent:{prepareDocument:()=>({
    retrieve:async()=>{enter();await wait;return {responseId:resume.responseId,status:'completed',text:'late answer'};},
    cancel:()=>aborts++
  })}};
  const pending=s.tasks.remote(id);await started;await s.tasks.stopQuery(id);finish();
  assert.equal(await pending,null);assert.equal(aborts,1);assert.equal(s.tasks.get(id).status,'interrupted');
  assert(!JSON.stringify(s.model).includes('late answer'));
});

test('I5: no receipt persists across restart without retry or invented ID; an accepted receipt promotes the same task',async()=>{
 const x=fixture(),s=await x.load(),api=x.service.methods,params={token:s.token};
 await assert.rejects(api.beginResponse({token:'old'}));
 const {id}=await api.beginResponse(params),t=s.tasks.get(id);
 assert.equal(t.status,'requires-user');assert.equal(t.recovery,'receipt-unknown');assert(!t.resume&&!t.externalRunId);
 assert.equal(t.limits.postRetries,0);
 const reboot=fixture(x.db),restored=await reboot.load();assert.equal(restored.tasks.get(id).recovery,'receipt-unknown');
 await assert.rejects(restored.tasks.remote(id));assert.equal(reboot.calls.length,0);
 const ref={provider:'openai',model:'offline',baseUrl:'https://api.openai.com/v1',background:true,projectId:s.model.projectId,responseId:'resp_syn'};
 const accepted=await api.trackResponse({...params,attemptId:id,resume:ref,status:'queued'});
 assert.equal(accepted.id,id);assert.equal(t.externalRunId,'resp_syn');assert.equal(t.status,'waiting');
 assert.equal((await api.trackResponse({...params,attemptId:id,resume:ref,status:'queued'})).id,id);assert.equal(s.model.tasks.length,1);
});
test('I5: a terminal cloud job cannot regress after a stale response, an offline reread or a lost cancel',async()=>{
 const x=fixture(),s=await x.load();
 const resume={provider:'openai',model:'offline',baseUrl:'https://api.openai.com/v1',projectId:s.model.projectId,responseId:'resp_final',background:true};
 const item=await x.service.methods.trackResponse({token:s.token,resume,status:'completed'});
 let polls=0,mode='queued';
 x.win.DKDSConnectivity={agent:{prepareDocument:()=>({retrieve:async()=>{
  polls++;if(mode==='offline')throw Error('Network timeout');return {responseId:'resp_final',status:mode,text:'unrecorded'};
 }})}};
 for(const status of ['queued','offline']){
  mode=status;await assert.rejects(s.tasks.remote(item.id));assert.equal(s.tasks.get(item.id).status,'completed');
 }
 assert.equal(polls,3);await assert.rejects(s.tasks.remote(item.id,'cancel'));
 const reboot=await fixture(x.db).load();assert.equal(reboot.tasks.get(item.id).status,'completed');
});
test('I5: keep partial data across project switch, two simultaneous completion signals, expired/exhausted grants, offline and cancel',async()=>{
 const x=fixture(),a=await x.load(),source=x.current(),scope='fixtureScope',journal={runs:[]};
 let analysis=0;
 const grant={active:true,remaining:1,expiresAt:Date.now()+60000};
 x.workflow({context:()=>journal,scopeMatches:id=>id===scope,authorization:()=>grant});
 const admit=(s,id)=>s.tasks.admitCompletion({token:scope,runId:id,artifactIds:['A']});
 const append=id=>journal.runs.push({id,state:'completed',artifactIds:['A']});
 append('run1');const allowed=await Promise.all([admit(a,'run1'),admit(a,'run1')]);
 for(const ok of allowed)if(ok)analysis++;assert.deepEqual(allowed,[true,false]);
 assert(a.tasks.finishCompletion({token:scope,runId:'run1',ok:true}));assert(!a.tasks.finishCompletion({token:scope,runId:'run1',ok:true}));
 const {id}=await a.submit({ids:['A','B','C'],oneStep:true});await a.tasks.idle();
 const snapshot=structuredClone(a.tasks.get(id).outputs);assert.equal(snapshot.length,1);
 x.switchTo(x.project('b'));assert.equal((await x.load()).model.tasks.length,0);x.switchTo(source);const back=await x.load();
 for(const scenario of ['expired','offline','exhausted']){
  grant.expiresAt=Date.now()+(scenario==='expired'?-1:60000);x.win.navigator.onLine=scenario!=='offline';grant.remaining=scenario==='exhausted'?0:1;
  append(scenario);assert(!await admit(back,scenario));assert(!await admit(back,scenario));
  assert.equal(back.model.tasks.find(t=>t.externalRunId===scenario).status,'requires-user');
 }
 back.tasks.stop(id);await back.tasks.idle();assert.equal(back.tasks.get(id).status,'cancelled');assert.deepEqual(back.tasks.get(id).outputs,snapshot);
 const reboot=await fixture(x.db).load();assert.deepEqual(reboot.tasks.get(id).outputs,snapshot);assert.equal(analysis,1);
 assert.deepEqual(x.calls.map(c=>c[0]),['data.artifacts.stats']);
});
