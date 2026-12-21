'use strict';
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const test=require('node:test');

test('startup control stages from a clean, explicit source inventory',t=>{
  const repo=path.resolve(__dirname,'../../..');
  const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-control-test-'));
  t.after(()=>fs.rmSync(scratch,{recursive:true,force:true}));
  const checkout=path.join(scratch,'checkout'), output=path.join(scratch,'control');
  for(const dir of ['src-tauri/src','assets','scripts/fixtures/tauri-startup-control']){
    fs.mkdirSync(path.join(checkout,dir),{recursive:true});
  }
  const source=[
    'src-tauri/Cargo.toml','src-tauri/Cargo.lock','src-tauri/tauri.conf.json','src-tauri/src/startup_trace.rs',
    'assets/dkds-icon.ico','assets/dkds-icon-source.png',
    'scripts/fixtures/tauri-startup-control/main.rs','scripts/fixtures/tauri-startup-control/control_page.rs',
    'scripts/fixtures/tauri-startup-control/stage.cjs'
  ];
  for(const file of source)fs.copyFileSync(path.join(repo,file),path.join(checkout,file));
  const stage=path.join(checkout,source.at(-1));
  assert.equal(fs.existsSync(path.join(checkout,'assets/dkds-icon.png')),false);
  const run=()=>spawnSync(process.execPath,[stage,output],{encoding:'utf8',cwd:scratch});
  const result=run();
  assert.equal(result.status,0,result.stderr);
  const config=JSON.parse(fs.readFileSync(path.join(output,'tauri.conf.json'),'utf8'));
  assert.deepEqual(config.bundle.icon,['assets/dkds-icon.ico','assets/dkds-icon-source.png']);
  for(const asset of config.bundle.icon)assert.deepEqual(fs.readFileSync(path.join(output,asset)),fs.readFileSync(path.join(checkout,asset)));
  assert.equal(fs.readFileSync(path.join(output,'assets/dkds-icon.ico')).readUInt16LE(2),1);
  assert.equal(fs.readFileSync(path.join(output,'assets/dkds-icon-source.png')).subarray(1,4).toString(),'PNG');
  assert.deepEqual(fs.readdirSync(path.join(output,'src')).sort(),['control_page.rs','main.rs','startup_trace.rs']);
  for(const name of ['Cargo.toml','Cargo.lock'])assert.deepEqual(fs.readFileSync(path.join(output,name)),fs.readFileSync(path.join(checkout,'src-tauri',name)));
  assert.deepEqual(fs.readdirSync(path.join(output,'empty-web')),['index.html']);
  assert.deepEqual(config.app.security.capabilities,[]);
  assert.notEqual(run().status,0);
});
