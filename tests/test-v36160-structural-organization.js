'use strict';
const assert=require('assert');
const fs=require('fs');
const path=require('path');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const json=rel=>JSON.parse(read(rel));
const list=(rel,suffix='')=>fs.readdirSync(path.join(root,rel)).filter(name=>!suffix||name.endsWith(suffix)).sort();
const pkg=json('package.json');


assert.equal(pkg.main,'desktop/main.js','Electron entry must live under desktop/.');
assert((pkg.build?.files||[]).includes('desktop/**/*'),'Electron packaging must include the desktop host tree.');
for(const old of ['main.js','preload.js','plugin-package.js','plugin-window-manager.js','lan-web-server.js','lan-discovery-service.js','windows-network-discovery.js','update-client.js']){
  assert(!fs.existsSync(path.join(root,old)),`root host file must be removed: ${old}`);
}
assert(!fs.existsSync(path.join(root,'desktop','semver-compat.js')),'Desktop semver compatibility bridge must stay deleted.');
for(const expected of ['main.js','preload.js','plugin-package.js','plugin-window-manager.js','plugin-override-policy.js','algorithm-package-catalog.js','lan-web-server.js','lan-discovery-service.js','windows-network-discovery.js','update-client.js']){
  assert(fs.existsSync(path.join(root,'desktop',expected)),`desktop host file missing: ${expected}`);
}

const scriptFiles=list('scripts','.js');
assert(scriptFiles.length<=13,`scripts/ should contain maintenance/build scripts only; found ${scriptFiles.length}`);
assert(scriptFiles.includes('prepare-dev-start.js'),'fast dev-start preparation must remain a maintenance/build script under scripts/.');
assert(list('tests','.js').length>=130,'regression tests must live under tests/.');
assert(pkg.scripts.test.includes('node tests/run.js test'),'npm test must use the centralized test runner.');
assert(pkg.scripts.check.includes('node tests/run.js check'),'npm check must use the centralized test runner.');
assert(pkg.scripts['mobile:test']==='npm run runtime:build && npm run sdk:authoring && npm run plugin:index && node tests/run.js mobile','mobile tests must regenerate ignored Core runtime compositions, the SDK export bundle and the generated built-in plugin index before using the centralized runner.');

// Authored Core is organized by responsibility. The browser still receives two
// generated composition artifacts for legacy shared-closure subsystems, but the
// generated files are not authored Core and must never live in src/core/.
for(const legacy of ['src/core/plugin-kernel.js','src/core/ui-infrastructure.js','src/app.js']){
  assert(!fs.existsSync(path.join(root,legacy)),`legacy generated runtime must not live in authored source: ${legacy}`);
}
const coreRootFiles=fs.readdirSync(path.join(root,'src','core'),{withFileTypes:true}).filter(e=>e.isFile());
assert.equal(coreRootFiles.length,0,`src/core root must contain responsibility directories only; found ${coreRootFiles.map(e=>e.name).join(', ')}`);
for(const dir of ['data','host','performance','plugins','project','recipes','scientific','services','theme','ui','workflow']){
  assert(fs.existsSync(path.join(root,'src','core',dir)),`Core responsibility directory missing: ${dir}`);
}
assert(fs.existsSync(path.join(root,'src','diagnostics')),'Integration diagnostics layer missing: src/diagnostics');
assert(!fs.existsSync(path.join(root,'src','core','diagnostics')),'Diagnostics must not live under Core');
const {buildCompositionSource}=require('../scripts/generate-runtime-compositions.js');
assert.equal(buildCompositionSource('src/core/ui/composition').source,read('src/generated/runtime/ui-infrastructure.js'),'Generated UI runtime must exactly match the declared module graph.');
assert.equal(buildCompositionSource('src/core/plugins/kernel').source,read('src/generated/runtime/plugin-kernel.js'),'Generated Plugin Kernel runtime must exactly match the declared module graph.');
assert.equal(buildCompositionSource('src/app').source,read('src/generated/runtime/app.js'),'Generated App runtime must exactly match the declared composition.');

const coreCss=read('src/core.css');
assert(coreCss.startsWith('@layer dkds.foundation, dkds.unit-base, dkds.plugin, dkds.plugin-platform, dkds.structure, dkds.presentation, dkds.theme, dkds.unit-look, dkds.plugin-page, dkds.motion, dkds.platform, dkds.window, dkds.unit-state, dkds.utility;'),'Core CSS must declare one explicit cascade order.');
for(const layer of ['foundation','structure','presentation','theme','motion','platform']){
  assert(coreCss.includes(`styles/${layer}/`),`Core CSS entry must import ${layer} modules.`);
}
assert(!fs.existsSync(path.join(root,'src/styles/base'))&&!fs.existsSync(path.join(root,'src/styles/modern')),'legacy base/modern specificity directories must stay removed.');

assert(fs.existsSync(path.join(root,'src/generated/sdk-authoring-reference.js')),'SDK authoring reference must live under src/generated/.');
assert(fs.existsSync(path.join(root,'src/generated/plugin-index.js')),'Plugin index must live under src/generated/.');
assert(!fs.existsSync(path.join(root,'src/core/sdk-authoring-reference.generated.js')),'old generated SDK path must not remain.');
assert(!fs.existsSync(path.join(root,'src/plugins/plugin-index.generated.js')),'old generated plugin-index path must not remain.');
const html=read('src/index.html');
assert(html.includes('core/host/optional-runtime-loader.js')&&html.includes('generated/plugin-index.js'),'renderer must load the generated plugin index eagerly and route heavy SDK authoring through the optional-runtime loader.');

assert(fs.existsSync(path.join(root,'scripts/generate-runtime-compositions.js')),'runtime composition generator missing.');
assert(fs.existsSync(path.join(root,'scripts/validate-styles.js')),'style architecture validator missing.');
assert(!fs.existsSync(path.join(root,'scripts/generate-core-styles.js')),'legacy CSS concatenation generator must stay removed.');
assert(!fs.existsSync(path.join(root,'scripts/generate-core-runtime-bundles.js')),'legacy root-Core bundle generator must stay removed.');
console.log('v3.61.88 structural organization PASS: host, importable Core modules, layered CSS and generated-artifact boundaries are canonicalized.');
