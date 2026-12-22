'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {build,PRODUCTS}=require('../scripts/tauri-ui-hot-bundle.cjs');
function staged(t,product){
  const stage=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-ui-envelope-'));
  t.after(()=>fs.rmSync(stage,{recursive:true,force:true}));
  const appVersion=product==='dkds'?'0.1.4':'0.3.127',coreVersion='3.72.83';
  fs.writeFileSync(path.join(stage,'package.json'),JSON.stringify(product==='dkds'?{name:'dk-data-studio',version:coreVersion}:{name:'dk-test-studio-host',version:'0.3.124',sdkExportIdentity:{appName:'DK Test Studio',coreVersion}}));
  for(const name of PRODUCTS[product].files){
    const p=path.join(stage,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,'.x{color:red}\n');
  }
  return {stage,product,appVersion,coreVersion,buildId:'a1'};
}
test('DKDS and DKTS bind independent identity, app and Core versions, exact inventory and digest',t=>{
  for(const product of ['dkds','dkts']){
    const options=staged(t,product),body=JSON.parse(build(options)),spec=PRODUCTS[product];
    assert.equal(body.schema,'dkds-tauri-ui-v1');assert.equal(body.identity,spec.identity);assert.equal(body.repository,spec.repository);
    assert.equal(body.appVersion,options.appVersion);assert.equal(body.coreVersion,options.coreVersion);
    assert.deepEqual(body.files.map(f=>f.path),spec.files);
    for(const row of body.files){
      const bytes=Buffer.from(row.base64,'base64');assert.equal(bytes.length,row.bytes);
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),row.sha256);
    }
  }
});
test('rejects mismatched Core, invalid app version, foreign product and invalid or overflow builds',t=>{
  const options=staged(t,'dkts');
  for(const patch of [{coreVersion:'3.72.84'},{appVersion:'0.3.126-beta'},{product:'constructor'},{buildId:'a0'},{buildId:'a18446744073709551616'}])
    assert.throws(()=>build({...options,...patch}));
});
test('rejects symlink, oversized resource and invalid UTF-8',t=>{
  const options=staged(t,'dkds'),filename=path.join(options.stage,PRODUCTS.dkds.files[0]);
  fs.writeFileSync(filename,Buffer.alloc(150001,65));assert.throws(()=>build(options),/size/);
  fs.writeFileSync(filename,Buffer.from([0xff]));assert.throws(()=>build(options));
  fs.unlinkSync(filename);fs.symlinkSync(path.join(options.stage,'package.json'),filename);
  assert.throws(()=>build(options),/Invalid staged/);
});
test('full installer snapshot captures the fourth actual DKTS sheet and checks it after build',t=>{
  const options=staged(t,'dkts'),dest=path.join(options.stage,'snapshot');
  const {snapshot}=require('../scripts/dkds-provenance.cjs');
  snapshot(options.stage,path.join(options.stage,'package.json'),dest);
  const sheet=PRODUCTS.dkts.files.at(-1);
  assert.deepEqual(fs.readFileSync(path.join(dest,sheet)),fs.readFileSync(path.join(options.stage,sheet)));
  snapshot(options.stage,path.join(options.stage,'package.json'),dest);
  fs.appendFileSync(path.join(options.stage,sheet),'\n.changed{}');
  assert.throws(()=>snapshot(options.stage,path.join(options.stage,'package.json'),dest),/changed/);
});
