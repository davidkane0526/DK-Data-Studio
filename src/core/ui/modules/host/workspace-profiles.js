'use strict';
const {scopes}=require('../foundation/shortcuts');
const {SettingsRegistry,dialogService}=require('../dialog/settings');
const {createLayoutState,withLayoutIntent,withLayoutPreference,serializeLayoutState}=require('../layout/state-resolver');
const {organize}=require('./interface-navigation');

const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const shape=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const validName=name=>typeof name==='string'&&name===name.trim()&&name.length>0&&name.length<=48&&!/[\u0000-\u001f]/u.test(name);
function fail(message='布局格式、工作区或取值不匹配。请检查布局后重试。'){throw new Error(message);}
function workspace(){
  const id=window.DKDSPlugins.activities.active();
  for(const group of scopes.values())for(const scope of group)for(const w of scope.pluginWorkspaces||[]){
    if(!w.closed&&w.activityId===id&&w.shell?.isConnected)return w;
  }
  return null;
}
const zones={home:['原位','Home'],left:['左侧','Left'],right:['右侧','Right'],bottom:['底部','Bottom'],
  main:['主区域','Main'],float:['画布悬浮','Float in canvas'],global:['全局悬浮','Float in window'],sticky:['吸附','Sticky']};
const keyOf=(owner,activity)=>[owner,activity].map(encodeURIComponent).join('/');
function catalog(w,en,columns){
  const fields=[],groups=[],values={},defaults={},splits=[],panels=[];
  const add=(group,field,value,initial)=>{
    group.ids.push(field.id);fields.push(field);values[field.id]=value;defaults[field.id]=initial;
  };
  const sizes={title:en?'Panel dimensions':'面板尺寸',ids:[]};
  const targets=new Set();
  // Use registered, mounted surfaces. Never reopen, close, mount or recreate
  // plugin views in response to a preference. No project values are read.
  const portables=new Map([...w.portables.values()].map(p=>[p,p.spec.title]));
  for(const row of w.primes.values())if(row.portable)portables.set(row.portable,row.label||row.title);
  for(const [p,title] of portables){
    if(!p.wrapper?.isConnected)continue;
    const group={title:typeof title==='string'&&title?title:p.id,ids:[]};
    const pos='dock/'+encodeURIComponent(p.id),fold='fold/'+encodeURIComponent(p.id);
    const available=p.availablePlacements().filter(value=>Object.hasOwn(zones,value));
    const initial=available.includes(p.spec.defaultPlacement)?p.spec.defaultPlacement:available[0];
    if(available.length>1&&!p.portableDisabled){
      for(const side of available)if(['left','right','bottom'].includes(side))targets.add(p.zone(side));
      add(group,{id:pos,label:en?'Dock':'停靠位置',type:'select',
        options:available.map(value=>({value,label:zones[value][Number(en)]}))},p.wrapper.dataset.placement||initial,initial);
    }
    const toggles=p.wrapper.querySelectorAll('.dkds-prime-collapse-action,.dkds-portable-collapse-action');
    if([...toggles].some(b=>b.closest('[data-portable-id]')===p.wrapper)){
      add(group,{id:fold,label:en?'Collapsed':'折叠',type:'boolean'},p.wrapper.classList.contains('is-collapsed'),false);
    }
    if(group.ids.length){groups.push(group);panels.push({p,pos,fold});}
  }
  for(const [property,side] of [['leftSplit','left'],['rightSplit','right'],['bottomSplit','bottom'],
      ['canvasLeftSplit','left'],['canvasRightSplit','right'],['canvasBottomSplit','bottom']]){
    const s=w[property];
    if(!s?.container?.isConnected||s.state.collapsed&&!s.persistedPreference&&!targets.has(s.target))continue;
    const id='size/'+encodeURIComponent(s.spec.id);
    const canvas=property.startsWith('canvas'),zone=zones[side][Number(en)];
    const label=(canvas?(en?'Canvas ':'画布'):(en?'Workspace ':'工作区'))+zone+
      (s.axis==='x'?(en?' width':'宽度'):(en?' height':'高度'));
    const auto=en?'0 = follow app':'0 = 自动',actual=s.size>0?(en?'now ':'当前 ')+s.size+' px':(en?'docked only':'停靠时生效');
    add(sizes,{id,label,type:'number',min:0,max:8192,step:1,description:auto+' · '+actual},
      s.persistedPreference?Math.round(s.state.preferredSize):0,0);
    splits.push({s,id,side});
  }
  const grids=[...w.shell.querySelectorAll('.dkds-group-area-grid')].map(node=>node.__dkdsGridController)
    .filter(grid=>grid?.kind==='group-area'&&grid.scope?.owner===w.owner);
  if(grids.length){
    const max=Math.max(...grids.map(grid=>grid.maxColumns));
    add(sizes,{id:'columns',label:en?'Default plots per row':'每行默认图窗数',type:'select',
      description:en?'Explicit plot settings and available width take precedence.':'插件明确指定的列数优先；窄屏按可用宽度减少，不删图。',
      options:Array.from({length:max+1},(_,n)=>({value:String(n),label:n?String(n):(en?'Auto':'自动')}))},
      String(columns<=max?columns:0),'0');
  }
  if(sizes.ids.length)groups.unshift(sizes);
  return {fields,groups,values,defaults,splits,panels,grids};
}
function checked(layout,rows){
  if(!shape(layout,rows.fields.map(row=>row.id)))fail();
  for(const field of rows.fields){
    const value=layout[field.id];
    if(field.type==='boolean'&&typeof value!=='boolean')fail();
    if(field.type==='select'&&!field.options.some(row=>row.value===value))fail();
    if(field.type==='number'&&(!Number.isInteger(value)||value!==0&&(value<32||value>field.max)))fail();
  }
  return layout;
}
function preset(mode,rows){
  if(mode==='current')return rows.values;
  const next={...rows.defaults};
  if(mode==='default')return next;
  const magnitude={browse:[.34,.20,.25],plot:[.20,.24,.45],monitor:[.22,.35,.30],focus:[.15,.15,.18]}[mode];
  if(!magnitude)return null;
  for(const {s,id,side} of rows.splits){
    const {width,height}=s.viewport(),ratio=magnitude[['left','right','bottom'].indexOf(side)];
    const target=Math.round((s.axis==='x'?width:height)*ratio);
    if(target>0)next[id]=Math.max(32,Math.min(8192,Math.round(s.clampSize(target)||target)));
  }
  for(const {fold} of rows.panels)if(Object.hasOwn(next,fold))next[fold]=mode==='focus';
  if(Object.hasOwn(next,'columns')&&mode==='focus')next.columns='1';
  return next;
}
// Stage the exact keys the existing drag/dock controls restore on startup.
// A quota or permission failure leaves both the running UI and the previous
// saved layout untouched. No second store of "current geometry" is created.
function apply(rows,layout,store,shelf,w){
  const writes=[],paint=[];
  for(const {s,id} of rows.splits){
    const target=layout[id];
    if(target===rows.values[id])continue;
    const state=target?withLayoutPreference(s.state,target,s.viewport()):
      withLayoutIntent(createLayoutState(s.spec),{collapsed:s.state.collapsed,placement:s.state.placement});
    writes.push([s.key,target?serializeLayoutState(state):null]);
    paint.push(()=>{
      s.state=state;s.persistedPreference=!!target;
      if(!target&&s.runtimeDefault)s.apply(s.runtimeDefault,{persist:false,notify:false,intent:false});
      else s.applyPreferred({persist:false,notify:false});
    });
  }
  for(const {p,pos,fold} of rows.panels){
    const docked=layout[pos]!==rows.values[pos],folded=layout[fold]!==rows.values[fold];
    if(!docked&&!folded)continue;
    const state={...p.readState()};
    if(docked){
      state.placement=layout[pos];state.placementSource='user';
      paint.push(()=>p.place(layout[pos],{persist:false,source:'user'}));
    }
    if(folded){
      state.collapsed=layout[fold];paint.push(()=>p.setCollapsed(layout[fold],{persist:false}));
    }
    writes.push([p.storageKey(),state]);
  }
  const rollback=[];
  try{
    for(const [key,state] of writes){
      const prev=localStorage.getItem(key);
      if(state===null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(state));
      rollback.push([key,prev]);
    }
    if(shelf.saved.length||shelf.columns)store.set(shelf);else store.reset();
  }catch{
    for(const [key,prev] of rollback.reverse()){
      if(prev===null)localStorage.removeItem(key);else localStorage.setItem(key,prev);
    }
    fail('无法保存布局，请检查本机存储空间和访问权限。');
  }
  for(const fn of paint)fn();
  for(const grid of rows.grids)grid.apply();
  w.resize('interface-profile');
  window.DKDSMobileHost?.publish?.();
}
function installWorkspaceProfiles(){
  const registry=new SettingsRegistry({owner:'@core/interface'});
  const prefix=globalThis.__DKDS_HOST_KIND__==='mobile'?'mobileWorkspace/':'desktopWorkspace/';
  const getStore=(owner,id)=>{
    const key=prefix+keyOf(owner,id);
    return registry.get(key)||registry.define(key,{requirePersistence:true,replaceOnSave:true});
  };
  function columns(owner,activity){
    if(!owner||!activity)return 0;
    const n=getStore(owner,activity).get('columns');
    return Number.isInteger(n)&&n>0&&n<=100?n:0;
  }
  window.addEventListener?.('storage',event=>{
    if(event.storageArea!==window.localStorage)return;
    for(const store of registry.rows.values())if(!event.key||event.key===store.storageKey())store.value=store.read();
  });
  function open(){
    const w=workspace(),en=window.DKDSLanguage?.current?.()==='en';
    const title=en?'Interface · Workspace layout':'界面管理 · 工作区布局';
    const unavailable=()=>dialogService.alert({title,message:en?'Open a workspace with adjustable panels first.':'请先打开有可调整面板的插件工作区。'});
    if(!w)return unavailable();
    const store=getStore(w.owner,w.activityId);
    if(store.dialog?.isConnected)return store.dialog;
    const start=store.read();
    const saved=start.schema===1&&Array.isArray(start.saved)?start.saved.filter(item=>validName(item?.name)):[];
    const rows=catalog(w,en,columns(w.owner,w.activityId));
    if(!rows.fields.length)return unavailable();
    const label=window.DKDSPlugins.activities.active?.()===w.activityId&&
      window.DKDSPresentation.model.workspaces().find(row=>row.activityId===w.activityId)?.label;
    store.spec.title=title+' · '+(label||w.activityId);
    store.spec.description=en?'Current, open panels only. Save a copy by entering a new name.':'仅调整已打开的面板。填写新名称即可将布局另存为方案。';
    const names=en?['Current','Default','Browse data','Analyze & plot','Monitor','Focus']:['当前布局','默认','数据浏览','分析与绘图','任务监控','专注'];
    const fields=[{id:'profile',type:'select',label:en?'Preset':'布局预设',options:[
      ...['current','default','browse','plot','monitor','focus'].map((value,index)=>({value,label:names[index]})),
      ...saved.map((item,index)=>({value:'saved:'+index,label:'★ '+item.name}))]},
      {id:'name',label:en?'Save as (optional)':'另存为（可选）',type:'text'},
      ...(saved.length?[{id:'remove',label:en?'Delete selected preset only':'仅删除选中的自定义方案',type:'boolean'}]:[]),...rows.fields];
    const selected=id=>saved.find((_,i)=>id==='saved:'+i);
    const snapshot=draft=>checked(Object.fromEntries(rows.fields.map(({id})=>[id,draft[id]])),rows);
    const transfer={defaultName:'dkds-workspace-layout.json',maxBytes:262144,
      encode:draft=>JSON.stringify({schema:1,owner:w.owner,activity:w.activityId,layout:snapshot(draft)},null,2),
      decode(text){
        const raw=JSON.parse(text.replace(/^\uFEFF/,''));
        if(!shape(raw,['schema','owner','activity','layout'])||raw.schema!==1||raw.owner!==w.owner||raw.activity!==w.activityId)fail();
        return checked(raw.layout,rows);
      }};
    const overlay=store.open({form:{profile:true,fields,transfer,
      values:{profile:'current',name:'',remove:false,...rows.values},
      defaults:{profile:'default',name:'',remove:false,...rows.defaults},
      preview(draft){
        if(draft.remove)return selected(draft.profile)?(en?'Delete only: ':'仅删除：')+selected(draft.profile).name:
          (en?'Select a custom layout first.':'请先选择要删除的自定义方案。');
        const summary=rows.fields.filter(r=>draft[r.id]!==rows.values[r.id]);
        return summary.length?(en?'Changes: ':'将修改：')+summary.length+(en?' settings':' 项'):
          (en?'The current layout will be kept.':'保留当前布局。');
      },
      submit(draft){
        if(workspace()!==w||!eq(start,store.read()))fail('工作区或布局已经改变，请重新打开设置。');
        const choice=selected(draft.profile);
        const shelf={schema:1,columns:columns(w.owner,w.activityId),saved:[...saved]};
        if(draft.remove){
          if(!choice)fail('请先选择要删除的自定义方案。');
          shelf.saved=saved.filter(item=>item!==choice);
          if(shelf.saved.length||shelf.columns)store.set(shelf);else store.reset();
          return;
        }
        const live=catalog(w,en,shelf.columns);
        if(!eq(live.values,rows.values)||live.panels.some((entry,i)=>rows.panels[i]?.p!==entry.p))fail('面板已经变化，请重新打开布局。');
        if(choice)checked(choice.layout,live);
        const layout=checked(snapshot(draft),live);
        const name=draft.name.trim();
        if(name){
          if(!validName(name))fail('请输入 1 至 48 个字符的方案名称。');
          if(saved.some(item=>item.name===name&&item!==choice))fail('名称已存在；请先选择该方案，或换一个名称。');
          const next={name,layout};
          if(choice?.name===name)shelf.saved[saved.indexOf(choice)]=next;
          else shelf.saved.push(next);
        }
        if(Object.hasOwn(layout,'columns'))shelf.columns=Number(layout.columns);
        apply(live,layout,store,shelf,w);
      }}});
    const controls=organize(overlay,rows.groups,en),select=controls.get('profile');
    controls.get('name').maxLength=48;
    select.addEventListener('change',event=>{
      const target=selected(select.value)?.layout||preset(select.value,rows);
      const remove=controls.get('remove');
      if(remove)remove.checked=false;
      controls.get('name').value='';
      try{checked(target,rows);}catch{
        const notice=overlay.querySelector('[aria-live="polite"]');
        notice.textContent=en?'Open the same panels as when saving this layout.':'请打开与保存此方案时相同的面板。';
        event.stopPropagation();return;
      }
      for(const [id,value] of Object.entries(target)){
        const input=controls.get(id);
        if(input.type==='checkbox')input.checked=value;else input.value=value;
      }
      select.dispatchEvent(new Event('input',{bubbles:true}));
    });
    return overlay;
  }
  return Object.freeze({open,columns});
}
module.exports=Object.freeze({installWorkspaceProfiles,checked,preset,catalog});
