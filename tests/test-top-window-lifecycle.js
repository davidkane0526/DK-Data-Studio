const assert=require('assert');
const fs=require('fs');
const path=require('path');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const {normalizeDependencies,resolveBuiltinPluginWindow}=require('../desktop/plugin-window-manager');

const resonanceManifest=JSON.parse(read('src/plugins/resonance-workbench/plugin.json'));
assert(resonanceManifest.requiresCore.includes('parameters'),'Resonance must declare the parameter Core contract it uses.');
assert(!resonanceManifest.window.dependencies.includes('parameter-schema'),'Regression fixture: Resonance should not need to duplicate requiresCore.parameters in window.dependencies.');
const resonanceWindow=resolveBuiltinPluginWindow(root,'resonance');
assert(resonanceWindow,'Resonance dedicated TOP window must resolve.');
assert(resonanceWindow.dependencies.includes('parameter-schema'),'requiresCore.parameters must automatically materialize parameter-schema in the dedicated TOP renderer.');
assert(resonanceWindow.dependencies.indexOf('parameter-schema')<resonanceWindow.dependencies.length,'Derived parameter dependency must be part of the resolved window contract.');

const derived=normalizeDependencies([],['parameters','performance','data.pipeline','data.model','data.formula','workflow','state']);
for(const dependency of ['parameter-schema','performance-runtime','scientific-pipeline-runtime','data-model','formula-engine','workflow-engine','state-store']){
  assert(derived.includes(dependency),`requiresCore must derive ${dependency} for dedicated TOP windows.`);
}
assert(derived.includes('platform')&&derived.includes('plugin-kernel'),'All dedicated TOP windows must still receive the generic host/kernel floor.');

const runtime=read('src/plugin-window/runtime.js'),dependencies=read('src/plugin-window/dependency-scripts.js'),html=read('src/plugin-window/index.html');
assert(runtime.includes('window.DKDSPluginWindowDependencyScripts')&&html.indexOf('./dependency-scripts.js')>=0&&html.indexOf('./dependency-scripts.js')<html.indexOf('./runtime.js'),'Dedicated dependency catalog must load before the runtime.');
const lifecycle=read('src/plugin-window/lifecycle.js');
const main=read('desktop/main.js');
const auxiliary=read('desktop/main-modules/auxiliary-window-runtime.js');
const preload=read('desktop/preload.js');
const app=read('src/generated/runtime/app.js');
assert(dependencies.includes("'parameter-schema':'../core/data/parameter-schema.js'"),'Dedicated runtime allowlist must include parameter-schema.');
assert(dependencies.includes("'scientific-pipeline-runtime':'../core/scientific/pipeline-runtime.js'"),'Dedicated runtime allowlist must include Scientific Pipeline Runtime.');
assert(runtime.includes('window.electronAPI?.markActivityWindowFailed?.'),'Dedicated startup catch must report failure to the main process.');
assert(auxiliary.includes('const auxiliaryFailures=new Map()'),'Auxiliary-window runtime must retain explicit failed-window state.');
assert(main.includes("ipcMain.on('windows:activityFailed'"),'Main process must receive dedicated startup failures.');
assert(auxiliary.includes('if(auxiliaryPendingShow.has(id))')&&auxiliary.includes('win.show();win.focus();'),'A user-requested failed TOP must become visible instead of failing behind show:false.');
assert(auxiliary.includes('const failure=auxiliaryFailures.get(previous.webContents.id)'),'Reopening a failed cached TOP must surface the existing failure instead of waiting forever for ready.');
assert(preload.includes('onActivityWindowFailed'),'Failure state must reach the owner renderer.');
assert(app.includes('onActivityWindowFailed?.(payload=>'),'Main renderer must surface TOP startup failure in the host status area.');


assert(main.includes("ipcMain.handle('windows:prepareSuperTransition'"),'Main process must expose an explicit host-role transition barrier.');
assert(auxiliary.includes("windows:activityRoleSnapshotRequest")&&main.includes("windows:activityRoleSnapshotResponse"),'SUPER promotion must request and await a final TOP renderer snapshot before retiring it.');
assert(auxiliary.includes("win.webContents.on('render-process-gone'"),'A crashed dedicated TOP renderer must be detected by the auxiliary-window runtime.');
assert(auxiliary.includes('forcedAuxiliaryClose.has(win)'),'Intentional role-transition/window teardown must not be reported as a renderer crash.');
assert(runtime.includes('roleTransitionSnapshotTaken')&&runtime.includes('roleTransitionSnapshotTaken || !window.electronAPI?.pushActivityProjectSnapshot'),'A completed dedicated-renderer role snapshot must suppress duplicate unload snapshots without owner-renderer legacy flags.');
assert(auxiliary.includes('再次打开时将自动重建'),'Renderer crash handling must explicitly make the cached TOP reconstructable.');
assert(preload.includes('prepareSuperTransition')&&preload.includes('onActivityRoleSnapshotRequest')&&preload.includes('respondActivityRoleSnapshot'),'Preload must bridge the host-transition snapshot handshake.');
assert(runtime.includes('function buildSnapshotPayload(final=false,options={})')&&lifecycle.includes('onActivityRoleSnapshotRequest?.(request=>')&&runtime.includes('buildSnapshotPayload,'),'Dedicated TOP runtime must provide the snapshot builder and delegate the synchronous role-transition handshake to the lifecycle owner.');
assert(app.includes('function preparePluginSuperTransition(change={})')&&app.includes('applyDedicatedActivitySnapshot(snapshot,tab,{restoreRuntime:true})'),'The owner renderer must merge the returned dedicated TOP plugin slice directly before embedding the promoted plugin, without full-project recapture.');
assert(!app.includes('auxiliaryRoleTransitionSnapshotTaken'),'The main host must not retain compatibility-window role-transition bookkeeping.');

console.log('TOP host-transition / dedicated-window lifecycle regression checks passed.');
