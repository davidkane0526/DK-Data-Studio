const fs=require('fs');
const path=require('path');
const os=require('os');
const vm=require('vm');
const {readBuiltinPluginWindows,listBuiltinPluginWindows,readPluginWindows}=require('../desktop/plugin-window-manager');
const {normalizePluginPackage}=require('../desktop/plugin-package');

const root=path.resolve(__dirname,'..');
function read(rel){return fs.readFileSync(path.join(root,rel),'utf8');}
function fail(message){console.error(`PLUGIN WINDOW ERROR: ${message}`);process.exitCode=2;}
function assert(ok,message){if(!ok)fail(message);}

const shellHtml=read('src/plugin-window/index.html');
const shellRuntime=read('src/plugin-window/runtime.js'),shellLifecycle=read('src/plugin-window/lifecycle.js');
const shellLoader=read('src/plugin-window/package-loader.js');
const shellStyle=read('src/plugin-window/style.css');
const main=read('desktop/main.js');
const auxiliary=read('desktop/main-modules/auxiliary-window-runtime.js');
const preload=read('desktop/preload.js');
const manager=read('desktop/plugin-window-manager.js');
const kernel=read('src/generated/runtime/plugin-kernel.js');
const app=read('src/generated/runtime/app.js');
const pulseRuntime=read('src/plugins/pulse-analysis/window-runtime.js');
const pulseService=read('src/plugins/pulse-analysis/analysis-service.js');
const terRuntime=read('src/plugins/ter-analysis/window-runtime.js');
const terService=read('src/plugins/ter-analysis/analysis-service.js');
const terFeature=read('src/plugins/ter-analysis/feature-runtime.js');
const resonanceRuntime=read('src/plugins/resonance-workbench/window-runtime.js');
const resonanceFeatureRuntime=read('src/plugins/resonance-workbench/feature-runtime.js');
const resonanceTerTask=read('src/plugins/resonance-workbench/resonant-ter-task.js');

assert(!shellHtml.includes('../generated/runtime/app.js'),'Dedicated plugin window must not load the full src/generated/runtime/app.js renderer.');
assert(!shellHtml.includes('plugin-index'),'Dedicated plugin window must not load the full generated plugin index.');
assert(!shellHtml.includes('正在打开插件'),'Dedicated plugin window must not show a startup/loading page.');
assert(!shellHtml.includes('plotly.min.js'),'Plugin dependencies must be loaded on demand, not statically by the shell.');
assert(!shellHtml.includes('../science/'),'Plugin science dependencies must be loaded on demand.');
assert(!shellHtml.includes('../generated/runtime/plugin-kernel.js'),'Plugin kernel must be loaded on demand with the target plugin dependencies.');
assert(!shellStyle.includes('.plugin-window-loading'),'Startup loading overlay CSS must be removed.');
assert(shellLoader.includes('DEPENDENCY_SCRIPTS'),'Dedicated runtime must have an allowlisted shared dependency map.');
assert(shellLoader.includes('loadDependencies(spec)')&&shellRuntime.includes('loadDependencies(spec)'),'Dedicated runtime must load dependencies declared by the target plugin.');
assert(shellRuntime.includes('for(const file of (spec.scripts||[]))'),'Dedicated runtime must support plugin-local support scripts without host changes.');
assert(shellLifecycle.includes('onActivityWillHide'),'Dedicated lifecycle owner must flush its project snapshot before a cached window is hidden.');
assert(shellRuntime.includes('pushSnapshot(true);'),'Dedicated runtime must persist a final snapshot before hiding/closing.');
assert(shellRuntime.includes('artifactDeltaPayload()'),'Dedicated runtime must send artifact deltas instead of relying on whole-project replacement.');
assert(shellRuntime.includes('pluginState:pluginId'),'Dedicated runtime must send only its namespaced project-slice state.');

