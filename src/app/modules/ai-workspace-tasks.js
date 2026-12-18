'use strict';

// Only explicit, read-only Core operations may be replayed. A plugin's workflow
// recipe, a prompt or an instrument command is never reconstructed from a log.
const TEMPLATE=Object.freeze({id:'core.table-statistics',version:1,operation:'data.artifacts.stats'});
const COLUMN_RECIPE='core.selected-column-summary';
const MAX_INPUTS=32,MAX_TASKS=64,MAX_OUTPUT=512*1024;
const live=new Set(['queued','validating','running']);
const terminal=new Set(['cancelled','completed']);
const responses=new Map([['queued','waiting'],['in_progress','waiting'],['completed','completed'],
  ['incomplete','requires-user'],['failed','failed'],['cancelled','cancelled']]);
const copy=value=>JSON.parse(JSON.stringify(value));
const validId=id=>typeof id==='string'&&id.length>0&&id.length<=200&&!/[\u0000-\u001f]/.test(id);
const equalIds=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((id,i)=>id===b[i]);
const interrupted=()=>Object.assign(Error('任务已中断。'),{name:'AbortError'});
const changed=()=>Object.assign(Error('输入已变更或删除。保留原结果；请核对后按当前版本新建任务。'),{code:'INPUT_CHANGED'});
function reference(store,id,supports){
  if(!validId(id))throw changed();
  const meta=store.listMetadata({id,includeTransient:false}).find(a=>a.id===id);
  const artifactRevision=store.artifactRevision(id),fingerprint=store.fingerprint(id);
  if(!meta||meta.transient||!supports(meta.kind)||!artifactRevision||!fingerprint)throw changed();
  return {id,kind:meta.kind,artifactRevision,fingerprint};
}
function checkInputs(store,refs,verifyHash=true){
  if(!refs?.length||refs.length>MAX_INPUTS)throw changed();
  for(const ref of refs){
    if(!ref||store.artifactRevision(ref.id)!==ref.artifactRevision||
       verifyHash&&store.fingerprint(ref.id)!==ref.fingerprint)throw changed();
  }
}
// Compose only the registered in-memory table providers. Do not persist a
// caller-supplied recipe: replay of arbitrary plugin side effects is unsafe.
function templateFor(w,store,inputs,columns){
  if(columns==null)return TEMPLATE;
  if(!Array.isArray(columns)||!columns.length||columns.length>128||!columns.every(validId)||
     new Set(columns).size!==columns.length||!inputs.every(r=>r.kind==='data.table'))
    throw Error('列工作流需要明确选择 1–128 列。');
  for(const input of inputs){
    const fields=store.columnMetadata(input.id);
    if(!columns.every(k=>fields.filter(f=>f.key===k).length===1))throw Error('所选表中有列不存在或列标识不唯一。');
  }
  const W=w.DKDSWorkflow,select=W?.getProvider('processor','table.select-columns'),stats=W?.getProvider('analyzer','table.summary');
  if(select?.pluginId!=='builtin.data-center'||stats?.pluginId!=='builtin.data-center')
    throw Error('请先启用数据中心的选列与汇总工作流。');
  return {id:COLUMN_RECIPE,version:1,columns:[...columns],selectVersion:select.version,summaryVersion:stats.version};
}
async function columnSummary(w,store,ref,template,signal){
  const W=w.DKDSWorkflow,parameters={columns:[...template.columns]};
  const recipe=W.buildSequentialRecipe({id:COLUMN_RECIPE,version:'1.0.0',name:'选列与统计',steps:[
    {id:'select',type:'processor',provider:'table.select-columns',parameters},
    {id:'summary',type:'analyzer',provider:'table.summary',parameters}
  ]});
  const value=await W.run(recipe,{inputs:{main:store.get(ref.id)},signal,context:{source:'ai-workspace'}});
  const rows=value.outputs.result?.tables?.[0]?.rows;
  if(!Array.isArray(rows)||rows.length!==template.columns.length)throw changed();
  return {input:{artifactId:ref.id,artifactRevision:ref.artifactRevision,fingerprint:ref.fingerprint},
    workflow:{id:recipe.id,executionId:value.id,version:value.recipeVersion},rows};
}
function responseRef(raw,projectId){
  if(raw?.background!==true||raw.projectId!==projectId||!validId(raw.model)||raw.provider!=='openai'||
     typeof raw.responseId!=='string'||!/^[a-zA-Z0-9_-]{1,180}$/.test(raw.responseId)||typeof raw.baseUrl!=='string')throw Error('缺少可恢复的后台响应 ID 或工程不匹配。');
  if(raw.baseUrl!=='https://api.openai.com/v1'||!/^[a-zA-Z0-9_.:-]+$/.test(raw.model))
    throw Error('服务地址或模型不匹配。');
  return {provider:'openai',model:raw.model,baseUrl:raw.baseUrl,responseId:raw.responseId,projectId,background:true,
    compute:raw.compute===true,schema:raw.schema===true};
}

