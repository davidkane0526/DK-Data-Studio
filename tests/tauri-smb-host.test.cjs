'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const root=require('node:path').resolve(__dirname,'..');
const read=file=>fs.readFileSync(require('node:path').join(root,file),'utf8');
const source=read('src/core/host/tauri-smb-host.js');
function setup({path='/src/index.html',hostname='tauri.localhost',agent='Windows',cancel=false,choices=[]}={}){
  const calls=[];
  const window={location:{hostname,protocol:'http:',pathname:path},navigator:{userAgent:agent},
    __TAURI__:{core:{invoke:async(name,args)=>{
      calls.push([name,args&&JSON.parse(JSON.stringify(args))]);
      if(name==='smb_pick_folder')return choices.length?choices.shift():cancel?null:{server:'NAS',share:'实验',folder:'data'};
      return [];
    }}}};
  vm.runInNewContext(source,{window,TextEncoder});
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

test('typed UNC is only a dialog hint, no grant until positive Windows selection',async()=>{
  const {host,calls}=setup();
  const typed={server:'127.0.0.1',share:'实验 数据',folder:'2026/扫描'};
  await assert.rejects(host.smbList({connection:typed,path:''}),/选取/);
  assert.deepEqual(calls,[]);
  await host.smbPickFolder(typed);
  assert.deepEqual(calls,[['smb_pick_folder',{hint:typed}]]);
  // The OS may choose a different authorized location; the hint is not granted.
  await assert.rejects(host.smbRead({connection:typed,paths:['a.csv']}),/选取/);
  await host.smbList({connection:{server:'NAS',share:'实验'},path:''});
  assert.deepEqual(calls[1],['smb_list_folder',{path:''}]);
});
test('reject hostile or malformed hints before any native invocation',async()=>{
 const {host,calls}=setup();
 for(const server of ['', '\\\\?\\UNC','\\\\server','user@nas','nas:445','http://nas','nas/evil','nas.','a..b','999.0.0.1']){
   await assert.rejects(host.smbPickFolder({server,share:'Data'}),/SMB/);
 }
 for(const share of ['.', '..','a/b','a\\b','a:secret','IPC$','pipe','NUL','share.','share ','COM¹']){
   await assert.rejects(host.smbPickFolder({server:'nas',share}),/SMB/);
 }
 for(const folder of ['../x','a/../b','/root','a//b','a\\b','a:secret','a/NUL','a/COM¹','root/']){
   await assert.rejects(host.smbPickFolder({server:'nas',share:'Data',folder}),/SMB/);
 }
 await assert.rejects(host.smbPickFolder({server:'nas',share:'Data',password:'should never cross IPC'}),/SMB/);
 await assert.rejects(host.smbPickFolder({server:'nas',share:'',folder:'not-a-share'}),/SMB/);
 assert.deepEqual(calls,[]);
});
test('canceled typed chooser never grants hinted endpoint',async()=>{
 const {host,calls}=setup({cancel:true}),hint={server:'NAS',share:'Data',folder:'x'};
 assert.equal(await host.smbPickFolder(hint),null);
 await assert.rejects(host.smbRead({connection:hint,paths:['a.csv']}),/选取/);
 assert.deepEqual(calls,[['smb_pick_folder',{hint}]]);
});

test('server-only explicit native hint never grants server access; cancel retains previous exact chosen share',async()=>{
 const previous={server:'NAS',share:'实验',folder:'data'},serverHint={server:'127.0.0.1',share:'',folder:''};
 const {host,calls}=setup({choices:[previous,null]});
 await host.smbPickFolder(previous);
 await assert.rejects(host.smbList({connection:serverHint,path:''}),/选取/);
 assert.equal(await host.smbPickFolder(serverHint),null);
 await assert.rejects(host.smbRead({connection:{...serverHint,share:'Data'},paths:['sample.csv']}),/选取/);
 await host.smbList({connection:previous,path:''});
 assert.deepEqual(calls,[['smb_pick_folder',{hint:previous}],['smb_pick_folder',{hint:serverHint}],['smb_list_folder',{path:''}]]);
});
