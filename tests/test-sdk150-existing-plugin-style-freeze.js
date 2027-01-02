'use strict';
const assert=require('assert');const fs=require('fs');const path=require('path');const crypto=require('crypto');
function digest(root,{include=()=>true}={}){const files=[];function walk(dir){for(const name of fs.readdirSync(dir).sort()){const file=path.join(dir,name),stat=fs.statSync(file);if(stat.isDirectory())walk(file);else if(include(path.relative(root,file).replace(/\\/g,'/')))files.push(file);}}walk(root);const hash=crypto.createHash('sha256');for(const file of files){hash.update(path.relative(root,file).replace(/\\/g,'/'));hash.update('\0');hash.update(fs.readFileSync(file));hash.update('\0');}return {count:files.length,sha256:hash.digest('hex')};}
const blobSha=file=>{const bytes=fs.readFileSync(file),header=Buffer.from('blob '+bytes.length+'\x00');return crypto.createHash('sha1').update(header).update(bytes).digest('hex');};
const NON_MIGRATING_EXCLUDED=['ter-analysis/','pulse-analysis/','resonance-workbench/','data-center/','pulse-sampler-tool/','transfer-vth-lab/','keithley-4200/','_template/'];
// Reviewed main hot-update admission/provider work: exact current blobs only.
// Numerical task/algorithm bytes, CSS, and every unrelated asset remain frozen.
const EXPECTED_NON_MIGRATING_BLOBS=Object.freeze({
  // Reviewed Pixel light/dark files. The separate Pixel semantic/contrast test exercises both palettes; all unrelated asset pins remain unchanged.
  "pixel-theme/README.md":"0751f2336d64e2d60bd4fc8f49fd68319721b24a",
  "pixel-theme/plugin.js":"77c25ef12b3903c8ed55b0714edec973baf00f5c",
  "pixel-theme/plugin.json":"3f2bc73f4234dc97297ff9439de593f28c112c7c",
  "aurora-pop-theme/plugin.js":"6c12457c538ac90f76690f4478f1bb366422536f",
  "aurora-pop-theme/plugin.json":"0ecbbd1123e46490f45e88da0679b4f38e64be43",
  "aurora-pop-theme/README.md":"f74e5d6a4d6df03a868130fc8c11900ecc250dd0",
  // G3: accept only the verified explicit single-page PNG workflow and its bounded preview geometry. All other plugin assets remain frozen.
  "connectivity-center/agent-documents.js":"27114b3ecb7828b84b601d95fb9c8d7097707431",
  // User-requested removal of the obsolete DKTS peer-status settings entry only.
  "connectivity-center/agent-settings.js":"2b169f383a7aa68c7f2be18bf9164b2a8b93e498",
  "connectivity-center/hot-admission.js":"8c9edfc1d7a2995eaf6c60f959eeb63a42977ab0",
  // Reviewed ordinary UNC draft/open controls and restored idle state, exact source only.
  "connectivity-center/smb-panel.js":"c729b879a6d61c11ce7b2ae6de05006e51201a3a",
  "connectivity-center/agent-message.js":"bffc6993f17b7974dd362f234223756521a78bf6",
  "connectivity-center/interactive-tcp.js":"f26c19fb6da40b7e86771f69fef44aaabd7bdb6d",
  "connectivity-center/interactive-tcp-panel.js":"6c2c271eba48b2d392cfdcb939769f864936d849",
  // Agent composer: reviewed compact collapsed disclosure; expanded options and scroll cap remain unchanged.
  "connectivity-center/plugin.css":"66743f521a53664f8602f1611a8228677ba5a84f",
  // Reviewed idle MCP admission and concise composer placeholder; all other plugin bytes stay frozen.
  "connectivity-center/plugin.js":"3529fe36d5e6b816618ea86ea493fcf4538f9dac",
  "connectivity-center/plugin.json":"d29a185bbf9372be4cbc24ce5b918c1877130007",
  "flexible-import/plugin.js":"3e89a008e5ae2c51efc5e87194e8a0687fe7a84d",
  "flexible-import/plugin.json":"9a11d05290c87d9cfa66b4d631bb1691f9e3a166",
  "flexible-import/README.md":"b9d55ca9df6569d4643d7b39e29008e20f75b023",
  "pulse-import/plugin.js":"05c2d88ee692d859c391faad0e5a9b71e01c56fb",
  "pulse-import/plugin.json":"488f7446237b8f2cda8104de8478ba90e2ccb573",
  "README.md":"afd5ed4b956c3026bfa8d4a06259da88fc180f5f",
  "resonance-detector-robust/algorithm.js":"98d18528b2d6d97d096ad297eba7fd2f47833960",
  "resonance-detector-robust/plugin.js":"65c3d60f3032cbc82b2bb5184ede127182f3b821",
  "resonance-detector-robust/plugin.json":"514578a3cb2ee7ed805a7fd9f95657284ed1e91d",
  "resonance-detector-robust/README.md":"9dc6387e5d420f79f4fb182e69d84332732b0ae4",
  "resonance-detector-robust/resonance-task.js":"94f79edb55385ba85642c096f916025f6fc6565b",
  "resonance-detector-robust/task-core.js":"28844f21e28ade33058af49ad90b94bcf59ede88",
  "scientific-data-contracts/plugin.js":"185746351810c798434fe736c08bcdbba30f8341",
  "scientific-data-contracts/plugin.json":"203b940f0c5aba28a799efc157d4a21f0f8a2b78",
  "shell-navigation/plugin.js":"0c97340330bcf8f59f57697211e139eb41c83106",
  "shell-navigation/plugin.json":"60713ad460c4aa8bbee9cf2824d496c803e63bce",
  "standard-transport-algorithms/algorithm.js":"05ce09d6551a31831487db1c8b0eb7ac90adb803",
  "standard-transport-algorithms/plugin.js":"cc37bd509b9cdd9729508629cf1a8e6339b87459",
  "standard-transport-algorithms/plugin.json":"64b3e170d89dda8946a6c0211786bbaba2281c74",
  "standard-transport-algorithms/transport-task.js":"bef97a02028af5e9dffd764fdb4403aab30e9f7a",
  // Screen capture 1.1.3: allow only the verified restore interaction and its manifest/readme.
  "screen-capture/plugin.js":"3e9266f5412587d75f62a7c4c483a235aedd991a",
  "screen-capture/plugin.json":"0ded7b4d9f47e62eb6ed81ea795c5d9d7bd5f651",
  "screen-capture/README.md":"66162e1d9703d6e5ef10b907566b568b54d9c768",
  "status-monitor/plugin.js":"5637f8edb5d667f79645187295d6c0c815322920",
  "status-monitor/plugin.json":"01e2a661e4808c95e051094d076193632feaddf4",
  "status-monitor/theme-layout.js":"ffc71cd7445cfdbc32457035f2f96fddd8052625",
  "thin-glass-theme/plugin.js":"07ca0eb61d5b7035a055511d44e726790175ad8a",
  "thin-glass-theme/plugin.json":"e401b16c97901b28ec2c3aa10116b12b90140805",
  "thin-glass-theme/README.md":"390002676c04a6ef5c7c04aa9fc2dfd96a60040d",
  "workspace-safeguards/plugin.js":"83783d0f3360a67ce105d2ba08fa9ab47aee8fbf",
  "workspace-safeguards/plugin.json":"9aca3a1068d54dc50dbd57fc9e3b4fda46a3d3d8",
  "workspace-safeguards/README.md":"98420d99147d1a1c8b497ef288a8d4c4698ec886"
});
const currentNonMigrating=[];
(function walk(dir){for(const name of fs.readdirSync(dir).sort()){const file=path.join(dir,name),stat=fs.statSync(file);if(stat.isDirectory())walk(file);else{const rel=path.relative('src/plugins',file).replace(/\\/g,'/');if(!NON_MIGRATING_EXCLUDED.some(prefix=>rel.startsWith(prefix)))currentNonMigrating.push(rel);}}})('src/plugins');
assert.deepStrictEqual(currentNonMigrating.sort(),Object.keys(EXPECTED_NON_MIGRATING_BLOBS).sort(),'Non-migrating built-in plugin inventory changed; SDK _template is intentionally excluded from the built-in byte freeze.');
for(const [rel,expected] of Object.entries(EXPECTED_NON_MIGRATING_BLOBS))assert.strictEqual(blobSha(path.join('src/plugins',rel)),expected,`Unrelated built-in plugin asset changed during Unit migration: ${rel}`);
assert(!fs.existsSync('src/plugins/transfer-vth-lab/plugin.css'),'Vth production private presentation CSS must remain physically retired after Unit cutover.');
const vthManifest=JSON.parse(fs.readFileSync('src/plugins/transfer-vth-lab/plugin.json','utf8'));
assert.deepStrictEqual(vthManifest.styles,[],'Vth production Unit presentation must load no private stylesheet.');
for(const [rel,expected] of [
  ['analysis-runtime.js','236fd11a5490ab7745585033935a428059d654c9874cd21803a04141f2713b3d'],
  ['vth-task.js','cc2230b56d9f0fad8f040d70dd50bc27b29585e4ec47c9cde9b1e65672246cb1']
]){
  const bytes=fs.readFileSync(`src/plugins/transfer-vth-lab/${rel}`);
  assert.strictEqual(crypto.createHash('sha256').update(bytes).digest('hex'),expected,`Vth ${rel} production numerical baseline must remain byte-identical during presentation lifecycle repair.`);
}


