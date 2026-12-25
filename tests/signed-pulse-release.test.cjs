'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const pkg=require('../desktop/plugin-package-reader.js'),pub=require('../scripts/prepare-signed-pulse-release.cjs');
const dir=path.join(__dirname,'../src/plugins/pulse-sampler-tool'),manifest=JSON.parse(fs.readFileSync(path.join(dir,'plugin.json')));
const files=Object.fromEntries(fs.readdirSync(dir).filter(s=>s.endsWith('.js')).map(s=>[s,fs.readFileSync(path.join(dir,s),'utf8')]));
const baseline=pkg.writePluginPackage({schema:1,manifest,files});
const actual=pkg.readPluginPackageBytes(baseline);
const version=manifest.version.split('.').map(Number);version[2]++;
const candidate=mutate=>{
 const m={...structuredClone(actual.manifest),version:version.join('.')};mutate?.(m);
 return pkg.writePluginPackage({...actual,manifest:m,files:{...actual.files,'plugin.js':actual.files['plugin.js'].replace(/^  const manifest=\{[^\r\n]*\};\r?$/m,()=> '  const manifest='+JSON.stringify(m)+';')}});
};
test('offline publisher binds real Pulse ZIP bytes and baseline digest without mutating inputs',()=>{
 const next=candidate(),commit='a'.repeat(40),row=pub.descriptor(baseline,next,commit,'3.72.87'),sha=b=>createHash('sha256').update(b).digest('hex');
 assert.equal(row.baselineSha256,sha(baseline));assert.equal(row.sha256,sha(next));assert.equal(row.bytes,next.length);assert.equal(row.commit,commit);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'pulse-release-test-'));
 try{const b=path.join(root,'b.zip'),n=path.join(root,'n.zip'),out=path.join(root,'fresh');fs.writeFileSync(b,baseline);fs.writeFileSync(n,next);
 assert.deepEqual(pub.prepare(b,n,commit,'3.72.87',out),row);
 const folder=path.join(out,row.baselineSha256);assert.deepEqual(fs.readFileSync(path.join(folder,`Pulse-Sampler-v${row.version}.dkplugin`)),next);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder,'latest.json'))),row);
 assert.throws(()=>pub.prepare(b,n,commit,'3.72.87',out));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('publisher rejects metadata/authority drift and unreviewed identities',()=>{
 const args=['a'.repeat(40),'3.72.87'];
 assert.throws(()=>pub.descriptor(baseline,baseline,...args));
 assert.throws(()=>pub.descriptor(baseline,candidate(m=>m.capabilities.push('fixture.extra-permission')),...args),/authority metadata changed/);
 assert.throws(()=>pub.descriptor(baseline,candidate(),'main','3.72.87'),/reviewed source/);
});
test('physical manager proof uses an independent exact visible accessible action',()=>{
 const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 const ui=read('src/core/plugins/manager-ui.js'),runner=read('scripts/prove-tauri-signed-pulse-product.cjs');
 const witness=read('scripts/tauri-pulse-proof-manager.ps1'),native=read('scripts/tauri-pulse-proof-manager.cs'),smoke=read('tests/fixtures/native-renderers/smoke-tauri-signed-bundled-pulse.js');
 assert.equal(require('../src/product/native-analysis-policy').signedBundledTool.updateLabel,'检查脉冲与采样处理更新');
 assert.match(ui,/class="plugin-signed-pulse-update-btn" type="button" aria-label="\$\{escapeHtml\(window\.DKDSNativeProductPolicy\.signedBundledTool\.updateLabel\)\}"[^>]*>检查更新<\/button>/);
 assert.match(witness,/\$label='检查脉冲与采样处理更新'/);
 assert.match(witness,/ControlTypeProperty,\[Windows\.Automation\.ControlType\]::Button[\s\S]*NameProperty,\$label/);
 assert.match(witness,/\$candidates\.Count -gt 1/);
 assert.match(witness,/Is-PulseFixtureProcess \$row\.ProcessId[\s\S]*\$row\.IsOffscreen[\s\S]*\$row\.IsEnabled/);
 assert.match(witness,/AutomationElement\]::FromPoint[\s\S]*GetRuntimeId\(\)[\s\S]*Button-OwnsPoint \$fresh \$point\.X \$point\.Y[\s\S]*::ClickPulseManager/);
 assert.doesNotMatch(witness,/InvokePattern|\.Invoke\(/);
 assert.match(native,/PulseManagerPoint[\s\S]*OwnedHit\(root,pid,point\)[\s\S]*ClickPoint\(root,pid,point/);
 assert.match(runner,/native\('ClickPulseManager'\)/);
 assert.doesNotMatch(runner,/native\('Click',/);
 assert.match(smoke,/event\.isTrusted[\s\S]*target===document\.querySelector\(selector\)[\s\S]*trace\('trusted-click'\)/);
});
