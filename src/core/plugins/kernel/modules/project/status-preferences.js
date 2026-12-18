'use strict';
const {listContributions}=require('../registry');
const {state,bundledDefinitions}=require('../context');
const {definitionById}=require('../bootstrap');

// The registration is the authority. Runtime patches can temporarily make an
// indicator mandatory, but cannot grant themselves editable options.
const statusModel=Symbol('status model');
const {directRows,editDirect}=require('./status-direct');
const options=['visible','side','order'];
// Built-in shortcuts are opt-in UI, never execution controls. Only the verified
// bundled definition may claim a catalog entry (never a same-ID override).
const indicator=(name,nameEn,extraStates=[])=>({role:'indicator',name,nameEn,visible:true,side:true,order:true,extraStates});
const bundledStatus=Object.freeze({
  'builtin.status-monitor':{version:'1.3.9',entry:'plugins/status-monitor/plugin.js',items:{
    theme:indicator('主题','Theme'),language:indicator('语言','Language'),memory:indicator('内存','Memory'),
    devtools:indicator('开发者工具','DevTools'),'lan-web':indicator('网页服务','Web service',['running','stopped'])
  }},
  'builtin.connectivity-center':{version:'1.2.12',entry:'plugins/connectivity-center/plugin.js',items:{
    'communication-tcp':indicator('通信','Communication'),'smb-browser':indicator('SMB','SMB'),'ai-agent':indicator('AI','AI',['mcp'])
  }}
});
const ordinaryStates=new Set(['','ok','info','ready','done']);
const fullId=/^[a-z0-9][a-z0-9._-]{0,127}\/[a-z0-9][a-z0-9._-]{0,127}$/i;
const empty=()=>({schema:1,items:{}});
function policyFor(spec,key,definition){
  const [pluginId,id]=key.split('/');
  if(key==='core.mobile/history')return null;
  let declaration=spec.management,unavailable=null,extraStates=[];
  const host=state.host?.statusIndicators;
  const builtin=Object.hasOwn(bundledStatus,pluginId)?bundledStatus[pluginId]:null;
  const rule=host&&Object.hasOwn(host,pluginId)?host[pluginId]:builtin;
  if(rule){
    const items=rule.items||builtin?.items||{};
    if(!bundledDefinitions.has(definition)||definition!==definitionById(pluginId)||
       definition.packageSource!=='builtin'||definition.manifest?.version!==rule.version||
       definition.sourceIdentity!==rule.entry||!Object.hasOwn(items,id))return null;
    declaration=items[id];extraStates=declaration.extraStates||[];
    const gate=rule.unavailableIndicators;
    if(gate instanceof Set)unavailable=()=>gate.has(id);
  }
  if(!fullId.test(key)||spec.mandatory||spec.presentationOnly||
      declaration?.role!=='indicator'||typeof declaration.name!=='string'||!declaration.name.trim())return null;
  const allowed=options.filter(field=>declaration[field]===true);
  return allowed.length?Object.freeze({name:declaration.name.trim(),nameEn:typeof declaration.nameEn==='string'?declaration.nameEn.trim():'',unavailable,extraStates,allowed:Object.freeze(allowed)}):null;
}
function allowedFields(policy,current){
  if(!policy||policy.unavailable?.()||(current.management&&current.management.role!=='indicator')||current.disabled||current.mandatory||current.presentationOnly||
      !(ordinaryStates.has(String(current.state??'').trim().toLowerCase())||policy.extraStates.includes(String(current.state??'').trim().toLowerCase())))return [];
  // The native mobile left group is a text ticker: never move actions or
  // icon-only indicators there. A stored side remains dormant on that host.
  const host=globalThis.__DKDS_HOST_KIND__;
  const ticker=host!=='desktop'&&host!=='web';
  if(ticker&&(typeof current.onClick==='function'||!String(current.label??'').trim())){
    return policy.allowed.filter(field=>field!=='side');
  }
  return policy.allowed;
}
function resolveStatus(current,policy,choice){
  if(!choice)return current;
  const allowed=allowedFields(policy,current);
  if(!allowed.length)return current;
  const value={...current};
  if(allowed.includes('visible')&&choice.visible===false)value.hidden=true;
  if(allowed.includes('side')&&choice.side!==undefined)value.side=choice.side;
  if(allowed.includes('order')&&choice.order!==undefined)value.order=choice.order;
  return value;
}

