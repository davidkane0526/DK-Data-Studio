'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const dist=require('../scripts/signed-pulse-distribute.cjs');
const {createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime');
const {readPluginPackageBytes,writePluginPackage}=require('../desktop/plugin-package-reader');
const root=path.resolve(__dirname,'..'),sha=b=>createHash('sha256').update(b).digest('hex');
const original=createPluginPackageRuntime({app:{getAppPath:()=>root}}).readBuiltinPluginPackage('com.dkds.tools.pulse-sampler');
const baseline=writePluginPackage(original),old=readPluginPackageBytes(baseline);
const key=Buffer.from('untrusted comment: disposable test key\n'+Buffer.concat([Buffer.from('Ed'),Buffer.alloc(8,7),Buffer.alloc(32,42)]).toString('base64')+'\n').toString('base64');
function candidate(increment,mutate=()=>{}){
 const m=structuredClone(old.manifest),parts=m.version.split('.').map(Number);
 parts[2]+=increment;m.version=parts.join('.');mutate(m);
 return writePluginPackage({...old,manifest:m,files:{...old.files,[m.entry]:old.files[m.entry].replace(/^  const manifest=\{[^\r\n]*\};\r?$/m,()=> '  const manifest='+JSON.stringify(m)+';')}});
}
function fixture(increment){
 const bytes=candidate(increment),spec={baselineAppVersion:'0.1.38',baselineCommit:'a'.repeat(40),baselineSha256:sha(baseline),sourceCommit:'b'.repeat(40),
  version:readPluginPackageBytes(bytes).manifest.version,candidateSha256:sha(bytes),minimumCoreVersion:'3.72.87',publicKeySha256:sha(key)};
 const files=dist.unsignedFiles(spec,baseline,bytes);files['latest.json.sig']=Buffer.from('mock-detached-signature-'+increment);
 return {spec,files,row:JSON.parse(files['latest.json'])};
}
function previous(f,map=new Map()){
 const r=dist.routes(f.row);map.set(r.zip,f.files['candidate.dkplugin']);map.set(r.index,f.files['latest.json']);map.set(r.sig,f.files['latest.json.sig']);
 map.set(r.immutableIndex,f.files['latest.json']);map.set(r.immutableSig,f.files['latest.json.sig']);return map;
}
const lookup=map=>async(file,cap)=>{const b=map.get(file)||null;if(b)assert.ok(b.length<=cap);return b;};
test('separate key request pins real canonical bundled ZIP identities and rejects app keys even with edited comment',()=>{
 const f=fixture(1),doc={schema:1,release:f.spec};assert.deepEqual(dist.validateRequest(doc,key,sha(key)),f.spec);
 assert.throws(()=>dist.validateRequest({schema:1,release:null},key),/Invalid/);
 assert.throws(()=>dist.validateRequest(doc,key,'0'.repeat(64)),/Invalid/);
 assert.throws(()=>dist.validateRequest({...doc,extra:true},key),/Invalid/);
 const appKey=fs.readFileSync(path.join(root,'updates/tauri-preview/signing-public-key.pub'),'utf8').trim();
 const edited=Buffer.from(Buffer.from(appKey,'base64').toString().replace(/^untrusted comment: .*$/m,'untrusted comment: altered')).toString('base64');
 assert.notEqual(sha(edited),sha(appKey));assert.equal(dist.keyMaterialHash(edited),dist.keyMaterialHash(appKey));
 for(const k of [appKey,edited])assert.throws(()=>dist.validateRequest({schema:1,release:{...f.spec,publicKeySha256:sha(k)}},k),/Invalid/);
 assert.throws(()=>dist.unsignedFiles({...f.spec,candidateSha256:'0'.repeat(64)},baseline,candidate(1)),/digest differs/);
});
test('signed artifact inventory is exact; descriptor/ZIP mutations rejected before sign or publish',()=>{
 const f=fixture(1),dir=fs.mkdtempSync(path.join(os.tmpdir(),'pulse-artifact-'));
 try{
  for(const [name,b] of Object.entries(f.files))fs.writeFileSync(path.join(dir,name),b);
  assert.deepEqual(dist.readArtifact(dir,f.spec,true),f.files);
  assert.throws(()=>dist.readArtifact(dir,f.spec,false),/inventory/);
  fs.writeFileSync(path.join(dir,'latest.json'),Buffer.concat([f.files['latest.json'],Buffer.from(' ')]));
  assert.throws(()=>dist.readArtifact(dir,f.spec,true),/Descriptor bytes differ/);
  fs.writeFileSync(path.join(dir,'latest.json'),f.files['latest.json']);fs.appendFileSync(path.join(dir,'candidate.dkplugin'),'tamper');
  assert.throws(()=>dist.readArtifact(dir,f.spec,true),/digest differs/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('new release writes exact ZIP, immutable descriptor/signature and atomic current pair in own baseline route',async()=>{
 const f=fixture(1),r=dist.routes(f.row),changes=await dist.plan(f.files,lookup(new Map()),()=>assert.fail('no prior'));
 assert.deepEqual(changes.map(([file])=>file),[r.zip,r.immutableIndex,r.immutableSig,r.index,r.sig]);
 assert.ok(changes.every(([file])=>file.startsWith('updates/bundled-pulse/'+sha(baseline)+'/')));
 assert.ok(changes[0][1].equals(f.files['candidate.dkplugin']));
 assert.throws(()=>dist.routes({...f.row,version:'../2.0.0'}),/Invalid/);
});
test('verified monotonic update leaves prior immutable files; same exact version no-op; mismatch/rollback/orphan fail',async()=>{
 const first=fixture(1),second=fixture(2),map=previous(first),calls=[];
 const verify=(body,sig)=>{assert.deepEqual(body,first.files['latest.json']);assert.deepEqual(sig,first.files['latest.json.sig']);calls.push(1);};
 const changes=await dist.plan(second.files,lookup(map),verify);
 assert.equal(changes.length,5);assert.equal(calls.length,1);
 assert.ok(!changes.some(([p])=>[dist.routes(first.row).zip,dist.routes(first.row).immutableIndex,dist.routes(first.row).immutableSig].includes(p)));
 const resigned={...first.files,'latest.json.sig':Buffer.from('new signature not needed')};
 assert.deepEqual(await dist.plan(resigned,lookup(map),verify),[]);
 await assert.rejects(()=>dist.plan(first.files,lookup(previous(second)),()=>{}),/must advance/);
 const divergentBytes=candidate(1),tampered=Buffer.from(divergentBytes);
 tampered[tampered.length-5]^=1;
 const bad={...first.files,'candidate.dkplugin':tampered};
 await assert.rejects(()=>dist.plan(bad,lookup(map),verify),/divergent/);
 const orphan=new Map([[dist.routes(second.row).zip,second.files['candidate.dkplugin']]]);
 await assert.rejects(()=>dist.plan(second.files,lookup(orphan),()=>{}),/already exists/);
 const broken=previous(first);broken.delete(dist.routes(first.row).immutableSig);
 await assert.rejects(()=>dist.plan(second.files,lookup(broken),()=>{}),/incomplete/);
 await assert.rejects(()=>dist.plan(second.files,lookup(map),()=>{throw Error('invalid signature');}),/invalid signature/);
});
test('native uses fixed raw branch, no redirects, and protected workflow does not reference app secrets or Pages',()=>{
 const native=fs.readFileSync(path.join(root,'src-tauri/src/signed_bundled_tool.rs'),'utf8');
 const flow=fs.readFileSync(path.join(root,'.github/workflows/signed-pulse-release.yml'),'utf8');
 assert.match(native,/https:\/\/raw\.githubusercontent\.com\/davidkane0526\/DK-Data-Studio\/feat\/tauri-rust-desktop\/updates\/bundled-pulse\//);
 assert.match(native,/redirect\(reqwest::redirect::Policy::none\(\)\)/);
 assert.match(flow,/environment: dkds-bundled-pulse-release/);assert.match(flow,/DKDS_PULSE_TOOL_SIGNING_PRIVATE_KEY/);
 assert.match(flow,/group: \$\{\{ contains\(github\.event\.head_commit\.message, '\[signed-pulse-publish\]'\) && 'dkds-bundled-pulse-release' \|\| format\('dkds-pulse-proof-\{0\}', github\.run_id\) \}\}/);
 assert.doesNotMatch(flow,/group: dkds-tauri-preview-release/);
 assert.match(fs.readFileSync(path.join(root,'scripts/signed-pulse-distribute.cjs'),'utf8'),/branchHead\(\)!==head[\s\S]*createCommitOnBranch[\s\S]*expectedHeadOid:head/);
 assert.doesNotMatch(flow,/DKDS_TAURI_UPDATER_PRIVATE_KEY|DKTS_TAURI_UPDATER_PRIVATE_KEY|deploy-pages/);
 const approvedKey=fs.readFileSync(path.join(root,'updates/bundled-pulse/signing-public-key.pub'),'utf8').trim();
 assert.equal(sha(approvedKey),'c6752aca7c1b9726c25a31f1d39328ba51d44a5d26c74f35286d63c7edcb5ba9');
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'src-tauri/signed-pulse-trust.json'),'utf8')),{publicKey:approvedKey});
 const history='5c6a4f77b14ec7c1c6ca64d8fba554e5672aa37dd5424368fb4461773a321075';
 const current='f9ff3f58cf96770e3d951d5ede9597a2c0d1dcb5906888927205d8a2393984bf';
 const archive=fs.readFileSync(path.join(root,'updates/bundled-pulse',history,'Pulse-Sampler-v1.9.34.dkplugin'));
 const historical=JSON.parse(fs.readFileSync(path.join(root,'updates/bundled-pulse',history,'revisions','1.9.34','latest.json'),'utf8'));
 assert.equal(historical.baselineVersion,'1.9.33');
 assert.equal(historical.baselineSha256,history);
 assert.equal(historical.version,'1.9.34');
 assert.equal(historical.sha256,current);
 assert.equal(archive.length,74369);
 assert.equal(sha(archive),current);
 assert.equal(sha(baseline),current);
 assert.deepEqual(baseline,archive,'Current embedded package must equal the immutable historically signed ZIP, not merely its version');
});
test('hosted real feed witness uses actual native HTTPS and independently binds real waveform behavior',()=>{
 const read=p=>fs.readFileSync(path.join(root,p),'utf8');
 const native=read('src-tauri/src/signed_bundled_tool.rs'),driver=read('scripts/prove-tauri-real-pulse-feed.cjs'),smoke=read('scripts/smoke-tauri-signed-bundled-pulse.js');
 assert.match(native,/let real=std::env::var\("DKDS_SIGNED_PULSE_PUBLIC_FEED"\)[\s\S]*key!=reviewed[\s\S]*verify\(&record,&key,&baseline\)\?[\s\S]*fixture_record:\(product&&!real\)/);
 assert.match(driver,/redirect:'error'[\s\S]*dist\.unsignedFiles\(request,baseline,archive\)[\s\S]*DKDS_SIGNED_PULSE_PUBLIC_FEED:'1'/);
 assert.match(driver,/channel-context-ready/);assert.match(driver,/doesNotMatch\(run\.stdout,\/DKDS_PULSE_NATIVE fixture-context-ready/);
 assert.match(smoke,/serialize\(\{\}, \{onlyPlugin:id,strict:true\}\)\[id\]\?\.\['pulse-sampler-tool'\][\s\S]*slice\?\.channels\?\.Vd\?\.segments/);
 assert.match(smoke,/Array\.isArray\(value\)\?value\.map\(canonical\):[\s\S]*Object\.keys\(value\)\.sort\(\)[\s\S]*JSON\.stringify\(canonical\(segments\)\)/);
 assert.match(smoke,/oldWave\.time\.length!==241[\s\S]*legacySegments=savedSegments\(\)[\s\S]*sameSegments=savedSegments\(\)===legacySegments[\s\S]*newWave\.time\.length!==181[\s\S]*!sameSegments/);
});
