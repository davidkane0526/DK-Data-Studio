'use strict';
// Build a second actual disposable signed host with higher canonical embedded
// baseline, preserving the original source checkouts and all fixture data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.DKDS_PRODUCT_FULL_PROOF!=='1')throw Error('Hosted full product higher baseline only');
const root=fs.realpathSync(path.resolve(__dirname,'..')),workspace=fs.realpathSync(process.env.GITHUB_WORKSPACE);
assert.equal(path.basename(root),'dkts-shadow');assert.equal(path.dirname(root),workspace);
const hash=b=>createHash('sha256').update(b).digest('hex');
const oldVersion='0.8.264',nextVersion='0.8.266',oldDigest='a14a6c642f1f383c56238f0594f81198ca567ad27abf3b096cf45ef762adfa1c',nextDigest='4f4dc942a780a284fd659204cb0deacb20d6dbf5660c60a692dee6f35354b015',id='com.dkts.keithley-4200';
const packages=fs.realpathSync(process.argv[2]),runner=fs.realpathSync(process.env.RUNNER_TEMP);assert.ok(packages.startsWith(runner+path.sep));
const canonical=path.join(root,'src-tauri/dkts-tauri-canonical.dkplugin'),shadowFile=path.join(root,'DKTS_TAURI_SHADOW.json');
const ordinary=file=>{const stat=fs.lstatSync(file);assert.ok(stat.isFile()&&!stat.isSymbolicLink(),'Unexpected derived file');};
for(const file of [canonical,shadowFile])ordinary(file);
const old=fs.readFileSync(canonical),next=fs.readFileSync(path.join(packages,'dkts-'+nextVersion+'.dkplugin'));
assert.equal(hash(old),oldDigest);assert.equal(hash(next),nextDigest);assert.equal(old.length,2048697);assert.equal(next.length,2048697);
const codec=require('../desktop/plugin-package-reader');
const read=(bytes,version,sha256)=>codec.readPinnedPluginPackage(bytes,{id,version,apiVersion:'1.19.0',packageFormat:2,bytes:bytes.length,sha256});
const a=read(old,oldVersion,oldDigest),b=read(next,nextVersion,nextDigest);assert.deepEqual({...a.manifest,version:nextVersion},b.manifest);
const source=path.join(root,'src/plugins/dkts-4200a'),manifest=path.join(source,'plugin.json');
ordinary(manifest);const stagedManifest=JSON.parse(fs.readFileSync(manifest,'utf8'));assert.equal(stagedManifest.id,id);assert.equal(stagedManifest.version,oldVersion);assert.equal(stagedManifest.apiVersion,a.manifest.apiVersion);
assert.deepEqual(Object.keys(a.files).sort(),Object.keys(b.files).sort());assert.equal(Object.keys(a.files).length,48);
const changed=[];
for(const key of Object.keys(a.files)){
 assert.ok(!key.includes('..')&&!path.isAbsolute(key));const file=path.join(source,key);ordinary(file);
 assert.ok(fs.readFileSync(file).equals(Buffer.from(a.files[key])),'Derived old source differs: '+key);
 if(a.files[key]!==b.files[key]){assert.equal(key,'plugin.js');changed.push(file);fs.writeFileSync(file,b.files[key]);}
}
assert.equal(changed.length,1);fs.writeFileSync(manifest,JSON.stringify({...stagedManifest,version:nextVersion},null,2)+'\n');
const pkgFile=path.join(root,'package.json'),configFile=path.join(root,'src-tauri/tauri.conf.json');ordinary(pkgFile);ordinary(configFile);
const pkg=JSON.parse(fs.readFileSync(pkgFile,'utf8')),config=JSON.parse(fs.readFileSync(configFile,'utf8'));assert.equal(config.version,pkg.version);assert.match(pkg.version,/^[0-9]+\.[0-9]+\.[0-9]+$/);
const appOldVersion=pkg.version,parts=appOldVersion.split('.').map(Number);assert.ok(Number.isSafeInteger(parts[2])&&parts[2]<99999999);parts[2]++;const appNextVersion=parts.join('.');
pkg.version=appNextVersion;config.version=appNextVersion;fs.writeFileSync(pkgFile,JSON.stringify(pkg,null,2)+'\n');fs.writeFileSync(configFile,JSON.stringify(config,null,2)+'\n');
fs.writeFileSync(canonical,next);const shadow=JSON.parse(fs.readFileSync(shadowFile,'utf8'));assert.equal(shadow.identity,'studio.dk.test.tauripreview');assert.equal(shadow.pluginVersion,oldVersion);assert.equal(shadow.appVersion,appOldVersion);shadow.pluginVersion=nextVersion;shadow.appVersion=appNextVersion;fs.writeFileSync(shadowFile,JSON.stringify(shadow,null,2)+'\n');
const history=path.join(root,'src-tauri/dkts-official-baseline-history.json');ordinary(history);assert.deepEqual(JSON.parse(fs.readFileSync(history,'utf8')),[{version:oldVersion,sha256:oldDigest}]);
fs.writeFileSync(history,JSON.stringify([{version:oldVersion,sha256:oldDigest},{version:nextVersion,sha256:nextDigest}]));
assert.ok(codec.writePluginPackage(b).equals(next));console.log('PASS higher actual canonical embedded DKTS baseline and exact sealed historical predecessor',appOldVersion,'->',appNextVersion);
