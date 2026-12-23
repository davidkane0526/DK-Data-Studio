'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime'),{create:policy,ID}=require('../desktop/main-modules/official-dkts-startup-selection');
const {readValidatedPluginPackageBytes:readPackage,writePluginPackage}=require('../desktop/plugin-package-reader');
const sample=readPackage(Buffer.from(fs.readFileSync(path.join(__dirname,'fixtures/electron-main-product-sample.b64'),'utf8').trim(),'base64'));
function packageFor(version){
 const activity='dkts-keithley-4200',manifest={...sample.manifest,id:ID,version,name:'Synthetic signed native policy',workspace:{...sample.manifest.workspace,activity,title:'Fixture',defaultSuper:true},window:{...sample.manifest.window,activity,title:'Fixture',prewarm:false}};
 let source=sample.files[manifest.entry],i=source.indexOf(',async ctx=>{');assert.ok(i>0);source='DKDSPlugins.define('+JSON.stringify(manifest)+source.slice(i);source=source.replaceAll('fixture-native-top',activity);
 return readPackage(writePluginPackage({...sample,manifest,files:{...sample.files,[manifest.entry]:source}}));
}
const signed=pkg=>({revision:{id:ID,version:pkg.manifest.version},bytes:writePluginPackage(pkg)});
function fixture(t,legacyVersion,legacyJson=false){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-official-legacy-policy-')),userData=path.join(directory,'profile'),appRoot=path.join(directory,'host'),folder=path.join(appRoot,'src','plugins','dkts');
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));fs.mkdirSync(folder,{recursive:true});fs.mkdirSync(path.join(userData,'plugin-overrides'),{recursive:true});
 const baseline=packageFor('0.8.264'),legacy=packageFor(legacyVersion),next=packageFor('0.8.265');
 fs.writeFileSync(path.join(folder,'plugin.json'),JSON.stringify(baseline.manifest));
 for(const [rel,contents] of Object.entries(baseline.files)){const file=path.join(folder,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,contents);}
 const file=path.join(userData,'plugin-overrides',ID+'.dkplugin'),bytes=legacyJson?Buffer.from(JSON.stringify({schema:1,manifest:legacy.manifest,files:legacy.files})):writePluginPackage(legacy);fs.writeFileSync(file,bytes);
 const runtime=createPluginPackageRuntime({app:{getPath:()=>userData,getAppPath:()=>appRoot},BrowserWindow:{getAllWindows:()=>[]}});
 return {runtime,file,bytes,baseline,legacy,next};
}
test('actual native package runtime preserves older legacy JSON/ZIP bytes and uses signed override selection, refuses unsigned mutations',async t=>{
 const f=fixture(t,'0.8.263',true),r=f.runtime,l=r.readOfficialLegacyOverride();assert.equal(l.state,'valid');assert.equal(l.pkg.manifest.version,'0.8.263');assert.deepEqual(fs.readFileSync(f.file),f.bytes);
 const p=policy({baselineVersion:'0.8.264',signedSelection:signed(f.next),legacy:l,readPackage,writer:true});r.configureOfficialSelection(p);
 assert.equal(r.readInstalledPluginOverrides().packages.find(x=>x.manifest.id===ID).manifest.version,'0.8.265');assert.equal(r.currentPluginPackage(ID).manifest.version,'0.8.265');
 assert.throws(()=>r.pluginInstallPlan(packageFor('0.8.266')),e=>e.code==='OFFICIAL_DKTS_SIGNED_CHANNEL_REQUIRED');
 assert.throws(()=>r.restoreInstalledPackage(ID),e=>e.code==='OFFICIAL_DKTS_SIGNED_CHANNEL_REQUIRED');
 await assert.rejects(r.installLanPluginPackage(writePluginPackage(packageFor('0.8.266'))),e=>e.code==='OFFICIAL_DKTS_SIGNED_CHANNEL_REQUIRED');
 assert.deepEqual(fs.readFileSync(f.file),f.bytes);
});
test('actual native legacy newer user package stays selected, never migrated or shadowed by older signed offer',t=>{
 const f=fixture(t,'0.8.266'),r=f.runtime,l=r.readOfficialLegacyOverride(),p=policy({baselineVersion:'0.8.264',signedSelection:signed(f.next),legacy:l,readPackage,writer:true});
 assert.equal(p.mode(),'legacy-active');assert.equal(p.writer,false);r.configureOfficialSelection(p);assert.equal(r.currentPluginPackage(ID).manifest.version,'0.8.266');assert.deepEqual(fs.readFileSync(f.file),f.bytes);
});

test('existing unreadable signed recovery record blocks ordinary startup and leaves original bytes untouched',async t=>{
 const {create:product}=require('../desktop/main-modules/official-dkts-product-runtime'),crypto=require('node:crypto');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-existing-recovery-')),appRoot=path.join(profile,'app.asar'),selector=path.join(profile,'official-dkts-verified-selector-v1');
 t.after(()=>fs.rmSync(profile,{recursive:true,force:true}));fs.mkdirSync(selector,{recursive:true});
 const archive=path.join(selector,'recovery-'+'a'.repeat(64)+'.checkpoint'),original=Buffer.from('protected original project checkpoint');fs.writeFileSync(archive,original);
 const ptr=path.join(selector,'selection-'+crypto.createHash('sha256').update(ID).digest('hex')+'.json');fs.writeFileSync(ptr,'unreadable original pointer');
 let exitCode=null;const app={isPackaged:true,getPath:()=>profile,getAppPath:()=>appRoot,exit:code=>{exitCode=code;}};
 const runtime=await product({app,appRoot,productAppId:'studio.dk.test',packageRuntime:{readBuiltinPluginPackage:()=>{throw Error('no ordinary plugin access');}}});
 assert.equal(runtime.recoveryBlocked,true);assert.equal(runtime.deferNativeStartup,true);assert.equal(runtime.mode({}),'denied');assert.equal(runtime.availability(),false);
 await assert.rejects(runtime.loadWindow({}),/未打开空白工程/);assert.deepEqual(fs.readFileSync(archive),original);assert.equal(fs.readFileSync(ptr,'utf8'),'unreadable original pointer');
 runtime.exitBlocked();assert.equal(exitCode,1);
});
