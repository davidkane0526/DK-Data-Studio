'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const root=require('node:path').resolve(__dirname,'..');
const read=file=>fs.readFileSync(require('node:path').join(root,file),'utf8');
const source=read('src/core/host/tauri-smb-host.js');
function setup({path='/src/index.html',hostname='tauri.localhost',agent='Windows',cancel=false}={}){
  const calls=[];
  const window={location:{hostname,protocol:'http:',pathname:path},navigator:{userAgent:agent},
    __TAURI__:{core:{invoke:async(name,args)=>{
      calls.push([name,args&&JSON.parse(JSON.stringify(args))]);
      if(name==='smb_pick_folder')return cancel?null:{server:'NAS',share:'实验',folder:'data'};
      return [];
    }}}};
  vm.runInNewContext(source,{window});
  return {host:window.DKDSTauriSmbHost,calls};
}
test('SMB browsing starts with a Windows folder pick and uses only scoped relative inputs',async()=>{
  const {host,calls}=setup();
  const c={server:'NAS',share:'实验',password:'never sent'};
  await assert.rejects(host.smbRead({connection:c,paths:['a.csv']}),/选取/);
  assert.deepEqual(calls,[]);
  assert.equal((await host.smbPickFolder()).folder,'data');
  assert.equal((await host.smbDiscover()).length,1);
  assert.equal((await host.smbListShares(c))[0],'实验');
  await assert.rejects(host.smbList({connection:{server:'Other',share:'实验'},path:''}),/选取/);
  await host.smbList({connection:c,path:'测量'});
  await host.smbRead({connection:c,paths:['测量/a.csv']});
  assert.deepEqual(calls,[
    ['smb_pick_folder',undefined],
    ['smb_list_folder',{path:'测量'}],
    ['smb_read_files',{paths:['测量/a.csv']}]
  ]);
});
test('cancel, remote browser, activity windows and non-Windows do not acquire SMB capabilities',async()=>{
  const {host}=setup({cancel:true});
  assert.equal(await host.smbPickFolder(),null);
  await assert.rejects(host.smbList({connection:{server:'NAS',share:'Data'},path:''}),/选取/);
  for(const only of [{path:'/src/plugin-window/index.html'},{hostname:'192.168.1.5'},{agent:'Linux'}])
    assert.equal(setup(only).host,undefined);
  const main=JSON.parse(read('src-tauri/capabilities/main-project.json'));
  const child=JSON.parse(read('src-tauri/capabilities/dedicated-activity.json'));
  for(const permission of ['allow-smb-pick-folder','allow-smb-list-folder','allow-smb-read-files']){
    assert.ok(main.permissions.includes(permission));
    assert.ok(!child.permissions.includes(permission));
  }
});
