const assert=require('assert');
const fs=require('fs');
const path=require('path');
const vm=require('vm');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');

// Machine-readable and runtime contract must describe the same stable Core surface.
const schema=JSON.parse(read('docs/plugin-manifest.schema.json'));
const allowed=new Set(schema.properties.requiresCore.items.enum);
const platformSource=read('sdk/platform-presentation-contract.js');
const contractSource=read('src/core/plugins/contract-runtime.js');
const sandbox={window:{}};sandbox.window.window=sandbox.window;vm.createContext(sandbox);vm.runInContext(platformSource,sandbox,{filename:'platform-presentation-contract.js'});sandbox.window.DKDSPlatformPresentationContract=sandbox.DKDSPlatformPresentationContract;vm.runInContext(contractSource,sandbox,{filename:'plugin-contract-runtime.js'});
const contract=sandbox.window.DKDSPluginContract;
assert(contract&&contract.API_VERSION==='1.19.0','Core contract must target Plugin API 1.19.0.');
assert.deepStrictEqual([...contract.requirements].sort(),[...allowed].sort(),'Runtime and JSON schema Core requirement catalogs must stay identical.');
assert(contract.validateManifest({id:'test.contract-current',pluginType:'extension',apiVersion:'1.19.0',entry:'plugin.js',requiresCore:['io','charts','data.reactive','ui.scientific-plot'],platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'adaptive'}}}).ok,'Current Plugin API 1.19 UI manifests must validate against the public Core and explicit platform-presentation contracts.');
assert(!contract.validateManifest({id:'test.contract-current-omitted-platform',pluginType:'extension',apiVersion:'1.19.0',entry:'plugin.js',requiresCore:['ui.scientific-plot']}).ok,'Current UI manifests that omit platformPresentation must be rejected.');
assert(!contract.validateManifest({id:'test.contract-118',pluginType:'extension',apiVersion:'1.18.0',entry:'plugin.js',requiresCore:['io']}).ok,'Plugin API 1.18 must be rejected by the exact Plugin API 1.19 host.');
assert(!contract.validateManifest({id:'test.contract-110',pluginType:'extension',apiVersion:'1.10.0',entry:'plugin.js',requiresCore:['io','charts','data.reactive','data.pipeline','data.entities','analysis.algorithms','ui.scientific-plot','ui.table','ui.settings']}).ok,'Legacy Plugin API 1.10 must be rejected by the 1.19 host.');
assert(!contract.validateManifest({id:'test.contract-19',pluginType:'extension',apiVersion:'1.9.0',entry:'plugin.js',requiresCore:['io']}).ok,'Legacy Plugin API 1.9 must be rejected by the 1.19 host.');
assert(!contract.validateManifest({id:'test.contract-invalid-core',pluginType:'extension',apiVersion:'1.19.0',entry:'plugin.js',requiresCore:['private.magic']}).ok,'Unknown private infrastructure requirements must be rejected.');

const unitManifest={id:'test.full-unit-presentation',pluginType:'extension',apiVersion:'1.19.0',
  entry:'plugin.js',requiresCore:['ui.unit-templates','ui.unit-templates.presentation'],
  platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'adaptive'}}};
const noOp=()=>{};
const methods={
  field:['presentation','controlInlineSize','containerFit','shellLayout','columnLabels','selectFit'],
  panel:['bodyBox','bodyRowFlow','fillColumn'],layout:['treeChrome','fieldGrid','rowActionChrome'],
  header:['panelChrome','railChrome'],list:['leadingIcon'],action:['listEntry','presentation'],
  tabs:['chrome'],plotView:['legendChrome'],popover:['chrome']
};
const full=Object.fromEntries(Object.entries(methods).map(([part,keys])=>[part,Object.fromEntries(keys.map(k=>[k,noOp]))]));
assert(contract.validateManifest(unitManifest).ok);
assert(contract.assertApi({ui:{unitTemplates:full}},unitManifest));
assert.throws(()=>contract.assertApi({ui:{unitTemplates:{}}},unitManifest),/Missing Core plugin requirements: ui\.unit-templates\.presentation/);
for(const [part,keys] of Object.entries(methods))for(const key of keys){
  const degraded={...full,[part]:{...full[part],[key]:undefined}};
  assert.throws(()=>contract.assertApi({ui:{unitTemplates:degraded}},unitManifest),/ui\.unit-templates\.presentation/);
}

for(const dir of fs.readdirSync(path.join(root,'src/plugins'))){
  if(dir.startsWith('_'))continue;
  const manifestPath=path.join(root,'src/plugins',dir,'plugin.json');
  if(!fs.existsSync(manifestPath))continue;
  const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  assert.equal(manifest.apiVersion,'1.19.0',`${dir}: built-in manifest must target Plugin API 1.19.`);
  assert(Array.isArray(manifest.requiresCore),`${dir}: requiresCore must be explicit.`);
  for(const id of manifest.requiresCore)assert(allowed.has(id),`${dir}: unknown requiresCore ${id}`);
  assert(manifest.entry,`${dir}: manifest.entry must be explicit in the current contract.`);
  const entry=read(`src/plugins/${dir}/${manifest.entry}`);
  let runtimeManifest=null;
  const runtimeSandbox={DKDSPlugins:{define:value=>{runtimeManifest=value;}}};runtimeSandbox.window=runtimeSandbox;runtimeSandbox.globalThis=runtimeSandbox;vm.createContext(runtimeSandbox);vm.runInContext(entry,runtimeSandbox,{filename:`${dir}/${manifest.entry}`,timeout:750});
  assert(runtimeManifest,`${dir}: runtime entry must call DKDSPlugins.define(...).`);
  assert(contract.validateManifest(runtimeManifest).ok,`${dir}: runtime manifest must satisfy the exact current Core contract: ${contract.validateManifest(runtimeManifest).errors.join(' ')}`);
  for(const field of Object.keys(schema.properties))assert.strictEqual(JSON.stringify(runtimeManifest[field]),JSON.stringify(manifest[field]),`${dir}: runtime manifest ${field} must exactly match plugin.json.`);
}

const kernel=read('src/generated/runtime/plugin-kernel.js');
for(const token of ['io: ioScope','science: window.DKDSScience','services: serviceScope','modules: moduleScope','flow: dataFlowScope','reactive: scientificReactiveScope','pipeline: scientificPipelineScope','entities: infrastructureScope?.entities','scientificPlot: infrastructureScope?.scientificPlot','dom: componentScope','providers: Object.freeze','status: Object.freeze','workspace: Object.freeze','DKDSPluginContract?.assertApi']){
  assert(kernel.includes(token),`Kernel v1.8 surface missing ${token}`);
}
const dedicated=read('src/plugin-window/runtime.js'),dedicatedLoader=read('src/plugin-window/package-loader.js');
for(const id of ['entity-runtime','scientific-reactive-runtime','io-runtime','chart-runtime','scientific-plot-runtime','component-runtime','data-flow-runtime','scientific-pipeline-runtime','service-runtime','plugin-contract-runtime','plugin-module-runtime'])assert(dedicatedLoader.includes(`'${id}':`),`Dedicated TOP dependency owner must allow ${id}.`);
assert(dedicated.includes('DKDSServices?.register?.'),'Dedicated TOP runtime services must enter Core Service Registry.');

console.log('Core Plugin Contract v1.19 cutover checks passed.');