for(const [rel,expected] of [
  ['steady-state-task.js','1132645c3509c04ec7ab11183cb6eebef9d5b678734a5b27700dcad27f5084d5'],
  ['live-domain.js','a982b457b702b79d957f029cf2a403f9b180c5bd443f4172faf71f630f074d56'],
  ['domain-adapter.js','a7b7c038970dc10a3c530dd098167d03dc3796d1789792c7c1215bd4430e21ac']
]){
  const bytes=fs.readFileSync(`src/plugins/pulse-sampler-tool/${rel}`);
  assert.strictEqual(crypto.createHash('sha256').update(bytes).digest('hex'),expected,`Pulse Sampler ${rel} production owner must remain byte-identical during presentation-only Unit cutover.`);
}
assert(!fs.existsSync('src/plugins/pulse-sampler-tool/plugin.css')&&!fs.existsSync('src/plugins/pulse-sampler-tool/mobile.css'),'Pulse Sampler legacy presentation CSS must be physically retired after accepted production Unit cutover.');
const pulseManifest=JSON.parse(fs.readFileSync('src/plugins/pulse-sampler-tool/plugin.json','utf8'));
assert.deepStrictEqual(pulseManifest.styles,[],'Pulse Sampler production Unit presentation must load no private CSS.');

const styles=digest('src/styles');
assert.strictEqual(styles.count,39,'Core style layer inventory must remain stable during presentation-only Unit migration work.');
// Whole-tree CSS hashes are intentionally not release gates: legitimate Core-owned
// platform fixes (for example native Mobile title suppression or drawer density)
// must be protected by semantic/runtime invariants instead of freezing unrelated bytes.
const nativeShell=fs.readFileSync('src/styles/platform/native-client-shell.css','utf8');
const nativeWorkspace=fs.readFileSync('src/styles/platform/native-workspace-presentation.css','utf8');
assert(nativeShell.includes('--dkds-mobile-scrollbar-size:3px')&&nativeShell.includes('.analysis-page .analysis-page-header{display:none}'),'Native Mobile shared shell must preserve thin scrollbars and host-owned plugin identity.');
assert(nativeWorkspace.includes('overscroll-behavior-y:auto'),'Native Mobile nested vertical scroll relay must remain active.');


