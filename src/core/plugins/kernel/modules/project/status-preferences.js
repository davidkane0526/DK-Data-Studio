'use strict';
const {listContributions}=require('../registry');
const {state,bundledDefinitions}=require('../context');
const {definitionById}=require('../bootstrap');

// The registration is the authority. Runtime patches can temporarily make an
// indicator mandatory, but cannot grant themselves editable options.
const statusModel=Symbol('status model');
const options=['visible','side','order'];
const ordinaryStates=new Set(['','ok','info','ready','done']);
const fullId=/^[a-z0-9][a-z0-9._-]{0,127}\/[a-z0-9][a-z0-9._-]{0,127}$/i;
const empty=()=>({schema:1,items:{}});
function policyFor(spec,key,definition){
  const [pluginId,id]=key.split('/');
  let declaration=spec.management;
  const host=state.host?.statusIndicators;
  if(host&&Object.hasOwn(host,pluginId)){
    const rule=host[pluginId];
    if(!bundledDefinitions.has(definition)||definition!==definitionById(pluginId)||
       definition.packageSource!=='builtin'||definition.manifest?.version!==rule.version||
       definition.sourceIdentity!==rule.entry||!Object.hasOwn(rule.items,id))return null;
    declaration=rule.items[id];
  }
  if(!fullId.test(key)||spec.mandatory||spec.presentationOnly||
      declaration?.role!=='indicator'||typeof declaration.name!=='string'||!declaration.name.trim())return null;
  const allowed=options.filter(field=>declaration[field]===true);
  return allowed.length?Object.freeze({name:declaration.name.trim(),allowed:Object.freeze(allowed)}):null;
}
function allowedFields(policy,current){
  if(!policy||(current.management&&current.management.role!=='indicator')||current.disabled||current.mandatory||current.presentationOnly||
      !ordinaryStates.has(String(current.state??'').trim().toLowerCase()))return [];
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
  return listContributions('ui.statusItems').map(row=>row.value?.[statusModel]).filter(Boolean);
}
function createStatusPreferences(){
  // One Core SettingsSurface, never a project slice or plugin service switch.
  let surface=null;
  function settings(){
    if(!surface&&window.DKDSUI?.SettingsRegistry){
      // '@' is not a valid plugin ID prefix: plugin settings cannot alias this owner.
      const registry=new window.DKDSUI.SettingsRegistry({owner:'@core/interface'});
      surface=registry.define('statusBar',{title:'界面管理 · 状态栏',requirePersistence:true,replaceOnSave:true});
      surface.subscribe(()=>{
        const {items}=read();
        for(const model of models())model.refresh(items[model.key]);
      });
    }
    return surface;
  }
  function read(){
    const raw=settings()?.get();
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
  function apply(profile){
    // Validate every change before writing once. Previously saved, currently
    // absent plugins retain their choices; imports cannot create orphan IDs.
    const patch=checked(profile),next=read();
    const live=new Map(list().map(row=>[row.key,row]));
    for(const [key,row] of Object.entries(patch.items)){
      const item=live.get(key);
      if(!item||Object.keys(row).some(field=>!item.allowed.includes(field)))
        throw new Error('此状态栏项目或选项当前不可编辑。');
      next.items[key]={...next.items[key],...row};
    }
    return Object.keys(patch.items).length?write(next):next;
  }
  function reset(key){
    if(key===undefined)return write(empty());
    const next=read();
    if(typeof key!=='string'||!Object.hasOwn(next.items,key))throw new Error('此状态栏项目没有已保存的偏好。');
    delete next.items[key];
    return write(next);
  }
  return Object.freeze({list,read,apply,reset});
}
const preferences=createStatusPreferences();
module.exports=Object.freeze({statusModel,policyFor,allowedFields,resolveStatus,preferences});
