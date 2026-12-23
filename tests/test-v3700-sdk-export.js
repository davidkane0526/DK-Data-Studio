'use strict';
const assert=require('assert');
const fs=require('fs');
const path=require('path');
const {inflateRawSync}=require('node:zlib');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const json=rel=>JSON.parse(read(rel));
const walk=rel=>{
  const dir=path.join(root,rel),out=[];
  for(const entry of fs.readdirSync(dir,{withFileTypes:true}).filter(entry=>entry.name!=='__pycache__'&&!/\.py[co]$/i.test(entry.name)).sort((a,b)=>a.name.localeCompare(b.name))){
    const child=path.join(rel,entry.name).replaceAll('\\','/');
    if(entry.isDirectory())out.push(...walk(child));else out.push(child);
  }
  return out;
};
function tuple(v){return String(v||'0.0.0').split(/[.-]/).slice(0,3).map(x=>Number(x)||0);}
function atLeast(a,b){for(let i=0;i<3;i++){if((a[i]||0)!==(b[i]||0))return(a[i]||0)>(b[i]||0);}return true;}
function sdkZipEntries(buffer){
  const entries=new Map();let offset=0,deflated=0;
  while(offset+30<=buffer.length&&buffer.readUInt32LE(offset)===0x04034b50){
    const method=buffer.readUInt16LE(offset+8),size=buffer.readUInt32LE(offset+18),rawSize=buffer.readUInt32LE(offset+22),nameLen=buffer.readUInt16LE(offset+26),extraLen=buffer.readUInt16LE(offset+28);
    assert(method===0||method===8,'SDK export must use standard stored or Deflate ZIP entries.');
    const name=buffer.subarray(offset+30,offset+30+nameLen).toString('utf8');
    const start=offset+30+nameLen+extraLen,end=start+size;
    assert(end<=buffer.length&&!entries.has(name),'Invalid or duplicate SDK ZIP entry: '+name);
    const payload=buffer.subarray(start,end);
    const data=method===8?inflateRawSync(payload):payload;
    if(method===8)deflated++;
    assert.equal(data.length,rawSize,'SDK ZIP entry length mismatch: '+name);
    entries.set(name,{data,method,size,rawSize,offset,crc:buffer.readUInt32LE(offset+14)});offset=end;
  }
  const centralOffset=offset,seen=new Set();
  while(offset+46<=buffer.length&&buffer.readUInt32LE(offset)===0x02014b50){
    const nameLen=buffer.readUInt16LE(offset+28),extraLen=buffer.readUInt16LE(offset+30),commentLen=buffer.readUInt16LE(offset+32);
    const name=buffer.subarray(offset+46,offset+46+nameLen).toString('utf8'),entry=entries.get(name);
    assert(entry&&!seen.has(name),'Invalid central directory entry: '+name);
    seen.add(name);
    assert.equal(buffer.readUInt16LE(offset+10),entry.method);
    assert.equal(buffer.readUInt32LE(offset+16),entry.crc);
    assert.equal(buffer.readUInt32LE(offset+20),entry.size);
    assert.equal(buffer.readUInt32LE(offset+24),entry.rawSize);
    assert.equal(buffer.readUInt32LE(offset+42),entry.offset);
    offset+=46+nameLen+extraLen+commentLen;
  }
  assert.equal(seen.size,entries.size,'ZIP directory must include every entry.');
  assert.equal(buffer.readUInt32LE(offset),0x06054b50,'ZIP end record missing.');
  assert.equal(buffer.readUInt16LE(offset+10),entries.size);
  assert.equal(buffer.readUInt32LE(offset+12),offset-centralOffset);
  assert.equal(buffer.readUInt32LE(offset+16),centralOffset);
  assert.equal(offset+22+buffer.readUInt16LE(offset+20),buffer.length);
  assert(deflated>0,'SDK export must actually compress its payload.');
  return new Map([...entries].map(([name,entry])=>[name,entry.data]));
}

