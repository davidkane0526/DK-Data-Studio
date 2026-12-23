'use strict';
const Tasks=require('./ai-workspace-tasks');
const display=require('./ai-workspace-ui');
const SCHEMA='dkds.ai-workspace.v1',NOTE_TYPES=['instruction','summary','hypothesis','decision','todo'];
const copy=x=>JSON.parse(JSON.stringify(x));
const fresh=projectId=>({schema:SCHEMA,projectId,revision:0,taskRevision:0,notes:[],tasks:[]});
const originOf=n=>n.origin==='inherited'&&['user','agent','journal'].includes(n.from?.origin)?n.from.origin:n.origin;
const statuses=new Set(['queued','validating','running','waiting','completed','failed','cancelled','interrupted','requires-user']);
const secret=/(?:\b(?:api[-_ ]?key|secret|token|access[-_ ]?token|authorization|bearer|password|passwd|cookie|credential|session[_-]?(?:id|key)|grant(?:id)?|private[-_ ]?key)\b\s*(?:[:=]|\S{4,})|\b(?:sk-|github_pat_|gh[pousr]_)[\w-]{8,}|-----BEGIN .*PRIVATE KEY-----|(?:口令|密码|密钥|访问令牌|设备授权)\s*[：:=])/i;
const fileLink=/(?:\b(?:file|content|blob):|data:[\w.+-]+\/[\w.+-]+[;,]|(?:^|[\s"'(])(?:[a-z]:[\\/]|\\\\[^\\\s]+\\)|\/(?:home|users|private|storage|sdcard|mnt|var|tmp)\/|https?:\/\/\S*[?@#])/i;
function plain(value,max=4000){
  const text=typeof value==='string'?value.trim():'';
  if(!text||text.length>max)throw Error('请输入 1–'+max+' 个字符。');
  if(secret.test(text)||fileLink.test(text))throw Error('请移除密钥、授权信息、带参数的链接或本地文件路径。');
  return text;
}
function check(data,projectId){
  if(data?.schema!==SCHEMA||data.projectId!==projectId||!Array.isArray(data.notes)||!Array.isArray(data.tasks)||
    data.notes.length>256||data.tasks.length>64||!Number.isSafeInteger(data.revision)||!Number.isSafeInteger(data.taskRevision)||
    data.notes.some(n=>!n?.id||!NOTE_TYPES.includes(n.kind)||typeof n.text!=='string'||!Number.isSafeInteger(n.revision))||
    data.tasks.some(t=>!t?.id||t.projectId!==projectId||!statuses.has(t.status)||
      !['statistics','response','continuation'].includes(t.type)||!Array.isArray(t.inputs)||!Array.isArray(t.outputs)||
      !Array.isArray(t.log)||!Number.isSafeInteger(t.revision)))
    throw Error('工程中的任务记录版本或项目标识不匹配，未载入或重写。');
  return copy(data);
}
function create(deps,w=window){
  const tabs=deps.projectTabs,makeId=prefix=>w.DKDSData.makeId(prefix);
  const workflow=()=>w.DKDSCapabilities?.localProxy?.('studio.workflow');
  let owner=null,staged=null,storage=null,writes=Promise.resolve();
  try{storage=w.DKDSRecovery?.indexedDbStorage(w.indexedDB,'dkds-ai-checkpoints-v1');}catch{}
  // Never persist a session token or the user's active Agent permission.
  function mount(){
    if(owner?.current())return owner;
    unmount();
    const tab=tabs.activeProjectTab(),current=tabs.captureProjectScope();
    if(!current()||!tab?.projectId)throw Error('请先打开工程。');
    const projectId=tab.projectId,key='tasks:'+projectId,store=tab.artifactStore;
    const value=tab.aiWorkspace||tab.savedProject?.host?.aiWorkspace;
    const model=tab.aiWorkspace||(value?check(value,projectId):fresh(projectId));
    const observers=new Set(),notify=()=>{for(const f of observers)f();};
    const token=makeId('ai-scope');
    let loaded=false,loading=null;
    function ensure(){if(!current())throw Error('工程已切换，请返回原工程。');}
    function dirty(){
      tab.aiWorkspace=model;tab.dirty=true;
      tabs.scheduleProjectDirtyCheck(tab);
    }
    function changed(tasks=false){
      ensure();model.revision++;
      if(tasks)model.taskRevision++;
      dirty();notify();
      if(!tasks||!storage)return Promise.resolve();
      // The project file owns notes. Local recovery contains no notes, files,
      // conversations, provider answers or credentials. Queue DB writes in
      // call order and capture immutable inputs before yielding.
      const snapshot={...fresh(projectId),taskRevision:model.taskRevision,tasks:copy(model.tasks)};
      writes=writes.then(()=>storage.put(key,snapshot)).catch(()=>{
        session.storageError=true;if(current())notify();
      });
      return writes;
    }
    async function restore(){
      await writes;ensure();
      if(storage)try{
        const row=await storage.get(key);ensure();
        if(row?.taskRevision>model.taskRevision){
          model.tasks=check(row,projectId).tasks;
          model.taskRevision=row.taskRevision;
          model.revision++;session.recovered=true;dirty();
        }
      }catch{ensure();session.storageError=true;}
      const live=model.tasks.some(t=>['queued','validating','running'].includes(t.status));
      if(live){session.tasks.interrupt();await changed(true);}
      ensure();loaded=true;
    }
    const ready=()=>loaded?Promise.resolve():loading||(loading=restore());
    const session={model,store,current,ready,changed,makeId,workflow,window:w,token,
      archiveName:()=>tab.title,allowAgent:false,storageError:!storage,recovered:false,
      observe:fn=>{observers.add(fn);return ()=>observers.delete(fn);},
      dispose:()=>{session.tasks.interrupt();session.close?.();observers.clear();}};
    session.tasks=Tasks.create(session);
    const noteById=id=>{
      ensure();const row=model.notes.find(n=>n.id===id);
      if(!row)throw Error('记录已删除。');
      return row;
    };
    const notesChanged=(after,label)=>{
      const before=model.notes;
      const apply=notes=>{
        // Undo survives switching back to a *new mount* of the same tab.
        const live=mount();
        if(live.model.projectId!==projectId||live.store!==store)throw Error('原工程已关闭。');
        live.model.notes=notes;live.changed();
      };
      model.notes=after;changed();
      tabs.recordProjectHistory({label,metadata:{kind:'ai.workspace'},undo:()=>apply(before),redo:()=>apply(after)});
    };
    function write({id,revision,kind='instruction',text,shared=false,sourceId,taskId},origin='user',from=null){
      ensure();
      if(!loaded||!NOTE_TYPES.includes(kind))throw Error('记录类型不正确。');
      if(!id&&model.notes.length>=256)throw Error('最多保存 256 条笔记，请先整理。');
      const old=id?noteById(id):null;
      if(old&&old.revision!==revision)throw Error('此记录已更改，请重新打开。');
      if((old?.origin==='agent'||old?.from?.origin==='agent')&&old.kind==='hypothesis'&&kind!=='hypothesis')
        throw Error('AI 假设需保留原标记。如已核验，请另建有来源的记录。');
      const item={id:old?.id||makeId('note'),kind,text:plain(text),shared:shared===true,origin:old?.origin||origin,
        revision:(old?.revision||0)+1,createdAt:old?.createdAt||Date.now(),updatedAt:Date.now()};
      if(old?.from||from)item.from=old?.from||from;
      if(old?.source&&(sourceId===undefined||sourceId===old.source.id))item.source=old.source;
      else if(sourceId)item.source=Tasks.reference(store,sourceId,w.DKDSData.statistics.supports);
      if(taskId)item.taskId=session.tasks.get(taskId).id;
      else if(taskId===undefined&&old?.taskId)item.taskId=old.taskId;
      notesChanged([item,...model.notes.filter(n=>n.id!==item.id)],old?'修订 AI 笔记':'添加 AI 笔记');
      return copy(item);
    }
    function removeNote(id,revision){
      if(noteById(id).revision!==revision)throw Error('记录已经更改。');
      notesChanged(model.notes.filter(n=>n.id!==id),'删除 AI 笔记');
    }
    function stage(ids){
      ensure();
      if(!Array.isArray(ids)||!ids.length||ids.length>32)throw Error('请明确选择 1–32 条笔记。');
      // Deliberately no JSON spread here: never transfer the originating
      // plugin state, artifact IDs, task/run handles, secrets or permissions.
      const entries=[...new Set(ids)].map(id=>{
        const n=noteById(id);
        if(!/^[a-zA-Z0-9_.:-]{1,160}$/.test(n.id)||!['user','agent','journal','inherited'].includes(n.origin))
          throw Error('来源不是可识别的项目笔记。');
        return {kind:n.kind,text:plain(n.text),from:{projectId,noteId:n.id,revision:n.revision,origin:originOf(n)}};
      });
      staged={projectId,entries};
      return entries.length;
    }
    function inherit(){
      ensure();
      if(!staged||staged.projectId===projectId)throw Error('请切换至另一工程后确认导入。');
      if(model.notes.length+staged.entries.length>256)throw Error('目标工程的笔记空间不足。');
      const rows=staged.entries.map(n=>({id:makeId('note'),kind:n.kind,text:n.text,from:n.from,origin:'inherited',
        revision:1,createdAt:Date.now(),updatedAt:Date.now(),shared:false}));
      notesChanged([...rows,...model.notes],'继承选中的 AI 笔记');
      staged=null;return rows.length;
    }
    function search(query='',sharedOnly=false){
      ensure();
      const q=String(query).slice(0,200).toLowerCase().trim();
      const match=(item,...fields)=>(!sharedOnly||item.shared===true)&&fields.some(s=>String(s||'').toLowerCase().includes(q));
      const notes=model.notes.filter(n=>match(n,n.kind,n.text,n.id,n.source?.id,n.taskId));
      const tasks=model.tasks.filter(t=>match(t,t.goal,t.id,t.status,t.step,t.externalRunId));
      return {notes,tasks};
    }
    function exportData({noteIds=[],taskIds=[]}){
      ensure();
      if(!noteIds.length&&!taskIds.length)throw Error('请先选择要导出的笔记或任务。');
      const notes=noteIds.map(noteById),tasks=taskIds.map(id=>session.tasks.get(id)).map(t=>{
        // A resumable ID is private to this project's task controller.
        const {resume,externalRunId,requestId,...record}=t;return record;
      });
      return w.DKDSIO.saveText({source:'core.ai-workspace.export',defaultName:'project-ai.json',
        filters:[{name:'JSON',extensions:['json']}],content:JSON.stringify({schema:SCHEMA,projectId,notes,tasks},null,2)});
    }
    const resources=()=>store.listMetadata({includeTransient:false}).filter(a=>!a.transient&&w.DKDSData.statistics.supports(a.kind));
    const journal=()=>{
      const context=workflow()?.context?.();
      if(!context)return null;
      return {checkpoint:String(context.checkpoint||'').slice(0,6000),
        runs:(context.runs||[]).slice(-10).map(r=>({id:r.id,state:r.state,artifactIds:r.artifactIds||[]}))};
    };
    Object.assign(session,{
      submit:args=>session.tasks.submit({...args,goal:plain(args.goal||'项目数据统计',180)}),notify,write,removeNote,stage,inherit,search,resources,journal,exportData,
      transfer:()=>staged&&staged.projectId!==projectId?copy(staged.entries):[],
      clearTransfer:()=>{staged=null;},
      shareTask:(id,shared)=>{const t=session.tasks.get(id);t.shared=shared;t.revision++;return changed(true);},
      saveProject:()=>{ensure();return deps.projects.saveProject({mode:tab.projectPath?'current':'saveAs'});}});
    owner=session;return session;
  }
  function unmount(){if(owner){owner.dispose();owner=null;}}
  function projectChanged(){if(owner&&!owner.current())unmount();}
  async function openWorkspace({onRetrieved}={}){
    const session=mount();await session.ready();
    if(!session.current())throw Error('工程已切换。');
    display.open(session,typeof onRetrieved==='function'?onRetrieved:null);return true;
  }
  const methods={openWorkspace,scope:()=>mount().token,
    beginResponse:args=>mount().tasks.beginResponse(args),
    trackResponse:args=>mount().tasks.trackResponse(args),
    admitCompletion:item=>mount().tasks.admitCompletion(item),
    finishCompletion:item=>mount().tasks.finishCompletion(item)};
  function agentSession(){
    const s=mount();
    if(!s.allowAgent)throw Error('请在「项目记忆与任务」勾选允许本次 AI 访问。');
    return s;
  }
  function sharedNote(n){
    return {id:n.id,kind:n.kind,text:plain(n.text),revision:n.revision,origin:originOf(n),
      inherited:n.origin==='inherited',source:n.source,taskId:n.taskId};
  }
  function sharedTask(t){
    return {id:t.id,goal:t.goal,status:t.status,step:t.step,total:t.inputs.length,confirmed:t.outputs.length,
      inputs:t.inputs,template:t.template,error:t.error};
  }
  function register(kernel){
    if(!kernel?.register||kernel.get?.('project.memory.search'))return;
    const tool=(id,title,description,properties,required,readOnly,handler)=>kernel.register({id,title,description,domain:'project',readOnly,
      inputSchema:{type:'object',properties,additionalProperties:false,required},handler});
    tool('project.memory.search','Search project memory','Only notes and tasks explicitly shared with the current AI session. Hypotheses are not evidence.',
      {query:{type:'string',maxLength:200}},[],true,args=>{
        const {notes,tasks}=agentSession().search(args.query,true);
        return copy({notes:notes.slice(0,12).map(sharedNote),tasks:tasks.slice(0,12).map(sharedTask),more:notes.length>12||tasks.length>12});
      });
    tool('project.memory.propose','Add a labeled suggestion','Save an AI summary, hypothesis or todo for review; never replace evidence or user notes.',
      {kind:{type:'string',enum:['hypothesis','summary','todo']},text:{type:'string',maxLength:4000},sourceId:{type:'string'}},
      ['kind','text'],false,args=>{
        if(!['hypothesis','summary','todo'].includes(args.kind))throw Error('AI 只能新建摘要、假设或待办。');
        const n=agentSession().write({kind:args.kind,text:args.text,sourceId:args.sourceId},'agent');
        return {id:n.id,kind:n.kind,origin:n.origin,shared:false};
      });
    tool('project.tasks.statistics','Start a local statistics job','Run read-only, resumable statistics on selected project tables, curves or matrices. Optional columns: stable keys shared by all input tables run select-columns and summary in memory. Reuse requestId for duplicate submissions.',
      {ids:{type:'array',items:{type:'string'},minItems:1,maxItems:32},requestId:{type:'string'},goal:{type:'string',maxLength:180},
        columns:{type:'array',items:{type:'string'},minItems:1,maxItems:128}},
      ['ids','requestId'],false,args=>{
        if(!args.requestId)throw Error('需要请求 ID。');
        return agentSession().tasks.submit({ids:args.ids,columns:args.columns,goal:plain(args.goal||'项目数据统计',180),requestId:args.requestId,shared:true});
      });
    tool('project.tasks.get','Read a shared statistics job','Inspect confirmed outputs and pinned input revisions. Does not advance or repeat the task.',
      {id:{type:'string'},index:{type:'integer',minimum:0}},['id'],true,args=>{
        const t=agentSession().tasks.get(args.id);
        if(!t.shared)throw Error('请先在工作区勾选共享此任务。');
        const index=args.index??0;
        return copy({...sharedTask(t),output:t.type==='statistics'&&Number.isInteger(index)&&index>=0?t.outputs[index]||null:null});
      });
  }
  return {mount,methods,register,projectChanged};
}
function install(deps){
  const service=create(deps);
  window.DKDSCapabilities?.register?.('core','core.ai-workspace',{kind:'service',version:'1.0.0',title:'AI project workspace',
    remote:false,methods:service.methods});
  service.register(window.DKDSKernel);
  window.addEventListener?.('dkds:project-changed',service.projectChanged);
}
module.exports=Object.freeze({create,install});
