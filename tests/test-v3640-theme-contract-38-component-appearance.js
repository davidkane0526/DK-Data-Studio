const sdkAtLeast=(value,floor)=>{const a=String(value||'0.0.0').split('.').map(Number),b=String(floor||'0.0.0').split('.').map(Number);for(let i=0;i<3;i++){const x=a[i]||0,y=b[i]||0;if(x!==y)return x>y;}return true;};
const assert=require('assert');
const fs=require('fs');
const path=require('path');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const json=rel=>JSON.parse(read(rel));
const Theme=require('../sdk/theme-contract');

const sdk=json('sdk/contract.json');
assert(sdkAtLeast(sdk.sdkVersion,'1.49.0'));
assert.equal(sdk.pluginApiVersion,'1.19.0');
assert.equal(sdk.themeContractVersion,'3.10.0');
assert(sdkAtLeast(sdk.minimumAppVersion,'3.70.6'));
assert.equal(Theme.version,'3.10.0');
for(const historical of ['contract:3.6.0','contract:3.7.0','contract:3.8.0','contract:3.9.0','contract:4.0.0','contract:2.9.0']) assert.equal(Theme.supports(historical),false,`Theme Contract 3.10 must not negotiate version capabilities: ${historical}`);
assert(Theme.supports('contract.appearance.components')&&Theme.supports('contract.appearance.components.tab'));
assert(Theme.supports('contract.scientific.precedence'));
assert.deepEqual(Theme.componentAppearanceComponents(),['tab','toolbarAction','toolbarGroup','panelHeader','inspectorHeader','menuItem','chip','statusBar','floatingChrome','field','treeRow']);
assert(Theme.componentAppearanceKeys().includes('surfaceSelected')&&Theme.componentAppearanceKeys().includes('indicator'));

const sample=Theme.validateProfile({
  modes:{
    light:{tokens:{surface:'#fff'},appearance:{components:{tab:{surfaceActive:'#eee9ff',indicator:'#705ce8'},toolbarAction:{surfaceHover:'#f3f1fc'}}},scientific:{mode:'fallback-only',seriesPalette:['#705ce8','#17a7a0']}},
    dark:{tokens:{surface:'#111827'},appearance:{components:{tab:{surfaceActive:'#2a2448',indicator:'#9887ff'}}}}
  },
  appearance:{roles:{sidebar:{surface:'#eef7f5'}},components:{panelHeader:{surface:'#f7f5fd'}}},
  scientific:{mode:'fallback-only',seriesPalette:['#2563eb','#14b8a6']}
});
const light=Theme.resolveProfile(sample,'light');
assert.equal(light.appearance.components.tab.surfaceActive,'#eee9ff');
assert.equal(light.appearance.components.panelHeader.surface,'#f7f5fd');
assert.equal(light.scientific.mode,'fallback-only');
assert.throws(()=>Theme.validateProfile({modes:{light:{appearance:{components:{unknownThing:{surface:'#fff'}}}},dark:{}}}),/unknown|Unknown|component/i);
assert.throws(()=>Theme.validateProfile({modes:{light:{appearance:{components:{tab:{padding:'#fff'}}}},dark:{}}}),/unknown|Unknown|padding/i);
assert.throws(()=>Theme.validateProfile({modes:{light:{scientific:{mode:'decorate-all'}},dark:{}}}),/fallback-only/i);

