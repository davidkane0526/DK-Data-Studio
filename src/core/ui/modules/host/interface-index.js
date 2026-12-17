'use strict';
const {SettingsRegistry}=require('../dialog/settings');

const make=(tag,text)=>{
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  return node;
};

// The hub assembles the existing preference owners. No preference or project
// is copied here, and an advanced editor can be visited without closing the
// parent SettingsSurface (and therefore without undoing its live preview).
function installInterfaceIndex(){
  const registry=new SettingsRegistry({owner:'@core/interface'});
  const directory=registry.define('directory');
  const owners=[];
  let active=null,child=null;
  function register(store,prepare){owners.push({store,prepare});}
  async function resetGlobals(){
    const appearance=window.DKDSUI.host.interfaceAppearance;
    if(appearance.available&&!appearance.canEdit)throw new Error('请在主窗口恢复全局设置。');
    const reverse=[];
    try{
      for(const {prepare} of owners)if(prepare)reverse.push(await prepare());
      for(const {store} of owners){
        const previous=store.read();
        if(!Object.keys(previous).length)continue;
        store.reset();
        reverse.push(()=>store.set(previous));
      }
      window.DKDSPlugins.statusBar?.preferences?.reset();
    }catch(error){
      let failed=false;
      for(const undo of reverse.reverse())try{await undo?.();}catch{failed=true;}
      if(failed)throw new Error('部分界面设置未能恢复，请重新打开软件。');
      throw error;
    }
  }
  function confirm(en){
    const overlay=directory.open({title:en?'Restore interface defaults?':'恢复界面默认设置？',
      description:en?'Resets this device’s scale, density, navigation, toolbars, status bar and table spacing. Your workspace layouts, named presets and project data are kept.':
        '恢复本机的缩放、密度、导航、工具栏、状态栏和表格行距。工作区布局、自定义方案和项目数据不变。',
      form:{profile:true,fields:[],submit:resetGlobals}});
    overlay.querySelector('[data-action=reset]').replaceWith(make('span'));
    overlay.querySelector('[data-action=apply]').textContent=en?'Restore':'确认恢复';
    return overlay;
  }
  function open({advanced=false,query=''}={}){
    if(active?.isConnected)return active;
    const en=window.DKDSLanguage?.current?.()==='en',host=window.DKDSUI.host;
    const appearance=host.interfaceAppearance,status=window.DKDSPlugins.statusBar?.preferences;
    const title=en?'Interface settings':'界面管理';
    const mobile=globalThis.__DKDS_HOST_KIND__==='mobile';
    const supported=appearance?.canEdit;
    const options={title,description:supported?
      (mobile&&appearance.supportsScale===false
        ?(en?'Control density on this device. Scale stays at 100%.':'控件密度只在本机生效。缩放固定为 100%。')
        :(en?'Adjust how the app looks on this device.':'调整此设备上的软件界面。'))
      :(en?'Customize the layout and toolbars for this app.':'调整当前软件的布局、工具栏和状态栏。')};
    const overlay=supported?appearance.open(options):directory.open({...options,form:{profile:true,fields:[],submit(){}}});
    active=overlay;
    overlay.addEventListener('dkds:settings-closed',()=>{if(active===overlay)active=null;},{once:true});
    const dialog=overlay.querySelector('.dkds-settings-dialog'),body=overlay.querySelector('.dkds-settings-body');
    overlay.dataset.interfaceHub='overview';dialog.dataset.interfaceHub='dialog';
    const common=make('section');
    common.dataset.interfaceHubCommon='';
    const heading=make('h2',en?'Display':'常用显示');common.append(heading);
    const fields=Array.from(body.querySelectorAll('.dkds-settings-field'));
    const presets=body.querySelector('[data-setting-preset]')?.parentElement;
    const preview=body.querySelector('small[aria-live]');
    if(supported){
      const scale=body.querySelector('[data-setting-id=percent]')?.closest('label');
      if(scale&&presets){
        presets.classList.remove('dkds-action-row');
        presets.dataset.interfaceHubPresets='';
        presets.setAttribute('aria-label',en?'Scale presets':'快捷缩放');
        const percent=scale.querySelector('input');
        const tools=[...presets.querySelectorAll('[data-setting-preset]')];
        const highlight=()=>tools.forEach(button=>button.setAttribute('aria-pressed',
          String(button.dataset.settingPreset===percent.value)));
        // Presets and imported profiles both update the existing field. The
        // preview notice is also updated on a structured-form reset/undo.
        for(const name of ['input','change'])body.addEventListener(name,highlight);
        if(preview)new MutationObserver(highlight).observe(preview,{childList:true,characterData:true,subtree:true});
        highlight();
      }
      for(const field of fields){
        common.append(field);
        if(field===scale&&presets)common.append(presets);
      }
      if(preview){preview.dataset.interfaceHubPreview='';common.append(preview);}
      const resetDisplay=overlay.querySelector('[data-action=reset]');
      resetDisplay.textContent=en?'Reset display':'重置显示';
    }else{
      common.append(make('p',en?'Scale and control density are available in the main app window.':'请在主程序窗口调整缩放和控件密度。'));
      const cancel=overlay.querySelector('[data-action=cancel]');
      cancel.replaceWith(make('span'));
      overlay.querySelector('[data-action=reset]').replaceWith(make('span'));
      overlay.querySelector('[data-action=apply]').textContent=en?'Close':'关闭';
    }
    body.prepend(common);
    const details=make('details');
    details.dataset.interfaceHubAdvanced='';
    details.open=advanced;
    details.append(make('summary',en?'Advanced settings':'高级设置'));
    body.append(details);

    const content=make('div');content.dataset.interfaceHubContent='';details.append(content);
    const tabs=window.DKDSPresentation.model.workspaces().filter(row=>!row.system&&row.navigation!=='hidden');
    const rows=[];
    function add(id,surface,zh,english,hintZh,hintEn,keywords=[]){
      if(surface?.open)rows.push({id,open:surface.open,label:en?english:zh,hint:en?hintEn:hintZh,
        terms:[zh,english,hintZh,hintEn,...keywords].join(' ').toLocaleLowerCase()});
    }
    add('navigation',host.navigation,'导航与工具栏','Navigation & toolbar','选择、排列工作区和常用按钮。','Choose and arrange workspaces and commands.',
      ['固定 收纳 显示 排序 图标 pin icon order',...tabs.flatMap(row=>[row.label,...row.surfaces.map(s=>s.label)])]);
    add('workspace',host.workspaceProfiles,'工作区布局','Workspace layout','调整打开的面板，保存和切换布局。','Arrange open panels and save layouts.',
      ['面板 停靠 折叠 宽度 高度 图窗 列数 预设 方案 数据浏览 分析 绘图 任务监控 专注 panel dock collapse size plots preset']);
    add('status',status,'状态栏','Status bar','选择需要显示的状态项。','Choose which status items to show.',
      ['分组 左侧 右侧 顺序 order left right',...(status?.list?.()||[]).filter(s=>s.available&&s.allowed.length).flatMap(s=>[s.name,s.nameEn])]);
    add('table',host.tableRows,'桌面表格行距','Desktop table spacing','单独调整表格，不改控件密度。','Adjust tables without changing control density.',['行高 间距 数据中心 row']);
    function visit(opener,handler,{refresh=false}={}){
      if(child||!overlay.isConnected)return;
      const result=handler();
      if(!result)return;
      child=result;
      overlay.hidden=true;overlay.inert=true;overlay.classList.add('hidden');
      const resume=(reason)=>{
        child=null;
        const reopen=()=>{
          const restored=open({advanced:true,query:search.value});
          // SettingsSurface initially focuses its close button in a microtask.
          // Return to the initiating advanced action after that initial focus.
          queueMicrotask(()=>restored?.querySelector('[data-interface-reset]')?.focus({preventScroll:true}));
        };
        if(!overlay.isConnected){
          // On Web the directory itself was swapped for the confirmation.
          // No Display draft exists there; restore the same advanced section.
          if(refresh)queueMicrotask(reopen);
          return;
        }
        overlay.hidden=false;overlay.inert=false;overlay.classList.remove('hidden');
        if(refresh&&reason==='apply'){
          overlay.addEventListener('dkds:settings-closed',()=>queueMicrotask(reopen),{once:true});
          overlay.querySelector('[data-action=cancel],[data-action=close]').click();
        }else opener.focus({preventScroll:true});
      };
      if(typeof result.then==='function'){result.then(()=>resume(),()=>resume());return;}
      const back=result.querySelector('[data-action=close]');
      if(back){
        back.textContent='‹';
        back.setAttribute('aria-label',en?'Back to interface settings':'返回界面管理');
        back.title=back.getAttribute('aria-label');
      }
      result.addEventListener('dkds:settings-closed',event=>resume(event.detail.reason),{once:true});
    }
    const search=make('input');
    search.type='search';search.dataset.interfaceSearch='';
    search.setAttribute('aria-label',en?'Find advanced settings':'搜索高级设置');
    search.placeholder=en?'Find advanced settings':'搜索高级设置';
    content.append(search);
    const list=make('div');list.dataset.interfaceHubOptions='';content.append(list);
    const empty=make('p',en?'No matching settings.':'没有找到匹配的设置。');empty.hidden=true;content.append(empty);
    for(const row of rows){
      const action=window.DKDSComponents.action({label:'',className:'dkds-interface-option',variant:'quiet',dataset:{interfaceCategory:row.id},
        onClick:()=>visit(action,row.open)});
      action.append(make('strong',row.label),make('small',row.hint));
      row.action=action;list.append(action);
    }
    function filter(){
      const text=search.value.trim().toLocaleLowerCase();
      for(const row of rows){
        row.action.hidden=!row.terms.includes(text);
        row.action.classList.toggle('hidden',row.action.hidden);
      }
      empty.hidden=rows.some(row=>!row.action.hidden);
    }
    search.value=query;
    search.addEventListener('input',filter);filter();
    search.addEventListener('keydown',event=>{
      if(event.key==='Enter'&&!event.isComposing){event.preventDefault();rows.find(row=>!row.action.hidden)?.action.click();}
    });

    const tools=make('div');tools.dataset.interfaceHubTools='';content.append(tools);
    const transfer=body.querySelector('[data-profile-action=import]')?.parentElement;
    if(transfer){
      const labels=en?['Import display preset','Export display preset','Undo import']:['导入显示配置','导出显示配置','撤销导入'];
      [...transfer.querySelectorAll('[data-profile-action]')].forEach((action,index)=>action.textContent=labels[index]);
      tools.append(transfer);
    }
    const reset=window.DKDSComponents.action({label:en?'Restore all interface settings…':'恢复全部界面设置…',variant:'quiet',
      dataset:{interfaceReset:''},disabled:!!(appearance?.available&&!appearance.canEdit),onClick:()=>visit(reset,()=>confirm(en),{refresh:true})});
    tools.append(reset);
    return overlay;
  }
  return Object.freeze({register,open});
}
module.exports=Object.freeze({installInterfaceIndex});
