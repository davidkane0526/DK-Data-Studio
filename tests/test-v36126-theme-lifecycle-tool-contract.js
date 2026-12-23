const assert=require('assert');
const fs=require('fs');
const path=require('path');
const {readCoreCss}=require('./css-source');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const json=rel=>JSON.parse(read(rel));
const {normalizePluginPackage}=require('../desktop/plugin-package');



const ui=readCoreCss(root);
for(const token of ['--surface-primary:','--surface-secondary:','--surface-hover:','--border-subtle:','--text-primary:','--text-secondary:','--accent-primary:','--accent-contrast:','--app-bg:']){
  assert(ui.includes(token),`Core modern UI must publish semantic plugin token ${token}`);
}
for(const alias of ['--bg','--panel','--border','--text','--muted','--accent','--shadow','--line']) assert(!new RegExp(`${alias}(?![-\w])`).test(ui),`Legacy short theme token ${alias} must not return.`);
assert(ui.includes('.dkds-plugin-workspace')&&ui.includes('.analysis-page-header'),'Core must own PluginWorkspace and plugin-window chrome rather than leaving every plugin to restyle shared controls.');
const semanticRegistry=read('src/core/theme/semantic-registry.js');
const materialRoles=read('src/styles/theme/material-roles.css');
const materialRenderer=read('src/styles/theme/material-renderer.css');
assert(semanticRegistry.includes('.dkds-plugin-workspace')&&semanticRegistry.includes('.analysis-page'),'Core semantic registry must classify shared scientific/plugin workspaces as Material Surfaces.');
assert(materialRoles.includes('--dkds-material-base:var(--dkui-role-surface-surface,var(--dkui-surface))')&&materialRoles.includes('--dkds-material-border:var(--dkui-role-surface-border,var(--dkui-divider))'),'Surface role must resolve its base and border through semantic Theme tokens.');
assert(materialRenderer.includes('background-color:var(--dkds-material-base,var(--dkui-surface));')&&materialRenderer.includes('border-color:var(--dkds-material-border,var(--dkui-divider));'),'Material Renderer must be the single owner that turns semantic Surface tokens into paint.');
assert(!ui.includes('body.dkds-modern-ui #resonanceDedicatedPage .respar-left-panel,\nbody.dkds-modern-ui #resonanceDedicatedPage .respar-inspector-panel,\nbody.dkds-modern-ui #resonanceDedicatedPage .respar-floating-panel{\n  background:#fff'),'Modern UI must not force resonance/plugin panels back to a light-only surface.');

const resonance=read('src/plugins/resonance-workbench/unit-presentation.js');
assert(resonance.includes('units.panel.create')&&resonance.includes('units.header.create')&&resonance.includes('units.floatingChrome.create'),'Resonance production presentation must consume Core Unit semantic surfaces instead of painting runtime chrome.');
assert(!resonance.includes('background:rgba(255,255,255,.94)'),'Resonance floating tool chrome must not hard-code a light-only white overlay.');
const dataCenter=read('src/plugins/data-center/unit-presentation.js');
const unitFoundation=read('src/core/ui/modules/composition/unit-template-foundation.js');
assert(dataCenter.includes('units.panel.create')&&dataCenter.includes('units.header.create')&&dataCenter.includes('units.field.create')&&unitFoundation.includes("plain:'dkds-surface'")&&unitFoundation.includes("panel:'dkds-surface-header'")&&unitFoundation.includes("control.className='dkds-field-control'"),'Data Center must consume Unit/Core surface/header/control roles.');
const ter=read('src/plugins/ter-analysis/unit-presentation.js');
assert(ter.includes('ctx.ui.unitTemplates')&&ter.includes('units.panel.create')&&ter.includes('units.header.create')&&ter.includes('units.action.create'),'TER production presentation must consume Core Unit surfaces/header/actions without private visual chrome.');
const vthCss=read('examples/transfer-vth-lab/plugin.css');
const vthExample=read('examples/transfer-vth-lab/plugin.js');
assert(vthExample.includes('dkds-surface')&&vthExample.includes('dkds-field')&&vthExample.includes('dkds-metric'),'First-party Tool/TOP examples must demonstrate Core semantic visual primitives.');
assert(!/(?:background|color|border|box-shadow|font(?:-size)?)\s*:/.test(vthCss),'Vth example CSS must contain domain layout only, not private application chrome.');

const pluginWindowStyle=read('src/plugin-window/style.css');
assert(pluginWindowStyle.includes('background:var(--surface-primary)')&&pluginWindowStyle.includes('color:var(--text-tertiary)'),'Dedicated plugin-window status chrome must inherit the shared theme contract.');