const runtime=read('src/core/theme/runtime.js');
for(const token of ["contractVersion:'3.10.0'",'--dkui-component-','appearanceComponents','consumption','fallback-only','user-explicit','plugin-domain-explicit','project-saved','theme-fallback','core-default']) assert(runtime.includes(token),`Theme runtime missing ${token}`);
const components=read('src/core/theme/component-appearance.js');
for(const token of ['toolbarAction','panelHeader','inspectorHeader','floatingChrome','AUTHORED_BUT_UNUSED','UNMANAGED_COMPONENT_APPEARANCE','appearance.components.']) assert(components.includes(token),`Component Appearance runtime missing ${token}`);
const semantic=read('src/core/theme/semantic-registry.js');assert(semantic.includes('top-level-activity-tab'),'Top-level toolbar identity must live in the canonical semantic registry.');
const componentCss=read('src/styles/theme/component-appearance.css');
for(const token of ['--dkui-component-tab-surface-active','--dkui-component-toolbar-action-surface-hover','--dkui-component-toolbar-group-surface','--dkui-component-panel-header-surface','--dkui-component-field-border-active','data-dkds-component-variant="secondary"']) assert(componentCss.includes(token),`Component Appearance CSS missing ${token}`);
const legacyThemeCss=read('src/styles/theme/contract.css');
for(const forbidden of ['.project-tab{background:var(--dkui-surface-soft)', '.activity-tab.active,.primary-activity-bar', '.toolbar-group,.system-core-tools-group){background:var(--dkui-surface-soft)']) assert(!legacyThemeCss.includes(forbidden),`Old component paint owner remains: ${forbidden}`);

const coverage=read('src/core/theme/coverage-runtime.js');
for(const token of ["VERSION='4.0.0'",'appearanceCoverage','authoredUnused','appearanceOk','consumption']) assert(coverage.includes(token),`Theme Coverage missing ${token}`);
const debug=read('src/core/theme/debug-runtime.js');
for(const token of ['componentIdentity','appearanceSlot','resolvedTokenSource','sourceTheme']) assert(debug.includes(token),`Theme Debug missing ${token}`);
const gallery=read('src/core/theme/test-gallery.js');
for(const token of ["VERSION='4.1.0'",'Theme Component Gallery','Toolbar Action','Panel Header','Inspector Header','Menu Item','ScientificPlot / neutral data surface','Tooltip / Popover','data-gallery-meta']) assert(gallery.includes(token),`Theme Gallery missing ${token}`);

const api=read('src/core/plugins/kernel/modules/plugin-api.js');
assert(api.includes('appearanceComponents:')&&api.includes('consumption:')&&api.includes("mode:'fallback-only'"));
const dts=read('sdk/plugin-api.d.ts');
for(const token of ["contractVersion:'3.10.0'",'DKDSThemeAppearanceComponent','DKDSThemeComponentAppearanceValues','appearanceComponents()','consumption():DKDSThemeConsumptionReport',"mode:'fallback-only'"]) assert(dts.includes(token),`SDK type missing ${token}`);
const presentationModel=read('src/core/ui/modules/presentation/model.js'),mobile=read('src/core/ui/modules/presentation/presenters.js');
assert(presentationModel.includes('components:window.DKDSTheme?.appearanceComponents?.()')&&presentationModel.includes('consumption:window.DKDSTheme?.consumption?.()')&&presentationModel.includes('scientific:window.DKDSTheme?.scientific?.()'));
assert(mobile.includes('themeComponents:core.theme.components')&&mobile.includes('themeConsumption:core.theme.consumption')&&mobile.includes('themeScientific:core.theme.scientific'));

const model=read('src/core/ui/modules/scientific-curve/model.js');
assert(model.includes('curve?.color||scaled||initial?.color||this.categoricalColor(index)'),'Explicit/scaled/project series color must precede Theme fallback palette.');
const series=read('src/core/ui/modules/series/primitives.js');
assert(series.includes('DKDSTheme?.scientific?.()?.seriesPalette'),'Series Registry must consume Theme palette only as fallback source.');

