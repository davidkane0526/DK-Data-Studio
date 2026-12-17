'use strict';
const assert=require('assert');
const fs=require('fs');
const path=require('path');
const cp=require('child_process');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const json=rel=>JSON.parse(read(rel));

const pkg=json('package.json');
const mobile=json('mobile/package.json');
const version=String(pkg.version||'0.0.0').split('.').map(Number);
assert(version[0]>3||(version[0]===3&&(version[1]>67||(version[1]===67&&version[2]>=21))),'Pre-Mobile repository hygiene requires application 3.67.21 or newer.');

assert.deepEqual(Object.keys(pkg.dependencies||{}).sort(),['d3','electron-updater','qrcode','ws'].sort(),'Desktop direct runtime dependencies must remain the audited minimal set.');
assert.deepEqual(Object.keys(pkg.devDependencies||{}).sort(),['electron','pdfjs-dist'].sort(),'Desktop ordinary development dependencies must remain runtime-focused; packaging-only electron-builder is on-demand.');
assert.deepEqual(Object.keys(mobile.dependencies||{}).sort(),[
  'd3','expo','expo-clipboard','expo-document-picker','expo-file-system','expo-navigation-bar','expo-sharing','expo-status-bar','react','react-native','react-native-safe-area-context','react-native-webview'
].sort(),'Mobile direct runtime dependencies must remain the audited minimal set; retired duplicate UI dependencies such as expo-blur must not remain after Core Material cutover.');
assert.deepEqual(Object.keys(mobile.devDependencies||{}).sort(),['@types/react','typescript','pdfjs-dist'].sort(),'Mobile direct development dependencies must remain the audited minimal set.');

assert.equal(pkg.devDependencies['pdfjs-dist'],'6.5.438','The offline desktop reader must be pinned to the audited PDF.js build.');
assert.equal(mobile.devDependencies['pdfjs-dist'],pkg.devDependencies['pdfjs-dist'],'Both offline readers must ship the same PDF.js build.');

const packager=read('tools/windows/package-clean-project.ps1');
for(const token of ['src\\generated','mobile\\assets\\web','assets\\dkds-icon.png','mobile\\assets\\icon.png','mobile\\assets\\adaptive-icon.png']){
  assert(packager.includes(token),`Clean source delivery must exclude reproducible artifact: ${token}`);
}
const sync=read('mobile/scripts/sync-web-assets.js');
assert(sync.includes('generate-runtime-compositions.js')&&sync.indexOf('generate-runtime-compositions.js')<sync.indexOf('fs.cpSync(source, out'),'Mobile sync must materialize deterministic Core runtime bundles before copying the clean source tree.');

