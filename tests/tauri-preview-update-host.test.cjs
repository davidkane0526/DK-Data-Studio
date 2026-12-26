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

test('native desktop can display the generic update menu only after native capability; web/mobile stay hidden',()=>{
  const css=fs.readFileSync(path.join(root,'src/styles/structure/connectivity-panels.css'),'utf8');
  const docks=fs.readFileSync(path.join(root,'src/app/modules/floating-docks.js'),'utf8');
  const html=fs.readFileSync(path.join(root,'src/index.html'),'utf8');
  assert.match(css,/html\.web-client:not\(\[data-dkds-host="desktop"\]\) #updateBtn\s*\{\s*display:none;/);
  assert.doesNotMatch(css,/^\s*\.web-client\s+#updateBtn\s*\{/m);
  assert.match(html,/const host=mobile\?'mobile':\(window\.electronAPI\|\|tauriDesktop\?'desktop':'web'\)/);
  assert.match(docks,/const info=await tauriUpdateHost\.status\(\);\s*if\(info\?\.enabled!==true\)return false;\s*tauriUpdateEnabled=true;\s*const button=\$\('#updateBtn'\);if\(button\)\{button\.classList\.remove\('hidden'\);button\.disabled=false;\}/);
  assert.match(docks,/\['#updateBtn'\][\s\S]*?button\.classList\.add\('hidden'\);button\.disabled=true;/);
  assert.match(docks,/async function openUpdatePanel\(\{check=false\}=\{\}\)\{\s*if\(tauriPreview&&!tauriUpdateEnabled\)return;/);
  assert.match(docks,/\$\('#updateBtn'\)\.onclick=\(\)=>void openUpdatePanel\(\{check:false\}\);/);
});