const pulseViews=read('src/plugins/pulse-analysis/unit-presentation.js');
for(const title of ['当前文件 · 原始波形诊断','脉冲条件 → 读取电流','脉冲条件 → 脉冲电流']) assert(pulseViews.includes(`title:'${title}'`),`Pulse Unit production presentation must preserve accepted PlotView title: ${title}`);
assert(pulseViews.includes("variant:'plot-minimal'")&&pulseViews.includes("className:'pulse-card-heading pulse-plot-heading'")&&pulseViews.includes("titleClassName:'dkds-plot-view-title'")&&pulseViews.includes("actionsClassName:'pulse-plot-actions'"),'Pulse production PlotView headers must be expressed through the source-parity Unit Header anatomy.');
assert.equal((pulseViews.match(/createPlotCard\(/g)||[]).length,4,'Pulse source must define one createPlotCard helper and instantiate exactly three PlotView cards.');
assert(!pulseViews.includes('dkds-toolbar pulse-plot-actions')&&!pulseViews.includes('pulse-plot-heading dkds-toolbar'),'Pulse must not create an independent toolbar inside PlotView headers.');
const pulseCss=read('src/plugins/pulse-analysis/plugin.css');
assert(!pulseCss.includes('.pulse-plot-actions{')&&!pulseCss.includes('.pulse-plot-heading{padding:'),'Pulse plugin must not own PlotView action/header geometry.');
assert(pulseViews.includes('dkds-surface-heading-stack')&&!pulseCss.includes('.pulse-card-heading:not(.dkds-plot-view-head) h3'),'Non-plot card heading typography must be Core-owned through the shared SurfaceHeader heading stack.');
const plotCore=read('src/styles/structure/plugin-workspace.css');
const desktopChrome=read('src/styles/structure/desktop-chrome-geometry.css');
assert(/\.dkds-plot-view-head\{[^}]*grid-template-columns:minmax\(0,1fr\) auto/s.test(plotCore));
assert(/\.dkds-plot-view-actions\{[^}]*height:100%[^}]*display:flex/s.test(desktopChrome));

const coreIdentity=[read('src/core/theme/runtime.js'),read('src/core/theme/component-appearance.js'),read('src/styles/theme/component-appearance.css')].join('\n').toLowerCase();
assert(!coreIdentity.includes('aurora-pop')&&!coreIdentity.includes('aurora pop'),'Theme 3.8 Core must remain profile-identity neutral.');
console.log('v3.64.0 Theme Contract 3.8 component appearance / consumption / gallery and Pulse PlotView ownership PASS');

// Optional TreeRow is an additive, explicit paint contract. Older themes
// never inherit it from menuItem or from Core fallback values.
assert(Theme.supports('contract.appearance.components.treeRow'));
assert(!Theme.resolveProfile(sample,'light').appearance.components.treeRow);
const treeProfile=Theme.validateProfile({modes:{
 light:{appearance:{components:{treeRow:{surface:'#e5edf5',surfaceHover:'#dce7f0',radius:7,shadow:'2px 2px 4px #a7b8c8',shadowSelected:'inset 2px 2px 4px #a7b8c8',variants:{selected:{surface:'#c7d9e9',text:'#203040'}}}}}},
 dark:{appearance:{components:{treeRow:{surface:'#29333e',surfaceHover:'#324252',radius:7,shadow:'2px 2px 4px #111820',shadowSelected:'inset 2px 2px 4px #111820',variants:{selected:{surface:'#3b5770',text:'#ffffff'}}}}}}
}});
assert.throws(()=>Theme.validateProfile({modes:{light:{appearance:{components:{treeRow:{padding:99}}}},dark:{}}}),/unknown|padding/i);
const vm=require('node:vm');
const styleValues=new Map(),style={get length(){return styleValues.size;},item:i=>[...styleValues.keys()][i],getPropertyValue:k=>styleValues.get(k)||''};
const row={dataset:{dkdsComponentIdentity:'treeRow'},style,matches:()=>true,querySelectorAll:()=>[],closest:()=>null};
let activeProfile=sample,mode='light';
const sandbox={console,document:{readyState:'loading',addEventListener(){}},DKDSThemeContract:Theme,DKDSSemanticUI:{
 components:()=>[{id:'treeRow',label:'Tree Row',selector:'.dkds-tree-row',expectedRole:''}],
 resolveComponent:el=>el===row?{id:'treeRow',target:row}:null,variantOf:()=>'',componentContextOf:()=> 'standalone',nearestMaterialRole:()=>'',nearestMaterialContext:()=>'',assign(){}
 },DKDSTheme:{preview:()=>Theme.resolveProfile(activeProfile,mode)},DKDSFrameScheduler:{schedule(){}},DKDSStyleGate:{KINDS:{CONFIG_TOKEN:'token'},setToken:(_el,k,v)=>styleValues.set(k,v),remove:(_el,k)=>styleValues.delete(k)}};
