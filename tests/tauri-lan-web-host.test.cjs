'use strict';
const fs=require('node:fs'),vm=require('node:vm');
const test=require('node:test'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync(require('node:path').join(__dirname,'..',name),'utf8');
function host(location){
 class Event { constructor(isTrusted,currentTarget){Object.assign(this,{isTrusted,currentTarget});} }
 const calls=[],button={},window={location,__TAURI__:{core:{invoke:(...args)=>calls.push(args)}}};
 vm.runInNewContext(read('src/core/host/tauri-lan-web-host.js'),{window,Event,document:{getElementById:()=>button}});
 return {api:window.DKDSTauriLanWebHost,calls,button,Event};
}
test('LAN Open accepts only the trusted main-page button and sends no URL, key, or options',()=>{
 const f=host({protocol:'https:',hostname:'tauri.localhost',pathname:'/src/index.html'});
 f.api.lanWebOpen();
 f.api.lanWebOpen({isTrusted:false,currentTarget:f.button});
 f.api.lanWebOpen({isTrusted:true,currentTarget:f.button});
 f.api.lanWebOpen(new f.Event(true,{}));
 assert.equal(f.calls.length,0);
 f.api.lanWebOpen(Object.assign(new f.Event(true,f.button),{url:'https://public.example/',key:'1234'}));
 assert.equal(JSON.stringify(f.calls),JSON.stringify([['lan_web_service',{request:{operation:'open'}}]]));
 for(const loc of [{protocol:'https:',hostname:'tauri.localhost',pathname:'/src/plugin-window/index.html'},
  {protocol:'http:',hostname:'127.0.0.1',pathname:'/src/index.html'}])assert.equal(host(loc).api,undefined);
});
test('Windows browser launcher is private and resolves only the active service',()=>{
 const ipc=read('src-tauri/src/lan_web_ipc.rs'),surface=read('src/app/modules/foundation.js');
 assert.match(ipc,/Request::Open => \{\s*let service=active\.as_ref\(\)\.ok_or\([^\n]+\)\?;\s*if service\.is_private_https\(\)\{return Err\([^\n]+\);\}\s*let url=service\.browser_url\(\)\?;\s*open_browser\(&url\)\?;/);
 assert.match(ipc,/ShellExecuteW\(\s*None,\s*w!\("open"\),\s*PCWSTR\(url.as_ptr\(\)\),\s*PCWSTR::null\(\),\s*PCWSTR::null\(\),/);
 assert.match(surface,/toggle\('hidden',!localOnly&&status.canOpenBrowser!==true\)/);
});

test('the full live project is the primary sharing action, single-table is separately named',()=>{
 const html=read('src/index.html'),host=read('src/core/host/tauri-lan-web-host.js');
 assert.match(html,/id="lanWebSharePublicTablesBtn"[^>]*>共享当前工程<\/button>\s*<button id="lanWebShareCurrentBtn"[^>]*>共享单张数值表<\/button>/);
 assert.match(host,/lanWebShareCurrent:[\s\S]*?return call\('shareCurrentProject'\)/);
 assert.match(host,/lanWebSharePublicTables:[\s\S]*?return call\('sharePublicProjectTables'\)/);
});