// Reviewed admission wrappers in Data Center controller/commands and Pulse
// analysis service only. Keep every numerical task and other stable owner frozen.
const stableFileHashes={
  'src/plugins/data-center/controller.js':'554c50dc63f040a366e4110f95725e95aca3abe056690b13cd407c6a91eea586',
  'src/plugins/data-center/artifact-selection.js':'92ee60f53de971a91bdbdd07fb2fbe2bd159300eb19757172279946f4883f6a8',
  'src/plugins/data-center/command-runtime.js':'e39b0dadc4a221f6c752b3f784dd342740ee400e97b98ee909ddef81afe0b0d8',
  'src/plugins/pulse-analysis/analysis-service.js':'0cd111a968e5ccec1b4423de4578c8d1a436a9f19145fe6018f4a8ee1c9064e2',
  'src/plugins/pulse-analysis/controller.js':'5d2dd4f5195611655d7614520f5617c7646b5ee5d6d2be2d1df33313ef366ab8',
  'src/plugins/pulse-analysis/pulse-analysis-task.js':'04c4c91a0eb3b02aa4db3e54a653577aaf4cfa09b8a05062ca0074d50ef74b7e',
  'src/plugins/pulse-analysis/task-core.js':'8f66db25228a3ad3e41b8ddb8f6e0c592f9a9a501bac296c72d85216caad73a7',
  'src/plugins/pulse-analysis/window-runtime.js':'eddb4088f4e2e442348b828c432dae44adb68a0074dc4c0d91db8407e6bf0861'
};
for(const [file,expected] of Object.entries(stableFileHashes)){const actual=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');assert.strictEqual(actual,expected,`${file} domain/runtime owner must remain byte-frozen while presentation geometry ownership is repaired.`);}
const dcMobile=fs.readFileSync('src/plugins/data-center/mobile.css','utf8');
assert(dcMobile.includes('--dc-main-columns')&&dcMobile.includes('--dc-main-areas')&&!dcMobile.includes('@container data-center-workspace (max-width:419px)'),'Data Center Mobile layout must keep its semantic two-column tokens without a hard portrait collapse threshold.');
const crossLayer=require('../tools/quality/unit-runtime-style-ownership').audit();
assert.strictEqual(crossLayer.violations.length,0,'Migrated production Unit presentation must be protected by semantic cross-layer ownership, not whole-file CSS hashes.');
const cssDependency=require('../tools/quality/unit-production-css-dependency-audit').audit();
assert.strictEqual(cssDependency.ok,true,require('../tools/quality/unit-production-css-dependency-audit').format(cssDependency));

const resonanceWiring=new Set(['plugin.js','plugin.json','view-components.js','unit-presentation.js','feature-group-runtime.js','feature-main-plot-runtime.js','plugin.css','mobile.css']);
// Main hot-update admission and derived-artifact owner extraction were reviewed.
// Numerical task/data files and unrelated stable owners remain byte-identical.
const EXPECTED_RESONANCE_STABLE_BLOBS=Object.freeze({
  'README.md':'5f67f4b6b91643ecf69d7daf53f2b61c5c0d82d3',
  'domain-adapter.js':'c97cd008d488b0f8b1e0d143c045d9a6022f905e',
  'feature-analysis-runtime.js':'03a34c3a0e1dc738561700c67f8d0872273e9f08',
  'feature-context.js':'d36457d0ad7b0ffa73859c1c9fd2757f14ff6421',
  'feature-controls-runtime.js':'da7f005d5bd365345f26eb61edb5f83fab2a72f3',
  'feature-data-runtime.js':'f7c13abe007ac02cf84d068505c2d465b4d3649b',
  'feature-inspector-runtime.js':'5016659c9df8051149054f155b543bd568d00875',
  'feature-inspector-mutation-runtime.js':'d0bdaced3ceff7654aab048ed0d46202b3583c70',
  'feature-peak-runtime.js':'bae1f33dd99d04579a4872fa8a54adcf8a983174',
  'feature-runtime.js':'a2a23c906a3c163b0744de4dc00488bdd0b127d5',
  'feature-selection-runtime.js':'042ac352d6fa49b85a3f8c48865f38ce1c19bf8b',
  'feature-ter-runtime.js':'8cd8639a17d58b7d6ec4e0c951732d7d8bc183ba',
  'inspector-detail-projection.js':'a3b288b3daea59b910ea2d057fa87d8c8347f39a',
  'main-marker-projection.js':'cdb04bbccb011de667b95e988bdfc29d88f861cc',
  'resonant-ter-task.js':'e83335ab6205a6bbcaeddc83fb15d028222605a3',
  'super-layout.js':'2d22d8df429844be0dd3e4b28f6c6d8562bfa29a',
  'task-core.js':'a0f5fc92d47cc896414f3497439a64f500eef36b',
  'window-runtime.js':'ca629f61617593c2414eac9e53fe50da4972a1a5',
  'workbench-shared.js':'60fab128a8f90edaa7e13e1ac27f637c489553b6'
});
const resonanceDir='src/plugins/resonance-workbench';
const resonanceStableFiles=fs.readdirSync(resonanceDir).filter(name=>fs.statSync(path.join(resonanceDir,name)).isFile()&&!resonanceWiring.has(name)).sort();
assert.deepStrictEqual(resonanceStableFiles,Object.keys(EXPECTED_RESONANCE_STABLE_BLOBS).sort(),'Resonance stable orchestration/domain/task inventory changed; presentation/mobile wiring is intentionally excluded and protected semantically.');
for(const [rel,expected] of Object.entries(EXPECTED_RESONANCE_STABLE_BLOBS))assert.strictEqual(blobSha(path.join(resonanceDir,rel)),expected,`Resonance stable orchestration/domain/task file changed unexpectedly: ${rel}`);
const resonanceDomainAdapter=fs.readFileSync('src/plugins/resonance-workbench/domain-adapter.js','utf8');
assert(resonanceDomainAdapter.includes("ctx.services.domain.provide('live'")&&!/createTop|createController/.test(resonanceDomainAdapter),'Resonance domain adapter must remain a projection seam over the single production owner.');
assert(resonanceDomainAdapter.includes('service.visibleSweepIds?.()')&&resonanceDomainAdapter.includes('visibleSweeps'),'Resonance adapter may expose visible sweeps only as a projection of the authoritative production visibility owner.');
assert(resonanceDomainAdapter.includes("require('builtin.resonance-workbench','main-marker-projection')")&&resonanceDomainAdapter.includes('mainMarkers'),'Resonance adapter must consume the shared marker projection owner rather than duplicate marker visibility rules.');
for(const token of ['toggleSelectedPeakAccepted','toggleSelectedPeakLocked','resetSelectedPeakFwhmWindow','deleteSelectedPeak','selectSelectedPeakSweep'])assert(resonanceDomainAdapter.includes(token),'Resonance adapter must expose bounded Inspector mutation seam: '+token);
const resonanceCss=fs.readFileSync('src/plugins/resonance-workbench/plugin.css','utf8'),resonanceMobile=fs.readFileSync('src/plugins/resonance-workbench/mobile.css','utf8');
assert(!/\.respar-(?:scan-global|detect-actions)[^{]*\{[^}]*grid-template-columns/s.test(resonanceCss),'Resonance plugin CSS must not reclaim Unit-owned parameter ActionGrid density.');
assert(!/resonance-display-grid[^{]*\{[^}]*grid-template-columns/s.test(resonanceMobile),'Resonance Mobile CSS must not reclaim Unit-owned display FormGrid density.');

const presentationWiring=new Set(['plugin.js','plugin.json','feature-runtime.js','super-layout.js','shared-views.js','plugin.css','unit-presentation.js']);
const terStable=digest('src/plugins/ter-analysis',{include:rel=>!presentationWiring.has(rel)});
// 3.72.50: displayed precision preserved. Reviewed main hot-update lease in
// analysis-service.js only; the other eight stable files are byte-identical.
assert.deepStrictEqual(terStable,{count:9,sha256:'d237a319ca312a9f87bfadb75a4ad559e00fecf21e83f0216fdd391694335959'},'TER production Unit cutover may change presentation/wiring only; domain service, controller, tasks and selection runtime remain byte-frozen.');
assert(!fs.existsSync('src/plugins/ter-analysis/shared-views.js')&&fs.existsSync('src/plugins/ter-analysis/plugin.css'),'Legacy TER DOM template stays deleted, while accepted geometry-only plugin.css is retained for source parity.');
const manifest=JSON.parse(fs.readFileSync('src/plugins/ter-analysis/plugin.json','utf8'));
assert.deepStrictEqual(manifest.styles,['plugin.css'],'TER source-parity cutover must load its accepted geometry-only stylesheet.');
const terCss=fs.readFileSync('src/plugins/ter-analysis/plugin.css','utf8');
assert(!/(?:^|[;{}]\s*)(?:background(?:-color)?|color|border(?:-[\w-]+)?|box-shadow|text-shadow|font(?:-family|-size|-weight)?)\s*:/mi.test(terCss),'TER plugin.css may own geometry only, never visual paint.');
assert(!/--dkds-(?:grid-(?:gap|align-items|auto-rows|columns)|plot-content-(?:flex|min-height|height))\s*:/.test(terCss),'TER plugin.css must not reclaim managed PlotGroup/PlotView geometry.');
assert(manifest.scripts.includes('unit-presentation.js')&&!manifest.scripts.includes('shared-views.js'),'TER manifest must load Unit presentation and must not retain the legacy template.');
assert((manifest.requiresCore||[]).includes('ui.unit-templates')&&(manifest.requiresCore||[]).includes('ui.table'),'TER production cutover must declare its Unit/Table dependencies.');
const entry=fs.readFileSync('src/plugins/ter-analysis/plugin.js','utf8'),adapter=fs.readFileSync('src/plugins/ter-analysis/domain-adapter.js','utf8');
assert(entry.split(/\r?\n/).length<40,'TER plugin.js must remain a thin composition entry after production cutover.');
assert((entry.match(/analysisService\.create/g)||[]).length===1&&(entry.match(/C\.create/g)||[]).length===1,'TER entry must still instantiate exactly one production analysis service and one controller.');
assert(adapter.includes("ctx.services.domain.provide('live'")&&!adapter.includes('analysisService.create'),'TER domain adapter must project the same production owner and never instantiate a second service.');
console.log('SDK 1.51 TER/Pulse/Resonance/Data Center source-parity migration freeze PASS');
