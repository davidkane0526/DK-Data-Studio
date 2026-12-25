'use strict';
const {createPairedProjectSession}=require('./paired-project-session');
// Availability is a read-only native status query. A cold owner can reject
// once while Chromium is still mounting the actual main document. Retry
// only while the user has explicitly opened the existing LAN surface.
function createAvailabilityRetry(probe,{setTimer=setTimeout,clearTimer=clearTimeout}={}){
  const delays=[200,500,1000,2000,4000];
  let opened=false,closed=false,index=0,timer=null;
  function settled(){if(timer!==null){clearTimer(timer);timer=null;}}
  function setVisible(value){
    if(closed||opened===value)return;
    opened=value;settled();index=0;
    if(opened)void probe();
  }
  function failed(){
    if(!opened||closed||timer!==null||index>=delays.length)return;
    timer=setTimer(()=>{timer=null;if(opened&&!closed)void probe();},delays[index++]);
  }
  function close(){closed=true;opened=false;settled();}
  return Object.freeze({setVisible,failed,settled,close});
}
function mountPairedProjectView({doc=globalThis.document,api,peerApi,ensureVisible=()=>{},copyText=()=>{},setStatus=()=>{}}={}){
  const get=id=>doc.getElementById('pairedProject'+id);
  const openButton=doc.getElementById('lanProjectPeerBtn'),panel=get('Panel');
  if(!openButton||!panel||typeof api?.pairedProject!=='function'||typeof peerApi?.pairedPeer!=='function')
    return Object.freeze({refreshAvailability:async()=>false});
  let supported=false,unsupported=false,checking=null,cards={},connection={},pending=false,visible=false,timer=null,failures=0,uiEpoch=0;
  const invoke=(request,event)=>api.pairedProject(request,event);
  const availabilityRetry=createAvailabilityRetry(()=>refreshAvailability());
  const short=id=>typeof id==='string'&&id.length>24?id.slice(0,17)+'…':String(id||'—');
  const txt=(id,value)=>{const el=get(id);if(el)el.textContent=String(value??'');};
  const selected=(id,rows)=>rows?.[Number(get(id).value)]||null;
  const make=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=String(text);return el;};
  function setOptions(id,rows,key,label,placeholder){
    const el=get(id),before=el._pairedKeys?.[Number(el.value)];
    const keys=rows.map(key),opts=[make('option',placeholder)];
    opts[0].value='';
    rows.forEach((row,i)=>{const option=make('option',label(row));option.value=String(i);option.title=String(key(row));opts.push(option);});
    el.replaceChildren(...opts);el._pairedKeys=keys;
    const match=keys.indexOf(before);el.value=match>=0?String(match):rows.length===1?'0':'';
  }
  function peer(){return get('Device').value===''?null:selected('Device',cards.peers);}
  function iface(){return get('Interface').value===''?null:selected('Interface',cards.interfaces);}
  function port(){const n=Number(get('Port').value);return Number.isInteger(n)&&n>=1024&&n<=65535&&n!==8766?n:null;}
  function paint(){
    const p=peer(),i=iface(),ready=cards.initialized===true;
    get('SelectedFingerprint').value=p?.fingerprint||'';
    get('Fingerprint').value=cards.ownFingerprint||'';
    txt('ShareState',connection.sharing?'共享中 · '+connection.sharing.address+' · '+short(connection.sharing.peer):'未共享');
    txt('ViewState',connection.view?(connection.view.connected?'已连接 · ':'等待数据 · ')+connection.view.address+' · '+short(connection.view.peer):'未查看');
    const enabled={Initialize:!ready,Copy:!!cards.ownCard,Pair:ready,Revoke:!!p,
      Share:!!p&&!!i&&!!port(),Receive:!!p&&!!i&&!!port()&&!!get('Target').value.trim(),
      StopShare:!!connection.sharing,CloseView:!!connection.view,Refresh:true};
    for(const [id,value] of Object.entries(enabled))get(id).disabled=pending||!supported||!value;
    for(const id of ['Device','Interface','Target','Port','Card'])get(id).disabled=pending;
    get('PairDetails').classList.toggle('hidden',!supported);
    get('ViewArea').classList.toggle('hidden',!connection.view);
  }
  function renderTable(id,rows){
    const body=get(id);body.replaceChildren(...rows.map(row=>{
      const tr=make('tr');for(const v of row)tr.append(make('td',v===null?'':v));return tr;
    }));
  }
  function render(snapshot){
    const idx=snapshot?.index,flow=snapshot?.workflows,table=snapshot?.selected,rows=snapshot?.rows;
    txt('ProjectTitle',idx?'当前工程':'等待工程数据');
    txt('IndexCount',idx?String(idx.total)+' 张表':'—');
    txt('IndexPage',idx?(idx.total?String(idx.offset+1)+'–'+String(Math.min(idx.total,idx.nextOffset??idx.total))+' / '+idx.total:'0'):'—');
    txt('WorkflowPage',flow?(flow.total?String(flow.offset+1)+'–'+String(Math.min(flow.total,flow.nextOffset??flow.total))+' / '+flow.total:'0'):'—');
    const options=[make('option','选择数值表')];options[0].value='';
    (idx?.tables||[]).forEach((header,i)=>{const el=make('option',header.name);el.value=String(i);options.push(el);});
    const tableEl=get('Table');tableEl.replaceChildren(...options);
    const at=table?(idx?.tables||[]).findIndex(t=>sameRenderedHeader(t,table)):-1;
    tableEl.value=at>=0?String(at):'';
    tableEl.disabled=!idx?.tables?.length;
    renderTable('WorkflowBody',(flow?.rows||[]).map(row=>[row.workflowName,row.test?.name||'',row.test?.testType||'']));
    const head=get('DataHead');head.replaceChildren(...(table?.columns||[]).map(col=>make('th',col.unit?col.name+' ('+col.unit+')':col.name)));
    renderTable('DataBody',rows?.values||[]);
    txt('RowsPage',rows&&table?(table.rowCount?String(rows.start+1)+'–'+String(rows.start+rows.values.length)+' / '+table.rowCount:'0'):'—');
    get('IndexPrev').disabled=!(idx?.offset>0);get('IndexNext').disabled=idx?.nextOffset==null;
    get('WorkflowPrev').disabled=!(flow?.offset>0);get('WorkflowNext').disabled=flow?.nextOffset==null;
    get('RowsPrev').disabled=!(rows?.start>0);
    get('RowsNext').disabled=!(rows&&table&&rows.start+rows.values.length<table.rowCount);
  }
  function sameRenderedHeader(a,b){return a?.id===b?.id&&a?.lifetime===b?.lifetime&&a?.revision===b?.revision;}
  const session=createPairedProjectSession({
    invoke:request=>invoke(request),
    render,
    report:()=>{connection={...connection,view:connection.view?{...connection.view,connected:false}:null};txt('ViewState','工程暂不可读取');}
  });
  function stopTimer(){if(timer!==null){clearTimeout(timer);timer=null;}}
  function schedule(delay=1500){
    stopTimer();if(!visible||!session.isActive())return;
    timer=setTimeout(()=>void poll(),delay);
  }
  async function poll(){
    timer=null;const token=uiEpoch;if(!visible||pending||!session.isActive()){if(visible&&session.isActive())schedule(1500);return;}
    try{
      const state=await invoke({action:'status'});
      if(token!==uiEpoch||!visible||!session.isActive())return;
      if(state?.supported!==true)throw Error();
      connection=state;
      if(!state.view){session.pause();paint();return;}
      const ok=await session.refresh();
      if(token!==uiEpoch||!visible)return;
      failures=ok?0:Math.min(failures+1,4);
      if(ok&&connection.view)connection={...connection,view:{...connection.view,connected:true}};
      paint();
    }catch{
      if(token!==uiEpoch||!visible)return;
      failures=Math.min(failures+1,4);session.pause();session.start(false);txt('ViewState','工程暂不可读取');
    }
    if(visible&&session.isActive())schedule(failures?Math.min(6000,1500*(failures+1)):1500);
  }
  function applyCards(next){
    if(next?.supported!==true)throw Error('配对设备设置不可用');
    cards=next;
    setOptions('Device',next.peers||[],row=>row.id,row=>short(row.id),'选择设备');
    setOptions('Interface',next.interfaces||[],row=>row.index+':'+row.address,row=>row.name+' · '+row.address,'选择接口');
    if(!next.peers?.length)get('PairDetails').open=true;
  }
  async function refreshCards(){applyCards(await peerApi.pairedPeer({action:'status'}));}
  async function refreshStatus(){
    const status=await invoke({action:'status'});
    supported=status?.supported===true;connection=supported?status:{};
    openButton.classList.toggle('hidden',!supported);
    if(connection.view&&!session.isActive()){session.start(false);schedule(0);}
    else if(!connection.view){stopTimer();session.pause();}
    paint();return supported;
  }
  async function refreshAvailability(){
    if(pending||unsupported)return supported;
    if(checking)return checking;
    checking=Promise.resolve().then(async()=>{
      try{
        const status=await invoke({action:'status'});
        if(status?.supported===true||status?.supported===false){
          supported=status.supported;unsupported=!supported;availabilityRetry.settled();
          openButton.classList.toggle('hidden',!supported);return supported;
        }
        availabilityRetry.failed();return supported;
      }catch{
        // A transient IPC/owner-readiness rejection is not an authoritative
        // unsupported platform. Keep any previously confirmed capability.
        openButton.classList.toggle('hidden',!supported);availabilityRetry.failed();return supported;
      }
      finally{checking=null;}
    });return checking;
  }
  async function open(){
    if(!supported&&!await refreshAvailability())return;
    if(visible){await hide();return;}
    uiEpoch++;visible=true;panel.classList.remove('hidden');ensureVisible(panel);pending=true;paint();
    try{await refreshCards();await refreshStatus();}
    catch(error){setStatus(error?.message||'配对设备不可用');}
    finally{pending=false;paint();if(connection.view)schedule(0);}
  }
  async function hide(){
    uiEpoch++;visible=false;stopTimer();session.pause();panel.classList.add('hidden');
    // Sharing deliberately continues. A retained native receiver can be
    // resumed without another confirmation; explicit CloseView revokes it.
  }
  function requestFor(action){
    const p=peer(),i=iface(),n=port();
    if(!p||!i||!n||!Number.isSafeInteger(cards.revision)||cards.revision<0)throw Error('请选择设备、接口和端口');
    const request={action,peer:p.id,fingerprint:p.fingerprint,revision:cards.revision,index:i.index,address:i.address,port:n};
    if(action==='receive'){request.target=get('Target').value.trim();if(!request.target)throw Error('请输入对方 IPv4');}
    return request;
  }
  async function run(action,event){
    if(pending)return;
    uiEpoch++;pending=true;stopTimer();paint();
    try{
      if(action==='refresh'){await refreshCards();await refreshStatus();}
      else if(action==='copy'){if(cards.ownCard)await copyText(cards.ownCard,'本机配对卡');}
      else if(['initialize','pair','revoke'].includes(action)){
        if(action==='pair'||action==='revoke')session.pause();
        const request={action};
        if(action==='pair'){request.card=get('Card').value.trim();if(!request.card)throw Error('请粘贴对方配对卡');}
        if(action==='revoke'){const p=peer();if(!p)throw Error('请选择设备');Object.assign(request,{peer:p.id,fingerprint:p.fingerprint,revision:cards.revision});}
        const updated=await peerApi.pairedPeer(request);
        if(updated?.supported!==true)throw Error('配对操作未完成');
        // A canceled native pairing returns the unchanged durable book.
        // Keep the user's pasted draft unless the revision actually changed.
        if(action==='pair'&&updated.revision!==cards.revision)get('Card').value='';
        applyCards(updated);await refreshStatus();
      }else{
        const wasView=connection.view;
        if(action==='receive'||action==='close_view')session.pause();
        const request=['share','receive'].includes(action)?requestFor(action):{action};
        const status=await invoke(request,event);
        if(status?.supported!==true)throw Error('工程连接未完成');
        connection=status;
        if(action==='receive'&&status.view){
          // Native same active view is idempotent; a changed/renewed view
          // must never reuse the renderer's previous project or selection.
          const same=wasView?.connected&&status.view.connected&&wasView.address===status.view.address&&wasView.peer===status.view.peer;
          session.start(!same);
        }else if(!status.view){session.pause();session.reset();}
        else if(!session.isActive())session.start(false);
        paint();
      }
    }catch(error){
      setStatus(error?.message||'操作未完成');
      if(connection.view&&!session.isActive())session.start(false);
    }finally{pending=false;paint();if(visible&&session.isActive())schedule(0);}
  }
  openButton.onclick=()=>void open();get('CloseBtn').onclick=()=>void hide();
  // Only the explicitly opened LAN surface probes support; no startup peer
  // or status queries on ordinary Electron/Android/web sessions.
  const lan=doc.getElementById('lanWebPanel'),Observer=doc.defaultView?.MutationObserver;
  if(lan&&Observer){const observer=new Observer(()=>availabilityRetry.setVisible(!lan.classList.contains('hidden')));observer.observe(lan,{attributes:true,attributeFilter:['class']});
    doc.defaultView?.addEventListener?.('pagehide',()=>{observer.disconnect();availabilityRetry.close();stopTimer();session.pause();},{once:true});}
  const actions={Refresh:'refresh',Initialize:'initialize',Copy:'copy',Pair:'pair',Revoke:'revoke',Share:'share',Receive:'receive',StopShare:'stop_share',CloseView:'close_view'};
  for(const [id,action] of Object.entries(actions))get(id).onclick=event=>void run(action,event);
  for(const id of ['Device','Interface','Target','Port'])get(id).oninput=paint;
  get('Table').onchange=()=>{if(get('Table').value!==''&&session.select(Number(get('Table').value)))schedule(0);};
  for(const [id,kind,direction] of [['IndexPrev','index',-1],['IndexNext','index',1],['WorkflowPrev','workflows',-1],['WorkflowNext','workflows',1],['RowsPrev','rows',-1],['RowsNext','rows',1]])
    get(id).onclick=()=>{if(session.move(kind,direction))schedule(0);};
  return Object.freeze({refreshAvailability,open,hide});
}
module.exports=Object.freeze({mountPairedProjectView,createAvailabilityRetry});
