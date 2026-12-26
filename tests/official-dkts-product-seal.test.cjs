'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const key="dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQzMUI1REE2MjJFOTE4NzIKUldSeUdPa2lwbDBiUTNVVWFVRm1nNWlsOUIzZ3JCS05pT21KYXVPRmZRQUR3R0E3Y2RQc0xxQzgK";
function fixture(){
 const root=path.resolve('fixture','app.asar'),archive=Buffer.from('sealed synthetic baseline bytes');
 const app={isPackaged:true,getAppPath:()=>root},pkg={manifest:{id:'com.dkts.keithley-4200',version:'0.8.264'},files:{'plugin.js':'test'}},seal={schema:1,appId:'studio.dk.test',encodedPublicKey:key,expectedKeySha256:sha(key),coreVersion:'3.72.93',baselineVersion:'0.8.264',baselineArchiveSha256:sha(archive)},product={name:'dk-test-studio-host',build:{appId:'studio.dk.test'},sdkExportIdentity:{appName:'DK Test Studio',coreVersion:'3.72.93'}};
 const map=new Map(),put=()=>{map.set(path.join(root,'package.json'),Buffer.from(JSON.stringify(product)));map.set(path.join(root,'config/dkts-official-plugin-seal.json'),Buffer.from(JSON.stringify(seal)));map.set(path.join(root,'src/generated/dkts-official-baseline.dkplugin'),archive);};put();
 const file=path.join(__dirname,'../desktop/main-modules/official-dkts-product-seal.js'),mod={exports:{}},virtualFs={statSync:p=>({size:map.get(p).length}),readFileSync:p=>Buffer.from(map.get(p))};
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{module:mod,Buffer,require:id=>id==='node:fs'?virtualFs:id==='./plugin-hot-runtime'?require('../desktop/main-modules/plugin-hot-runtime'):id==='./official-dkts-plugin-verifier'?require('../desktop/main-modules/official-dkts-plugin-verifier'):require(id)});
 const opts={app,appRoot:root,productAppId:'studio.dk.test',readPackage:b=>{assert.deepEqual(b,archive);return pkg;},readBuiltinPlugin:()=>pkg};
 return {loader:mod.exports,opts,seal,product,put,map,root,pkg};
}
test('packaged DKTS seal exact dedicated public key, immutable baseline and bundled package identity',()=>{
 const f=fixture(),keyHash='0b934e8cdf5b98d3700a95d0c67aed1d71ab3b4eb6b43e11bcfff7a8b0472a2e';assert.equal(f.seal.expectedKeySha256,keyHash);
 assert.equal(f.loader.load(f.opts).baselineVersion,'0.8.264');
 assert.equal(f.loader.load({...f.opts,app:{...f.opts.app,isPackaged:false}}),null);assert.equal(f.loader.load({...f.opts,appRoot:path.resolve('other','app.asar')}),null);assert.equal(f.loader.load({...f.opts,productAppId:'com.dk.datastudio'}),null);
 delete f.product.build;f.put();assert.equal(f.loader.load(f.opts).baselineVersion,'0.8.264');
 assert.throws(()=>f.loader.load({...f.opts,readBuiltinPlugin:()=>({...f.pkg,files:{'plugin.js':'other'}})}),/baseline does not match/);
 f.seal.encodedPublicKey='other';f.seal.expectedKeySha256=sha('other');f.put();assert.throws(()=>f.loader.load(f.opts),/public seal mismatch/);
});
test('non-DKTS packaged app has no official DKTS seal route, tampered archive refuses',()=>{
 const f=fixture();f.product.build.appId='com.dk.datastudio';f.put();assert.equal(f.loader.load(f.opts),null);
 f.product.build.appId='studio.dk.test';f.put();f.map.set(path.join(f.root,'src/generated/dkts-official-baseline.dkplugin'),Buffer.from('tampered'));assert.throws(()=>f.loader.load(f.opts),/archive seal mismatch/);
});

test('historical baseline identities authenticated only from bounded packaged seal, duplicates/higher versions refused',()=>{
 const f=fixture(),old={version:'0.8.263',sha256:'a'.repeat(64)};f.seal.historicalBaselines=[old];f.put();
 const sealed=f.loader.load(f.opts);assert.equal(sealed.historicalBaselines[0].version,old.version);assert.equal(sealed.historicalBaselines[0].sha256,old.sha256);
 f.seal.historicalBaselines=[old,{version:'0.8.265',sha256:'b'.repeat(64)}];f.put();assert.throws(()=>f.loader.load(f.opts),/historical baseline identity/);
 f.seal.historicalBaselines=[old,{...old,sha256:'b'.repeat(64)}];f.put();assert.throws(()=>f.loader.load(f.opts),/historical baseline identity/);
});

test('stock external publisher is available only in the exact immutable Windows stock application',()=>{
 const f=fixture(),opts={...f.opts,productAppId:'com.dk.datastudio',platform:'win32'};
 assert.equal(f.loader.stockCoreVersion(opts),null,'branded package must never provide stock publisher authority');
 Object.assign(f.product,{name:'dk-data-studio',version:'3.72.105',build:{appId:'com.dk.datastudio'}});delete f.product.sdkExportIdentity;f.put();
 assert.equal(f.loader.stockCoreVersion(opts),'3.72.105');
 assert.equal(f.loader.stockCoreVersion({...opts,productAppId:'studio.dk.test'}),null);
 assert.equal(f.loader.stockCoreVersion({...opts,appRoot:path.resolve('different','app.asar')}),null);
 assert.equal(f.loader.stockCoreVersion({...opts,app:{...opts.app,isPackaged:false}}),null);
 assert.equal(f.loader.stockCoreVersion({...opts,platform:'linux'}),null);
 f.product.build.appId='different';f.put();assert.equal(f.loader.stockCoreVersion(opts),null);
 delete f.product.build;f.put();assert.equal(f.loader.stockCoreVersion(opts),'3.72.105','electron-builder may strip build metadata');
 f.product.sdkExportIdentity={appName:'Other'};f.put();assert.equal(f.loader.stockCoreVersion(opts),null);
});
