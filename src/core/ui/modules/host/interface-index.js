'use strict';
const {SettingsRegistry}=require('../dialog/settings');

// Keep the existing SettingsSurface owners. This is a directory of links
// and reset handlers, not a copy of their preferences or of project state.
function installInterfaceIndex(){
  const settings=new SettingsRegistry({owner:'@core/interface'}).define('directory');
  const owners=[];
  function register(store,prepare){
    owners.push({store,prepare});
  }
  async function resetGlobals(){
    const appearance=window.DKDSUI.host.interfaceAppearance;
    if(appearance.available&&!appearance.canEdit)throw new Error('请在主窗口恢复全局设置。');
    const reverse=[];
    try{
      // Prepare renderer/native changes before editing local storage.
      for(const {prepare} of owners)if(prepare)reverse.push(await prepare());
      for(const {store} of owners){
        const previous=store.read();
        if(!Object.keys(previous).length)continue;
        store.reset();
        reverse.push(()=>store.set(previous));
      }
      // Last write: the status owner keeps any mandatory indicators alive.
      window.DKDSPlugins.statusBar?.preferences?.reset();
    }catch(error){
      let failed=false;
      for(const undo of reverse.reverse())try{await undo?.();}catch{failed=true;}
      if(failed)throw new Error('部分界面设置未能恢复，请重新打开软件。');
      throw error;
    }
  }
  function confirm(en){
    settings.spec.description=en?
      'Restore scale, density, navigation, toolbars, status and table spacing on this device. Workspace layouts, named presets and project data are kept.':
      '恢复本机缩放、密度、导航、工具栏、状态栏和表格行距。工作区布局、自定义方案和项目数据保持不变。';
    const overlay=settings.open({title:en?'Restore global interface settings?':'恢复全局界面设置？',
      form:{profile:true,fields:[],submit:resetGlobals}});
    overlay.querySelector('[data-action=reset]').replaceWith(document.createElement('span'));
    overlay.querySelector('[data-action=apply]').textContent=en?'Restore':'确认恢复';
    return overlay;
  }
  function open(){
    if(settings.dialog?.isConnected)return settings.dialog;
    const en=window.DKDSLanguage?.current?.()==='en',host=window.DKDSUI.host;
    const status=window.DKDSPlugins.statusBar?.preferences;
    const tabs=window.DKDSPresentation.model.workspaces().filter(row=>!row.system&&row.navigation!=='hidden');
    const rows=[];
    function add(id,surface,zh,english,keywords=[]){
      if(surface?.open)rows.push({id,open:surface.open,label:en?english:zh,
        terms:[zh,english,...keywords].join(' ').toLocaleLowerCase()});
    }
    const appearance=host.interfaceAppearance;
    if(appearance?.canEdit)add('appearance',appearance,'缩放与控件密度','Scale & control density',['紧凑 标准 宽松 zoom 80 90 100 110 125 150']);
    add('navigation',host.navigation,'导航与工具栏','Navigation & toolbar',
      ['工作区 固定 收纳 显示 排序 图标 文字 pin icon order',...tabs.flatMap(row=>[row.label,...row.surfaces.map(s=>s.label)])]);
    add('workspace',host.workspaceProfiles,'工作区布局','Workspace layout',
      ['面板 停靠 折叠 宽度 高度 图窗 列数 预设 方案 数据浏览 分析 绘图 任务监控 专注 panel dock collapse size plots preset']);
    add('status',status,'状态栏','Status bar',['分组 左侧 右侧 顺序 order left right',
      ...(status?.list?.()||[]).filter(s=>s.available&&s.allowed.length).flatMap(s=>[s.name,s.nameEn])]);
    add('table',host.tableRows,'桌面表格行距','Desktop table spacing',['行高 间距 数据中心 row']);
    settings.spec.description='';
    const overlay=settings.open({title:en?'Interface settings':'界面管理',
      form:{profile:true,values:{query:''},fields:[{id:'query',label:en?'Find settings':'搜索设置'}],
        submit(){}}});
    const list=overlay.querySelector('.dkds-settings-body');
    const search=list.querySelector('[data-setting-id=query]');
    search.placeholder=en?'Try “dock” or “pin”':'试试「停靠」或「固定」';
    const empty=document.createElement('small');
    empty.textContent=en?'No matching settings.':'没有找到匹配的设置。';empty.hidden=true;
    for(const row of rows){
      const action=window.DKDSComponents.action({label:row.label,dataset:{interfaceCategory:row.id},onClick:()=>{
        settings.close();row.open();
      }});
      row.action=action;list.append(action);
    }
    list.append(empty);
    search.addEventListener('input',()=>{
      const text=search.value.trim().toLocaleLowerCase();
      for(const row of rows){row.action.hidden=!row.terms.includes(text);row.action.classList.toggle('hidden',row.action.hidden);}
      empty.hidden=rows.some(row=>!row.action.hidden);
    });
    search.addEventListener('keydown',event=>{
      if(event.key==='Enter'&&!event.isComposing)rows.find(row=>!row.action.hidden)?.action.click();
    });
    const reset=overlay.querySelector('[data-action=reset]');
    reset.dataset.interfaceReset='';
    reset.textContent=en?'Restore global settings…':'恢复全局设置…';
    reset.disabled=!!(appearance?.available&&!appearance.canEdit);
    reset.onclick=event=>{event.stopPropagation();confirm(en);};
    overlay.querySelector('[data-action=cancel]').replaceWith(document.createElement('span'));
    overlay.querySelector('[data-action=apply]').textContent=en?'Close':'关闭';
    queueMicrotask(()=>search.focus());
    return overlay;
  }
  return Object.freeze({register,open});
}
module.exports=Object.freeze({installInterfaceIndex});