sandbox.window=sandbox;
vm.runInNewContext(components,sandbox);
const appearance=sandbox.DKDSThemeComponentAppearance;
appearance.assign(row,{syncSemantic:false});
assert(!row.dataset.dkdsTreeRowAppearance,'legacy theme has no opt-in marker');
assert(!styleValues.has('--dkui-component-tree-row-shadow'));
activeProfile=treeProfile;
for(const [current,fill,shadow] of [['light','#c7d9e9','inset 2px 2px 4px #a7b8c8'],['dark','#3b5770','inset 2px 2px 4px #111820']]){
 mode=current;appearance.assign(row,{syncSemantic:false});
 assert.equal(row.dataset.dkdsTreeRowAppearance,'true');
 assert.equal(styleValues.get('--dkui-component-tree-row-variant-selected-surface'),fill);
 assert.equal(styleValues.get('--dkui-component-tree-row-shadow-selected'),shadow);
}
activeProfile=sample;appearance.assign(row,{syncSemantic:false});
assert(!row.dataset.dkdsTreeRowAppearance);assert.equal(styleValues.size,0,'switching away removes authored TreeRow values');
assert(semantic.includes("id:'treeRow'")&&semantic.includes('.dkds-tree-row:has(>.dkds-list>.dkds-list-item'));
const legacyTreeCss=read('src/styles/unit/parts-base.css')+read('src/styles/unit/parts-state.css')+read('src/styles/unit/parts-look.css');
assert(legacyTreeCss.includes('not([data-dkds-tree-row-appearance="true"])'));
assert(componentCss.includes('[data-dkds-component-identity="treeRow"][data-dkds-tree-row-appearance="true"]'));
assert(componentCss.includes('var(--dkui-component-tree-row-variant-selected-shadow,var(--dkui-component-tree-row-shadow-selected,'));
assert(componentCss.includes(':has(>.dkds-list>.dkds-list-item:focus-visible)'));
assert(read('src/core/ui/parts-runtime.js').includes("className:'dkds-tree-leaf dkds-tree-row'"));
assert(dts.includes("'treeRow'"));
assert(gallery.includes('Tree Row')&&gallery.includes('DKDSThemeComponentAppearance?.assign?.(root')&&gallery.includes('data-gallery-profile'));
console.log('Optional TreeRow explicit light/dark paint, cleanup, direct-state and legacy fallback contract: passed');