assert(auxiliary.includes("src', 'plugin-window', 'index.html"),'Auxiliary-window runtime must route dedicated activities to src/plugin-window/index.html.');
assert(!main.includes("mode !== 'compatibility'")&&!main.includes("query: { aux: activityId }"),'TOP windows must not fall back to the full host renderer.');
assert(main.includes('resolveConfiguredPluginWindow'),'main.js must resolve built-in and external plugin-owned window manifests.');
assert(main.includes('listConfiguredPluginWindows'),'main.js must enumerate built-in and external dedicated windows from manifests.');
assert(main.includes("ipcMain.handle('windows:listPluginWindows'"),'renderer must be able to discover all dedicated-window policies.');
assert(main.includes('hideDedicatedAuxiliaryWindow'),'Dedicated windows must support hide/reuse.');
assert(auxiliary.includes("win.on('close', event =>")&&auxiliary.includes('pluginWindow?.reuse !== false'),'native close interception must follow generic manifest reuse policy.');
assert(main.includes('projectSnapshotDigest'),'Cached windows must avoid renderer/project replacement when the snapshot is unchanged.');
assert(auxiliary.includes('synchronized:projectChanged'),'Reuse result must record whether a hidden renderer required project synchronization.');
assert(main.includes("windows:syncPluginActivities"),'disabled independent plugins must dispose cached windows generically.');
assert(main.includes('pluginState: payload?.pluginState'),'main process must forward namespaced plugin state.');
assert(main.includes('artifactDelta: payload?.artifactDelta'),'main process must forward incremental artifact changes.');
assert(main.includes('artifactHydration:spec.artifactHydration'),'windows:listPluginWindows must expose the machine-owned Artifact hydration contract to the renderer.');
assert(app.includes('contract?.artifactHydration'),'Dedicated activity bootstrap must fall back to the machine window contract when runtime Activity metadata is not mounted yet.');

assert(preload.includes('onActivityWillHide'),'preload must expose the hide/snapshot lifecycle event.');
assert(preload.includes('listPluginWindows'),'preload must expose manifest-driven dedicated-window discovery.');
assert(preload.includes('prewarmActivityWindow'),'preload must expose background plugin-window prewarming.');
assert(preload.includes('syncPluginActivityWindows'),'preload must expose cached-window synchronization after plugin enable/disable.');
assert(preload.includes('markActivityWindowReady'),'preload must let the dedicated renderer report readiness.');
assert(preload.includes('onActivityWillShow'),'preload must expose cached-window show/resize lifecycle events.');

assert(app.includes('function prewarmDedicatedPluginWindows()'),'main renderer must have generic dedicated-window prewarming.');
assert(app.includes('window.electronAPI.listPluginWindows()'),'prewarming must discover manifests instead of using an activity whitelist.');
assert(app.includes("activity?.openMode==='window'"),'prewarming must intersect manifest windows with currently enabled activities.');
assert(!app.includes("const activities=['data-center','ter','pulse']"),'dedicated prewarming must never hard-code the current three activities.');
assert(app.includes('function applyDedicatedActivitySnapshot'),'main renderer must merge independent-window state by plugin namespace.');
assert(app.includes('tab.pluginState[pluginId]'),'dedicated snapshots must update only their owning plugin namespace.');
assert(app.includes('applyArtifactDeltaToTab'),'dedicated artifact changes must merge incrementally.');
assert(!app.includes('mergeCompatibilityActivityProject'),'main renderer must not retain compatibility TOP whole-project merge paths.');
assert(app.includes('if(!tab||!payload?.pluginId)return'),'owner renderer must accept only plugin-owned namespaced activity snapshots.');
assert(kernel.includes("if(value.primary===undefined&&(role==='top'||value.openMode==='window'))value.primary=true"),'TOP/independent activities must default to first-level navigation without shell whitelists.');

