// Appended to the hosted-only statically staged module. No exports except the
// fixture initializer; the real app registry is never touched.
export async function startFixture(invoke){
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const fail=()=>Error('Private synthetic renderer fixture unavailable.');
 const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&!/^0+$/.test(v);
 const exact=(v,fields)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));
 const mailbox=(action,payload={})=>invoke('paired_run_renderer_fixture',{request:{action,payload}});
 // Bounded one-time diagnostics for the hosted proof only. No raw error,
 // token, packet, measurement data or user state is printed or transmitted.
 const traced=new Set();
 async function trace(stage){if(traced.has(stage))return;traced.add(stage);try{await mailbox('rendererTrace',{stage});}catch{}}

 const mock=makeInstrumentContext(modules),model=modules.get('model');
 let p=model.validate(model.initial());
 const page=p.pages.find(r=>r.kind==='dc'),routine=p.routines.find(r=>r.id===page.routineId);
 if(p.activeRoutineId!==routine.id)throw fail();
 p.pages=p.pages.filter(row=>row.id===page.id||row.routineId!==routine.id);
 p=model.add(p,'dc',routine.id);
 const selected=p.pages.filter(row=>row.routineId===routine.id);
 if(selected.length!==2)throw fail();
 p.routines.find(r=>r.id===routine.id).loops='2';
 selected.forEach((row,i)=>{
  row.dc.preset=i===0?'optimized':'point-by-point';row.dc.strategy.onLimit='stop';
  // Two points per stage and two loops, using the ordinary DC compiler.
  Object.assign(row.dc.terminals.D.segments[0],{start:'0',stop:'0.1',step:'0.1'});
 });
 const project={id:'paired-renderer-proof-only',history:{},title:'synthetic original fixture project'};
 const prior=[{id:'older-synthetic-record-a',kind:'data.table',columns:[{key:'raw',values:[4,7,12]}]},
              {id:'older-synthetic-record-b',kind:'data.table',columns:[{key:'raw',values:[-3,0,6]}]}];
 mock.published.push(...prior);const priorBytes=JSON.stringify(prior);
 let journal,flow,control,bridge,session=null,starts=0,finished=0,connected=false,closed=false,errors=0;
 const oldInvoke=mock.ctx.capabilities.invoke;
 // The exact reference transport consumes all KXCI requests in memory.
 // A fixed delay per fake exchange keeps actual compiler/runner busy long
 // enough to exercise explicit stop and native owner-switch retirement.
 mock.ctx.capabilities.invoke=async(id,method,payload)=>{
  if(id!=='network.tcp')throw fail();
  if(connected&&method==='exchange')await pause(100);
  return oldInvoke(id,method,payload);
 };
 mock.ctx.project.current=()=>project;
 mock.ctx.project.capture=()=>{project.pluginState={'com.dkts.keithley-4200':{'ai-workflow':JSON.parse(JSON.stringify(journal))}};};
 mock.ctx.state={create(value){journal=value;return {get:()=>journal,patch:x=>Object.assign(journal,x)};}};
 mock.ctx.commands={register(){}};mock.ctx.events={emit(){}};mock.ctx.capabilities.register=()=>{};
 const runtime=modules.get('measurementRuntime').createRuntime(mock.ctx,{onChange:update=>{
  if(update.event==='measurement-started'){starts++;flow.recordStart(update);}
  if(update.event==='measurement-finished'){finished++;flow.recordFinish(update);}
 }});
 flow=modules.get('aiWorkflow').create(mock.ctx,{model,runtime,state:()=>p,editRevision:()=>0,standingSerial:()=> '1498377',pairedControlEnabled:true});
 // The name is never resolved; transport is entirely in-memory.
 await runtime.connectAndInspect({host:'fixture.in-memory.invalid',port:1225,expectedSerial:'1498377'});
 connected=true;
 const prepared=runtime.prepareRoutine(selected,2);
 if(!prepared.canExecute||!Number.isSafeInteger(prepared.pointCount)||prepared.pointCount<=0)throw fail();
 await trace('fixture-ready');
 let tail=Promise.resolve();
 function acknowledged(action,payload){
  const call=tail.then(async()=>{
   await trace('before-'+action);
   const reply=await mailbox(action,payload);
   await trace('response-'+action);
   if(!exact(reply,['ok','value','deliveryToken'])||typeof reply.ok!=='boolean'||!token(reply.deliveryToken))throw fail();
   const delivered=await mailbox('delivered',{deliveryToken:reply.deliveryToken});
   await trace('delivered-'+action);
   if(delivered!==true||!reply.ok)throw fail();
   return reply.value;
  });
  // Native acknowledges every received response before the next callback.
  tail=call.then(()=>{},()=>trace('callback-failed'));return call;
 }
 const native=Object.freeze(Object.fromEntries(['approve','claimStart','claimStop','record','complete'].map(action=>[action,p=>acknowledged(action,p)])));
 const inflight=new Set();
 const bounded=stage=>{errors++;void trace(stage);console.error('PAIRED_RENDERER_FIXTURE_DELIVERY_ERROR');};
 async function pump(){
  try{
   await trace('pump-started');
   while(!closed){
    const envelope=await mailbox('next',{});
    if(envelope!==null){
     await trace('mailbox-open');
     if(!exact(envelope,['session','packet'])||!token(envelope.session))throw fail();
     if(!bridge){
      if(envelope.packet?.kind!=='open')throw fail();
      session=envelope.session;
      bridge=createBridge({enabled:true,session,native,createControl:authority=>(control=flow.createPairedRoutineControl(authority))});
      await trace('bridge-created');
     }else if(envelope.session!==session)throw fail();
     // The start packet may stay active while a stop or revoke arrives.
     // Never await it in the independent mailbox polling loop.
     const delivery=bridge.deliver(envelope.packet);inflight.add(delivery);
     void delivery.catch(()=>bounded('delivery-failed')).finally(()=>inflight.delete(delivery));
    }else await trace('mailbox-empty');
    await pause(40);
   }
  }catch{bounded('pump-failed');}
 }
 const polling=pump();
 return Object.freeze({
  async finish(){
   // Native must have retired the scope and original owner. Drain only the
   // existing exact callbacks, never auto-open or restart a failed run.
   closed=true;await polling;await Promise.allSettled([...inflight]);await tail;
   if(!bridge||!control||errors)throw fail();
   await control.waitDurable();
   const saved=project.pluginState?.[OWNER]?.['ai-workflow'];
   const archived=(saved?.runs||[]).filter(row=>row.source==='paired-selected-routine');
   const completed=archived.filter(row=>row.state==='completed'),stopped=archived.filter(row=>row.state==='stopped');
   const busy=!bridge.hotUpdateIdle()||!flow.hotUpdateIdle()||!!runtime.status({summary:true}).run?.running;
   const legacyUnchanged=JSON.stringify(mock.published.slice(0,2))===priorBytes;
   const summary={starts,completed:completed.length,stopped:stopped.length,archived:archived.length,legacyUnchanged,busy};
   if(starts!==3||finished!==3||completed.length!==1||stopped.length!==2||archived.length!==3||
      completed[0].rows!==prepared.pointCount||!completed[0].artifactIds?.length||
      archived.some(row=>row.publicationDeferred||row.rows>0&&!row.artifactIds?.length)||
      busy||!legacyUnchanged||JSON.stringify(saved.runs)!==JSON.stringify(journal.runs))throw fail();
   await trace('report');
   if(await mailbox('rendererReport',summary)!==true)throw fail();
   await runtime.dispose();return summary;
  },
  async dispose(){closed=true;await polling;await bridge?.dispose().catch(()=>{});await runtime.dispose();}
 });
}