const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
function checked(value){
  if(!record(value)||!Object.hasOwn(value,'schema')||!Object.hasOwn(value,'items')||value.schema!==1||!record(value.items)||Object.keys(value).some(k=>k!=='schema'&&k!=='items'))
    throw new Error('状态栏设置格式或版本不支持。');
  const entries=Object.entries(value.items);
  if(entries.length>512)throw new Error('状态栏设置项目过多。');
  const copy=empty();
  for(const [key,row] of entries){
    if(!fullId.test(key)||!record(row)||!Object.keys(row).length||Object.keys(row).some(k=>!options.includes(k))||
        ('visible' in row&&typeof row.visible!=='boolean')||
        ('side' in row&&row.side!=='left'&&row.side!=='right')||
        ('order' in row&&(!Number.isInteger(row.order)||row.order<1||row.order>9999)))
      throw new Error('状态栏设置包含无效项目或选项。');
    copy.items[key]={...row};
  }
  return copy;
}
function models(){
  const rows=listContributions('ui.statusItems').map(row=>row.value?.[statusModel]).filter(Boolean);
  if(globalThis.__DKDS_HOST_KIND__==='mobile')rows.push(nativeHistory);
  return rows;
}
// Native history is shell chrome, not a plugin command. It participates in the
// same profile and mutations without inventing a second native preference store.
const nativeHistory={key:'core.mobile/history',defaults:()=>({visible:true,side:'right',order:90}),refresh(){},describe(){
  const {visible=true,order=90}=preferences.read().items[this.key]||{};
  return {key:this.key,pluginId:'core.mobile',id:'history',name:'历史',nameEn:'History',label:'',managed:true,
    allowed:['visible','order'],available:true,visible,side:'right',order,disabled:false};
}};
function listDirect(){return directRows(models().map(model=>model.describe()),window.DKDSLanguage?.current?.()==='en');}
// Project the current registry into an ephemeral SettingsSurface form.
// Only the schema-checked status profile is ever persisted, never controls,
// translated labels, application data or plugin callbacks.
function editor(saved,commit){
  const en=window.DKDSLanguage?.current?.()==='en';
  const fields=[],values={},defaults={},rows=[];
  const left=en?'Left':'左侧',right=en?'Right':'右侧';
  const labels={visible:en?'Show':'显示',side:en?'Group':'分组',order:en?'Order':'顺序'};
  for(const model of models()){
    const row=model.describe();
    if(!row?.available||!row.allowed.length)continue;
    const start=model.defaults();
    const name=en?row.nameEn||row.name:row.name;
    rows.push({row,name,start,model});
    for(const prop of row.allowed){
      const id=row.key+':'+prop;
      defaults[id]=start[prop];
      values[id]=saved.items[row.key]?.[prop]??defaults[id];
      const field={id,label:name+' · '+labels[prop]};
      if(prop==='visible')field.type='boolean';
      if(prop==='side')Object.assign(field,{type:'select',options:[{value:'left',label:left},{value:'right',label:right}]});
      if(prop==='order')Object.assign(field,{type:'number',min:1,max:9999,step:1});
      fields.push(field);
    }
  }
  function preview(draft){
    if(!rows.length)return en?'No optional indicators are available.':'当前没有可调整的状态项。';
    const groups={left:[],right:[],hidden:[]};
    for(const {row,name,start} of rows){
      const get=prop=>draft[row.key+':'+prop]??start[prop];
      groups[get('visible')?(get('side')==='left'?'left':'right'):'hidden'].push({name,order:get('order')});
    }
    const names=key=>groups[key].sort((a,b)=>a.order-b.order).map(row=>row.name).join(', ')||'—';
    return (en?'Preview · ':'可调项预览 · ')+left+': '+names('left')+' | '+right+': '+names('right')+
      (en?' | Hidden: ':' | 隐藏: ')+names('hidden');
  }
  // Profiles describe only the visible editor's permitted indicator fields.
  // Never serialize plugin labels/callbacks, unavailable choices, or tombstones.
  function toDraft(profile){
    const current=new Set(models()),targets=new Map(rows.map(item=>[item.row.key,item]));
    const draft={};
    for(const [key,options] of Object.entries(profile.items)){
      const target=targets.get(key);
      if(!target)throw new Error('此状态栏项目或选项当前不可编辑。');
      const live=target.model.describe();
      if(!current.has(target.model)||!live.available)
        throw new Error('状态项已变更，请重新打开设置。');
      for(const [prop,value] of Object.entries(options)){
        if(!target.row.allowed.includes(prop)||!live.allowed.includes(prop))
          throw new Error('此状态栏项目或选项当前不可编辑。');
        draft[key+':'+prop]=value;
      }
    }
    if(!Object.keys(draft).length)throw new Error('没有可导入的状态项。');
    return draft;
  }
  const maxBytes=256*1024;
  const transfer=rows.length?{
    defaultName:'dkds-status-bar.json',maxBytes,
    encode(draft){
      const profile=empty();
      for(const {row} of rows)for(const prop of row.allowed){
        (profile.items[row.key]??={})[prop]=draft[row.key+':'+prop];
      }
      toDraft(checked(profile));
      return JSON.stringify(profile,null,2)+'\n';
    },
    decode(text){
      if(typeof text!=='string'||text.length>maxBytes)throw new Error('请选择不超过 256 KB 的 JSON 文件。');
      let parsed;
      try{parsed=JSON.parse(text.replace(/^\uFEFF/,''));}
      catch{throw new Error('无法解析 JSON 布局文件。');}
      return toDraft(checked(parsed));
    }
  }:null;
  return {fields,values,defaults,preview,profile:true,transfer,submit(draft,reset){
    const patch=empty();
    const current=new Set(models());
    for(const {row,model} of rows)for(const prop of row.allowed){
      const id=row.key+':'+prop,next=draft[id];
      if(next===(reset?defaults:values)[id])continue;
      // A removed/replaced item cannot receive an edit addressed to its predecessor.
      if(!current.has(model)||!model.describe().available)
        throw new Error('状态项已变更，请重新打开设置。');
      if(prop==='order'&&(!Number.isInteger(next)||next<1||next>9999))
        throw new Error('状态栏顺序必须是 1 到 9999 之间的整数。');
      (patch.items[row.key]??={})[prop]=next;
    }
    return commit(patch,reset);
  }};
}
function createStatusPreferences(){
  // One Core SettingsSurface, never a project slice or plugin service switch.
  let surface=null;
  function settings(){
    if(!surface&&window.DKDSUI?.SettingsRegistry){
      // '@' is not a valid plugin ID prefix: plugin settings cannot alias this owner.
      const registry=new window.DKDSUI.SettingsRegistry({owner:'@core/interface'});
      surface=registry.define('statusBar',{title:'界面管理 · 状态栏',description:'仅调整可选状态项。恢复默认后，点击应用才会保存。',requirePersistence:true,replaceOnSave:true});
      const refresh=()=>{
        const {items}=read();
        for(const model of models())model.refresh(items[model.key]);
      };
      surface.subscribe(refresh);
      window.addEventListener('storage',e=>{if(e.key===surface.storageKey()||e.key===null)refresh();});
    }
    return surface;
  }
  function read(){
    const raw=settings()?.read();
    if(!raw||!Object.keys(raw).length)return empty();
    try{return checked(raw);}catch{return empty();} // malformed local data never hides a status
  }
  function write(profile){
    const store=settings();
    if(!store)throw new Error('界面设置服务不可用。');
    if(!Object.keys(profile.items).length)store.reset();
    else store.set(checked(profile),{source:'status-preferences'});
    return read();
  }
  function list(){return models().map(model=>model.describe());}
  function commit(profile,replace=false){
    // Validate every change before writing once. Previously saved, currently
    // absent plugins retain their choices; imports cannot create orphan IDs.
    const patch=checked(profile),next=replace?empty():read();
    const live=new Map(list().map(row=>[row.key,row]));
    for(const [key,row] of Object.entries(patch.items)){
      const item=live.get(key);
      if(!item||Object.keys(row).some(field=>!item.allowed.includes(field)))
        throw new Error('此状态栏项目或选项当前不可编辑。');
      next.items[key]={...next.items[key],...row};
    }
    return replace||Object.keys(patch.items).length?write(next):next;
  }
  function reset(key){
    if(key===undefined)return write(empty());
    const next=read();
    if(typeof key!=='string'||!Object.hasOwn(next.items,key))throw new Error('此状态栏项目没有已保存的偏好。');
    delete next.items[key];
    return write(next);
  }
  function open(){
    const host=globalThis.__DKDS_HOST_KIND__;
    if(host!=='desktop'&&host!=='web'&&!(host==='mobile'&&window.DKDSUI?.host?.interfaceAppearance?.canEdit===true))return null;
    const store=settings();
    if(!store)return null;
    return store.open({form:editor(read(),commit)});
  }
  return Object.freeze({list,read,apply:profile=>commit(profile),reset,open,directRows:listDirect,edit:change=>{editDirect(listDirect(),change,commit);return listDirect();}});
}
const preferences=createStatusPreferences();
module.exports=Object.freeze({statusModel,policyFor,allowedFields,resolveStatus,preferences});