assert(shellRuntime.includes('markActivityWindowReady'),'dedicated runtime must signal completion after the target plugin is mounted.');
assert(shellRuntime.includes('markActivityWindowFailed'),'dedicated runtime must report startup failure instead of remaining hidden forever.');
assert(preload.includes("markActivityWindowFailed: payload => ipcRenderer.send('windows:activityFailed'"),'preload must expose dedicated-window startup failure reporting.');
assert(preload.includes('onActivityWindowFailed'),'owner renderer must receive dedicated-window startup failures.');
assert(main.includes('markAuxiliaryWindowFailed')&&auxiliary.includes('auxiliaryFailures'),'main process must track failed dedicated windows separately from ready windows.');
assert(shellRuntime.includes('const previousBootstrap=bootstrap')&&shellRuntime.includes('const promoteFromPrewarm=previousBootstrap?.prewarm===true&&nextBootstrap.prewarm!==true')&&shellRuntime.includes("reason:promoteFromPrewarm?'prewarm-open':'project-hydrate'"),'Runtime-only prewarm -> first-open must hydrate the project exactly when the hidden renderer is promoted to a real activity.');
assert(shellRuntime.includes("if(bootstrap.prewarm===true)")&&shellRuntime.includes("startupProfile.prewarmMode='runtime-only'"),'Hidden prewarm must stop before domain project/activity rendering.');
assert(auxiliary.includes('if (promoteFromPrewarm)')&&auxiliary.includes('auxiliaryReady.delete(previous.webContents.id)')&&auxiliary.includes('auxiliaryPendingShow.add(previous.webContents.id)'),'Main-process auxiliary runtime must wait for a second hydrated ready signal before showing a runtime-only prewarmed window.');
assert(shellLifecycle.includes('onActivityWillShow'),'dedicated lifecycle owner must relayout the scientific renderer when a prewarmed/cached window becomes visible.');
assert(manager.includes('manifest?.window'),'plugin-window-manager must read manifest.window.');
assert(manager.includes('normalizePackagedPluginWindow')&&manager.includes('packageFiles'),'plugin-window-manager must support packaged external and trusted-override dedicated windows.');
assert(shellRuntime.includes("spec?.source==='external'||spec?.source==='override'")&&shellRuntime.includes('packageScripts'),'dedicated runtime must execute external and trusted-override .dkplugin windows without the legacy full-workspace renderer.');
assert(manager.includes('WINDOW_PERSISTENCE_MODES'),'plugin-window-manager must validate persistence policy.');
assert(manager.includes('windowSpec.prewarm !== false')&&manager.includes('windowSpec.reuse !== false'),'all dedicated windows must get prewarm/reuse defaults.');
assert(manager.includes('normalizePluginScripts'),'dedicated plugins must be able to carry private support scripts.');

const expected={
  'resonance-workbench':{activity:'resonance',mode:'dedicated',runtime:'window-runtime.js',manifestDeps:['data-model','scientific-renderer','science-common','science-presets','science-import','science-peaks','science-identity','science-physics','science-gate','science-ter','platform','ui-infrastructure','plugin-kernel'],deps:['data-model','scientific-renderer','science-common','science-presets','science-import','science-peaks','science-identity','science-physics','science-gate','science-ter','platform','ui-infrastructure','plugin-kernel','performance-runtime','parameter-schema','scientific-reactive-runtime','scientific-pipeline-runtime','scientific-transform-runtime','scientific-algorithm-runtime']},
  'data-center':{activity:'data-center',mode:'dedicated',runtime:'',deps:['scientific-renderer','data-model','formula-engine','parameter-schema','workflow-engine','platform','state-store','ui-infrastructure','plugin-kernel']},
  'ter-analysis':{activity:'ter',mode:'dedicated',runtime:'window-runtime.js',manifestDeps:['data-model','scientific-renderer','science-common','science-peaks','science-ter','parameter-schema','platform','ui-infrastructure','plugin-kernel'],deps:['data-model','scientific-renderer','science-common','science-peaks','science-ter','parameter-schema','platform','ui-infrastructure','plugin-kernel','performance-runtime','scientific-reactive-runtime','scientific-pipeline-runtime','scientific-transform-runtime','scientific-algorithm-runtime']},
  'pulse-analysis':{activity:'pulse',mode:'dedicated',runtime:'window-runtime.js',manifestDeps:['scientific-renderer','science-common','science-import','science-pulse','platform','ui-infrastructure','plugin-kernel'],deps:['scientific-renderer','science-common','science-import','science-pulse','platform','ui-infrastructure','plugin-kernel','data-model']}
};
const builtinPrewarmByActivity=new Map();
for(const [folder,spec] of Object.entries(expected)){
  const manifest=JSON.parse(read(`src/plugins/${folder}/plugin.json`));
  assert(manifest.window?.activity===spec.activity,`${folder}: window.activity must be ${spec.activity}`);
  assert((manifest.window?.mode||'dedicated')===spec.mode,`${folder}: window.mode must be ${spec.mode}`);
  assert(typeof manifest.window?.prewarm==='boolean',`${folder}: window.prewarm must be declared explicitly so startup latency vs memory remains plugin-owned`);
  builtinPrewarmByActivity.set(spec.activity,manifest.window.prewarm);
  assert(manifest.window?.reuse===true,`${folder}: window.reuse must explicitly use the generic hide/reuse contract`);
  assert(manifest.window?.persistence==='project',`${folder}: project result persistence must be enabled`);
  assert(JSON.stringify(manifest.window?.dependencies||[])===JSON.stringify(spec.manifestDeps||spec.deps),`${folder}: unexpected dedicated-window dependency set`);
  if(spec.runtime){
    assert(manifest.window?.runtime===spec.runtime,`${folder}: window.runtime must be ${spec.runtime}`);
    assert(fs.existsSync(path.join(root,'src','plugins',folder,spec.runtime)),`${folder}: runtime file missing`);
  }
  assert(Number(manifest.window?.width)>=900,`${folder}: dedicated window width is missing`);
}

