'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const code=fs.readFileSync(path.join(root,'src/core/host/tauri-preview-update-host.js'),'utf8');
function run(location){
  const calls=[],window={location,__TAURI__:{core:{invoke:(command,args)=>{calls.push([command,args&&JSON.stringify(args)]);return Promise.resolve({enabled:true})}}}};
  vm.runInNewContext(code,{window});
  return {window,calls};
}
test('only bundled main host exposes fixed check, download and install request IPC',async()=>{
  const {window,calls}=run({hostname:'tauri.localhost',protocol:'http:',pathname:'/src/index.html'});
  const host=window.DKDSTauriPreviewUpdateHost;
  assert(Object.isFrozen(host));
  await host.status();await host.check('https://evil.invalid');await host.download('file.exe');await host.install('arbitrary');
  assert.deepEqual(calls,[
    ['preview_update_status','{"check":false}'],
    ['preview_update_status','{"check":true}'],
    ['preview_update_download',undefined],
    ['preview_update_request_install',undefined]
  ]);
  for(const location of [
    {hostname:'tauri.localhost',protocol:'http:',pathname:'/src/activity.html'},
    {hostname:'evil.invalid',protocol:'https:',pathname:'/src/index.html'}
  ])assert.equal(run(location).window.DKDSTauriPreviewUpdateHost,undefined);
});
test('no generic Tauri updater permission or child install surface',()=>{
  const main=JSON.parse(fs.readFileSync(path.join(root,'src-tauri/capabilities/main-project.json'),'utf8'));
  assert.deepEqual(main.windows,['main']);
  assert(main.permissions.includes('allow-preview-update-request-install'));
  assert(main.permissions.every(x=>!x.startsWith('updater:')));
  const dir=path.join(root,'src-tauri/capabilities');
  for(const file of fs.readdirSync(dir).filter(x=>x.endsWith('.json')&&x!=='main-project.json')){
    const p=JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
    assert(!(p.permissions||[]).includes('allow-preview-update-request-install'));
  }
});