// Optional independent role depth and existing chrome/chip slots are
// validated and consumed without changing the old profile fallback.
assert(Theme.supports('contract.appearance.role-depth'));
assert(Theme.roleDepthRoles().includes('surface')&&!Theme.roleDepthRoles().includes('control'));
assert(!Theme.resolveProfile(sample,'light').appearance.roles.surface?.shadow);
const relief=Theme.validateProfile({modes:{
 light:{appearance:{roles:{surface:{surface:'#e8edf4',border:'#c3cfdd',shadow:'3px 3px 8px #aabbcc',radius:12},elevated:{shadow:'none',radius:9}},components:{chip:{radius:6,shadow:'inset 2px 2px 4px #aabbcc',variants:{success:{shadow:'none',radius:5}}},statusBar:{shadow:'none',radius:4,surfaceHover:'#dce7ef'},floatingChrome:{shadow:'3px 3px 8px #aabbcc',radius:10,shadowActive:'inset 2px 2px 4px #aabbcc',variants:{active:{shadow:'none',radius:8}}}}}},
 dark:{appearance:{roles:{surface:{surface:'#27313e',border:'#42526a',shadow:'3px 3px 8px #101824',radius:10}},components:{chip:{radius:7,shadow:'inset 2px 2px 4px #111820'},statusBar:{shadow:'0 1px 3px #101824',radius:3},floatingChrome:{shadow:'3px 3px 8px #101824',radius:9}}}}
}});
assert.throws(()=>Theme.validateProfile({modes:{light:{appearance:{roles:{control:{shadow:'none'}}}},dark:{}}}),/independent material roles/);
assert.throws(()=>Theme.validateProfile({modes:{light:{appearance:{roles:{surface:{radius:65}}}},dark:{}}}),/between/);
assert.throws(()=>Theme.validateProfile({modes:{light:{appearance:{roles:{surface:{shadow:'url(x)'}}}},dark:{}}}),/shadow/);
for(const [current,shadow,radius] of [['light','3px 3px 8px #aabbcc','12px'],['dark','3px 3px 8px #101824','10px']]){
 const role=Theme.resolveProfile(relief,current).appearance.roles.surface;
 assert.equal(role.shadow,shadow);assert.equal(role.radius,radius);assert(role.border&&role.surface);
}
const chromeRows=['statusBar','floatingChrome','chip'].map(id=>{
 const values=new Map();const style={get length(){return values.size;},item:i=>[...values.keys()][i],getPropertyValue:k=>values.get(k)||''};
 return {dataset:{dkdsComponentIdentity:id},style,values,matches:()=>true,querySelectorAll:()=>[],closest:()=>null};
});
let chromeProfile=sample,chromeMode='light',chromeVariant='';
const chromeSandbox={...sandbox,DKDSSemanticUI:{
 components:()=>chromeRows.map(el=>({id:el.dataset.dkdsComponentIdentity,label:el.dataset.dkdsComponentIdentity,selector:'fixture',expectedRole:''})),
 resolveComponent:el=>chromeRows.includes(el)?{id:el.dataset.dkdsComponentIdentity,target:el}:null,variantOf:el=>el===chromeRows[1]?chromeVariant:'',componentContextOf:()=> 'standalone',nearestMaterialRole:()=>'',nearestMaterialContext:()=>'',assign(){}
},DKDSTheme:{preview:()=>Theme.resolveProfile(chromeProfile,chromeMode)},DKDSStyleGate:{KINDS:{CONFIG_TOKEN:'token'},setToken:(el,k,v)=>el.values.set(k,v),remove:(el,k)=>el.values.delete(k)}};
chromeSandbox.window=chromeSandbox;
vm.runInNewContext(components,chromeSandbox);
const chromeAppearance=chromeSandbox.DKDSThemeComponentAppearance;
const [status,floating,chip]=chromeRows;
const applyChrome=()=>chromeRows.forEach(el=>chromeAppearance.assign(el,{syncSemantic:false}));
applyChrome();assert(!status.dataset.dkdsComponentDepth&&!floating.dataset.dkdsComponentDepth);
chromeProfile=relief;applyChrome();
assert.equal(status.dataset.dkdsComponentDepth,'true');assert.equal(status.dataset.dkdsComponentRadius,'true');
assert.equal(status.dataset.dkdsComponentStatePaint,'hover');assert(!status.dataset.dkdsComponentDepthStates);
assert.equal(floating.dataset.dkdsComponentDepthStates,'active');
assert.equal(chip.values.get('--dkui-component-chip-radius'),'6px');assert(!chip.dataset.dkdsComponentDepth);
chromeVariant='active';applyChrome();assert.equal(floating.values.get('--dkui-component-floating-chrome-variant-active-shadow'),'none');
assert.equal(floating.values.get('--dkui-component-floating-chrome-variant-active-radius'),'8px');
chromeMode='dark';chromeVariant='';applyChrome();assert(!floating.dataset.dkdsComponentDepthStates&&!status.dataset.dkdsComponentStatePaint);
assert.equal(chip.values.get('--dkui-component-chip-radius'),'7px');
chromeProfile=sample;applyChrome();assert(!status.dataset.dkdsComponentDepth&&!floating.dataset.dkdsComponentRadius);assert(chromeRows.every(el=>el.values.size===0));
assert(componentCss.includes('--dkds-ca-chip-shadow-selected:var(--dkui-component-chip-shadow-selected,'));
assert(componentCss.includes('--dkui-component-chip-variant-success-shadow'));
assert(componentCss.includes('[data-dkds-component-depth-states~="active"]'));
assert(componentCss.includes('--dkui-role-floating-shadow,0 0 var(--dkui-effect-glow-radius'));
const roleCss=read('src/styles/theme/material-roles.css'),rendererCss=read('src/styles/theme/material-renderer.css');
assert(roleCss.includes('--dkds-material-shadow:var(--dkui-role-surface-shadow,var(--dkui-shadow-1))'));
assert(roleCss.includes('--dkds-material-radius:var(--dkui-role-surface-radius,initial)'));
assert(rendererCss.includes('border-radius:var(--dkds-material-radius,var(--dkds-visual-radius))'));
assert(rendererCss.includes('var(--dkds-material-shadow-layer,var(--dkds-material-shadow'));
assert(rendererCss.includes('[data-dkds-surface-edge="none"]{border-width:0;outline:none;box-shadow:none}'));
assert(runtime.includes("value==='none'?'0 0 0 rgba(0,0,0,0)':value"));
assert(api.includes('supports: feature => window.DKDSTheme?.supports?.(feature)===true'));
assert(read('sdk/tools/dkds-plugin.js').includes('supports:ThemeContract.supports'));
console.log('Independent material relief, chrome/chip state consumption, feature detection and legacy cleanup: passed');