const resolved=readBuiltinPluginWindows(root);
assert(resolved.get('pulse')?.artifactHydration==='live','Pulse declares data.accepts, so its dedicated window must receive a live Artifact snapshot instead of booting with an empty store.');
for(const spec of Object.values(expected)){
  const row=resolved.get(spec.activity);
  assert(!!row,`manager failed to resolve ${spec.activity}`);
  assert(row.prewarm===builtinPrewarmByActivity.get(spec.activity)&&row.reuse===true&&row.persistence==='project',`${spec.activity}: resolved lifecycle must preserve the plugin manifest policy`);
  assert(row.mode===spec.mode,`${spec.activity}: resolved window mode differs from manifest`);
  assert(JSON.stringify(row?.dependencies||[])===JSON.stringify(spec.deps),`${spec.activity}: resolved dependencies differ from manifest`);
}
assert(listBuiltinPluginWindows(root).length===resolved.size,'listBuiltinPluginWindows must enumerate the same manifest contracts as the resolver.');


// Synthetic future-plugin regression: a brand-new independent plugin must gain
// prewarm/reuse/project-persistence and plugin-local scripts without touching
// app.js/main.js. A second scan must also see manifest edits immediately.
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-window-fixture-'));
try{
  const dir=path.join(fixture,'src','plugins','future-fft');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'plugin.js'),'window.__futureFftPlugin=true;\n');
  fs.writeFileSync(path.join(dir,'engine.js'),'window.__futureFftEngine=true;\n');
  const manifest={
    id:'builtin.future-fft',name:'Future FFT',version:'1.0.0',apiVersion:'1.19.0',pluginType:'workbench',entry:'plugin.js',
    window:{activity:'fft',title:'FFT',scripts:['engine.js'],dependencies:[]},
    platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'adaptive'}}
  };
  fs.writeFileSync(path.join(dir,'plugin.json'),JSON.stringify(manifest,null,2));
  let row=readBuiltinPluginWindows(fixture).get('fft');
  assert(row?.prewarm===true&&row?.reuse===true&&row?.persistence==='project','new independent plugins must inherit safe lifecycle defaults.');
  assert(row?.artifactHydration==='project','A dedicated workbench with no declared data inputs must keep lightweight project hydration by default.');
  assert(JSON.stringify(row?.scripts||[])===JSON.stringify(['engine.js']),'new independent plugins must load plugin-local support scripts.');

  manifest.data={accepts:['data.table']};
  fs.writeFileSync(path.join(dir,'plugin.json'),JSON.stringify(manifest,null,2));
  row=readBuiltinPluginWindows(fixture).get('fft');
  assert(row?.artifactHydration==='live','A dedicated workbench that declares data.accepts must receive live Artifact hydration by default.');

  manifest.window.artifactHydration='project';
  fs.writeFileSync(path.join(dir,'plugin.json'),JSON.stringify(manifest,null,2));
  row=readBuiltinPluginWindows(fixture).get('fft');
  assert(row?.artifactHydration==='project','An explicit window.artifactHydration policy must override the data-consumer default.');

  manifest.window.prewarm=false;
  manifest.window.reuse=false;
  manifest.window.persistence='memory';
  fs.writeFileSync(path.join(dir,'plugin.json'),JSON.stringify(manifest,null,2));
  row=readBuiltinPluginWindows(fixture).get('fft');
  assert(row?.prewarm===false&&row?.reuse===false&&row?.persistence==='memory','manifest lifecycle edits must be rescanned without stale directory caching.');
}finally{fs.rmSync(fixture,{recursive:true,force:true});}

