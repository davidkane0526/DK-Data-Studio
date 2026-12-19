'use strict';
// The host dialog uses only shared semantic surfaces. Dynamic labels and
// server replies are text nodes, not HTML or executable templates.
const kinds={instruction:'说明',summary:'摘要',hypothesis:'假设',decision:'决定',todo:'待办'};
const states={queued:'排队中',validating:'核对输入',running:'执行中',waiting:'等待云端',completed:'已完成',
  failed:'失败',cancelled:'已取消',interrupted:'已中断','requires-user':'需要确认'};
const origin={user:'用户',agent:'AI 草稿',inherited:'继承',journal:'日志摘要'};
function open(s,onRetrieved=null){
  if(s.close)return;
  const d=s.window.document,focus=d.activeElement;
  const el=(tag,cls='',value='')=>{
    const node=d.createElement(tag);
    if(cls)node.className=cls;
    if(value!==undefined)node.textContent=value;
    return node;
  };
  // These are real host Unit scopes, not a copy of plugin CSS. The row scope
  // is discarded on refresh so live task updates cannot retain detached Units.
  const createScope=part=>s.window.DKDSUI.createScope('@core/ai-workspace/'+part);
  const scope=createScope('dialog'),units=scope.unitTemplates;
  let viewScope=null,rowScope=null,drawing=units;
  function nextView(){
    rowScope?.dispose();rowScope=null;viewScope?.dispose();
    viewScope=createScope('view');drawing=viewScope.unitTemplates;
  }
  // identity-flex preserves explicit alignment in this Core; row-wrap's
  // shorthand cleanup can erase align-items in Chromium. No private CSS.
  const line=(...nodes)=>drawing.layout.create(null,{variant:'identity',geometry:{
    display:'flex',flexWrap:'wrap',alignItems:'center',gap:'7px',minWidth:'0'
  },content:nodes});
  const temp=()=>el('div');
  const text=value=>el('p','dkds-dialog-message',value);
  const field=(label,spec={})=>drawing.field.create(temp(),{label,...spec});
  const button=(title,fn,key='',{disabled=()=>false,variant=''}={})=>{
    const invoke=async({button:b})=>{
      if(b.disabled||disabled())return;
      b.disabled=true;b.setAttribute('aria-busy','true');
      try{if(s.current())await fn();}
      catch(error){notice(String(error.message||'操作失败。'));}
      finally{b.removeAttribute('aria-busy');b.disabled=disabled();}
    };
    const b=drawing.action.create(temp(),{id:key||title,label:title,direct:true,variant,
      enabled:!disabled(),onInvoke:invoke}).button;
    if(key)b.dataset.aiAction=key;
    return b;
  };
  const check=(label,checked,onchange)=>drawing.check.create(temp(),{
    label,checked,onChange:event=>onchange(event.target.checked)
  });
  const options=entries=>entries.map(([value,label])=>({value,label}));
  const detail=(label,...nodes)=>{
    const details=el('details','dkds-dialog-details');details.append(el('summary','dkds-dialog-message',label),...nodes);
    return details;
  };
  const root=el('div','dkds-dialog-overlay'),panel=el('section','dkds-dialog');
  root.id='dkdsAiWorkspace';root.dataset.dkdsOverlayStack='foreground';root.dataset.dkdsOverlayEffect='dim';
  panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');
  panel.dataset.dkdsDialogSize='comfortable';panel.setAttribute('aria-label','项目记忆与任务');
  const header=el('header','dkds-dialog-header'),title=el('div','dkds-dialog-title-wrap');
  title.append(el('strong','dkds-dialog-title','项目记忆与任务'),el('span','dkds-dialog-subtitle',s.archiveName()));
  const body=el('div','dkds-dialog-body'),content=units.layout.create(body,{variant:'stack-comfortable'});
  const nav=units.layout.create(content,{variant:'identity',geometry:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',minWidth:'0'}}),message=text(''),
    view=units.layout.create(content,{variant:'stack'});
  body.dataset.dkdsMaterialContent='true';message.setAttribute('role','status');message.hidden=true;
  const notice=msg=>{message.textContent=msg;message.hidden=!msg;};
  let screen='notes',selected=new Set(),filter='',drawRows=null;
  const tabIds=['notes','tasks'],tabName={notes:'笔记',tasks:'任务'};
  const tabs=units.tabs.create(nav,{variant:'compact',items:tabIds.map(id=>({
    id:'dkdsAiWorkspaceTab-'+id,label:tabName[id],selected:id==='notes',
    dataset:{aiAction:id},onClick:()=>change(id),attrs:{'aria-controls':'dkdsAiWorkspaceView'}
  }))}).tabs;
  tabs.setAttribute('aria-label','项目记忆与任务');
  // The host dispatches shortcuts in window capture before DOM bubbling.
  // Give only this foreground tablist ownership of the four navigation keys.
  for(const chord of ['ArrowRight','ArrowLeft','Home','End']){
    scope.shortcuts.register('tabs-'+chord,{chord,priority:1000,
      when:({event})=>tabs.contains(event.target)&&event.target.getAttribute('role')==='tab',
      handler:({event})=>{
        const index=tabIds.indexOf(event.target.dataset.aiAction);
        if(index<0)return false;
        const next=chord==='Home'?0:chord==='End'?1:1-index;
        change(tabIds[next]);tabs.children[next].focus();
      }});
  }
  const createSlot=el('div');nav.append(createSlot);view.id='dkdsAiWorkspaceView';view.setAttribute('role','tabpanel');
  function markSection(id){
    for(const tab of tabs.children){
      const active=tab.dataset.aiAction===id;
      tab.setAttribute('aria-selected',String(active));tab.classList.toggle('selected',active);tab.tabIndex=active?0:-1;
    }
    view.setAttribute('aria-labelledby','dkdsAiWorkspaceTab-'+id);
  }
  const unsubscribe=s.observe(()=>{
    if(!s.current())return;
    if(screen==='tasks')drawRows?.();
    if(s.storageError)notice('本机恢复存储不可用，请保存工程。');
  });
  const close=()=>{unsubscribe();rowScope?.dispose();viewScope?.dispose();scope.dispose();
    root.remove();s.close=null;if(focus?.isConnected)focus.focus();};
  s.close=close;
  scope.shortcuts.register('close-dialog',{chord:'Escape',priority:1000,allowTyping:true,
    when:({event})=>root.contains(event.target),handler:close});
  const exit=el('button','dkds-dialog-close','×');exit.type='button';exit.dataset.aiAction='close';
  exit.setAttribute('aria-label','关闭');exit.onclick=close;
  header.append(el('span','dkds-dialog-icon','AI'),title,exit);
  const foot=el('footer','dkds-dialog-footer');
  // Permission takes effect on change. Saving a project is a separate action,
  // and must never imply that permission is persisted or needed for saving.
  const enable=check('本次允许 AI 访问',s.allowAgent,on=>{s.allowAgent=on;});
  const hint=units.note.create(temp(),{tagName:'span',variant:'meta',text:'可查看已共享项、写入草稿并启动本地统计。'});
  hint.id='dkdsAiWorkspacePermissionHint';enable.input.setAttribute('aria-describedby',hint.id);
  const permission=units.layout.create(null,{variant:'stack-compact',tagName:'span'});
  permission.append(el('strong','','本次允许 AI 访问'),hint);
  enable.label.replaceChildren(permission);enable.input.setAttribute('aria-label','本次允许 AI 访问');
  const save=button('保存工程',async()=>notice(await s.saveProject()?'已保存工程。':'未保存工程。'),'save-project');
  save.title='保存工程';save.setAttribute('aria-label','保存工程');
  // Retain the stock dialog/footer outer geometry. The inner Unit rail spans
  // the footer; its wrapping label has its own track and never squeezes Save.
  units.layout.apply(foot,{variant:'content-actions'});
  foot.append(enable.element,save);content.insertBefore(message,view);panel.append(header,body,foot);root.append(panel);
  root.onkeydown=event=>{
    if(event.key!=='Tab')return;
    const items=[...root.querySelectorAll('button,input,textarea,select,summary')].filter(n=>!n.disabled&&n.tabIndex!==-1&&n.getClientRects().length);
    if(event.shiftKey&&d.activeElement===items[0]){event.preventDefault();items.at(-1)?.focus();}
    if(!event.shiftKey&&d.activeElement===items.at(-1)){event.preventDefault();items[0]?.focus();}
  };
  const resourceOptions=()=>s.resources().map(a=>[a.id,(a.name||a.id)+' · r'+a.artifactRevision]);
  function change(next){
    const returning=['editing','new','response'].includes(screen);
    nextView();screen=next;drawRows=null;selected.clear();filter='';view.replaceChildren();body.scrollTop=0;
    markSection(next);
    createSlot.replaceChildren(screen==='notes'?button('新建笔记',()=>editor(),'new-note'):button('新建统计',()=>newJob(),'new-job'));
    notice(s.storageError?'本机恢复存储不可用，请保存工程。':s.recovered?'已找回本机较新的任务记录，未自动重启。':'');
    const placeholder=screen==='notes'?'搜索内容、类型或来源 ID':'按任务名称、步骤或 ID 搜索';
    const searchField=field('搜索',{inputType:'search',placeholder,onInput:event=>{filter=event.target.value;drawRows();}});
    const rows=el('div'),actions=line(),selectionCount=units.note.create(temp(),{variant:'meta',text:'已选 0 项'});
    selectionCount.setAttribute('role','status');actions.setAttribute('role','group');actions.setAttribute('aria-label','所选记录');
    const hasNone=()=>selected.size===0;
    const exportSelected=button('导出选中',async()=>{
      const names=screen==='notes'?{noteIds:[...selected]}:{taskIds:[...selected]};
      notice(await s.exportData(names)?'已导出所选内容。':'未保存文件。');
    },'export',{disabled:hasNone,variant:'quiet'});
    actions.append(selectionCount,exportSelected);
    view.append(searchField.element,actions);
    function syncSelected(){
      selectionCount.textContent='已选 '+selected.size+' 项';
      for(const action of actions.querySelectorAll('button'))action.disabled=hasNone()||action.getAttribute('aria-busy')==='true';
    }
    if(screen==='notes'){
      actions.append(button('复制到其他工程',()=>{
        const count=s.stage([...selected]);
        notice('已选 '+count+' 条。请切换目标工程，再打开此处确认。只复制文字和来源，不复制文件、任务或授权。');
      },'copy',{disabled:hasNone,variant:'quiet'}));
      const transfer=s.transfer();
      if(transfer.length){
        view.append(detail('待继承笔记预览 · '+transfer.length,el('pre','',transfer.map(n=>kinds[n.kind]+'：'+n.text).join('\n'))),
          line(button('确认导入 '+transfer.length+' 条',()=>{s.inherit();change('notes');},'inherit'),
            button('放弃',()=>{s.clearTransfer();change('notes');})));
      }
      const journal=s.journal();
      if(journal?.checkpoint||journal?.runs?.length){
        const summary=detail('查看项目工作流日志',el('pre','',journal.checkpoint||'无摘要'));
        if(journal.checkpoint)summary.append(button('从摘要新建笔记',()=>editor({text:journal.checkpoint,kind:'summary',origin:'journal'})));
        for(const run of journal.runs)summary.append(text(run.id+' · '+run.state));
        view.append(summary);
      }
    }else view.append(text('本地任务只在宿主运行时推进。中断后从未确认的步骤继续，不会重启设备。'));
    view.append(rows);
    drawRows=()=>{
      const list=s.search(filter)[screen],opened=new Set([...rows.querySelectorAll('details[open]')].map(row=>row.dataset.id));
      rowScope?.dispose();rowScope=null;rows.replaceChildren();syncSelected();
      if(!list.length){
        const title=filter?'没有匹配的记录':screen==='notes'?'暂无笔记':'暂无任务';
        const hint=filter?'试试其他关键词，或清空搜索查看全部记录。':
          screen==='notes'?'新建笔记，记录想法或关联项目数据。':'新建统计，按表处理项目数据。';
        const empty=units.emptyState.create(rows,{});
        empty.element.append(el('strong','',title),units.note.create(temp(),{variant:'meta',text:hint}));
        return;
      }
      rowScope=createScope('rows');drawing=rowScope.unitTemplates;
      for(const item of list){
        const isTask=screen==='tasks';
        const label=isTask?states[item.status]+' · '+item.goal+' · '+item.step:
          kinds[item.kind]+' · '+(origin[item.origin]||'记录')+' · '+item.text.slice(0,64);
        const row=detail(label);row.dataset.id=item.id;row.open=opened.has(item.id);
        const choose=check('选中',selected.has(item.id),on=>{if(on)selected.add(item.id);else selected.delete(item.id);syncSelected();});
        row.append(line(choose.element,el('span','dkds-meta',new Date(item.updatedAt).toLocaleString())));
        if(isTask)showTask(row,item);
        else{
          row.append(el('pre','',item.text));
          if(item.source)row.append(text('来源 '+item.source.id+' · r'+item.source.artifactRevision+
            (s.store.fingerprint(item.source.id)===item.source.fingerprint?'':' · 已变更或删除')));
          if(item.from)row.append(text('原工程 '+item.from.projectId+' · '+(origin[item.from.origin]||'记录')+' r'+item.from.revision));
          if(item.taskId)row.append(text('任务 '+item.taskId));
          row.append(line(button('编辑',()=>editor(item),'edit'),button('删除',()=>{s.removeNote(item.id,item.revision);selected.delete(item.id);drawRows();},'delete-note'),
            text(item.shared?'已共享给 AI':'仅本地')));
        }
        rows.append(row);
      }
      drawing=viewScope.unitTemplates;
    };
    drawRows();
    // A committed/cancelled editor has removed its focused control. Keep Tab
    // inside the foreground dialog, without stealing focus from a clicked tab.
    if(returning&&!root.contains(d.activeElement))createSlot.firstElementChild?.focus();
  }
  function editor(item={}){
    nextView();drawRows=null;screen='editing';markSection(item.taskId&&!item.id?'tasks':'notes');
    view.replaceChildren();createSlot.replaceChildren();notice('');
    const kind=field('类型',{kind:'select',options:options(Object.entries(kinds)),value:item.kind||'instruction'}),
      contents=field('内容',{kind:'textarea',value:item.text||'',attributes:{rows:5,maxlength:4000}});
    const resources=field('关联数据（只保存版本引用）',{kind:'select',options:options([['','无'],...resourceOptions()]),value:item.source?.id}),
      tasks=field('关联任务',{kind:'select',options:options([['','无'],...s.model.tasks.map(t=>[t.id,t.goal+' · '+t.step])]),value:item.taskId});
    let shared=!!item.shared;
    const share=check('允许 AI 检索此笔记',shared,on=>{shared=on;});
    view.append(kind.element,contents.element,resources.element,tasks.element,share.element,line(button('保存笔记',()=>{
        s.write({id:item.id,revision:item.revision,kind:kind.control.value,text:contents.control.value,
          shared,sourceId:resources.control.value,taskId:tasks.control.value},item.origin||'user');change('notes');
      },'save-note'),button('取消',()=>change('notes'))));
    contents.control.focus();
  }
  function newJob(){
    nextView();drawRows=null;screen='new';markSection('tasks');view.replaceChildren();createSlot.replaceChildren();notice('');
    const goal=field('任务名称',{placeholder:'项目数据统计',attributes:{maxlength:180}});
    const ids=new Set(),choices=resourceOptions(),columns=new Set(),columnPanel=el('div');
    function refreshColumns(){
      columns.clear();columnPanel.replaceChildren();
      const metadata=[...ids].map(id=>s.store.columnMetadata(id));
      if(!metadata.length||metadata.some(c=>!c))return;
      const common=metadata[0].filter(c=>metadata.every(row=>row.filter(x=>x.key===c.key).length===1));
      if(!common.length)return;
      const details=detail('选列工作流（留空统计全部）');
      for(const c of common)details.append(check(c.name+' · '+c.key,false,on=>on?columns.add(c.key):columns.delete(c.key)).element);
      columnPanel.append(details);
    }
    view.append(goal.element,text('按选择顺序统计完整数据，保留原表和每一步结果。'));
    if(!choices.length)view.append(text('请先在当前工程导入数据表、曲线或矩阵。'));
    for(const [id,label] of choices)view.append(check(label,false,on=>{if(on)ids.add(id);else ids.delete(id);refreshColumns();}).element);
    view.append(columnPanel);
    const run=async oneStep=>{await s.submit({goal:goal.control.value,ids:[...ids],columns:columns.size?[...columns]:null,oneStep});change('tasks');};
    view.append(line(button('执行全部',()=>run(false),'run'),button('单步执行',()=>run(true),'step'),button('取消',()=>change('tasks'))));
    goal.control.focus();
  }
  function showTask(row,t){
    const controls=line(),local=t.type==='statistics',busy=['running','validating','queued'].includes(t.status);
    if(t.inputs.length){
      if(local){
        const progress=el('progress');progress.max=t.inputs.length;progress.value=t.outputs.length;
        row.append(line(progress,text(t.outputs.length+' / '+t.inputs.length)));
      }
      row.append(text('来源：'+t.inputs.map(r=>r.id+' · r'+r.artifactRevision).join('，')));
    }
    if(t.error)row.append(text(t.error));
    if(local&&busy)controls.append(button('暂停',()=>s.tasks.stop(t.id,true),'pause'));
    if(local&&!['completed','cancelled'].includes(t.status)){
      if(!busy)controls.append(button('继续',()=>s.tasks.resume(t.id),'resume'),button('下一步',()=>s.tasks.resume(t.id,true),'next-step'));
      controls.append(button('取消任务',()=>s.tasks.stop(t.id),'cancel'));
    }
    if(local&&!busy||t.type==='continuation'&&!busy&&t.inputs.length){
      controls.append(button('按当前版本重算',async()=>{
        await s.submit({goal:t.goal,columns:t.template?.columns,ids:t.inputs.map(i=>i.id)});change('tasks');
      },'repeat'));
    }
    if(t.type==='response'&&!t.resume)row.append(text('没有收到云端任务编号。可能已提交，不会自动重发，也无法查询或远程取消。'));
    if(t.type==='response'&&t.resume){
      row.append(text('云端 ID：'+t.externalRunId));
      if(busy)controls.append(button('停止等待',()=>s.tasks.stopQuery(t.id),'stop-query'));
      if(!busy)controls.append(button('查询结果',async()=>{
        const r=await s.tasks.remote(t.id);
        if(r&&s.current())remoteView(t,r);
      },'retrieve'));
      if(!busy&&!['cancelled','completed'].includes(t.status))
        controls.append(button('取消云端任务',()=>s.tasks.remote(t.id,'cancel'),'cancel-remote'));
    }
    if(!busy)controls.append(button('关联笔记',()=>editor({taskId:t.id}),'annotate'),
      button('删除记录',()=>{selected.delete(t.id);return s.tasks.remove(t.id);},'remove-task'));
    row.append(controls,check('允许 AI 检索此任务',!!t.shared,on=>s.shareTask(t.id,on)).element);
    if(t.outputs.length)row.append(detail('已确认结果 · '+t.outputs.length,el('pre','',JSON.stringify(t.outputs,null,2))));
    row.append(detail('步骤与恢复记录',el('pre','',t.id+'\n'+t.log.map(l=>new Date(l.at).toLocaleTimeString()+' '+l.step+(l.error?' · '+l.error:'')).join('\n'))));
  }
  function remoteView(task,result){
    if(!root.isConnected)return;
    if(result.result?.status==='completed')onRetrieved?.(result.result);
    nextView();drawRows=null;screen='response';markSection('tasks');createSlot.replaceChildren();view.replaceChildren(text('服务状态：'+states[result.status]+' · '+task.externalRunId),
      text(result.result?.files?.length?'结果文件可在 AI 聊天中下载。回复不会自动保存到工程。':'回复不会自动保存到工程。'),text(result.text||'暂无可显示文本。'),
      button('返回任务',()=>change('tasks'),'back-to-tasks'));
    view.querySelector('[data-ai-action=back-to-tasks]')?.focus();
  }
  s.window.DKDSMaterialSurface?.apply?.(panel,'elevated');
  d.body.append(root);change('notes');exit.focus();
}
module.exports=Object.freeze({open});
