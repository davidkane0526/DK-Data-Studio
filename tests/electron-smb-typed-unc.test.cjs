'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../src/plugins/connectivity-center/smb-panel.js'),'utf8');
const prefKey='dkds.smb.browser.v1',plain=x=>JSON.parse(JSON.stringify(x));
function setup({stored={},nativePicker=false,deferredList=null}={}){
 const nodes=new Map(),handlers=new Map(),calls=[],writes=[],imports=[],statuses=[],saved=new Map(Object.entries(stored));
 const $=id=>{if(!nodes.has(id)){const classes=new Set();nodes.set(id,{id,value:'',checked:false,disabled:false,readOnly:false,innerHTML:'',textContent:'',dataset:{},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)},closest:()=> $('label')});}return nodes.get(id);};
 const overlay=$('overlay');overlay.classList.add('hidden');let owner;
 const window={DKDSPluginModules:{define(_plugin,_name,module){owner=module;}}};
 vm.runInNewContext(source,{window,TextEncoder,localStorage:{getItem:k=>saved.get(k)||null,setItem:(k,v)=>{saved.set(k,v);writes.push([k,JSON.parse(v)]);}}});
 const smb={nativePicker,pickFolder:async()=>{calls.push(['pick']);return null;},
  discover:async()=>{calls.push(['discover']);return [{name:'legacy',address:'legacy'}];},
  listShares:async c=>{calls.push(['shares',plain(c)]);return ['Data'];},
  list:async(c,p)=>{calls.push(['list',plain(c),p]);if(deferredList)return deferredList;return [{name:'sample.csv',path:[p,'sample.csv'].filter(Boolean).join('/'),size:4,directory:false}];},
  read:async(c,p)=>{calls.push(['read',plain(c),plain(p)]);return p.map(name=>({name,base64:'YWJjZA=='}));}};
 const dom={create:()=>overlay,append(){},query:$,frame:fn=>fn(),on:(el,type,fn)=>handlers.set(el.id+':'+type,fn)};
 const ctx={ui:{layout:{move:()=>({clamp(){}})}},status:{set:x=>statuses.push(x)},data:{importWorkbench:{open:x=>imports.push(plain(x))}}};
 const panel=owner.mount({ctx,dom,connectivity:{smb},esc:String,fmt:String,$,setText:(sel,value)=>$(sel).textContent=value,
  setBusy:async(sel,fn)=>{const btn=$(sel),original=btn.textContent;btn.dataset.busy='true';btn.disabled=true;btn.textContent='处理中';try{return await fn();}finally{btn.dataset.busy='false';btn.disabled=false;btn.textContent=original;}},
  show:el=>el.classList.remove('hidden'),hide:el=>el.classList.add('hidden')});
 const fire=async(id,type='click',event={})=>{await handlers.get(id+':'+type)?.({isTrusted:true,...event});await new Promise(resolve=>setImmediate(resolve));};
 const type=async raw=>{$('#dksmbServer').value=raw;await fire('#dksmbServer','input');};
 const select=()=>fire('#dksmbList','click',{target:{closest:sel=>sel==='[data-entry]'?{dataset:{entry:'0'}}:null}});
 const nav=category=>({target:{closest:sel=>sel===('[data-'+category+']')?{dataset:{[category]:'0'}}:null}});
 return {panel,$,calls,writes,imports,saved,statuses,fire,type,select,nav};
}
test('ordinary UNC draft is inert, including untrusted controls, close and reopen; exact explicit list and read use existing broker',async()=>{
 const f=setup({stored:{[prefKey]:JSON.stringify({domain:'test-domain',username:'test-user',favorites:[{server:'old',share:'old-share'}]})}});
 const {panel,$,calls,writes,fire,type,select,imports,nav}=f;
 panel.openSmb('data');
 $('#dksmbPassword').value='fixture-only';
 await type('\\\\NAS-01\\实验 数据\\2026\\Run 1\\');
 assert.deepEqual(calls,[]);assert.deepEqual(writes,[]);
 assert.equal($('#dksmbShare').disabled,true);assert.equal($('#dksmbShares').textContent,'打开共享');assert.equal($('#dksmbCommit').disabled,true);
 for(const id of ['#dksmbShares','#dksmbRefresh','#dksmbDiscover','#dksmbCommit','#dksmbFavorite','#dksmbUp'])await fire(id,'click',{isTrusted:false});
 await fire('#dksmbNav','click',{isTrusted:false,...nav('favorite')});
 await fire('#dksmbClose');panel.openSmb('data');
 assert.deepEqual(calls,[]);assert.deepEqual(writes,[]);
 await fire('#dksmbShares');
 const c={server:'NAS-01',share:'实验 数据',domain:'test-domain',username:'test-user',password:'fixture-only'};
 assert.deepEqual(calls,[['list',c,'2026/Run 1']]);
 assert.equal($('#dksmbServer').value,c.server);assert.equal($('#dksmbShare').value,c.share);assert.equal($('#dksmbShare').disabled,false);
 assert.equal($('#dksmbPath').textContent,'\\\\NAS-01\\实验 数据\\2026\\Run 1');assert.equal($('#dksmbShares').textContent,'列出共享');
 assert.ok(writes.length&&writes.every(([k,v])=>k===prefKey&&v.password===''));
 await select();assert.equal($('#dksmbCommit').disabled,false);await fire('#dksmbCommit');
 assert.deepEqual(calls[1],['read',c,['2026/Run 1/sample.csv']]);
 assert.equal(imports[0].source,'smb');assert.equal(imports[0].files[0].path,'smb://NAS-01/实验 数据/2026/Run 1/sample.csv');assert.equal(imports[0].files[0].base64,'YWJjZA==');
});
test('invalid namespaces, traversal, device aliases, empty and malformed path components are inert',async()=>{
 const f=setup();
 f.panel.openSmb();
 const invalid=['\\\\?\\UNC\\NAS\\Data','\\\\.\\NAS\\Data','\\\\NAS\\Data\\..\\Other','\\\\NAS\\Data\\.','\\\\NAS\\IPC$','\\\\NAS\\PIPE','\\\\NAS\\Data\\NUL.txt','\\\\NAS\\Data\\COM¹','\\\\NAS\\Data\\dir.','\\\\NAS\\Data\\dir ','\\\\NAS\\Data\\\\dir','\\\\NAS\\Data\\\\','\\\\NAS\\Data\\a/b','\\\\NAS\\Data\\foo:bar','\\\\NAS\\Data\\a\x7fb','\\\\127.0.0.999\\Data','\\\\127.00.0.1\\Data','\\\\bad-host-\\Data','Z:\\Data','\\NAS\\Data','\\\\NAS\\Data\\'+'x'.repeat(256),'\\\\NAS\\Data\\'+Array(65).fill('d').join('\\')];
 for(const raw of invalid){
  await f.type(raw);await f.fire('#dksmbShares');await f.fire('#dksmbRefresh');
  assert.equal(f.calls.length,0,JSON.stringify(raw));assert.equal(f.writes.length,0);assert.equal(f.$('#dksmbCommit').disabled,true);
 }
 assert.ok(f.statuses.every(x=>x.includes('UNC 路径')));
});
test('server-only UNC explicitly lists shares; plain legacy fields and existing native picker are preserved',async()=>{
 const f=setup();f.panel.openSmb();await f.type('\\\\127.0.0.1');
 assert.equal(f.$('#dksmbShares').textContent,'列出共享');await f.fire('#dksmbRefresh');assert.deepEqual(f.calls,[]);
 await f.fire('#dksmbShares');assert.deepEqual(f.calls,[['shares',{server:'127.0.0.1',share:'',domain:'',username:'',password:''}]]);
 await f.fire('#dksmbNav','click',f.nav('share'));assert.deepEqual(f.calls[1],['list',{server:'127.0.0.1',share:'Data',domain:'',username:'',password:''},'']);
 const legacy=setup();legacy.panel.openSmb();legacy.$('#dksmbServer').value='ordinary';legacy.$('#dksmbShare').value='Data';await legacy.fire('#dksmbRefresh');
 assert.deepEqual(legacy.calls,[['list',{server:'ordinary',share:'Data',domain:'',username:'',password:''},'']]);
 const native=setup({nativePicker:true});native.panel.openSmb();await native.fire('#dksmbShares');assert.deepEqual(native.calls,[['pick']]);
});
test('pending legacy read directory cannot repopulate a newly edited UNC draft or enable stale selected files',async()=>{
 let finish;const pending=new Promise(resolve=>{finish=resolve;});
 const f=setup({stored:{[prefKey]:JSON.stringify({server:'legacy',share:'Data'})},deferredList:pending});
 f.panel.openSmb();assert.equal(f.calls.length,1);await f.type('\\\\New\\Other\\Folder');
 finish([{name:'old.csv',path:'old.csv',directory:false}]);await new Promise(resolve=>setImmediate(resolve));
 assert.ok(!f.$('#dksmbList').innerHTML.includes('old.csv'));await f.select();await f.fire('#dksmbCommit');
 assert.deepEqual(f.calls.map(x=>x[0]),['list']);assert.equal(f.$('#dksmbCommit').disabled,true);assert.equal(f.writes.length,1);
});

