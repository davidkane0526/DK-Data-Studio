'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const json=rel=>JSON.parse(read(rel));
const tuple=v=>String(v).split('.').slice(0,3).map(Number);
const atLeast=(a,b)=>{for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]>b[i];}return true;};
const pkg=json('package.json');
const html=read('src/index.html');
const desktop=read('desktop/main.js');
const preload=read('desktop/preload.js');
const shellStructure=read('src/styles/structure/shell-navigation.css');
const shellSchemaStructure=read('src/styles/structure/schema-and-plugin-ui.css');
const semanticStructure=read('src/styles/structure/sdk-semantic-surfaces.css');
const componentAppearance=read('src/styles/theme/component-appearance.css');
const connectivity=read('src/plugins/connectivity-center/plugin.js');
const smb=read('src/plugins/connectivity-center/smb-panel.js');
const connectivityManifest=JSON.parse(read('src/plugins/connectivity-center/plugin.json'));
assert(connectivityManifest.scripts.includes('smb-panel.js')&&connectivityManifest.scripts.indexOf('smb-panel.js')<connectivityManifest.scripts.indexOf('plugin.js')&&
  connectivity.includes("ctx.modules.require('smbPanel').mount(")&&smb.includes("DKDSPluginModules.define('builtin.connectivity-center','smbPanel'"),
  'Connectivity must mount the declared SMB panel module before its workbench entry.');

const connectivityCss=read('src/plugins/connectivity-center/plugin.css');
const connectivityPresentation=read('src/styles/presentation/connectivity.css');
const theme=read('src/plugins/aurora-pop-theme/plugin.js');
const resonanceView=read('src/plugins/resonance-workbench/unit-presentation.js');
const resonanceControls=read('src/plugins/resonance-workbench/feature-controls-runtime.js');

assert(atLeast(tuple(pkg.version),[3,66,9]),'This closure requires DK Data Studio 3.66.9+.');

assert(desktop.includes("title: '选择数据 / 项目文件'")&&desktop.includes("{ name: '项目文件', extensions: ['json'] }"),'Unified native import dialog must expose the existing JSON project format as a Project Files filter.');
assert(html.includes('id="importChooseFilesBtn"')&&html.includes('>导入数据/项目</button>'),'Import Workbench must describe the unified data/project action consistently.');

assert(semanticStructure.includes('.dkds-overlay[data-dkds-overlay-stack="foreground"]{z-index:1600}'),'Core must own a reusable foreground nested-overlay layer.');
assert(smb.includes("dkdsOverlayStack:'foreground'")&&smb.includes("dkdsOverlayEffect:'dim'"),'SMB browser must request the Core foreground overlay layer and current dim effect when launched from another modal.');
assert(!connectivityCss.includes('z-index:920'),'Connectivity plugin must not privately own Core overlay stacking.');

assert(smb.includes('dksmb-browser dkds-material-role-surface')&&smb.includes('dksmb-nav dkds-material-role-sidebar')&&smb.includes('dksmb-toolbar dkds-material-role-chrome')&&smb.includes('dksmb-connection dkds-material-role-sidebar')&&smb.includes('dksmb-foot dkds-material-role-chrome'),'SMB must remain one outer dialog while declaring generic Core material roles for flat internal zoning.');
for(const selector of ['.dksmb-window{','.dksmb-window>.dksvc-head{','.dksmb-nav{','.dksmb-browser{','.dksmb-toolbar{','.dksmb-list-head{','.dksmb-list{','.dksmb-connection{','.dksmb-foot{']){
  assert(!connectivityPresentation.includes(selector),`Core Connectivity presentation must stay domain-blind and must not paint SMB identity: ${selector}`);
}
assert(connectivityCss.includes('.dksmb-window{')&&connectivityCss.includes('.dksmb-layout{')&&connectivityCss.includes('.dksmb-connection{'),'Connectivity plugin may retain SMB geometry/layout selectors while Core material roles own paint.');

const disabledVariant=componentAppearance.match(/\[data-dkds-component-identity="toolbarAction"\]\[data-dkds-component-variant\]:is\(:disabled,\[aria-disabled="true"\],\.disabled\)\{([^}]+)\}/)?.[1]||'';
assert(disabledVariant.includes('background:var(--dkui-disabled-surface);color:var(--dkui-disabled-text)')&&disabledVariant.includes('-webkit-text-fill-color:currentColor')&&disabledVariant.includes('box-shadow:none')&&!disabledVariant.includes('color:#fff'),
  'Disabled primary and other ToolbarAction variants must use theme-owned disabled contrast and softened state paint, including ARIA-disabled controls.');
assert(theme.includes("toolbarAction:{")&&theme.includes("active:{surface:LIGHT_EMERALD.softSurface,text:LIGHT_EMERALD.text,border:LIGHT_EMERALD.border,indicator:LIGHT_EMERALD.accent}"),'Light-theme active toolbar actions must use the former bright mint/teal treatment instead of the dark emerald fill.');

assert(resonanceView.includes("const row=units.action.create(host,{id,label,className,variant:variant||undefined,title:title||label,nativeSave:nativeSave||undefined,nativeCopy:nativeCopy||undefined,direct:true})"),'Resonance production presentation must create canonical standalone direct actions through the Action Unit.');
for(const id of ['reswinShowAll','reswinShowForward','reswinShowReverse','reswinHideAll']){
  assert(resonanceView.includes(`directAction(units,scan,{id:'${id}'`),`${id} must consume the canonical standalone action surface through the Action Unit.`);
}
assert(resonanceControls.includes("button.classList.toggle('selected',selected)")&&resonanceControls.includes("button.setAttribute('aria-pressed',String(selected))")&&resonanceControls.includes("button.classList.remove('active')"),'Resonance visibility presets must expose exactly one canonical selected/fill state for the current scan mode while clearing stale active state.');

assert(desktop.includes('frame: false'),'Primary desktop window must be frameless so the app chrome owns the title bar.');
for(const ipc of ["windows:minimizeCurrent","windows:toggleMaximizeCurrent","windows:getCurrentState"]){assert(desktop.includes(ipc),`Desktop must expose ${ipc}.`);}
for(const api of ['minimizeCurrentWindow','toggleMaximizeCurrentWindow','getCurrentWindowState','onCurrentWindowMaximizedChanged']){assert(preload.includes(api),`Preload must expose ${api}.`);}
for(const id of ['windowCommandbar','windowMinimizeBtn','windowMaximizeBtn','windowCloseBtn']){assert(html.includes(`id="${id}"`),`Self-drawn title bar is missing ${id}.`);}
assert(shellSchemaStructure.includes('-webkit-app-region:drag')&&shellStructure.includes('.window-commandbar')&&shellStructure.includes('.window-control-btn'),'Core shell geometry must own the draggable title bar and native-like window-control hit regions.');

console.log('v3.66.9 import/SMB/window chrome PASS: project filter, nested SMB layering, semantic Core zoning, command contrast, restored scan controls, bright active chrome and frameless self-drawn window controls are enforced.');