function create(session){
  const {model,store,window:w,changed:save,ready,current,makeId,workflow}=session;
  const inFlight=new Map(),continuations=new Map(),projectId=model.projectId;
  const ensure=()=>{if(!current())throw interrupted();};
  const get=id=>{
    ensure();
    const task=model.tasks.find(t=>t.id===id&&t.projectId===projectId);
    if(!task)throw Error('当前工程没有此任务。');
    return task;
  };
  const brief=t=>({id:t.id,status:t.status,progress:t.outputs.length,total:t.inputs.length,step:t.step});
  function transition(task,status,step,error=''){
    ensure();
    task.status=status;task.step=step;task.error=error;
    task.updatedAt=Date.now();task.revision++;
    task.log=[...task.log.slice(-39),{at:task.updatedAt,status,step,error}];
    return save(true);
  }
  function add(type,goal,input={}){
    ensure();
    if(model.tasks.length>=MAX_TASKS)throw Error('已有 64 条任务，请先导出并删除不再需要的记录。');
    const t={id:makeId('task'),projectId,type,goal,status:'queued',step:'排队',createdAt:Date.now(),
      revision:0,sourceRevision:store.revision(),inputs:[],outputs:[],log:[],shared:false,...input};
    model.tasks.unshift(t);
    return t;
  }
  function request(task){
    const signal=new AbortController();
    inFlight.set(task.id,signal);
    const guard=()=>{
      ensure();
      if(signal.signal.aborted||inFlight.get(task.id)!==signal)throw interrupted();
    };
    const release=()=>{if(inFlight.get(task.id)===signal)inFlight.delete(task.id);};
    return {guard,release,signal:signal.signal};
  }
  // Local statistics jobs share the renderer. Yield between committed steps
  // and serialize jobs; an individual numeric sort cannot be pre-empted.
  let queue=Promise.resolve();
  async function execute(t,op,oneStep){
    const {guard,signal}=op;
    try{
      guard();await transition(t,'validating','核对数据版本');guard();
      checkInputs(store,t.inputs);
      const selected=t.template?.id===COLUMN_RECIPE;
      const expected=templateFor(w,store,t.inputs,selected?t.template.columns:null);
      if(t.template?.id!==expected.id||t.template?.version!==expected.version||
         t.template.operation!==expected.operation||t.template.summaryVersion!==expected.summaryVersion||
         t.template.selectVersion!==expected.selectVersion||t.outputs.length>t.inputs.length||
         !t.outputs.every((o,i)=>o?.input?.artifactId===t.inputs[i]?.id&&
           o.input.fingerprint===t.inputs[i].fingerprint&&o.input.artifactRevision===t.inputs[i].artifactRevision))
        throw changed();
      while(t.outputs.length<t.inputs.length){
        const n=t.outputs.length,ref=t.inputs[n];
        guard();await transition(t,'running','统计 '+(n+1)+' / '+t.inputs.length);
        await new Promise(resolve=>setTimeout(resolve,0));
        guard();checkInputs(store,t.inputs,false);
        const output=selected?await columnSummary(w,store,ref,t.template,signal):
          await w.DKDSKernel.call(TEMPLATE.operation,{id:ref.id,artifactRevision:ref.artifactRevision,
          fingerprint:ref.fingerprint},{source:'ai-workspace',signal});
        guard();checkInputs(store,t.inputs,false);
        if(!output||output.input?.artifactId!==ref.id||output.input?.artifactRevision!==ref.artifactRevision||
           output.input?.fingerprint!==ref.fingerprint)throw changed();
        if(JSON.stringify([...t.outputs,output]).length>MAX_OUTPUT)throw Error('统计摘要过大，请缩小所选数据范围。');
        t.outputs.push(copy(output));
        const done=t.outputs.length===t.inputs.length;
        // Commit the output and its progress together. Replay always starts at
        // the first unconfirmed table, including after a one-step run.
        await transition(t,done?'completed':oneStep?'requires-user':'running',
          done?'统计完成':oneStep?'本步完成，请确认继续':'已保存第 '+(n+1)+' 步');
        if(done||oneStep)return;
      }
      guard();await transition(t,'completed','统计完成');
    }catch(error){
      if(!current()||signal.aborted)return;
      await transition(t,error.code==='INPUT_CHANGED'?'requires-user':'failed','停止计算',
        error.code==='INPUT_CHANGED'?error.message:'统计失败，请检查数据范围和列类型后重试。');
    }finally{op.release();}
  }
  function schedule(t,oneStep){
    if(inFlight.has(t.id)||terminal.has(t.status))return brief(t);
    if(t.type!=='statistics')throw Error('只允许继续本地只读统计。');
    const op=request(t);
    const saved=transition(t,'queued','等待本地计算');
    queue=queue.then(()=>saved).then(()=>execute(t,op,oneStep)).catch(()=>op.release());
    return brief(t);
  }
  async function submit({ids,columns=null,goal='',oneStep=false,requestId='',shared=false}={}){
    await ready();ensure();
    if(!Array.isArray(ids)||!ids.length||ids.length>MAX_INPUTS||new Set(ids).size!==ids.length)
      throw Error('请选择 1–32 个不同的数据表、曲线或矩阵。');
    if(requestId){
      if(!/^[\w:.-]{1,100}$/.test(requestId))throw Error('请求 ID 无效。');
      const prior=model.tasks.find(t=>t.type==='statistics'&&t.requestId===requestId);
      if(prior){
        checkInputs(store,prior.inputs);
        if(!equalIds(ids,prior.inputs.map(i=>i.id))||!equalIds(columns||[],prior.template?.columns||[])||prior.goal!==(goal||'项目数据统计'))throw Error('请求 ID 已用于其他输入。');
        return brief(prior);
      }
    }
    const inputs=ids.map(id=>reference(store,id,w.DKDSData.statistics.supports));
    const task=add('statistics',goal||'项目数据统计',{inputs,requestId:requestId||makeId('job'),
      template:templateFor(w,store,inputs,columns),shared:shared===true,limits:{maxInputs:MAX_INPUTS,maxOutputChars:MAX_OUTPUT,retries:0},
      recovery:'resume-unconfirmed-steps'});
    return schedule(task,oneStep===true);
  }
  function stop(id,pause=false){
    const task=get(id);
    if(terminal.has(task.status))return brief(task);
    if(task.type!=='statistics')throw Error('仅可暂停或取消本地统计。');
    inFlight.get(id)?.abort();inFlight.delete(id);
    void transition(task,pause?'interrupted':'cancelled',pause?'已暂停，保留已确认结果':'用户取消');
    return brief(task);
  }
  function stopQuery(id){
    const t=get(id),request=inFlight.get(id);
    if(t.type!=='response'||!request)return;
    request.abort();inFlight.delete(id);
    return transition(t,terminal.has(t.status)?t.status:'interrupted','本次查询已停止，请按原 ID 确认云端状态。');
  }
  function remove(id){
    const t=get(id);
    if(inFlight.has(id)||continuations.has(id)||live.has(t.status))throw Error('请先暂停或取消正在运行的任务。');
    model.tasks=model.tasks.filter(item=>item.id!==id);
    return save(true);
  }
  // Commit the intent before a non-idempotent POST. An unconfirmed receipt
  // can be inspected locally, never reconstructed by guessing an ID or retrying.
  async function beginResponse({token}){
    await ready();ensure();
    if(token!==session.token)throw interrupted();
    const t=add('response','云端后台响应',{limits:{getRetries:1,postRetries:0},recovery:'receipt-unknown'});
    await transition(t,'requires-user','尚未确认云端是否接收；没有回执不会自动重发。');
    return brief(t);
  }
  async function trackResponse({token,resume,status,attemptId}){
    await ready();ensure();
    if(token!==session.token)throw interrupted();
    const ref=responseRef(resume,projectId);
    let t=model.tasks.find(row=>row.type==='response'&&row.resume?.responseId===ref.responseId);
    if(t)return brief(t);
    if(attemptId){
      t=get(attemptId);
      if(t.type!=='response'||t.recovery!=='receipt-unknown'||t.resume)throw Error('不是本次待确认的提交记录。');
    }else t=add('response','云端后台响应',{limits:{getRetries:1,postRetries:0}});
    Object.assign(t,{resume:ref,externalRunId:ref.responseId,recovery:'retrieve-by-id'});
    await transition(t,responses.get(status)||'requires-user','服务状态：'+(responses.has(status)?status:'未知'));
    return brief(t);
  }
  async function remote(id,action='retrieve'){
    const t=get(id);
    if(t.type!=='response'||inFlight.has(id)||!['retrieve','cancel'].includes(action))throw Error('无法执行该操作。');
    if(action==='cancel'&&terminal.has(t.status))throw Error('服务任务已结束。');
    const ref=responseRef(t.resume,projectId),cancel=action==='cancel',op=request(t);
    const confirmed=terminal.has(t.status)?t.status:null;
    // A reread fetches the result body; it must not reopen a terminal run.
    const progress=(status,step)=>confirmed?Promise.resolve():transition(t,status,step);
    try{
      await progress('validating','核对项目与服务');
      let result;
      for(let attempt=0;attempt<(cancel?1:2);attempt++){
        op.guard();
        const handle=await w.DKDSConnectivity.agent.prepareDocument();
        op.guard();
        const abort=()=>handle.cancel();
        op.signal.addEventListener('abort',abort,{once:true});
        try{
          await progress('running',cancel?'向服务申请取消':attempt?'网络异常，重查一次':'按原 ID 查询');
          op.guard();
          result=await (cancel?handle.cancelRemote(ref):handle.retrieve(ref));break;
        }catch(error){
          if(cancel||attempt||!['TimeoutError','NetworkError'].includes(error.name)&&
             !/timeout|network|超时|网络|failed to fetch/i.test(error.message||''))throw error;
        }finally{op.signal.removeEventListener('abort',abort);}
      }
      op.guard();
      if(result?.responseId!==ref.responseId||!responses.has(result.status))throw Error('响应和原任务不匹配。');
      if(confirmed&&responses.get(result.status)!==confirmed)throw Error('收到过时或不一致的服务终态。');
      await transition(t,responses.get(result.status),'服务状态：'+result.status);
      op.guard();
      // This text belongs to a single view, never to the project/checkpoint.
      return {status:t.status,text:String(result.text||''),result};
    }catch(error){
      if(op.signal.aborted)return null;
      if(current())await transition(t,confirmed||'requires-user',confirmed?'保留已确认终态；此次查询未确认':'请核对服务状态',
        cancel?'取消结果未知，请先按原 ID 查询。':'查询失败。检查网络、授权、服务配置或响应有效期后重查。');
      throw Error('未确认服务状态，不会自动重新提交。');
    }finally{op.release();}
  }
  // Completion signals are hints, never proof of publication or permission.
  // Check the live journal and grant, not a copied grant or event payload.
  function validEvent(item){
    const flow=workflow();
    if(!validId(item?.runId)||!item.token||!flow?.scopeMatches?.(item.token))return null;
    const row=flow.context?.()?.runs?.find(r=>r.id===item.runId);
    if(!row||row.state!=='completed'||row.error||!item.artifactIds?.length||
       item.artifactIds.length>MAX_INPUTS||!equalIds(row.artifactIds,item.artifactIds))return null;
    return flow;
  }
  async function admitCompletion(item){
    await ready();ensure();
    const flow=validEvent(item);
    if(!flow||model.tasks.some(t=>t.type==='continuation'&&t.externalRunId===item.runId))return false;
    const t=add('continuation','已结束任务的数据分析',{externalRunId:item.runId,recovery:'manual-review',limits:{automaticAttempts:1}});
    try{t.inputs=item.artifactIds.map(id=>reference(store,id,w.DKDSData.statistics.supports));}
    catch{await transition(t,'requires-user','尚未核实结果入库');return false;}
    await transition(t,'validating','核对已入库数据、网络和授权');
    const permitted=()=>{
      if(!current()||!validEvent(item)||w.navigator?.onLine===false||session.storageError)return false;
      const grant=flow.authorization?.();
      if(!grant?.active||grant.remaining===0||grant.expiresAt!=null&&grant.expiresAt<=Date.now())return false;
      try{checkInputs(store,t.inputs);return true;}catch{return false;}
    };
    if(permitted()){
      await transition(t,'running','等待一次 AI 分析');
      if(permitted()){continuations.set(t.id,item.token);return true;}
    }
    await transition(t,'requires-user','请手动检查数据、网络或授权；不会重新启动设备。');return false;
  }
  function finishCompletion({runId,token,ok}){
    ensure();
    const t=model.tasks.find(row=>row.type==='continuation'&&row.externalRunId===runId);
    if(!t||!token||continuations.get(t.id)!==token||!workflow()?.scopeMatches?.(token))return false;
    continuations.delete(t.id);
    void transition(t,ok?'completed':'requires-user',ok?'分析已结束':'未确认分析结果，请人工检查。');
    return true;
  }
  function interrupt(){
    for(const op of inFlight.values())op.abort();
    inFlight.clear();continuations.clear();
    for(const t of model.tasks)if(live.has(t.status)){
      t.status='interrupted';t.revision++;t.step='宿主已退出或工程已切换';
      t.updatedAt=Date.now();t.log=[...t.log.slice(-39),{at:t.updatedAt,status:t.status,step:t.step}];
    }
  }
  return {submit,stop,stopQuery,resume:(id,oneStep=false)=>schedule(get(id),oneStep),get,remove,
    beginResponse,trackResponse,remote,admitCompletion,finishCompletion,interrupt,idle:()=>queue};
}
module.exports=Object.freeze({create,reference,TEMPLATE});