// Dark contrast guard uses literal, validated colors only and keeps legacy
// fallback white when no component foreground is authored.
const contrastRows=['toolbarAction','tab'].map(id=>{
 const values=new Map(),style={get length(){return values.size;},item:i=>[...values.keys()][i],getPropertyValue:k=>values.get(k)||''};
 return {dataset:{dkdsComponentIdentity:id},style,values,matches:()=>true,querySelectorAll:()=>[],closest:()=>null};
});
const darkProfile=Theme.validateProfile({modes:{light:{},dark:{tokens:{canvas:'#18212b',surface:'#29333e',accent:'#8cc7ed',accentHover:'#b1dfff'},appearance:{roles:{surface:{surface:'#29333e'}},components:{
 toolbarAction:{variants:{primary:{surface:'#8cc7ed',text:'#18384d',surfaceHover:'#112233',surfaceActive:'#112233',textActive:'#142536',surfaceSelected:'#b1dfff',textSelected:'#ffffff'}}},
 tab:{surfaceSelected:'rgba(255,255,255,.70)',textSelected:'#ffffff'}
}}}}});
let contrastProfile=sample,contrastMode='dark';
const contrastSandbox={...chromeSandbox,DKDSSemanticUI:{
 components:()=>contrastRows.map(el=>({id:el.dataset.dkdsComponentIdentity,label:el.dataset.dkdsComponentIdentity,selector:'fixture',expectedRole:''})),
 resolveComponent:el=>contrastRows.includes(el)?{id:el.dataset.dkdsComponentIdentity,target:el}:null,variantOf:el=>el===contrastRows[0]?'primary':'selected',componentContextOf:()=> 'standalone',nearestMaterialRole:()=> 'surface',nearestMaterialContext:()=>'',assign(){}
},DKDSTheme:{preview:()=>({...Theme.resolveProfile(contrastProfile,contrastMode),mode:contrastMode})}};
contrastSandbox.window=contrastSandbox;
vm.runInNewContext(components,contrastSandbox);
const safe=contrastSandbox.DKDSThemeComponentAppearance,policy=safe.contrastPolicy;
const [action,tab]=contrastRows,applyContrast=()=>contrastRows.forEach(el=>safe.assign(el,{syncSemantic:false}));
applyContrast();assert(!action.values.has('--dkui-component-toolbar-action-contrast-idle'),'legacy white fallback is not overridden');
contrastProfile=darkProfile;applyContrast();
assert.equal(action.values.get('--dkui-component-toolbar-action-contrast-idle'),'#18384d','Soft Relief bright fill keeps dark authored text');
assert.equal(action.values.get('--dkui-component-toolbar-action-contrast-hover'),'#fff','bad dark text on dark hover fill gets white');
assert.equal(action.values.get('--dkui-component-toolbar-action-contrast-active'),'#fff');
assert.equal(action.values.get('--dkui-component-toolbar-action-contrast-selected'),'#000','low contrast white on bright fill gets black');
assert.equal(tab.values.get('--dkui-component-tab-contrast-selected'),'#000','alpha fill is composited against the role surface');
assert.equal(policy.chooseDarkForeground('hsl(210,30%,15%)','#f0f5f9',[[20,30,40,1]]),'hsl(210,30%,15%)');
assert.equal(policy.chooseDarkForeground('rgba(255,255,255,.1)','#103050',[[20,30,40,1]]),'#fff');
assert.equal(policy.chooseDarkForeground('#fff','url(unsafe)',[[20,30,40,1]]),'');
assert.equal(policy.chooseDarkForeground('var(--unsafe)','#fff',[[20,30,40,1]]),'');
contrastMode='light';applyContrast();assert(!action.values.has('--dkui-component-toolbar-action-contrast-idle'),'light mode removes derived dark token');
assert(componentCss.includes('--dkds-ca-dark-contrast:var(--dkui-component-toolbar-action-contrast-idle,#fff)'));
assert(componentCss.includes('--dkds-ca-dark-contrast:var(--dkui-component-tab-contrast-selected,#fff)'));
console.log('Dark adaptive contrast preserves authored readable text; literal alpha and black/white fallback passed');