const pkg=json('package.json');
assert(atLeast(tuple(pkg.version),[3,70,0]),'SDK export is new post-archive capability and must live on the 3.70.x line.');
const html=read('src/index.html');
const exportPos=html.indexOf('id="pluginManagerExportSdkBtn"'),diagPos=html.indexOf('id="pluginManagerDiagnosticsBtn"');
assert(exportPos>=0&&diagPos>exportPos,'Plugin Manager must place 导出SDK immediately to the left of 复制诊断.');
assert(/id="pluginManagerExportSdkBtn"[^>]*data-dkds-native-save="export"[^>]*>导出SDK<\/button>/.test(html),'SDK export must opt into the explicit native export-intent gate.');

const manager=read('src/core/plugins/manager-ui.js');
assert(manager.includes("$('#pluginManagerExportSdkBtn').onclick=exportSdk")&&manager.includes('window.electronAPI?.exportSdkBundle'),'Plugin Manager must bind the SDK export action to the shared platform bridge.');
const preload=read('desktop/preload.js'),main=read('desktop/main.js'),sdkMain=read('desktop/main-modules/sdk-export-runtime.js'),web=read('src/web-bridge.js');
assert(preload.includes("exportSdkBundle: () =>")&&preload.includes("ipcRenderer.invoke('sdk:exportBundle'"),'Electron preload must expose the SDK bundle export bridge.');
assert(main.includes('sdkExportRuntime.install(ipcMain)')&&sdkMain.includes("ipcMain.handle('sdk:exportBundle'")&&sdkMain.includes("nativeSaveRuntime.authorized(payload,'export')")&&sdkMain.includes("src','generated','dkds-sdk-export.zip"),'Electron main must install one bounded SDK export runtime that owns the save dialog, enforces explicit export intent and copies the generated SDK archive.');
assert(web.includes('exportSdkBundle: async()=>')&&web.includes("generated/dkds-sdk-export.zip")&&web.includes("mimeType:'application/zip'"),'Web/Android bridge must export the same generated SDK ZIP instead of maintaining another SDK representation.');

const generator=read('scripts/generate-sdk-authoring-reference.js');
assert(generator.includes("const exportOutput = path.join(root, 'src', 'generated', 'dkds-sdk-export.zip')")&&generator.includes("...walk('sdk')")&&generator.includes('AI_START_HERE.md')&&generator.includes('SDK_MANIFEST.json'),'SDK authoring generation must also build the complete AI-transferable SDK archive.');
const zipPath=path.join(root,'src/generated/dkds-sdk-export.zip');
assert(fs.existsSync(zipPath),'SDK export archive must be generated by sdk:authoring.');
const entries=sdkZipEntries(fs.readFileSync(zipPath));
assert(entries.has('AI_START_HERE.md')&&entries.has('SDK_MANIFEST.json'),'SDK ZIP must contain AI handoff instructions and a machine-readable manifest.');
for(const rel of walk('sdk'))assert(entries.has(rel),`SDK ZIP is missing public SDK file: ${rel}`);
for(const rel of ['docs/AI_PLUGIN_DEVELOPMENT_GUIDE.md','docs/PLUGIN_API.md','docs/PLUGIN_PACKAGES.md','docs/WORKSPACE_PLUGIN_API.md'])assert(entries.has(rel),`SDK ZIP is missing AI authoring guide: ${rel}`);
const manifest=JSON.parse(entries.get('SDK_MANIFEST.json').toString('utf8')),contract=json('sdk/contract.json');
assert.strictEqual(manifest.sdkVersion,contract.sdkVersion);assert.strictEqual(manifest.pluginApiVersion,contract.pluginApiVersion);assert.strictEqual(manifest.appVersion,pkg.version);
assert.strictEqual(manifest.fileCount,walk('sdk').length+12,'SDK manifest must enumerate the complete SDK plus the selected public authoring guides exactly once.');
assert.equal(entries.size,manifest.fileCount+2,'SDK ZIP must contain exactly the manifest files and two handoff entries.');
assert.equal(new Set(manifest.files.map(row=>row.path)).size,manifest.fileCount,'SDK manifest paths must be unique.');
for(const row of manifest.files){
  const data=entries.get(row.path),original=fs.readFileSync(path.join(root,row.path));
  assert(data&&data.equals(original),'Compressed SDK export must retain exact source bytes: '+row.path);
  assert.equal(data.length,row.bytes);
  assert.equal(createHash('sha256').update(data).digest('hex'),row.sha256);
}
const rawBytes=[...entries.values()].reduce((sum,data)=>sum+data.length,0);
assert(fs.statSync(zipPath).size<rawBytes,'SDK archive compression must yield a net size saving.');
console.log('SDK archive: '+rawBytes+' raw bytes -> '+fs.statSync(zipPath).size+' ZIP bytes.');
assert(read('.gitignore').includes('src/generated/dkds-sdk-export.zip')&&read('scripts/clean-generated.js').includes('src/generated/dkds-sdk-export.zip'),'The SDK ZIP must remain a reproducible generated artifact, not tracked source.');
assert(read('.gitignore').includes('__pycache__/')&&read('scripts/clean-generated.js').includes('sdk/python/__pycache__'),'Python generator bytecode must remain generated/cache state, never public SDK source.');
console.log('v3.70.0 SDK export PASS: Plugin Manager exports one current complete SDK ZIP on Electron, Web and Android with explicit save intent.');