// External .dkplugin regression: the same manifest.window contract must resolve
// from an installed package, including private window runtime/support files.
const externalPkg=normalizePluginPackage({
  schema:1,
  manifest:{
    id:'example.external-window',pluginType:'workbench',name:'External Window',version:'1.0.0',apiVersion:'1.19.0',entry:'plugin.js',
    scripts:['plugin.js'],styles:['style.css'],
    window:{activity:'external-window',runtime:'window-runtime.js',scripts:['engine.js'],dependencies:[],prewarm:true,reuse:true,persistence:'project'},
    platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'adaptive'}}
  },
  files:{
    'plugin.js':'DKDSPlugins.define({id:"example.external-window",pluginType:"workbench",name:"External Window",version:"1.0.0"},async()=>({}));',
    'window-runtime.js':'window.DKDSPluginWindowRuntime={create:async()=>({})};',
    'engine.js':'window.__externalWindowEngine=true;',
    'style.css':'.external-window{}'
  }
},{allowBuiltinId:false});
const combined=readPluginWindows(root,[externalPkg]);
const externalRow=combined.get('external-window');
assert(externalRow?.source==='external','installed .dkplugin manifest.window must resolve as a dedicated window.');
assert(externalRow?.runtime==='window-runtime.js'&&externalRow?.scripts?.includes('engine.js'),'external window runtime/support files must be preserved.');
assert(externalRow?.packageScripts?.includes('plugin.js')&&typeof externalRow?.packageFiles?.['plugin.js']==='string','external window must carry package scripts into the dedicated renderer.');

// Built-in LAN override regression: the package replaces the packaged plugin's
// window contract rather than colliding with it as an external plugin.
const overridePkg=normalizePluginPackage({
  schema:1,
  manifest:{
    id:'builtin.ter-analysis',pluginType:'workbench',name:'TER Override',version:'2.0.1',apiVersion:'1.19.0',entry:'plugin.js',
    window:{activity:'ter-override',runtime:'window-runtime.js',dependencies:[],prewarm:true,reuse:true,persistence:'project'},
    platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'adaptive'}}
  },
  files:{
    'plugin.js':'DKDSPlugins.define({id:"builtin.ter-analysis",name:"TER Override",version:"2.0.1"},async()=>({}));',
    'window-runtime.js':'window.DKDSPluginWindowRuntime={create:async()=>({})};'
  }
},{allowBuiltinId:true});
const withOverride=readPluginWindows(root,[],[overridePkg]);
assert(!withOverride.has('ter'),'built-in override must remove the packaged window contract for the same plugin id.');
assert(withOverride.get('ter-override')?.source==='override','built-in override must install its replacement window contract with override source.');


// Resonance must now use a real dedicated plugin renderer rather than launching
// a second copy of the full application renderer.
assert(!resonanceRuntime.includes('../generated/runtime/app.js'),'Resonance dedicated runtime must not load the full application renderer.');
assert(resonanceFeatureRuntime.includes("serviceName:'builtin.resonance-workbench.runtime'"),'Resonance feature runtime must expose the normal plugin-window service contract while window-runtime stays host-only.');
assert(resonanceFeatureRuntime.includes("builtin.resonance-workbench"),'Resonance feature runtime must restore only its namespaced plugin state.');
assert(!app.includes('serializeResonanceWorkspace')&&!app.includes('restoreResonanceWorkspace'),'Main host must not retain a resonance project adapter after v3.58 neutralization.');
assert(read('src/plugins/resonance-workbench/view-components.js').includes("ctx.project.registerSlice('workspace'"),'Resonance plugin must own its namespaced project slice.');
const resonanceShared=read('src/plugins/resonance-workbench/workbench-shared.js');
const resonanceFeatureGraph=[
  resonanceFeatureRuntime,
  read('src/plugins/resonance-workbench/feature-context.js'),
  read('src/plugins/resonance-workbench/feature-ter-runtime.js'),
  read('src/plugins/resonance-workbench/feature-group-runtime.js'),
  read('src/plugins/resonance-workbench/feature-analysis-runtime.js'),
  read('src/plugins/resonance-workbench/feature-peak-runtime.js'),
  read('src/plugins/resonance-workbench/feature-selection-runtime.js'),
  read('src/plugins/resonance-workbench/feature-inspector-runtime.js'),
  read('src/plugins/resonance-workbench/feature-main-plot-runtime.js'),
  read('src/plugins/resonance-workbench/feature-controls-runtime.js')
].join('\n');
for(const label of ['曲线检查','组图分析','物理机制','峰间距','栅压分析']){
  assert(resonanceShared.includes(label),`Resonance shared workbench must retain ${label}.`);
}
const resonanceManifest=JSON.parse(read('src/plugins/resonance-workbench/plugin.json'));
assert((resonanceManifest.window?.scripts||[]).includes('workbench-shared.js'),'Resonance TOP runtime must load the same shared View/Controller layer as SUPER.');
assert((resonanceManifest.scripts||[]).includes('super-layout.js'),'Resonance SUPER layout adapter must be declared as a plugin-owned support script.');
for(const marker of ['function renderInspection()','function renderGroup()','function renderPhysics()','function renderSpacing()','function renderGate()','analyzePhysicalFamilies','pairGateSeries']){
  assert(resonanceFeatureGraph.includes(marker),`Resonance feature module graph parity marker missing: ${marker}`);
}
assert(resonanceTerTask.includes('computeResonantTerForLabel'),'Resonance dedicated/SUPER parity must retain resonant TER through the Core-managed task worker.');

