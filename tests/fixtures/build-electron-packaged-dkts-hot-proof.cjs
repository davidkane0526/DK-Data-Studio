'use strict';
// Hosted only derivative packager. NEVER use its disposable signer or fetch
// map in an official release. The actual Core checkout is read-only here.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||process.platform!=='win32')throw Error('Hosted proof derivative only.');
const root=path.resolve(__dirname,'../..'),dkts=path.resolve(process.argv[2]||''),out=path.resolve(process.argv[3]||''),runner=path.resolve(process.env.RUNNER_TEMP);
assert.ok(path.relative(runner,out).startsWith('dkts-packaged-hot-')&&!path.relative(runner,out).includes('..'));assert.ok(fs.existsSync(path.join(dkts,'tools/native-plugin-source.cjs')));
const {readSource}=require(path.join(dkts,'tools/native-plugin-source.cjs')),{writePackage,readPackage}=require(path.join(root,'tools/sdk/plugin-package-codec.js'));
const baseline=readSource(dkts),hashes={'0.8.264':'a14a6c642f1f383c56238f0594f81198ca567ad27abf3b096cf45ef762adfa1c','0.8.265':'4dd782a8975724bd7d70477658f236bdfa94a18eff87424c0c62b15f1e2d3870','0.8.266':'4f4dc942a780a284fd659204cb0deacb20d6dbf5660c60a692dee6f35354b015'},bytes={},pkgs={};
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),b64=b=>Buffer.from(b).toString('base64'),id='com.dkts.keithley-4200',url='https://davidkane0526.github.io/DK-Test-Studio/plugin-2/',realPin='0b934e8cdf5b98d3700a95d0c67aed1d71ab3b4eb6b43e11bcfff7a8b0472a2e';
for(const version of Object.keys(hashes)){
 const model=structuredClone(baseline);model.manifest.version=version;let count=0;model.files['plugin.js']=model.files['plugin.js'].replace(/^ const manifest=(\{.*\});$/m,()=>{count++;return ' const manifest='+JSON.stringify(model.manifest)+';';});assert.equal(count,1);
 const archive=writePackage(model);assert.equal(archive.length,2048697);assert.equal(sha(archive),hashes[version]);
 const parsed=readPackage(archive,{bytes:2048697,sha256:hashes[version],id,version,packageFormat:2});assert.equal(parsed.manifest.id,id);assert.equal(parsed.manifest.version,version);assert.equal(parsed.files.length,48);bytes[version]=archive;pkgs[version]=model;
}
const realKey=fs.readFileSync(path.join(dkts,'updates/plugin-recovery/signing-public-key.pub'),'utf8').trim();assert.equal(sha(realKey),realPin);
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519'),kid=crypto.randomBytes(8),testKey=b64('untrusted comment: disposable proof signer\n'+b64(Buffer.concat([Buffer.from('Ed'),kid,publicKey.export({type:'spki',format:'der'}).subarray(-32)]))+'\n');
const nativeDigest=require(path.join(root,'desktop/main-modules/official-blake2b')).digest,coreVersion=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;
function catalog(version){
 const file='DKTS-4200A-native-v'+version+'.dkplugin',index={schema:'dkts-plugin-channel-v1',id,version,apiVersion:'1.19.0',minimumCoreVersion:coreVersion,packageFormat:2,bytes:bytes[version].length,sha256:hashes[version],file,url:url+file,commit:'a'.repeat(40),publishedAt:'2026-12-23T00:00:00.000Z'};
 const raw=Buffer.from(JSON.stringify(index,null,2)+'\n'),sig=crypto.sign(null,nativeDigest(raw),privateKey),comment='disposable packaged fixture only';
 const signature=b64('untrusted comment: disposable packaged signing fixture\n'+b64(Buffer.concat([Buffer.from('ED'),kid,sig]))+'\ntrusted comment: '+comment+'\n'+b64(crypto.sign(null,Buffer.concat([sig,Buffer.from(comment)]),privateKey))+'\n');
 return {[url+'latest-recovery.json']:b64(raw),[url+'latest-recovery.json.sig']:b64(signature),[index.url]:b64(bytes[version])};
}
const catalogs={'265':catalog('0.8.265'),'266':catalog('0.8.266')};
const fixtureProfile=require(path.join(dkts,'tools/dkds-host-profile.cjs')).verify(root),product=require(path.join(dkts,'tools/dkts-product.cjs'));
const coreSeal=path.join(root,'desktop/main-modules/official-dkts-product-seal.js'),coreRuntime=path.join(root,'desktop/main-modules/official-dkts-product-runtime.js'),beforeSeal=sha(fs.readFileSync(coreSeal)),beforeRuntime=sha(fs.readFileSync(coreRuntime));
const executable=require('electron'),electronVersion=require('electron/package.json').version;
assert.ok(fs.existsSync(executable));fs.mkdirSync(out,{recursive:true});
function run(file,args,cwd,env={},timeout=270000){
 const child=spawnSync(file,args,{cwd,env:{...process.env,...env},encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,shell:file.endsWith('.cmd'),timeout,maxBuffer:64*1024*1024});
 if(child.stdout)process.stdout.write(child.stdout);if(child.stderr)process.stderr.write(child.stderr);
 if(child.error)throw child.error;assert.equal(child.status,0,file+' exit');return child.stdout||'';
}
function patchExact(file,anchor,value){
 const code=fs.readFileSync(file,'utf8');assert.equal(code.split(anchor).length,2,anchor);fs.writeFileSync(file,code.replace(anchor,value),'utf8');
}
function prepare(mode){
 const dir=path.join(out,mode);fs.mkdirSync(dir,{recursive:true});
 for(const rel of ['desktop','src','assets','sdk','services','scripts','tools','config','docs','release-catalog','build-info.json','package.json']){
  const input=path.join(root,rel);if(fs.existsSync(input))fs.cpSync(input,path.join(dir,rel),{recursive:true});
 }
 for(const row of fixtureProfile.excluded)fs.rmSync(path.join(dir,'src/plugins',row.directory),{recursive:true,force:true});
 const pluginDir=path.join(dir,'src/plugins',product.plugin.folder);assert.ok(!fs.existsSync(pluginDir));fs.mkdirSync(pluginDir,{recursive:true});
 const old=pkgs['0.8.264'];fs.writeFileSync(path.join(pluginDir,'plugin.json'),JSON.stringify(old.manifest,null,2)+'\n');
 for(const [rel,contents] of Object.entries(old.files)){const p=path.join(pluginDir,rel);assert.ok(path.resolve(p).startsWith(path.resolve(pluginDir)+path.sep));fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,contents);}
 const packagePath=path.join(dir,'package.json'),pkg=JSON.parse(fs.readFileSync(packagePath,'utf8'));
 pkg.sdkExportIdentity={appName:'DK Test Studio',coreName:pkg.build.productName,coreVersion};pkg.name='dk-test-studio-host';pkg.productName='DK Test Studio';pkg.version='0.3.999';pkg.main='desktop/dkts-packaged-hot-proof.cjs';pkg.build.appId='studio.dk.test';pkg.build.productName='DK Test Studio';pkg.build.win.executableName='DK Test Studio';delete pkg.build.publish;pkg.build.directories={output:'proof-dist'};pkg.build.asar=true;
 pkg.build.files.push('config/dkts-official-plugin-seal.json');fs.writeFileSync(packagePath,JSON.stringify(pkg,null,2)+'\n');
 require(path.join(dir,'tools/product-profile.cjs')).stage(dir,product);
 const updateConfig=path.join(dir,'config/update-config.default.json'),ordinary=JSON.parse(fs.readFileSync(updateConfig,'utf8'));fs.writeFileSync(updateConfig,JSON.stringify({...ordinary,enabled:false,autoDiscover:false,autoDownload:false},null,2)+'\n');
 const key=mode==='baseline'?realKey:testKey,pin=sha(key);
 fs.mkdirSync(path.join(dir,'config'),{recursive:true});fs.mkdirSync(path.join(dir,'src/generated'),{recursive:true});
 fs.writeFileSync(path.join(dir,'src/generated/dkts-official-baseline.dkplugin'),bytes['0.8.264']);
 fs.writeFileSync(path.join(dir,'config/dkts-official-plugin-seal.json'),JSON.stringify({schema:1,appId:'studio.dk.test',encodedPublicKey:key,expectedKeySha256:pin,coreVersion,baselineVersion:'0.8.264',baselineArchiveSha256:hashes['0.8.264']},null,2)+'\n');
 fs.copyFileSync(path.join(__dirname,'electron-packaged-dkts-hot-driver.cjs'),path.join(dir,'desktop/dkts-packaged-hot-proof.cjs'));
 // Baseline product seal is intact and exact real public key, but no public
 // catalog read is needed. Only test product's channel fetch transport changes.
 const maps=mode==='baseline'?{}:catalogs;
 fs.writeFileSync(path.join(dir,'desktop/dkts-packaged-hot-fetch.cjs'),"'use strict';\nconst fs=require('node:fs'),path=require('node:path'),maps="+JSON.stringify(maps)+";\nmodule.exports=async(url,options)=>{const profile=path.resolve(process.env.DKTS_PACKAGED_PROOF_PROFILE||''),base=path.resolve(process.env.RUNNER_TEMP||'');if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!/^dkts-packaged-hot-profile-[a-zA-Z0-9]+$/.test(path.relative(base,profile)))throw Error('Disposable offline catalog only.');if(fs.existsSync(path.join(profile,'fixture-offline')))throw Error('Disposable restart proof catalog offline.');const phase=fs.existsSync(path.join(profile,'fixture-catalog-phase'))?fs.readFileSync(path.join(profile,'fixture-catalog-phase'),'utf8'):'265',map=maps[phase];if(options.redirect!=='error'||!map||!Object.hasOwn(map,url))throw Error('Disposable offline catalog only.');const b=Buffer.from(map[url],'base64');return {ok:true,url,redirected:false,headers:{get:()=>String(b.length)},body:new ReadableStream({start(c){c.enqueue(new Uint8Array(b));c.close();}})};};\n");
 patchExact(path.join(dir,'desktop/main-modules/official-dkts-product-runtime.js'),'makeChannel({...seal,',"makeChannel({...seal,fetcher:require('../dkts-packaged-hot-fetch.cjs'),");
 if(mode!=='baseline')patchExact(path.join(dir,'desktop/main-modules/official-dkts-product-seal.js'),realPin,pin);
 else assert.equal(sha(fs.readFileSync(path.join(dir,'desktop/main-modules/official-dkts-product-seal.js'))),beforeSeal);
 // Use actual generated runtime and exact pinned repository packaging tool.
 run('npm.cmd',['install','--ignore-scripts','--no-audit','--no-fund'],dir);
 for(const script of ['runtime:build','plugin:index','plugin:validate'])run('npm.cmd',['run',script],dir);
 run('node',['scripts/prepare-build.js'],dir);const build=JSON.parse(fs.readFileSync(path.join(dir,'build-info.json'),'utf8'));assert.equal(build.buildType,'packaged-trial');assert.equal(build.durationDays,30);assert.ok(build.builtAtMs<=Date.now()&&build.expiresAtMs>Date.now());
 run('npx.cmd',['--yes','--package=electron-builder@26.15.7','electron-builder','--dir','--win','--x64','--publish','never','--config.electronVersion='+electronVersion],dir,{CSC_IDENTITY_AUTO_DISCOVERY:'false'});
 const exe=path.join(dir,'proof-dist/win-unpacked/DK Test Studio.exe'),asar=path.join(path.dirname(exe),'resources/app.asar');assert.ok(fs.existsSync(exe)&&fs.statSync(asar).size>1000000);
 // Read actual packed metadata using the same installed Electron runtime's
 // asar-aware fs, before launching the application. This is not the proof receipt.
 const inspect=path.join(dir,'inspect-packed-entry.cjs'),report=path.join(dir,'inspect-packed-entry.json');
 fs.writeFileSync(inspect,`const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');const root=process.argv[2],pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')),driver=fs.readFileSync(path.join(root,pkg.main));fs.writeFileSync(process.argv[3],JSON.stringify({name:pkg.name,main:pkg.main,driverSha:crypto.createHash('sha256').update(driver).digest('hex')}));`);
 const inspected=spawnSync(executable,[inspect,asar,report],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',windowsHide:true,timeout:30000});
 if(inspected.stderr)process.stderr.write(inspected.stderr);if(inspected.error)throw inspected.error;assert.equal(inspected.status,0,'actual packed entry inspection');assert.ok(fs.existsSync(report),'packed entry inspection receipt missing');const packed=JSON.parse(fs.readFileSync(report,'utf8'));assert.equal(packed.name,'dk-test-studio-host');assert.equal(packed.main,'desktop/dkts-packaged-hot-proof.cjs');assert.equal(packed.driverSha,sha(fs.readFileSync(path.join(dir,packed.main))));console.log('ACTUAL ASAR ENTRY VERIFIED:',mode,packed.main);
 return exe;
}
const executables={baseline:prepare('baseline'),success:prepare('success')};
let restartProfile=null;
for(const mode of ['baseline','success','connected','restart-stage','restart-resume']){
 const exe=mode==='baseline'?executables.baseline:executables.success,profile=mode==='restart-resume'?restartProfile:fs.mkdtempSync(path.join(runner,'dkts-packaged-hot-profile-'));
 if(mode==='restart-stage')restartProfile=profile;
 if(mode==='restart-resume')fs.writeFileSync(path.join(profile,'fixture-offline'),'offline',{flag:'wx'});
 const marker=mode==='baseline'?'WINDOWS ELECTRON PACKAGED OFFICIAL DKTS BASELINE SEAL PASS:':mode==='connected'?'WINDOWS ELECTRON PACKAGED ACTUAL DKTS CONNECTED REPEAT HOT UI PASS:':mode==='restart-stage'?'WINDOWS ELECTRON PACKAGED APPROVED RESTART STAGE PASS:':mode==='restart-resume'?'WINDOWS ELECTRON PACKAGED APPROVED RESTART RESUME PASS:':'WINDOWS ELECTRON PACKAGED ACTUAL DKTS SIGNED HOT UI PASS:';
 const env={...process.env,DKTS_PACKAGED_PROOF_PROFILE:profile,DKTS_PACKAGED_PROOF_MODE:mode,ELECTRON_ENABLE_LOGGING:'1'};for(const name of ['ELECTRON_RUN_AS_NODE','ELECTRON_NO_ASAR','ELECTRON_OVERRIDE_DIST_PATH'])delete env[name];
 const child=spawnSync(exe,['--enable-logging=stderr'],{cwd:path.dirname(exe),env,encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:250000,maxBuffer:64*1024*1024});
 if(child.stdout)process.stdout.write(child.stdout);if(child.stderr)process.stderr.write(child.stderr);
 const traceFile=path.join(profile,'proof-trace.log'),receiptFile=path.join(profile,mode==='restart-resume'?'proof-receipt-resume.json':'proof-receipt.json');
 if(fs.existsSync(traceFile))process.stdout.write(fs.readFileSync(traceFile,'utf8'));else console.error('Packaged driver trace absent: '+mode);
 if(child.error)throw child.error;assert.equal(child.status,0,'actual packaged Electron exit');assert.ok(fs.existsSync(receiptFile),'actual packaged proof receipt missing');
 const receipt=JSON.parse(fs.readFileSync(receiptFile,'utf8'));assert.equal(receipt.schema,1);assert.equal(receipt.mode,mode);assert.equal(receipt.packaged,true);assert.ok(Number.isSafeInteger(receipt.pid)&&receipt.pid>0);assert.ok(receipt.marker.startsWith(marker),'actual exact packaged proof marker required');if(mode!=='restart-stage')fs.rmSync(profile,{recursive:true,force:true});
}
assert.equal(sha(fs.readFileSync(coreSeal)),beforeSeal);assert.equal(sha(fs.readFileSync(coreRuntime)),beforeRuntime);
console.log('WINDOWS ELECTRON PACKAGED REAL SIGNED ROUTE PROOF PASS: actual app.asar native official key baseline, disposable signed actual DKTS offline UI hot update, twice on same connected native socket, and durable deferred approval across ordinary close/fresh offline process. Upstream Core source unchanged.');