// Exercise just sdk/ from the shipped bytes, without a checkout or dependencies.
{
  const {spawnSync}=require('node:child_process');
  const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'dkds-sdk-archive-'));
  try{
    for(const [name,data] of entries){
      if(!name.startsWith('sdk/'))continue;
      const dest=path.join(temp,name);
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.writeFileSync(dest,data);
    }
    const cli='sdk/tools/dkds-plugin.js',store='example.dkplugin';
    const identity=['com.example.tool-workspace','1.1.0','1.19.0'];
    const after=[...identity,'5559','64b9beee507be1c0ae6da960497587929ad951977a15a2d52ed9d2daa0b28933'];
    const run=(args,expected=0)=>{
      const result=spawnSync(process.execPath,[cli,...args],{cwd:temp,encoding:'utf8',timeout:20000});
      assert.strictEqual(result.status,expected,String(result.error||result.stderr||args[0]));
      if(expected!==0)assert.strictEqual(result.stdout,'');
      return expected===0?result.stdout:result.stderr;
    };
    const example=args=>{
      assert(entries.get('sdk/README.md').toString('utf8').includes(['node',cli,...args].join(' ')));
      return run(args);
    };
    example(['package','sdk/templates/tool-plugin',store]);
    const input=JSON.parse(example(['inspect',store]));
    const inspected=JSON.parse(example(['inspect-archive',store,...after]));
    assert.strictEqual(input.digestCompared,false);
    assert.strictEqual(inspected.digestCompared,true);
    assert.strictEqual(inspected.packageFormat,2);
    assert.strictEqual(inspected.sha256,after[4]);
    assert.deepStrictEqual(inspected.files,input.files);
    const codec=require('../tools/sdk/plugin-package-codec');
    const {readPluginPackageFile}=require('../desktop/plugin-package-reader');
    const archive=fs.readFileSync(path.join(temp,store));
    const model=readPluginPackageFile(path.join(temp,store));
    assert(archive.equals(codec.writePackage(model)));
    assert.deepStrictEqual(codec.readPackage(archive,inspected).files,input.files);
    const projected=JSON.parse(codec.readPackage(archive,inspected).schema1Bytes());
    assert.deepStrictEqual(projected,model);
    assert.strictEqual(archive.readUInt32LE(0),0x04034b50);
    run(['inspect-archive',store,...after.slice(0,-1)],2);
    for(const [index,value] of ['different.plugin','1.1.1','1.20.0','5285','0'.repeat(64)].entries()){
      const wrong=after.slice();wrong[index]=value;
      run(['inspect-archive',store,...wrong],2);
    }
    const invalid=path.join(temp,'invalid.dkplugin');
    for(const data of [Buffer.from(JSON.stringify(model)),archive.subarray(0,-1),Buffer.alloc(15)]){
      fs.writeFileSync(invalid,data);
      run(['inspect','invalid.dkplugin'],2);
      assert.throws(()=>readPluginPackageFile(invalid));
    }
    run(['package-archive',store,'unwanted.dkplugin',...after],2);
    run(['verify-pair',store,store],2);
    assert.deepStrictEqual(fs.readdirSync(temp).sort(),[store,'invalid.dkplugin','sdk']);
    assert(archive.equals(fs.readFileSync(path.join(temp,store))));
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
console.log('Extracted SDK archive CLI PASS: independent ZIP pins, shared writer, Desktop projection and rejection of bare JSON.');

async function checkExportIdentity(){
  const vm=require('node:vm');
  const {spawnSync}=require('node:child_process');
  const {createSdkExportRuntime}=require('../desktop/main-modules/sdk-export-runtime');
  const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'dkds-sdk-export-identity-'));
  const generated='src/generated/sdk-authoring-reference.js';
  const bundle='src/generated/dkds-sdk-export.zip';
  const keys=['appName','appVersion','coreName','coreVersion','minimumAppVersion','minimumAppVersionAppliesTo'];
  const identity=value=>Object.fromEntries(keys.filter(key=>Object.hasOwn(value,key)).map(key=>[key,value[key]]));
  const expected={minimumAppVersion:contract.minimumAppVersion,minimumAppVersionAppliesTo:'coreVersion'};
  async function kernelDescribe(dir){
    const window={};
    const context=vm.createContext({window,console,structuredClone});
    vm.runInContext(fs.readFileSync(path.join(dir,generated),'utf8'),context);
    vm.runInContext(read('src/core/host/studio-kernel-runtime.js'),context);
    return window.DKDSKernel.call('sdk.authoring.describe',{},{source:'ai-agent'});
  }
  try{
    const own=await kernelDescribe(root);
    assert.deepStrictEqual(identity(manifest),{...expected,appName:pkg.build.productName,appVersion:pkg.version,coreName:'DK Data Studio'});
    assert.deepStrictEqual(identity(own),identity(manifest));
    assert.strictEqual(own.sdkVersion,contract.sdkVersion);
    assert.strictEqual(own.pluginApiVersion,contract.pluginApiVersion);
    assert.strictEqual(own.packageSchema,contract.packageSchema);
    assert.strictEqual(own.name,'DK Data Studio SDK Authoring Reference');
    assert(entries.get('AI_START_HERE.md').toString('utf8').includes('Exported by '+pkg.build.productName+' '+pkg.version+'.'));

    function write(relative,data){
      const file=path.join(temp,relative);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,data);
    }
    write('scripts/generate-sdk-authoring-reference.js',generator);
    write('tools/sdk/deterministic-zip.js',read('tools/sdk/deterministic-zip.js'));
    for(const row of manifest.files)write(row.path,entries.get(row.path));
    const fixture = {name:'scientific-bench',version:'0.3.101',build:{productName:'Scientific Bench'}};
    function rebuild(pkg,shouldPass=true){
      write('package.json',JSON.stringify(pkg));
      const out=spawnSync(process.execPath,['scripts/generate-sdk-authoring-reference.js'],
        {cwd:temp,encoding:'utf8',timeout:20000});
      assert.equal(out.status,shouldPass?0:1,String(out.error||out.stderr||out.stdout));
      if(!shouldPass){assert.strictEqual(out.stdout,'');assert(out.stderr.includes('sdkExportIdentity'));}
    }
    async function readFixture(values,meetsMinimum){
      const fixtureEntries=sdkZipEntries(fs.readFileSync(path.join(temp,bundle)));
      const fixtureManifest=JSON.parse(fixtureEntries.get('SDK_MANIFEST.json').toString('utf8'));
      const fixtureDescribe=await kernelDescribe(temp);
      assert.deepStrictEqual(identity(fixtureManifest),{...expected,...values});
      assert.deepStrictEqual(identity(fixtureDescribe),identity(fixtureManifest));
      assert.deepStrictEqual(fixtureManifest.files,manifest.files);
      for(const row of manifest.files)assert(fixtureEntries.get(row.path).equals(entries.get(row.path)),row.path);
      for(const metadata of [fixtureManifest,fixtureDescribe]){
        assert(!atLeast(tuple(metadata.appVersion),tuple(metadata.minimumAppVersion)));
        const reportedVersion=metadata[metadata.minimumAppVersionAppliesTo];
        const comparison=reportedVersion===undefined?null:atLeast(tuple(reportedVersion),tuple(metadata.minimumAppVersion));
        assert.strictEqual(comparison,meetsMinimum);
      }
      assert.strictEqual(fixtureDescribe.name,own.name);
      assert.strictEqual(fixtureDescribe.packageSchema,own.packageSchema);
      assert.strictEqual(fixtureDescribe.sdkVersion,own.sdkVersion);
      assert.strictEqual(fixtureDescribe.pluginApiVersion,own.pluginApiVersion);
      assert.strictEqual(fixtureDescribe.fileCount,own.fileCount);
      assert.strictEqual(JSON.stringify(fixtureDescribe.categories),JSON.stringify(own.categories));
      return fixtureEntries.get('AI_START_HERE.md').toString('utf8');
    }
    rebuild(fixture);
    const fallback=await readFixture({appName:'Scientific Bench',appVersion:'0.3.101',coreName:'DK Data Studio'},null);
    assert(fallback.includes('Exported by Scientific Bench 0.3.101.'));
    assert(fallback.includes('Framework (Core): DK Data Studio (build version not reported)'));
    assert(!fallback.includes('DK Data Studio 0.3.101'));
    const label={appName:'Bench [A] <測定> & Notes',coreName:'Framework Lab',coreVersion:contract.minimumAppVersion};
    rebuild({...fixture,sdkExportIdentity:label});
    const handoff=await readFixture({...label,appVersion:fixture.version},true);
    assert(handoff.includes('Exported by Bench \\[A\\] \\<測定\\> \\& Notes 0.3.101.'));
    assert(handoff.includes('Framework (Core): Framework Lab '+label.coreVersion));
    assert(handoff.includes('Minimum framework version declared by the SDK: '+contract.minimumAppVersion));
    assert(handoff.includes("not the exporting host's appVersion"));

    // Run the actual Desktop save handler with an isolated explicit save.
    const saved=path.join(temp,'export-from-plugin-manager.zip'),handlers=new Map();
    const runtime=createSdkExportRuntime({
      app:{getPath(kind){assert.strictEqual(kind,'downloads');return temp;}},appRoot:temp,
      nativeSaveRuntime:{authorized(payload,kind){return kind==='export'&&payload.intent==='export-fixture';}},
      nativeDialogBroker:{run(event,request,open){assert.strictEqual(request.kind,'sdkExportBundle');return open();}},
      dialog:{showSaveDialog(options){
        assert.strictEqual(path.basename(options.defaultPath),'DKDS-SDK-'+contract.sdkVersion+'.zip');
        return {canceled:false,filePath:saved};
      }}
    });
    runtime.install({handle(id,handler){handlers.set(id,handler);}});
    const receipt=await handlers.get('sdk:exportBundle')({},{intent:'export-fixture'});
    assert.strictEqual(receipt.sdkVersion,contract.sdkVersion);
    assert.strictEqual(receipt.pluginApiVersion,contract.pluginApiVersion);
    assert.strictEqual(receipt.path,saved);
    assert(fs.readFileSync(saved).equals(fs.readFileSync(path.join(temp,bundle))));
    // The same host version says nothing about Core compatibility: a
    // one-step-lower reported Core remains a valid identity, but is below
    // the declared minimum. The export itself never enforces plugin policy.
    const below=tuple(contract.minimumAppVersion);
    const pos=below.findLastIndex(part=>part>0);
    assert(pos>=0);
    below[pos]--;
    const older={...label,coreVersion:below.join('.')};
    rebuild({...fixture,sdkExportIdentity:older});
    await readFixture({...older,appVersion:fixture.version},false);
    const predicted=[generated,bundle].map(file=>fs.readFileSync(path.join(temp,file)));

    for (const invalid of [null,[],{appVersion:'4.0.0'},{appName:'Bench\nLab'},{coreName:'a'.repeat(81)},
      {coreVersion:'0.3'},{coreVersion:'3.72.39\n'},{coreVersion:37239}]){
      rebuild({...fixture,sdkExportIdentity:invalid},false);
      for(const [i,file] of [generated,bundle].entries())assert(fs.readFileSync(path.join(temp,file)).equals(predicted[i]),file);
    }
    console.log('SDK export identity PASS: native and distinct hosts, unknown/below/exact Core minimum, AI describe, real Desktop save handler, unchanged inventory and generation on invalid input.');
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
checkExportIdentity().catch(error=>{console.error(error);process.exitCode=1;});