// Diagnostic sentinels deliberately separate authored, CSS-mapped and
// actually rendered values. A schema-valid slot must not be declared consumed
// merely because assignment produced an inline CSS custom property.
const inspectorProfile=Theme.validateProfile({modes:{light:{tokens:{focus:'rgba(20,30,40,.05)',canvas:'#ffffff'},appearance:{components:{toolbarAction:{surface:'#FF96D1',surfaceHover:'#5ACDDD',text:'#29102A',textSoft:'#778899',border:'#C5007E',radius:7,shadow:'none',variants:{primary:{surface:'#AA77CC',shadow:'2px 2px 0 #304ED4'}},contexts:{grouped:{surface:'#FF96D1'}}}}}},dark:{tokens:{focus:'#8DFF26',canvas:'#21162D'},appearance:{components:{toolbarAction:{surface:'#6D1451',surfaceHover:'#00566A',surfaceActive:'#773700',text:'#FFE3F6',textActive:'#FFF2CD',border:'#FF77CA',radius:7,shadow:'none'}}}}}});
const resolvedInspector=Theme.resolveProfile(inspectorProfile,'light').appearance;
const tracing=Theme.resolveComponentAppearanceTrace(resolvedInspector,'toolbarAction',{variant:'primary',context:'grouped',role:'surface'});
assert.equal(tracing.values.surface,'#FF96D1');
assert.equal(tracing.paths.surface,'appearance.components.toolbarAction.contexts.grouped.surface');
assert.equal(tracing.paths.shadow,'appearance.components.toolbarAction.variants.primary.shadow');
assert.deepEqual(tracing.values,Theme.resolveComponentAppearance(resolvedInspector,'toolbarAction',{variant:'primary',context:'grouped',role:'surface'}));
const tokenValues=new Map(),computedValues=new Map([['background-color','rgb(109, 20, 81)'],['color','rgb(255, 227, 246)'],['border-top-color','rgb(255, 119, 202)'],['border-top-left-radius','7px'],['box-shadow','none']]);
const probe={id:'fixture-inspector-action',dataset:{dkdsComponentIdentity:'toolbarAction'},style:{get length(){return tokenValues.size;},item:i=>[...tokenValues.keys()][i],getPropertyValue:k=>tokenValues.get(k)||''},matches:selector=>selector==='[data-dkds-component-identity]',closest:()=>null,getClientRects:()=>[{}],querySelectorAll:()=>[]};
const styleRule={selectorText:'[data-dkds-component-identity="toolbarAction"]',style:{length:1,item:()=> 'background',getPropertyValue:()=> 'var(--dkui-component-toolbar-action-surface)',cssText:'background:var(--dkui-component-toolbar-action-surface); border-radius:var(--dkui-component-toolbar-action-radius);'}};
const coreImport={href:'https://fixture.local/src/styles/theme/component-appearance.css',cssRules:[styleRule]};
const coreSheet={href:'https://fixture.local/src/core.css',cssRules:[{styleSheet:coreImport}]};
let diagnosticMode='dark',fixtureState='idle',fixtureVariant='';
const diagnosticSandbox={...sandbox,document:{readyState:'loading',addEventListener(){},styleSheets:[coreSheet],querySelectorAll(){return [probe];}},getComputedStyle:()=>({getPropertyValue:key=>computedValues.get(key)||tokenValues.get(key)||''}),DKDSTheme:{preview:()=>({...Theme.resolveProfile(inspectorProfile,diagnosticMode),id:'fixture.inspector',mode:diagnosticMode}),previewForElement:()=>({...Theme.resolveProfile(inspectorProfile,diagnosticMode),id:'fixture.inspector',mode:diagnosticMode})},DKDSSemanticUI:{components:()=>[{id:'toolbarAction',label:'Toolbar Action',selector:'button',expectedRole:''}],resolveComponent:el=>el===probe?{id:'toolbarAction',target:probe,definition:{label:'Toolbar Action',expectedRole:''}}:null,selectorDefinition:()=>({id:'toolbarAction'}),stateOf:()=>fixtureState,variantOf:()=>fixtureVariant,componentContextOf:()=> 'grouped',nearestMaterialRole:()=> 'surface',nearestMaterialContext:()=> 'panel',assign(){}},DKDSStyleGate:{KINDS:{CONFIG_TOKEN:'token'},setToken:(_el,k,v)=>tokenValues.set(k,v),remove:(_el,k)=>tokenValues.delete(k)}};
diagnosticSandbox.window=diagnosticSandbox;
vm.runInNewContext(components,diagnosticSandbox);
const inspector=diagnosticSandbox.DKDSThemeComponentAppearance;
inspector.assign(probe,{syncSemantic:false});
const observed=()=>inspector.inspect(probe).paint;
assert(observed().some(row=>row.kind==='surface'&&row.status==='CONSUMED'));
assert.equal(inspector.consumption().components.toolbarAction.slots.radius.status,'MAPPED','CSSOM shorthand is a real read path');
const scan=inspector.scan();
assert(scan.authored.some(row=>row.slot==='surfaceHover'&&row.status==='AUTHORED_BUT_UNUSED'),'valid but unwired slot is not automatically consumed');
assert(scan.interaction.some(row=>row.state==='pressed'&&row.status==='NOT_OBSERVED'));
computedValues.set('background-color','rgb(18, 52, 86)');
const disconnected=inspector.inspect(probe).paint.find(row=>row.kind==='surface');
assert.equal(disconnected.status,'TOKEN_NOT_CONSUMED');assert.equal(disconnected.expected,'#6D1451');assert.equal(disconnected.sourcePath,'appearance.components.toolbarAction.surface');
assert.equal(inspector.scan().summary.tokenDisconnected,1);
diagnosticMode='light';fixtureVariant='primary';inspector.assign(probe,{syncSemantic:false});
assert.equal(tokenValues.get('--dkui-component-toolbar-action-variant-primary-surface'),'#FF96D1','global primary token is replaced by final grouped override even when it equals base');
assert.equal(tokenValues.get('--dkui-component-toolbar-action-variant-primary-shadow'),'2px 2px 0 #304ED4');
assert.notEqual(tokenValues.get('--dkui-component-focus-ring'),'rgba(20,30,40,.05)','old nearly invisible focus halo becomes an accessible ring');
diagnosticMode='dark';fixtureVariant='';inspector.assign(probe,{syncSemantic:false});
assert.equal(tokenValues.get('--dkui-component-focus-ring'),'#8DFF26','readable authored diagnostic focus token remains exact');
assert(!tokenValues.has('--dkui-component-toolbar-action-variant-primary-shadow'),'variant cleanup is exact after mode/profile switch');
console.log('Control Inspector sentinels: actual paint evidence, CSSOM import/shorthand mapping, unobserved state, mismatch, contextual variant and focus regression passed.');
