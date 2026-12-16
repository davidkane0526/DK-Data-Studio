'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {execFileSync,spawnSync}=require('node:child_process');
const {inspectPackageBytes,MAX_PACKAGE_BYTES}=require('../sdk/package-inventory');
const {pluginApiVersion,packageSchema}=require('../sdk/contract.json');
const {sha256Hex}=require('../src/core/plugins/package-check-runtime');
const {normalizePluginPackage}=require('../desktop/plugin-package');
const platform=require('../sdk/platform-presentation-contract');
const root=path.resolve(__dirname,'..'),cli=path.join(root,'sdk/tools/dkds-plugin.js');
const fixture={
  schema:packageSchema,
  manifest:{id:'org.example.summary',name:'Summary',version:'1.0.0',apiVersion:pluginApiVersion,
    pluginType:'extension',entry:'plugin.js',requiresCore:['execution.tasks'],scripts:['lib.js','plugin.js'],
    tasks:[{id:'summary',entry:'task.js',imports:['helper.js']}],styles:['style.css'],
    platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'custom',scripts:['mobile.js']}}},
  files:{'lib.js':'/* synthetic */','plugin.js':'/* "再见": [] {} 😀 */\r\n','style.css':'.example{}',
    'mobile.js':'/* mobile */','task.js':'/* task */','helper.js':'/* helper */','README.md':'资料\n'}
};
const encode=data=>Buffer.from(JSON.stringify(data));
const bytes=encode(fixture);
const alter=fn=>{const data=structuredClone(fixture);fn(data);return encode(data);};
const reject=(bytes,re)=>assert.throws(()=>inspectPackageBytes(bytes),re);

(async()=>{
  const {id,version,apiVersion}=fixture.manifest;
  const expected={id,version,apiVersion,sha256:await sha256Hex(bytes,{}),bytes:bytes.length};
  const inventory=inspectPackageBytes(bytes,expected);
  assert.equal(inventory.digestCompared,true);
  assert.equal(inventory.sha256,await sha256Hex(bytes));
  assert.equal(inventory.bytes,bytes.length);
  assert.deepEqual(inventory.files.map(row=>row.path),Object.keys(fixture.files).sort());
  assert(Object.isFrozen(inventory)&&Object.isFrozen(inventory.files));
  for(const row of inventory.files){
    assert(Object.isFrozen(row));
    const file=Buffer.from(fixture.files[row.path]);
    assert.deepEqual(row,{path:row.path,bytes:file.length,sha256:await sha256Hex(file,{})});
  }
  const pretty=inspectPackageBytes(Buffer.from(JSON.stringify(fixture,null,2)+'\n'));
  assert.notEqual(pretty.sha256,inventory.sha256);
  assert.deepEqual(pretty.files,inventory.files);
  assert.equal(pretty.digestCompared,false);
  assert(!JSON.stringify(pretty).includes('再见'),'Do not echo entry content.');
  // Real host normalizers, with no host I/O or activation.
  const mobile={window:{},DKDSPlatformPresentationContract:platform};
  vm.runInNewContext(fs.readFileSync(path.join(root,'src/core/host/mobile-plugin-package.js'),'utf8'),mobile);
  for(const normalize of [normalizePluginPackage,mobile.window.DKDSMobilePluginPackage.normalize]){
    const pkg=normalize(bytes.toString('utf8'));
    assert.deepEqual(Array.from(pkg.manifest.scripts),fixture.manifest.scripts);
    assert.deepEqual(JSON.parse(JSON.stringify(pkg.files)),fixture.files);
  }
  for(const fields of [{sha256:'0'.repeat(64)},{bytes:1},{id:'example.other'},{version:'1.2.3'},{apiVersion:'1.0.0'}]){
    assert.throws(()=>inspectPackageBytes(bytes,{...expected,...fields}),/mismatch/);
  }
  assert.throws(()=>inspectPackageBytes(bytes,{}),/SHA-256 hex/);
  reject(Buffer.from('not JSON'),/JSON package/);
  reject(Buffer.from([0xff]),/UTF-8/);
  reject(bytes.subarray(0,-1),/Invalid package JSON/);
  reject(Buffer.alloc(MAX_PACKAGE_BYTES+1),/10 MiB/);
  reject(alter(x=>x.schema='1'),/schema 1/);
  reject(alter(x=>delete x.files['task.js']),/missing asset/);
  reject(alter(x=>x.manifest.tasks[0].entry='README.md'),/Invalid or missing asset/);
  reject(alter(x=>x.manifest.scripts=['lib.js']),/Entry missing/);
  reject(alter(x=>x.manifest.window={runtime:'auxiliary.js'}),/missing asset/);
  reject(alter(x=>x.manifest.styles=['lib.js']),/Invalid or missing asset/);
  reject(alter(x=>delete x.files['mobile.js']),/missing asset/);
  reject(alter(x=>x.files['LIB.js']=''),/Case collision/);
  reject(alter(x=>x.files['unused.js']=''),/Undeclared/);
  reject(alter(x=>x.files['README.md']=1),/text files/);
  reject(alter(x=>x.files['README.md']='\ud800'),/text files/);
  reject(alter(x=>x.files['note.unknown']=''),/Unsupported text/);
  reject(alter(x=>x.files['a'.repeat(221)+'.txt']=''),/Non-portable/);
  reject(alter(x=>x.manifest.description=Array.from({length:70}).reduce(s=>[s],'label')),/metadata exceeds/);
  reject(alter(x=>x.files['README.md']='0'.repeat(4*1024*1024+1)),/size limit/);
  reject(alter(x=>{for(let i=0;i<60;i++)x.files[i+'.txt']='';}),/64 package files/);
  reject(Buffer.from(bytes.toString().replace('"files":{','"files":{"lib.js":"",')),/Duplicate/);
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-sdk-inventory-'));
  try{
    const file=path.join(folder,'sample.data');
    const archive=require('../tools/sdk/plugin-package-codec').writePackage(fixture);
    fs.writeFileSync(file,archive);
    const digest=await sha256Hex(archive);
    const report=execFileSync(process.execPath,[cli,'inspect',file,digest],{encoding:'utf8'});
    assert.deepEqual(JSON.parse(report),{...inventory,format:'zip-store',packageFormat:2,bytes:archive.length,sha256:digest});
    assert.deepEqual(fs.readFileSync(file),archive);
    assert.deepEqual(fs.readdirSync(folder),['sample.data']);
    const badDigest=spawnSync(process.execPath,[cli,'inspect',file,'0'.repeat(64)],{encoding:'utf8'});
    assert.equal(badDigest.status,2);
    assert.match(badDigest.stderr,/digest mismatch/);
    const sdkZip=path.join(root,'src/generated/dkds-sdk-export.zip');
    const denied=spawnSync(process.execPath,[cli,'inspect',sdkZip],{encoding:'utf8'});
    assert.equal(denied.status,2);
    assert.match(denied.stderr,/STORE|ZIP|prototype/i);
  }finally{fs.rmSync(folder,{force:true,recursive:true});}
  console.log('SDK ZIP inventory PASS: byte identity, text hashes, both host normalizers, read-only CLI.');
})().catch(err=>{console.error(err);process.exitCode=1;});
