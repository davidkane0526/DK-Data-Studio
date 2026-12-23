'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {buildCompositionSource}=require('../scripts/generate-runtime-compositions');
test('built application module factory initializes workbench and resolves directory/seed helpers',()=>{
 const built=buildCompositionSource('src/app'),entry='DKDSAppRuntimeModules.require("app/runtime");';
 assert.equal(built.source.split(entry).length,2,'expected exactly one private entrypoint');
 // Execute the actual generated registry, with only the full application
 // DOM startup replaced by the one workbench module load under test.
 const code=built.source.replace(entry,'globalThis.__folderFixtureModules=DKDSAppRuntimeModules;');
 const window={DKDSData:{createStore:()=>({})}},context={
  window,document:{querySelector:()=>null},d3:{select:()=>({})},DKDSStyleGate:{KINDS:{}},
  atob,TextDecoder,Uint8Array,console
 };
 vm.runInNewContext(code,context,{filename:'generated/app.js'});
 const modules=context.__folderFixtureModules;
 assert.ok(modules.ids.includes('app/import-directory-runtime'));
 const workbench=modules.require('app/import-workbench');
 assert.equal(typeof workbench.openDirectoryAuto,'function');
 assert.equal(typeof workbench.base64ImportBytes,'function');
 assert.equal(typeof workbench.decodeImportSeed,'function');
 assert.equal(workbench.decodeImportSeed({base64:Buffer.from('Vd,Id\n0,-3\n').toString('base64')}).text,'Vd,Id\n0,-3\n');
 assert.equal(typeof modules.require('app/import-directory-runtime').create,'function');
});
