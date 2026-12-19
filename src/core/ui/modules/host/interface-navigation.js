'use strict';
const {SettingsRegistry}=require('../dialog/settings');
const {navigationSorter}=require('./navigation-sorter');

// Preferences address contributions, never their transient DOM positions,
// translated labels, currently visible siblings, or activation callbacks.
const key=(kind,owner,activity,id='')=>[kind,owner,activity,id].map(v=>encodeURIComponent(v||'')).join('/');
const tabKey=row=>key('activity',row.pluginId,row.activityId);
const surfaceKey=(row,id)=>key('surface',row.pluginId,row.activityId,id);
const actionKey=(row,id)=>key('action',row.pluginId,row.activityId,id);
const empty=()=>({schema:1,items:{}});
const modes=['auto','pin','overflow'],captions=['auto','text','icon','both'];
const validOrder=n=>Number.isInteger(n)&&n>=1&&n<=9999;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const integer=value=>Math.min(9999,Math.max(1,Math.round(Number(value)||100)));
const shape=(row,fields)=>row&&typeof row==='object'&&!Array.isArray(row)&&
  Object.keys(row).length===fields.length&&fields.every(k=>Object.hasOwn(row,k));
const fail=()=>{throw new Error('导航布局无效或项目已变更，请检查后重试。');};
function checked(profile){
  if(!shape(profile,['schema','items'])||profile.schema!==1||!profile.items||typeof profile.items!=='object'||
      Array.isArray(profile.items)||Object.keys(profile.items).length>2048)fail();
  for(const [k,row] of Object.entries(profile.items)){
    if(!/^(activity|surface|action|button)\/[^/]+\/[^/]*\/[^/]*$/.test(k)||k.length>768||
       !shape(row,['mode','order','caption'])||!modes.includes(row.mode)||!validOrder(row.order)||!captions.includes(row.caption))fail();
  }
  return profile;
}
function labeled(label,icon,caption){
  if(!icon||caption==='text')return label;
  if(caption==='icon')return icon;
  return caption==='both'?icon+' '+label:label;
}
function navigationOf(workspaces,active,mobile,buttons){
  const rows=new Map(),add=(id,label,area,order,icon='',allowMore=true)=>{
    if(!rows.has(id))rows.set(id,{id,label,area,icon,allowMore,initial:{mode:'auto',order:integer(order),caption:'auto'}});
  };
  for(const row of workspaces){
    if(row.system||row.navigation==='hidden')continue;
    add(tabKey(row),row.label,'activity',row.order,row.icon,!row.isSuper);
  }
  const owner=workspaces.find(row=>row.activityId===active);
  if(owner){
    for(const row of owner.surfaces){
      if(row.kind==='primary'||row.embedded||row.role==='data-control')continue;
      add(surfaceKey(owner,row.surfaceId),row.label,'toolbar',110-row.priority);
    }
    if(mobile)owner.actions.forEach((row,index)=>{
      if(!row.menu&&row.variant!=='destructive')add(actionKey(owner,row.id),row.label,'toolbar',200+index,row.icon);
    });
  }
  if(!mobile)for(const row of buttons.values()){
    if(!row.activity||row.activity===active)add(row.key,row.label,'toolbar',row.order,row.icon);
  }
  return rows;
}
function guarded(row,value){
  if(!row||(!row.allowMore&&value.mode==='overflow')||(!row.icon&&value.caption!=='auto'))fail();
  return value;
}
// Draw one labeled group per command. A search only filters this dialog;
// it never mutates the submitted profile or the underlying project.
function organize(overlay,groups,en){
  const body=overlay.querySelector('.dkds-settings-body');
  const inputs=new Map([...body.querySelectorAll('[data-setting-id]')].map(el=>[el.dataset.settingId,el]));
  const search=document.createElement('input');
  search.type='search';
  search.placeholder=en?'Find a setting…':'搜索设置…';
  search.setAttribute('aria-label',search.placeholder);
  const nodes=[];
  for(const {title,ids} of groups){
    const group=document.createElement('details'),summary=document.createElement('summary');
    group.dataset.interfaceSection='';summary.textContent=title;group.append(summary);
    for(const id of ids){
      const label=inputs.get(id)?.closest('label');
      if(label)group.append(label);
    }
    body.append(group);nodes.push(group);
  }
  search.addEventListener('input',()=>{
    const term=search.value.toLocaleLowerCase().trim();
    for(const node of nodes){
      const matches=node.textContent.toLocaleLowerCase().includes(term);
      node.hidden=!matches;if(term&&matches)node.open=true;
    }
  });
  if(nodes.length){nodes[0].open=true;body.insertBefore(search,nodes[0]);}
  return inputs;
}
function installNavigation(registerStore){
  const mobile=globalThis.__DKDS_HOST_KIND__==='mobile';
  const registry=new SettingsRegistry({owner:'@core/interface'});
  const store=registry.define(mobile?'mobileNavigation':'desktopNavigation',{requirePersistence:true,replaceOnSave:true});
  registerStore?.(store);
  const buttons=new Map();
  function read(){
    try{return checked(store.read());}catch{return empty();}
  }
  let profile=read();
  const pref=id=>profile.items[id];
  function paintButton(button,row){
    const choice=pref(row.key);
    button.dataset.pluginOrder=String(choice?.order||row.order);
    button.dataset.pluginPriority=String(choice?.mode==='pin'?100000:row.priority);
    if(choice?.mode==='pin')button.dataset.interfacePinned='1';else delete button.dataset.interfacePinned;
    if(choice?.mode==='overflow')button.dataset.interfaceMore='1';else delete button.dataset.interfaceMore;
    if(row.icon)button.textContent=labeled(row.label,row.icon,choice?.caption);
  }
  function register(button,spec){
    // The host must not turn a required or destructive command into
    // a user-configurable shortcut. It keeps the original handler.
    if(spec.mandatory||spec.required||button.dataset.dkdsComponentVariant==='destructive')return;
    const b=button.dataset;
    const row={key:key('button',b.pluginId,b.pluginActivity,button.id),activity:b.pluginActivity,label:button.textContent,
      icon:typeof spec.icon==='string'?spec.icon:'',order:b.pluginOrder,priority:b.pluginPriority};
    buttons.set(button,row);if(pref(row.key))paintButton(button,row);
    return ()=>buttons.delete(button);
  }
  function refresh(){
    profile=read();
    if(mobile)window.DKDSMobileHost?.publish?.();
    else{
      for(const [button,row] of buttons)paintButton(button,row);
      // Render navigation without activating plugins or broadcasting an
      // activity change, which could trigger unrelated measurement handlers.
      window.dispatchEvent(new Event('dkds:interface-navigation-changed'));
    }
  }
  store.subscribe(refresh);
  window.addEventListener?.('storage',event=>{
    if((event.key===null||event.key===store.storageKey())&&event.storageArea===window.localStorage)refresh();
  });
  function activity(row){
    const choice=pref(tabKey(row));
    if(!choice||row.system||row.navigation==='hidden')return row;
    const mode=choice.mode==='overflow'&&row.isSuper?'auto':choice.mode;
    return {...row,order:choice.order,interfacePlacement:mode,interfaceCaption:choice.caption};
  }
  function surface(workspace,row){
    if(row.kind==='primary'||row.embedded||row.role==='data-control')return row;
    const choice=pref(surfaceKey(workspace,row.surfaceId));
    return choice?{...row,interfaceOrder:choice.order,interfacePlacement:choice.mode}:row;
  }
  function action(workspace,row){
    const choice=pref(actionKey(workspace,row.id));
    if(!choice||row.menu||row.variant==='destructive')return row;
    return {...row,interfaceOrder:choice.order,interfacePlacement:choice.mode,
      interfaceLabel:labeled(row.label,row.icon,choice.caption)};
  }
  const catalog=()=>navigationOf(window.DKDSPresentation.model.workspaces(),window.DKDSPlugins.activities.active(),mobile,buttons);
  function open(){
    if(store.dialog?.isConnected)return store.dialog;
    const en=window.DKDSLanguage?.current?.()==='en',rows=catalog(),start=read();
    const values={},defaults={},fields=[],groups=[];
    store.spec.title=en?'Interface · Navigation & toolbar':'界面管理 · 导航与工具栏';
    store.spec.description=mobile?(en?'Pin to prioritize. More keeps the command in the sheet.':'固定项优先，收纳项仍可在菜单中使用。'):
      (en?'Hidden tabs stay in Tools; hidden buttons stay in More.':'收纳的工作区在「工具」中打开，收纳的按钮在「更多功能」中使用。');
    store.spec.description+=en?' Drag within a section and placement, or use Alt+↑/↓.':' 在同一区域和显示位置内拖动，也可用 Alt+↑/↓。';
    const modeLabel=en?['Automatic','Pin first','Move to menu']:['默认显示','优先固定','收纳到菜单'];
    const captionsLabel=en?['Default','Text','Icon','Icon & text']:['默认','仅文字','仅图标','图标和文字'];
    const options=(ids,labels)=>ids.map((value,i)=>({value,label:labels[i]}));
    const set=(dest,row,value)=>{for(const prop of ['mode','order','caption'])dest[row.id+':'+prop]=value[prop];};
    const get=(draft,row)=>Object.fromEntries(['mode','order','caption'].map(p=>[p,draft[row.id+':'+p]??row.initial[p]]));
    for(const row of rows.values()){
      const group={id:row.id,label:row.label,area:row.area,title:(row.area==='activity'?(en?'Workspace':'工作区'):(en?'Toolbar':'工具栏'))+' · '+row.label,ids:[]};
      const add=(name,label,attrs)=>{
        const id=row.id+':'+name;
        group.ids.push(id);fields.push({id,label,...attrs});
      };
      add('mode',en?'Position':'显示位置',{type:'select',options:options(row.allowMore?modes:modes.slice(0,2),modeLabel)});
      add('order','',{type:'number',hidden:true});
      if(row.icon)add('caption',en?'Button label':'显示方式',{type:'select',options:options(captions,captionsLabel)});
      groups.push(group);
      const old=start.items[row.id]||row.initial;
      set(values,row,{...old,mode:!row.allowMore&&old.mode==='overflow'?'auto':old.mode,caption:row.icon?old.caption:'auto'});
      set(defaults,row,row.initial);
    }
    function serialize(draft,all=false){
      const next=empty();
      for(const row of rows.values()){
        const value=guarded(row,get(draft,row));
        if(all||!same(value,row.initial))next.items[row.id]=value;
      }
      return checked(next);
    }
    const transfer={defaultName:'dkds-navigation.json',maxBytes:262144,
      encode:draft=>JSON.stringify(serialize(draft,true),null,2),
      decode(text){
        const source=checked(JSON.parse(text.replace(/^\uFEFF/,''))),out={};
        for(const [id,item] of Object.entries(source.items)){
          const row=rows.get(id);guarded(row,item);
          for(const prop of ['mode','order','caption'])if(prop!=='caption'||row.icon)out[id+':'+prop]=item[prop];
        }
        return out;
      }};
    let editor=null;
    const overlay=store.open({form:{profile:true,transfer,fields,values,defaults,
      preview(draft){
        editor?.sync();
        const sorted=area=>[...rows.values()].filter(row=>row.area===area)
          .map(row=>({...row,...get(draft,row)})).filter(r=>r.mode!=='overflow')
          .sort((a,b)=>Number(b.mode==='pin')-Number(a.mode==='pin')||a.order-b.order)
          .map(r=>(r.mode==='pin'?'★ ':'')+labeled(r.label,r.icon,r.caption)).join(' · ')||'—';
        return (en?'Workspaces: ':'工作区：')+sorted('activity')+(en?' / Toolbar: ':' / 工具栏：')+sorted('toolbar');
      },
      submit(draft){
        const live=catalog();
        if(!same(start,read())||!same([...live.keys()],[...rows.keys()]))fail();
        const patch=serialize(draft),next=read();
        for(const id of rows.keys())delete next.items[id];
        for(const [id,item] of Object.entries(patch.items))next.items[id]=guarded(live.get(id),item);
        if(Object.keys(next.items).length)store.set(checked(next));else store.reset();
      }}});
    editor=navigationSorter(overlay,groups,organize(overlay,groups,en),en);
    return overlay;
  }
  return Object.freeze({open,register,activity,surface,action});
}
module.exports=Object.freeze({installNavigation,organize,navigationOf,checked});
