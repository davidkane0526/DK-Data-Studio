'use strict';
const {SettingsRegistry}=require('../dialog/settings');
const {BASE_METRICS}=require('../composition/unit-template-spec');

// A device preference for managed table bodies, not a project or a change to
// plugin-owned density. No scaling, table rebind, row mutation or plot redraw.
const table=BASE_METRICS.table;
const padding=Object.freeze({compact:table.compactCellPadBlockPx,standard:table.cellPadBlockPx,
  spacious:table.cellPadBlockPx+(table.cellPadBlockPx-table.compactCellPadBlockPx)});
function savedMode(value){
  return value?.schema===1&&Object.hasOwn(value,'schema')&&Object.hasOwn(value,'mode')&&Object.keys(value).length===2&&
    typeof value.mode==='string'&&Object.hasOwn(padding,value.mode)?value.mode:'default';
}

function decodeTableRows(text){
  const value=JSON.parse(text.replace(/^\uFEFF/,''));
  if(value?.schema!==1||!Object.hasOwn(value,'schema')||!Object.hasOwn(value,'mode')||
    Object.keys(value).length!==2||typeof value.mode!=='string'||
    (value.mode!=='default'&&!Object.hasOwn(padding,value.mode))){
    throw new Error('表格行距配置格式或取值无效。');
  }
  return {mode:value.mode};
}

function installTableRows(register){
  if(!['desktop','web'].includes(globalThis.__DKDS_HOST_KIND__))return null;
  const root=document.documentElement;
  const registry=new SettingsRegistry({owner:'@core/interface'});
  const store=registry.define('tableRows',{
    title:'界面管理 · 桌面表格行距',
    description:'只调整数据中心等桌面表格的数据行。字号、列宽和导出内容不变。',
    requirePersistence:true,replaceOnSave:true
  });
  register?.(store);
  let inherited='default',explicit='default';
  function project(value){
    explicit=savedMode(value);
    const mode=explicit==='default'?inherited:explicit;
    if(mode==='default')delete root.dataset.dkdsTableRows;
    else root.dataset.dkdsTableRows=mode;
  }
  // One listener per renderer, including independent plugin windows. Read the
  // current value, not a possibly stale event payload. Never echo a write.
  store.subscribe(project,{immediate:true});
  window.addEventListener('storage',event=>{
    if(event.key!==null&&event.key!==store.storageKey())return;
    if(event.storageArea!==window.localStorage)return;
    project(store.read());
  });
  function open(){
    const en=window.DKDSLanguage?.current?.()==='en';
    const initial=savedMode(store.read());
    const labels=en?['Follow plugin (default)','Compact','Standard','Spacious']:['跟随插件（默认）','紧凑','标准','宽松'];
    const options=['default',...Object.keys(padding)].map((value,i)=>({value,label:labels[i]}));
    return store.open({form:{
      profile:true,values:{mode:initial},defaults:{mode:'default'},
      // Same two-field schema as the original Electron preference. Explicit
      // selection only; importing previews a draft, Apply persists locally.
      transfer:{defaultName:'dkds-table-spacing.json',maxBytes:4096,
        encode:({mode})=>JSON.stringify({schema:1,mode}),
        decode:decodeTableRows},
      fields:[{id:'mode',type:'select',label:en?'Table row spacing':'表格行距',options}],
      preview({mode}){
        if(!Object.hasOwn(padding,mode))return en?'Keep each table’s original spacing.':'保留每张表原来的行距。';
        return en?'Preview: '+padding[mode]+' px above and below each cell.':'预览：单元格上下各留 '+padding[mode]+' 像素。';
      },
      submit({mode}){
        if(!options.some(option=>option.value===mode))throw new Error('请选择有效的表格行距。');
        if(savedMode(store.read())!==initial)throw new Error('其他窗口已修改表格行距，请重新打开设置。');
        if(mode==='default')store.reset();
        else store.set({schema:1,mode});
      }
    }});
  }
  function inherit(mode){
    inherited=mode==='compact'||mode==='spacious'?mode:'default';
    if(explicit!=='default')return;
    if(inherited==='default')delete root.dataset.dkdsTableRows;
    else root.dataset.dkdsTableRows=inherited;
  }
  return Object.freeze({open,inherit});
}
module.exports=Object.freeze({installTableRows,decodeTableRows});
