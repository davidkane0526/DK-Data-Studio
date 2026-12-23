'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const {sameSheets,expected}=require('../scripts/dkds-ui-hot-distribute.cjs');
const {PRODUCTS}=require('../scripts/tauri-ui-hot-bundle.cjs');
test('no-change compares exact allowlisted file hashes independent of order',()=>{
 const a=[{path:'a',sha256:'x'},{path:'b',sha256:'y'}];
 assert.equal(sameSheets(a,a.slice().reverse()),true);
 assert.equal(sameSheets(a,[a[0],{path:'b',sha256:'z'}]),false);
});
test('publication is unavailable on ordinary local invocation',()=>assert.throws(expected));
test('disposable signed pair passes the exact extracted production verifier; altered or stale pair fails',()=>{
 const project=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-ui-proof-'));
 try{
  for(const file of PRODUCTS.dkds.files){
   const out=path.join(dir,file);fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,'body{color:#222}');
  }
  for(const n of [602,603]){
   const {bundle,signature}=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/dkds-ui-hot',n+'.json')));
   fs.writeFileSync(path.join(dir,n+'.json'),Buffer.from(bundle,'base64'));
   fs.writeFileSync(path.join(dir,n+'.sig'),signature);
  }
  const key=path.join(__dirname,'fixtures/dkds-ui-hot/pubkey');
  const run=(n,sig)=>cp.spawnSync('cargo',['+stable','run','--locked','--quiet','--manifest-path',
   'scripts/fixtures/tauri-ui-hot-preflight/Cargo.toml','--',PRODUCTS.dkds.identity,'3.72.84','3.72.83','600','602',
   dir,path.join(dir,n+'.json'),key,...(sig?[path.join(dir,sig+'.sig')]:[])],{cwd:project,encoding:'utf8'});
  const unsigned=run(603);assert.equal(unsigned.status,0,unsigned.stderr);
  const success=run(603,603);assert.equal(success.status,0,success.stderr);assert.equal(success.stdout.trim(),'603');
  assert.notEqual(run(603,602).status,0);assert.notEqual(run(602,602).status,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