const main=read('desktop/main.js');
const auxiliary=read('desktop/main-modules/auxiliary-window-runtime.js');
assert(auxiliary.includes("reuse !== false ? '__reusable__'"),'Reusable TOP/Tool renderers must be keyed by owner+activity, not duplicated per project tab.');
assert(auxiliary.includes('payload.prewarm === true && cachedBootstrap?.prewarm !== true')&&auxiliary.includes('prewarmSkipped:true'),'Prewarm must never downgrade a hydrated hidden reusable renderer back to an empty prewarm lifecycle.');
const metricsSource=read('desktop/main-modules/runtime-status.js');
const {collectRuntimeStatus}=require('../desktop/main-modules/runtime-status');
assert(main.includes("require('./main-modules/runtime-status')")&&
  /ipcMain\.handle\('system:getRuntimeStatus',\s*async\s*\(\)\s*=>\s*\(\{\s*\.\.\.collectRuntimeStatus\(\{app,BrowserWindow,auxiliaryBootstrap,APP_NAME\}\),\s*nativeDialogs:nativeDialogBroker\.diagnostics\(\)/.test(main),
  'Desktop status IPC must delegate to the canonical native metrics owner and preserve dialog diagnostics.');
assert(metricsSource.includes("bootstrap.prewarm===true?'预热':(win.isVisible()?'已打开':'已隐藏')"),'Memory inspection must expose reusable plugin renderer lifecycle instead of presenting duplicate-looking anonymous rows.');
const makeWindow=(id,pid,visible,destroyed=false)=>({
  isDestroyed:()=>destroyed,isVisible:()=>visible,getTitle:()=>'Window '+id,webContents:{id,getOSProcessId:()=>pid}
});
const bootstrap=(title,prewarm)=>({pluginWindow:{pluginId:'test.tool',activity:'tool',title:'Tool'},projectTabId:'project-A',title,prewarm});
const lifecycleStatus=collectRuntimeStatus({
  app:{isPackaged:false,getAppMetrics:()=>[31,32,33,34,35].map(pid=>({pid,type:'Tab',memory:{workingSetSize:1}}))},
  BrowserWindow:{getAllWindows:()=>[
    makeWindow(101,31,true),makeWindow(102,32,false),makeWindow(103,33,false),makeWindow(104,34,true),makeWindow(105,35,true,true)
  ]},
  auxiliaryBootstrap:new Map([
    [101,bootstrap('Project A',false)],[102,bootstrap('Project B',false)],[103,bootstrap('Project C',true)],[105,bootstrap('Destroyed',true)]
  ]),
  APP_NAME:'DKDS'
});
const byPid=new Map(lifecycleStatus.components.map(row=>[row.pid,row]));
assert.equal(lifecycleStatus.processCount,5);
for(const [pid,lifecycle,visible,prewarm,projectTitle] of [
  [31,'已打开',true,false,'Project A'],[32,'已隐藏',false,false,'Project B'],[33,'预热',false,true,'Project C']
]){
  const row=byPid.get(pid);
  assert.deepStrictEqual([row.pluginId,row.activityId,row.lifecycle,row.visible,row.prewarm,row.projectTitle],['test.tool','tool',lifecycle,visible,prewarm,projectTitle]);
  assert.equal(row.label,`插件 · Tool · ${projectTitle} · ${lifecycle}`);
}
assert.equal(new Set([31,32,33].map(pid=>byPid.get(pid).label)).size,3,'Reusable windows in distinct lifecycle states must display distinguishable memory rows.');
assert.equal(byPid.get(34).lifecycle,'主界面');
assert.equal(byPid.get(34).pluginId,'');
assert.equal(byPid.get(35).lifecycle,'','Destroyed renderer window metadata must not leak into process metrics.');
assert.equal(byPid.get(35).pluginId,'');

const pulseImport=json('src/plugins/pulse-import/plugin.json');
assert.equal(pulseImport.pluginType,'data','Pulse Text Import is intentionally a Data plugin and must not be relabeled as the user Tool plugin.');

const validTool={
  schema:1,
  manifest:{
    id:'com.example.tool-contract',name:'Tool Contract',version:'1.0.0',apiVersion:'1.19.0',pluginType:'tool',entry:'plugin.js',
    workspace:{role:'top',activity:'tool-contract',title:'Tool Contract'},
    window:{activity:'tool-contract',runtime:'runtime.js',scripts:['runtime.js'],reuse:true,prewarm:false,persistence:'project'},
    platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'adaptive'}}
  },
  files:{
    'plugin.js':"DKDSPlugins.define({id:'com.example.tool-contract',name:'Tool Contract',version:'1.0.0'},async()=>({}));",
    'runtime.js':'(() => {})();'
  }
};
const normalized=normalizePluginPackage(validTool);
assert.equal(normalized.manifest.pluginType,'tool','Explicit Tool plugin type must survive package normalization.');
assert.equal(normalized.manifest.workspace.role,'top','Tool workspace role must remain TOP.');
let rejected=false;
try{normalizePluginPackage({...validTool,manifest:{...validTool.manifest,workspace:{role:'top',activity:'other-tool'}}});}catch{rejected=true;}
assert(rejected,'Tool packages with a workspace/window activity mismatch must be rejected rather than silently classified/hosted incorrectly.');

const manager=read('src/core/plugins/manager-ui.js');
assert(manager.includes('state.typeFilter=type')&&manager.includes('window.DKDSPlugins?.activities?.refresh?.()'),'Installing a package must reveal its actual normalized type and rebuild the top Tool menu immediately.');

console.log('v3.61.27 shared plugin theme, reusable TOP lifecycle and Tool classification contracts passed.');
