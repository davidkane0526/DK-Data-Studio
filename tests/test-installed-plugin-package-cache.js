'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const readerPath=require.resolve('../desktop/plugin-package-reader'),reader=require(readerPath);
let parses=0;
require.cache[readerPath].exports={...reader,readValidatedPluginPackageBytes(...args){
  parses++;return reader.readValidatedPluginPackageBytes(...args);
}};
const {createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-installed-cache-'));
try{
  const bundled=path.join(temp,'app/src/plugins/sample'),profile=path.join(temp,'profile');
  fs.mkdirSync(bundled,{recursive:true});
  const manifest={id:'builtin.cache-fixture',name:'Cache fixture',version:'1.0.0',apiVersion:'1.19.0',entry:'plugin.js',pluginType:'extension'};
  fs.writeFileSync(path.join(bundled,'plugin.json'),JSON.stringify(manifest));
  const rt=createPluginPackageRuntime({app:{getPath:()=>profile,getAppPath:()=>path.join(temp,'app')}});
  const target=path.join(rt.ensurePluginOverrideDirectory(),manifest.id+'.dkplugin');
  const pkg={schema:1,manifest:{...manifest,version:'1.0.1'},files:{'plugin.js':'window.fixture=1;'}};
  const first=reader.writePluginPackage(pkg);
  const next=reader.writePluginPackage({...pkg,manifest:{...pkg.manifest,version:'1.0.2'},files:{'plugin.js':'window.fixture=2;'}});
  assert.equal(first.length,next.length);
  fs.writeFileSync(target,first);
  const old=rt.readInstalledPluginOverrides().packages[0];
  for(let i=0;i<4;i++)assert.equal(rt.currentPluginPackage(manifest.id).manifest.version,'1.0.1');
  assert.equal(parses,1,'Unchanged exact bytes reuse the canonical model.');
  assert.ok(Object.isFrozen(old.manifest)&&Object.isFrozen(old.files));
  assert.throws(()=>{old.files['plugin.js']='not validated';},TypeError);
  // Force byte identity to be the *only* possible non-match, even if a
  // filesystem or test double preserves ctime, inode and all reported times.
  const saved=fs.statSync(target,{bigint:true}),lstat=fs.lstatSync,fstat=fs.fstatSync;
  fs.lstatSync=(file,options)=>file===target&&options?.bigint?saved:lstat(file,options);
  fs.fstatSync=(fd,options)=>options?.bigint?saved:fstat(fd,options);
  try{
    const corrupt=Buffer.from(first);corrupt[100]^=0xff;
    fs.writeFileSync(target,corrupt);
    const bad=rt.readInstalledPluginOverrides();
    assert.equal(bad.packages.length,0);
    assert.equal(bad.errors[0].id,manifest.id);
    assert.equal(parses,2);
    assert.throws(()=>rt.currentPluginPackage(manifest.id),/failed current-contract validation/);
    assert.equal(parses,3,'Invalid files never enter the validated cache.');
    fs.writeFileSync(target,next);
    assert.equal(rt.currentPluginPackage(manifest.id).files['plugin.js'],'window.fixture=2;');
    assert.equal(parses,4);
  }finally{fs.lstatSync=lstat;fs.fstatSync=fstat;}
  fs.writeFileSync(path.join(bundled,'plugin.json'),JSON.stringify({...manifest,version:'1.0.3'}));
  assert.equal(rt.readInstalledPluginOverrides().removed[0].reason,'override-not-newer-than-bundled',
    'Current bundled manifest policy is re-evaluated even for previously verified ZIP bytes.');
  assert.equal(fs.existsSync(target),false);
  console.log('Installed plugin validation cache passed');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