// Persistence contract: reuse preserves renderer/Plotly memory; restart-safe
// results live in namespaced project slices and artifact deltas.
assert(pulseService.includes('result:item.result ? cloneSerializable(item.result) : null'),'Pulse window project slice must persist computed result payloads.');
assert(pulseService.includes('if(source.analyzed && !item.result)reanalyzeIds.add(String(item.id))')&&pulseService.includes('if(!reanalyzeIds.has(String(item.id))||item.result)continue'),'Pulse restore must recompute only legacy projects without cached results, after current state/source hydration is complete.');
assert(terFeature.includes("ctx.project.registerSlice('workspace'"),'TER must use the same namespaced project-slice contract as other independent plugins.');
assert(terService.includes('serialize:()=>({schema:3,settings:cloneSerializable(settings)'),'TER window must serialize its expensive result into the namespaced slice.');
assert(terService.includes('result=source.result?cloneSerializable(source.result):null'),'TER restore must reuse cached result payloads rather than recompute.');
assert(!app.includes('function terHostApi'),'Main host must not retain a TER project service after v3.58 neutralization.');

for(const rel of [
  'src/plugin-window/runtime.js',
  'src/plugins/pulse-analysis/window-runtime.js',
  'src/plugins/ter-analysis/window-runtime.js',
  'src/plugins/resonance-workbench/window-runtime.js',
  'src/plugins/resonance-workbench/feature-context.js',
  'src/plugins/resonance-workbench/feature-ter-runtime.js',
  'src/plugins/resonance-workbench/feature-group-runtime.js',
  'src/plugins/resonance-workbench/feature-analysis-runtime.js',
  'src/plugins/resonance-workbench/feature-peak-runtime.js',
  'src/plugins/resonance-workbench/feature-selection-runtime.js',
  'src/plugins/resonance-workbench/feature-inspector-runtime.js',
  'src/plugins/resonance-workbench/feature-main-plot-runtime.js',
  'src/plugins/resonance-workbench/feature-controls-runtime.js',
  'src/plugins/resonance-workbench/feature-runtime.js',
  'src/plugins/ter-analysis/plugin.js',
  'desktop/plugin-window-manager.js',
  'desktop/preload.js',
  'desktop/main.js',
  'desktop/main-modules/auxiliary-window-runtime.js',
  'src/generated/runtime/app.js',
  'src/generated/runtime/plugin-kernel.js'
]){
  try{new vm.Script(read(rel),{filename:rel});}
  catch(err){fail(`${rel}: JavaScript syntax error: ${err.message}`);}
}

assert(fs.existsSync(path.join(root,'tools','windows','package-clean-project.ps1')),'clean project packaging tool is missing.');
assert(read('package.json').includes('desktop/**/*'),'electron-builder files must include the desktop host tree.');

if(process.exitCode)process.exit(process.exitCode);
console.log('Plugin window lifecycle OK: manifest-driven prewarm/reuse, namespaced result merge, artifact deltas, future-plugin regression.');