const packaging=require('../tools/quality/production-package-policy');
for(const rel of ['src/app/modules/context.js','src/core/ui/modules/runtime.js','src/core/plugins/kernel/modules/runtime.js','src/app/composition.json','assets/dkds-icon-source.png'])assert(packaging.excluded(rel),'Build-only input must be excluded: '+rel);
for(const rel of ['src/generated/runtime/app.js','src/core/ui/frame-scheduler.js','src/core/contracts/presentation.js','src/plugins/status-monitor/plugin.js','src/generated/dkds-sdk-export.zip','assets/dkds-icon.png','sdk/python/dkds_plugin_gen.py'])assert(!packaging.excluded(rel),'Runtime input must be retained: '+rel);
assert(sync.includes('policy.validate()')&&sync.includes('filter: includeRuntimeAsset'),'Mobile must consume the shared packaging policy.');
assert(packaging.validate().bytes>0,'Production packaging exclusions must remove actual source bytes.');
for(const rel of ['node_modules/d3/src/index.js','node_modules/d3/dist/d3.js','node_modules/d3-array/dist/d3-array.min.js','node_modules/d3-format/locale/en-US.json'])assert(packaging.redundantD3(rel),'Redundant D3 asset must be excluded: '+rel);
for(const rel of ['node_modules/d3/dist/d3.min.js','node_modules/d3/LICENSE','node_modules/d3-array/LICENSE','node_modules/qrcode/lib/index.js','node_modules/electron-updater/out/main.js'])assert(!packaging.redundantD3(rel),'Required dependency must be retained: '+rel);
const shrink=require('../mobile/plugins/withDkdsReleaseShrink');
assert(json('mobile/app.json').expo.plugins.includes('./plugins/withDkdsReleaseShrink.js'),'All generated Android builds must consume one release shrink policy.');
const properties=shrink.applyProperties([{type:'property',key:'android.enableMinifyInReleaseBuilds',value:'false'},{type:'property',key:'unrelated',value:'retained'}]);
assert.deepEqual(properties.filter(row=>row.key==='android.enableMinifyInReleaseBuilds'),[{type:'property',key:'android.enableMinifyInReleaseBuilds',value:'true'}]);
assert(properties.some(row=>row.key==='android.enableShrinkResourcesInReleaseBuilds'&&row.value==='false'));
assert(properties.some(row=>row.key==='unrelated'&&row.value==='retained'));
assert.deepEqual(shrink.applyProperties(properties),properties,'Release shrink properties must be idempotent.');
const rules=shrink.applyRules('# Existing consumer configuration\n','com.dk.datastudio');
for(const token of ['# Existing consumer configuration','-dontobfuscate','-dontoptimize','-keep class com.dk.datastudio.** { *; }','@com.facebook.react.bridge.ReactMethod',...shrink.SMB_REFLECTION_CLASSES.map(name=>'-keep class '+name+' { *; }')])assert(rules.includes(token),'Release shrink boundary missing: '+token);
assert.equal(shrink.applyRules(rules,'com.dk.datastudio'),rules,'Release shrink rules must be idempotent.');
assert.throws(()=>shrink.applyRules('# BEGIN DKDS RELEASE SHRINK POLICY','com.dk.datastudio'),/Malformed/);
assert(!rules.includes('-dontshrink')&&!rules.includes('-ignorewarnings'),'Do not disable shrinking or globally mask unresolved dependencies.');
assert(!rules.includes('-keep class jcifs.**')&&!rules.includes('-keep class org.bouncycastle.**'),'Third-party desktop JVM features must not be pinned by blanket keep rules.');
const optionalJvm=rules.split(/\r?\n/).filter(line=>line.startsWith('-dontwarn ')).map(line=>line.slice(10));
assert.deepEqual(optionalJvm,[...shrink.OPTIONAL_JVM_CLASSES]);
assert.equal(new Set(optionalJvm).size,37,'Only the individually audited optional JVM classes are allowed.');
assert(optionalJvm.every(name=>/^[\w.$]+$/.test(name)),'No wildcard R8 warning suppression is permitted.');
for(const name of ["org.bouncycastle.jcajce.provider.digest.MD4$Mappings","org.bouncycastle.jcajce.provider.digest.MD4$Digest","org.bouncycastle.jcajce.provider.symmetric.AES$Mappings","org.bouncycastle.jcajce.provider.symmetric.AES$AESCMAC"])assert(shrink.SMB_REFLECTION_CLASSES.includes(name),'SMB crypto reflection entry point missing: '+name);
const smb=read('mobile/plugins/DkdsSmbService.template');
assert(smb.includes('new NtlmPasswordAuthenticator(')&&!/(?:Kerb5Authenticator|JAASAuthenticator|javax\.naming|javax\.servlet)/.test(smb),'Reaudit optional JVM classes before extending the Android SMB authentication surface.');
const localeRows=['en-US','en-GB','zh-CN','zh-TW'].map(name=>({path:'locales/'+name+'.pak',size:100}));
packaging.verifyWindowsLocales(localeRows);
assert.throws(()=>packaging.verifyWindowsLocales(localeRows.filter(row=>!row.path.includes('en-US'))),/locale inventory/,'English fallback must not be removed.');
assert.throws(()=>packaging.verifyWindowsLocales([...localeRows,{path:'locales/fr.pak',size:100}]),/locale inventory/,'Unrequested Chromium locale must not return.');
assert.throws(()=>packaging.verifyWindowsLocales(localeRows.map(row=>({...row,size:0}))),/must not be empty/,'Empty locale resources must fail validation.');

if(fs.existsSync(path.join(root,'.git'))){
  const tracked=cp.execFileSync('git',['ls-files'],{cwd:root,encoding:'utf8'}).split(/\r?\n/).filter(Boolean);
  for(const rel of ['src/generated/runtime/app.js','src/generated/runtime/ui-infrastructure.js','src/generated/runtime/plugin-kernel.js','src/generated/plugin-index.js','src/generated/sdk-authoring-reference.js','src/generated/dkds-sdk-export.zip','assets/dkds-icon.png','mobile/assets/icon.png','mobile/assets/adaptive-icon.png']){
    assert(!tracked.includes(rel),`${rel} is reproducible and must not enter Git history.`);
  }
}

console.log('v3.67.21 pre-Mobile repository hygiene PASS: minimal direct dependencies, clean source delivery and fresh-checkout generation are enforced.');
