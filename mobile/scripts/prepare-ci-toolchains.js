'use strict';
// Hosted CI has both JDKs installed. The optional Foojay download resolver
// is unnecessary here, and its remote plugin marker can block configuration.
// Never change developer machines or silently accept an unknown upstream layout.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const marker='org.gradle.toolchains.foojay-resolver-convention';
const declaration=/\bplugins\s*\{\s*id\("org\.gradle\.toolchains\.foojay-resolver-convention"\)\s*(?:\.version\(\s*"1\.0\.0"\s*\)|version\s+"1\.0\.0")\s*;?\s*\}/g;
function localToolchainSettings(source){
  const matches=[...source.matchAll(declaration)];
  assert.equal(matches.length,1,'Expected exactly one pinned Foojay-only settings plugin block; inspect upstream Gradle plugin before changing CI toolchain policy.');
  const result=source.replace(declaration,'// Hosted CI uses preinstalled JDKs; automatic provisioning is disabled.');
  assert(!result.includes(marker),'Unexpected additional Foojay reference; inspect upstream Gradle plugin.');
  return result;
}
function main(){
  assert(process.env.GITHUB_ACTIONS==='true'&&process.platform==='linux','This toolchain policy is restricted to hosted Linux CI.');
  const jdkPaths=[17,21].map(version=>{
    const home=process.env['JAVA_HOME_'+version+'_X64'];
    assert(home&&fs.existsSync(path.join(home,'bin','javac')),'Missing preinstalled JDK '+version);
    const reported=execFileSync(path.join(home,'bin','javac'),['-version'],{encoding:'utf8'}).trim();
    assert(new RegExp('^javac '+version+'(?:\\.|$)').test(reported),'Unexpected compiler: '+reported);
    return home;
  });
  const fixture='pluginManagement { repositories { gradlePluginPortal() } }\nplugins { id("'+marker+'").version("1.0.0") }\nrootProject.name = "fixture"';
  assert(localToolchainSettings(fixture).includes('rootProject.name = "fixture"'));
  assert.throws(()=>localToolchainSettings(fixture.replace('1.0.0','2.0.0')));
  assert.throws(()=>localToolchainSettings(fixture.replace('plugins {','plugins { id("other")\n')));
  const target=path.join(root,'node_modules','@react-native','gradle-plugin','settings.gradle.kts');
  const original=fs.readFileSync(target,'utf8');
  const updated=localToolchainSettings(original);
  const gradleHome=process.env.GRADLE_USER_HOME||path.join(os.homedir(),'.gradle');
  fs.mkdirSync(gradleHome,{recursive:true});
  const props=path.join(gradleHome,'gradle.properties');
  const prior=fs.existsSync(props)?fs.readFileSync(props,'utf8'):'';
  const kept=prior.split(/\r?\n/).filter(line=>!/^org\.gradle\.java\.installations\.(?:paths|auto-download|auto-detect)\s*=/.test(line)).join('\n');
  fs.writeFileSync(props,kept+'\norg.gradle.java.installations.paths='+jdkPaths.join(',')+'\norg.gradle.java.installations.auto-download=false\norg.gradle.java.installations.auto-detect=true\n');
  fs.writeFileSync(target,updated);
  console.log('CI Gradle toolchain policy: preinstalled JDK 17 and 21 verified; optional automatic download resolver disabled.');
}
if(require.main===module)main();
module.exports={localToolchainSettings};
