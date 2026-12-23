'use strict';
(() => {
  const byId=id=>document.getElementById(id);
  const auth=location.hash.match(/^#view=([a-f0-9]{48})(?:&(mode=project))?$/);
  const wholeProject=Boolean(auth?.[2]);
  let view=auth?.[1]||'';
  let projectId=null,index=null,offset=0,selection='',lastFlow='',workflowPage=null,flowOffset=0;
  history.replaceState(null,'',location.pathname);
  let stopped=false,busy=false,start=0,catalog=null,table=null,shown=null,timer=null;
  const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=String(text);return el;};
  const panel=message=>{byId('status').textContent=message;};
  if(wholeProject){
    byId('table-index').hidden=false;
    byId('workflow-nav').hidden=false;
    byId('intro').textContent='跟随桌面端当前工程。显示当前流程和测试目录，以及已确认公开的现有及后续提交数值表；其他数据不在共享范围内。';
  }
  function clearSamples() {
    byId('samples').replaceChildren();
    byId('prev').disabled=true;byId('next').disabled=true;byId('range').textContent='';shown=null;
  }
  function clear() {
    byId('flows').replaceChildren();clearSamples();
  }
  function unavailableWorkflows() {
    workflowPage=null;flowOffset=0;lastFlow='';
    byId('flows').replaceChildren(node('p','流程目录暂时不可用。'));
    byId('workflows-prev').disabled=true;byId('workflows-next').disabled=true;
    byId('workflow-status').textContent='';
  }
  function unavailableTables() {
    index=null;offset=0;table=null;
    byId('choose-table').replaceChildren();
    byId('tables-prev').disabled=true;byId('tables-next').disabled=true;
    byId('table-status').textContent='数值表目录暂时不可用。';
    clearSamples();
  }
  function stop(message) {
    stopped=true;view='';catalog=null;table=null;index=null;workflowPage=null;selection='';lastFlow='';clear();clearTimeout(timer);panel(message);
    byId('choose-table').replaceChildren();byId('table-index').hidden=true;
    byId('table-status').textContent='';
    byId('workflow-status').textContent='';
    byId('workflow-nav').hidden=true;
  }
  async function read(path) {
    const privateHttps=location.protocol==='https:';
    const fetchRead=()=>fetch(path,{headers:{'X-DKDS-Project-View':view},cache:'no-store',
      signal:AbortSignal.timeout(privateHttps?15000:7000)});
    let r=await fetchRead();
    if(stopped)return null;
    if(privateHttps&&r.status===503&&r.headers.get('Retry-After')==='1'){
      await new Promise(resolve=>setTimeout(resolve,1000));
      if(stopped)return null;
      r=await fetchRead();
    }
    if(stopped)return null;
    if(r.status===403||r.status===404||r.status===410){
      stop('工程共享已停止或浏览器配对已失效。');return null;
    }
    return r.ok?await r.json():null;
  }
  function renderFlows(workflows) {
    const items=[];
    for(const flow of workflows){
      const heading=node('h3',flow.name), list=node('ul');
      for(const test of flow.pages)list.append(node('li',test.name+' · '+test.testType));
      items.push(heading,list);
    }
    byId('flows').replaceChildren(...items);
  }
  function renderRows(page) {
    const h=node('h3',table.name), t=node('table'), head=node('thead'), headers=node('tr'), rows=node('tbody');
    for(const col of table.columns)headers.append(node('th',col.name+(col.unit?' ('+col.unit+')':'')));
    head.append(headers);t.append(head,rows);
    for(const line of page.values) {
      const tr=node('tr');for(const val of line)tr.append(node('td',val===null?'—':val));rows.append(tr);
    }
    const note=table.omittedColumnCount?node('p','未公开或不支持 '+table.omittedColumnCount+' 列；桌面原始数据不变。'):null;
    byId('samples').replaceChildren(h,...(note?[note]:[]),t);
    byId('prev').disabled=start===0;byId('next').disabled=start+100>=table.rowCount;
    byId('range').textContent=table.rowCount?`${start+1}–${start+page.values.length} / ${table.rowCount}`:'暂无测量数据';
  }
  function sameProject(data) {
    if(typeof data?.projectId!=='string'||!data.projectId||projectId!==null&&projectId!==data.projectId){
      stop('共享工程已切换或无法核对，请重新配对。');return false;
    }
    projectId=data.projectId;return true;
  }
  async function readProjectTables() {
    // A stale nonzero cursor must never be read under a new index revision.
    const params=new URLSearchParams({offset});
    if(offset>0&&index)params.set('revision',index.revision);
    let data=await read('/api/desktop-project/index?'+params);
    if(!data&&!stopped&&offset>0){offset=0;data=await read('/api/desktop-project/index?offset=0');}
    if(stopped)return null;
    if(!data?.tables){unavailableTables();return null;}
    if(!sameProject(data))return null;
    index=data;
    const chosen=data.tables.find(t=>JSON.stringify([t.id,t.lifetime])===selection)||data.tables[0]||null;
    const next=chosen?JSON.stringify([chosen.id,chosen.lifetime]):'';
    if(next!==selection){start=0;shown=null;}
    selection=next;
    const select=byId('choose-table');
    const items=data.tables.map((t,i)=>{
      const option=node('option',t.name+' · '+t.rowCount+' 行（'+(offset+i+1)+'）');
      option.value=JSON.stringify([t.id,t.lifetime]);return option;
    });
    select.replaceChildren(...items);select.value=selection;
    byId('tables-prev').disabled=offset===0;byId('tables-next').disabled=data.nextOffset===null;
    byId('table-status').textContent='候选表 '+data.total+' 张；本组未公开或不支持 '+data.omittedTableCount+' 张，已识别旧档 '+data.legacyTableCount+' 张';
    return {projectId:data.projectId,tables:chosen?[chosen]:[],workflows:[]};
  }
  async function readProjectWorkflows() {
    const flowParams=new URLSearchParams({offset:flowOffset});
    if(flowOffset>0&&workflowPage)flowParams.set('revision',workflowPage.revision);
    let flow=await read('/api/desktop-project/workflows?'+flowParams);
    if(!flow&&!stopped&&flowOffset>0){flowOffset=0;flow=await read('/api/desktop-project/workflows?offset=0');}
    if(stopped)return null;
    if(!flow?.rows){
      unavailableWorkflows();
    }else {
      if(!sameProject(flow))return null;
      workflowPage=flow;
      const sig=JSON.stringify([flow.revision,flow.offset]);
      if(sig!==lastFlow){
        const groups=[];
        for(const row of flow.rows){
          let group=groups.at(-1);
          if(group?.id!==row.workflowId){group={id:row.workflowId,name:row.workflowName,pages:[]};groups.push(group);}
          if(row.test)group.pages.push(row.test);
        }
        renderFlows(groups);lastFlow=sig;
      }
      byId('workflows-prev').disabled=flowOffset===0;byId('workflows-next').disabled=flow.nextOffset===null;
      byId('workflow-status').textContent='流程和测试条目 '+flow.total+(flow.omitted?' · 不支持 '+flow.omitted+' 项':'');
    }
  }
  async function sync() {
    if(stopped||busy)return;
    busy=true;
    try {
      // Workflow edits and committed results refresh independently; each response is
      // still served by the same paired native owner. Do not parallelize native tickets.
      if(wholeProject){
        try{await readProjectWorkflows();}catch{if(!stopped)unavailableWorkflows();}
        if(stopped)return;
      }
      const c=wholeProject?await readProjectTables():await read('/api/desktop-project');
      if(stopped)return;
      if(!c?.tables?.length){
        if(wholeProject)table=null;
        if(wholeProject){clearSamples();panel(c?'本组没有公开数值表，请查看其他组。':'数值表暂时不可用，正在重试…');}
        else{clear();panel('已共享工程或数据暂时不可用，正在重新核对…');}
        return;
      }
      table=c.tables[0];
      if(!catalog||catalog.projectId!==c.projectId)start=0;
      catalog=c;
      if(start>=table.rowCount)start=Math.max(0,Math.floor((table.rowCount-1)/100)*100);
      if(!wholeProject)renderFlows(catalog.workflows||[]);
      const identity=JSON.stringify([table.id,table.lifetime,table.revision,start]);
      if(shown!==identity) {
        const q=new URLSearchParams({id:table.id,revision:table.revision,start,limit:100});
        if(wholeProject)q.set('lifetime',table.lifetime);
        let page;
        try{page=await read('/api/desktop-project/rows?'+String(q).replaceAll('+','%20'));}
        catch{
          if(!wholeProject)throw new Error('row fetch failed');
          if(!stopped){clearSamples();panel('数值表数据暂时不可用，正在重试…');}
          return;
        }
        if(stopped)return;
        if(page?.artifactId!==table.id||page.revision!==table.revision||page.start!==start){
          if(wholeProject)clearSamples();else{clear();lastFlow='';}
          panel('数据刚刚更新，正在重新核对…');return;
        }
        renderRows(page);shown=identity;
      } else {
        // The test/workflow may be renamed without altering any measurement.
        // Keep the verified rows and refresh only their already-public title.
        const heading=byId('samples').children[0];
        if(heading&&heading.textContent!==table.name)heading.textContent=table.name;
      }
      panel(wholeProject&&!workflowPage?'已连接桌面端 · 数值表只读，流程暂时不可用':'已连接桌面端 · 只读');
    } catch { if(!stopped){
      if(wholeProject){unavailableTables();panel('数值表暂时不可用，正在重试…');}
      else{clear();lastFlow='';panel('暂时无法跟随桌面端，正在重试…');}
    } }
    finally {busy=false;if(!stopped){clearTimeout(timer);timer=setTimeout(sync,3500);}}
  }
  byId('workflows-prev').onclick=()=>{if(!busy&&flowOffset>0){flowOffset=Math.max(0,flowOffset-32);void sync();}};
  byId('workflows-next').onclick=()=>{if(!busy&&workflowPage?.nextOffset!=null){flowOffset=workflowPage.nextOffset;void sync();}};
  byId('choose-table').onchange=event=>{if(!busy){selection=event.target.value;start=0;shown=null;void sync();}};
  byId('tables-prev').onclick=()=>{if(!busy&&offset>0){offset=Math.max(0,offset-8);void sync();}};
  byId('tables-next').onclick=()=>{if(!busy&&index?.nextOffset!=null){offset=index.nextOffset;void sync();}};
  byId('prev').onclick=()=>{if(!busy&&table){start=Math.max(0,start-100);void sync();}};
  byId('next').onclick=()=>{if(!busy&&table&&start+100<table.rowCount){start+=100;void sync();}};
  byId('leave').onclick=async()=>{
    const leave=byId('leave');
    if(leave.disabled)return;
    leave.disabled=true;
    stop('本页已清空，正在确认退出…');
    const send=()=>fetch('/api/logout',{method:'POST',credentials:'same-origin',cache:'no-store',
      redirect:'error',signal:AbortSignal.timeout(8000)});
    try{
      let response=await send();
      if(response.status===503&&response.headers.get('Retry-After')==='1'){
        await new Promise(resolve=>setTimeout(resolve,1000));
        response=await send();
      }
      if(response.status===200){panel('已退出当前工程。');return;}
    }catch{}
    // Allow a deliberate retry from the cleared page; never imply remote
    // revocation succeeded after a timeout, disconnect or non-200 response.
    leave.disabled=false;
    panel('本页已清空；服务器未确认退出，请在桌面停止共享。');
  };
  if(view)void sync();else stop('请先在 DKDS 桌面端选择“共享当前工程”。');
})();
