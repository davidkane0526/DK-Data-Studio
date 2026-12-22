'use strict';
(() => {
  const byId=id=>document.getElementById(id);
  let view=location.hash.match(/^#view=([a-f0-9]{48})$/)?.[1]||'';
  history.replaceState(null,'',location.pathname);
  let stopped=false,busy=false,start=0,catalog=null,table=null,shown=null,timer=null;
  const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=String(text);return el;};
  const panel=message=>{byId('status').textContent=message;};
  function clear() {
    byId('flows').replaceChildren();byId('samples').replaceChildren();
    byId('prev').disabled=true;byId('next').disabled=true;byId('range').textContent='';shown=null;
  }
  function stop(message) {
    stopped=true;view='';catalog=null;table=null;clear();clearTimeout(timer);panel(message);
  }
  async function read(path) {
    const r=await fetch(path,{headers:{'X-DKDS-Project-View':view},cache:'no-store',signal:AbortSignal.timeout(7000)});
    if(r.status===403||r.status===404){stop('工程共享已停止或浏览器配对已失效。');return null;}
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
    byId('samples').replaceChildren(h,t);
    byId('prev').disabled=start===0;byId('next').disabled=start+100>=table.rowCount;
    byId('range').textContent=table.rowCount?`${start+1}–${start+page.values.length} / ${table.rowCount}`:'暂无测量数据';
  }
  async function sync() {
    if(stopped||busy)return;
    busy=true;
    try {
      const c=await read('/api/desktop-project');
      if(stopped)return;
      if(!c?.tables?.length){clear();panel('已共享工程或数据暂时不可用，正在重新核对…');return;}
      table=c.tables[0];
      if(!catalog||catalog.projectId!==c.projectId)start=0;
      catalog=c;
      if(start>=table.rowCount)start=Math.max(0,Math.floor((table.rowCount-1)/100)*100);
      renderFlows(catalog.workflows||[]);
      const identity=JSON.stringify([table.id,table.revision,start]);
      if(shown!==identity) {
        const q=new URLSearchParams({id:table.id,revision:table.revision,start,limit:100});
        const page=await read('/api/desktop-project/rows?'+String(q).replaceAll('+','%20'));
        if(stopped)return;
        if(page?.artifactId!==table.id||page.revision!==table.revision||page.start!==start){
          clear();panel('数据刚刚更新，正在重新核对…');return;
        }
        renderRows(page);shown=identity;
      }
      panel('已连接桌面端 · 只读');
    } catch { if(!stopped){clear();panel('暂时无法跟随桌面端，正在重试…');} }
    finally {busy=false;if(!stopped){clearTimeout(timer);timer=setTimeout(sync,3500);}}
  }
  byId('prev').onclick=()=>{if(!busy&&table){start=Math.max(0,start-100);void sync();}};
  byId('next').onclick=()=>{if(!busy&&table&&start+100<table.rowCount){start+=100;void sync();}};
  byId('leave').onclick=()=>{
    stop('已退出当前工程。');
    void fetch('/api/logout',{method:'POST',cache:'no-store'}).catch(()=>{});
  };
  if(view)void sync();else stop('请先在 DKDS 桌面端选择“共享当前工程”。');
})();
