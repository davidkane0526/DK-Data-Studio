'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../src/plugins/connectivity-center/smb-panel.js'),'utf8');
const legacyKey='dkds.smb.browser.v1',routeKey='dkds.smb.picker-route.v1',plain=x=>JSON.parse(JSON.stringify(x));
const sample={name:'sample.csv',path:'sample.csv',directory:false,size:4};
function setup({stored={},choices=[],available=true}={}){
 const nodes=new Map(),handlers=new Map(),calls=[],writes=[],imports=[],statuses=[],saved=new Map(Object.entries(stored));
 const $=id=>{if(!nodes.has(id)){const classes=new Set();nodes.set(id,{id,value:'',checked:false,disabled:false,readOnly:false,innerHTML:'',textContent:'',dataset:{},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)},closest:()=>$('label')});}return nodes.get(id);};
 const overlay=$('overlay');overlay.classList.add('hidden');let owner;
 const window={DKDSPluginModules:{define(_plugin,_name,module){owner=module;}}};
 vm.runInNewContext(source,{window,TextEncoder,localStorage:{getItem:k=>saved.get(k)||null,setItem:(k,v)=>{saved.set(k,v);writes.push([k,v]);},removeItem:k=>{saved.delete(k);writes.push([k,null]);}}});
 const smb={
  discover:async()=>{calls.push(['legacyDiscover']);return [];},listShares:async c=>{calls.push(['legacyShares',plain(c)]);return ['Legacy'];},
  list:async(c,p)=>{calls.push(['legacyList',plain(c),p]);return [sample];},
  read:async(c,p)=>{calls.push(['legacyRead',plain(c),plain(p)]);return p.map(name=>({name,base64:'YWJjZA=='}));},
  pickerStatus:async()=>available,
  pickerPick:async()=>{calls.push(['pick']);return await choices.shift()??null;},
  pickerList:async p=>{calls.push(['nativeList',p]);return p?[{...sample,path:p+'/sample.csv'}]:[{name:'Sub',path:'Sub',directory:true,size:0},sample];},
  pickerRead:async paths=>{calls.push(['nativeRead',plain(paths)]);return paths.map(name=>({name,base64:'YWJjZA=='}));},
  pickerRevoke:async()=>{calls.push(['revoke']);return true;},pickerClose:async()=>{calls.push(['close']);return true;}
 };
 const dom={create:()=>overlay,append(){},query:$,frame:fn=>fn(),on:(el,type,fn)=>handlers.set(el.id+':'+type,fn)};
 const ctx={ui:{layout:{move:()=>({clamp(){}})}},status:{set:x=>statuses.push(x)},data:{importWorkbench:{open:x=>imports.push(plain(x))}}};
 const panel=owner.mount({ctx,dom,connectivity:{smb},esc:String,fmt:String,$,setText:(sel,value)=>$(sel).textContent=value,
  setBusy:async(sel,fn)=>{const btn=$(sel),original=btn.textContent;btn.dataset.busy='true';btn.disabled=true;btn.textContent='处理中';try{return await fn();}finally{btn.dataset.busy='false';btn.disabled=false;btn.textContent=original;}},
  show:el=>el.classList.remove('hidden'),hide:el=>el.classList.add('hidden')});
 const fire=(id,type='click',event={})=>Promise.resolve(handlers.get(id+':'+type)?.({isTrusted:true,...event}));
 const idle=()=>new Promise(resolve=>setImmediate(resolve));
 const open=async()=>{panel.openSmb('data');await idle();};
 const select=async(index,detail=1)=>{await fire('#dksmbList','click',{detail,target:{closest:sel=>sel==='[data-entry]'?{dataset:{entry:String(index)}}:null}});await idle();};
 return {panel,$,calls,writes,imports,statuses,saved,fire,open,select,idle};
}
const picked={server:'NAS',share:'Data',folder:'实验/Run 1'};
test('one trusted native Browse, canonical path and relative navigation/read; no native credentials or legacy fallback',async()=>{
 const f=setup({stored:{[legacyKey]:JSON.stringify({server:'legacy',share:'Legacy',username:'fixture-user',domain:'fixture-domain'})},choices:[picked,null]});
 await f.open();assert.equal(f.$('#dksmbNativeBrowse').classList.contains('hidden'),false);
 const initialCalls=f.calls.length;assert.equal(initialCalls,1); // old saved manual connection behavior unchanged
 f.$('#dksmbPassword').value='fixture-password';
 await f.fire('#dksmbNativeBrowse','click',{isTrusted:false});assert.equal(f.calls.length,initialCalls);
 await f.fire('#dksmbNativeBrowse');
 assert.deepEqual(f.calls.slice(initialCalls),[['pick'],['nativeList','']]);
 assert.equal(f.$('#dksmbPath').textContent,'\\\\NAS\\Data\\实验\\Run 1');
 assert.equal(f.$('#dksmbServer').readOnly,true);assert.equal(f.$('#dksmbUser').classList.contains('hidden'),true);assert.equal(f.$('#dksmbPassword').value,'');
 assert.equal(f.$('#dksmbShares').textContent,'手动连接');assert.equal(f.saved.get(routeKey),'native');
 await f.select(0,2);assert.deepEqual(f.calls.at(-1),['nativeList','Sub']);
 assert.equal(f.$('#dksmbPath').textContent,'\\\\NAS\\Data\\实验\\Run 1\\Sub');
 await f.fire('#dksmbNativeBrowse');assert.deepEqual(f.calls.at(-1),['pick']); // cancel keeps existing selected root/path
 assert.equal(f.$('#dksmbPath').textContent,'\\\\NAS\\Data\\实验\\Run 1\\Sub');
 await f.select(0);await f.fire('#dksmbCommit','click',{isTrusted:false});assert.deepEqual(f.calls.at(-1),['pick']);
 await f.fire('#dksmbCommit');assert.deepEqual(f.calls.at(-1),['nativeRead',['Sub/sample.csv']]);
 assert.equal(f.imports[0].files[0].path,'smb://NAS/Data/实验/Run 1/Sub/sample.csv');assert.equal(f.imports[0].files[0].base64,'YWJjZA==');
 assert.equal(f.panel.hotUpdateIdle(),true); // hidden native grant is not an active operation
 const afterRead=f.calls.length;await f.open();assert.equal(f.calls.length,afterRead);
 await f.fire('#dksmbShares','click',{isTrusted:false});assert.equal(f.calls.length,afterRead);
 await f.fire('#dksmbShares');assert.deepEqual(f.calls.at(-1),['revoke']);assert.equal(f.calls.length,afterRead+1);
 assert.equal(f.$('#dksmbServer').value,'legacy');assert.equal(f.$('#dksmbShare').value,'Legacy');
 assert.equal(f.$('#dksmbPassword').value,'fixture-password');assert.equal(f.$('#dksmbUser').classList.contains('hidden'),false);
 assert.equal(f.saved.has(routeKey),false);
 await f.fire('#dksmbRefresh');assert.deepEqual(f.calls.at(-1),['legacyList',{server:'legacy',share:'Legacy',domain:'fixture-domain',username:'fixture-user',password:'fixture-password'},'']);
});
test('remembered native route is only a UI preference; restart or unavailable helper cannot fall back to automatic legacy SMB',async()=>{
 const stored={[legacyKey]:JSON.stringify({server:'legacy',share:'Legacy'}),[routeKey]:'native'};
 const f=setup({stored,available:true});await f.open();assert.deepEqual(f.calls,[]);
 await f.fire('#dksmbRefresh','click',{isTrusted:false});assert.deepEqual(f.calls,[]);
 await f.fire('#dksmbRefresh');assert.deepEqual(f.calls,[['legacyList',{server:'legacy',share:'Legacy',domain:'',username:'',password:''},'']]);
 const unavailable=setup({stored,available:false});await unavailable.open();assert.equal(unavailable.$('#dksmbNativeBrowse').classList.contains('hidden'),true);assert.deepEqual(unavailable.calls,[]);
 await unavailable.fire('#dksmbNativeBrowse');assert.deepEqual(unavailable.calls,[]);
});
test('closing a native dialog draft invalidates late results, with no persistence, fallback or import',async()=>{
 let finish;const p=new Promise(resolve=>{finish=resolve;});const f=setup({choices:[p]});await f.open();
 const pending=f.fire('#dksmbNativeBrowse');await f.idle();
 assert.deepEqual(f.calls,[['pick']]);await f.fire('#dksmbCancel');assert.deepEqual(f.calls,[['pick'],['close']]);
 finish(picked);await pending;await f.idle();
 assert.equal(f.saved.has(routeKey),false);assert.ok(!f.calls.some(x=>x[0]==='nativeList'||x[0].startsWith('legacy')));
 assert.deepEqual(f.imports,[]);assert.equal(f.$('#dksmbCommit').disabled,true);
});