test('closing a restored saved ordinary connection is idle without reopening or calling the broker',async()=>{
 const f=setup({stored:{[prefKey]:JSON.stringify({server:'legacy',share:'Data',domain:'domain',username:'user',guest:false})}});
 const {panel,$,calls,writes,fire,type}=f;
 panel.openSmb();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(panel.hotUpdateIdle(),false); // visible
 await fire('#dksmbClose');assert.equal(panel.hotUpdateIdle(),true);
 assert.equal(calls.length,1);assert.equal(writes.length,1);
 panel.openSmb();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls.length,2);
 await type('\\\\New\\Other\\folder');await fire('#dksmbClose');
 assert.equal(panel.hotUpdateIdle(),false); // raw UNC draft
 panel.openSmb();assert.equal(calls.length,2);assert.equal(panel.hotUpdateIdle(),false);
 await type('legacy');await fire('#dksmbClose');assert.equal(panel.hotUpdateIdle(),false); // share not yet restored
 panel.openSmb();assert.equal(calls.length,2);$('#dksmbShare').value='Data';
 assert.equal(panel.hotUpdateIdle(),false); // visible even though fields restored
 await fire('#dksmbClose');assert.equal(panel.hotUpdateIdle(),true);assert.equal(calls.length,2);assert.equal(writes.length,2);
 panel.openSmb();assert.equal(calls.length,2); // still no auto connect after draft restore
 await fire('#dksmbClose');assert.equal(panel.hotUpdateIdle(),true);
 let finish;const pending=new Promise(resolve=>{finish=resolve;});
 const active=setup({stored:{[prefKey]:JSON.stringify({server:'legacy',share:'Data'})},deferredList:pending});
 active.panel.openSmb();await active.fire('#dksmbClose');assert.equal(active.panel.hotUpdateIdle(),false);
 finish([]);await new Promise(resolve=>setImmediate(resolve));assert.equal(active.panel.hotUpdateIdle(),true);
});
