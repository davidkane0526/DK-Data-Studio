'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const source=read('src/plugins/connectivity-center/smb-panel.js');
const nativeKey='dkds.smb.native-browser.v1',legacyKey='dkds.smb.browser.v1';
const plain=x=>JSON.parse(JSON.stringify(x));
function setup({native=true,storage={},choices=[]}={}){
 const nodes=new Map(),handlers=new Map(),calls=[],updates=[],saved=new Map(Object.entries(storage));
 const node=id=>{if(!nodes.has(id)){const classes=new Set();nodes.set(id,{id,value:'',checked:false,disabled:false,readOnly:false,innerHTML:'',textContent:'',dataset:{},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)},closest:()=>node('label')});}return nodes.get(id);};
 const $=id=>node(id),overlay=node('overlay');overlay.classList.add('hidden');
 let owner;
 const window={DKDSPluginModules:{define(_p,_n,module){owner=module;}}};
 const localStorage={getItem:k=>saved.get(k)||null,setItem:(k,v)=>{saved.set(k,v);updates.push([k,JSON.parse(v)]);}};
 vm.runInNewContext(source,{window,localStorage});
 const smb={nativePicker:native,pickFolder:async hint=>{calls.push(['pick',plain(hint??null)]);return choices.shift()??null;},
  discover:async()=>{calls.push(['discover']);return [{name:'legacy',address:'legacy'}];},
  listShares:async c=>{calls.push(['shares',plain(c)]);return ['Data'];},
  list:async(c,p)=>{calls.push(['list',plain(c),p]);return [{name:'sample.csv',path:'sample.csv',size:4,directory:false}];},
  read:async(c,p)=>{calls.push(['read',plain(c),plain(p)]);return [];}};
 const dom={create:()=>overlay,append(){},query:node,frame:fn=>fn(),on:(el,type,fn)=>handlers.set(el.id+':'+type,fn)};
 const ctx={ui:{layout:{move:()=>({clamp(){}})}},status:{set:()=>{}},data:{importWorkbench:{open(){}}}};
 const panel=owner.mount({ctx,dom,connectivity:{smb},esc:String,fmt:String,$,setText:(sel,value)=>$(sel).textContent=value,
  setBusy:async(_sel,fn)=>fn(),show:el=>el.classList.remove('hidden'),hide:el=>el.classList.add('hidden')});
 const fire=async(id,type='click',event={})=>{const result=handlers.get(id+':'+type)?.({isTrusted:true,...event});await result;await new Promise(resolve=>setImmediate(resolve));};
 return {panel,$,calls,updates,saved,fire};
}
test('native typed + last + favorite is explicit chooser only; cancel/edits cannot read or grant',async()=>{
 const old={server:'NAS',share:'Data',folder:'old'},choice={server:'new-nas',share:'Results',folder:'actual'};
 const fixture=setup({storage:{[nativeKey]:JSON.stringify({last:old,favorites:[]}),[legacyKey]:JSON.stringify({server:'legacy',share:'private',username:'private-user',password:'private-password'})},choices:[choice,null,null]});
 const {panel,$,calls,updates,saved,fire}=fixture;
 panel.openSmb();assert.deepEqual(calls,[]);assert.equal($('#dksmbServer').value,'NAS');assert.equal($('#dksmbShare').value,'Data');assert.equal($('#dksmbUser').value,'');assert.equal($('#dksmbPassword').value,'');
 assert.equal($('#dksmbServer').readOnly,false);assert.equal($('#dksmbShare').readOnly,false);assert.equal($('#dksmbDiscover').textContent,'浏览…');
 await fire('#dksmbShares','click',{isTrusted:false});assert.deepEqual(calls,[]);
 $('#dksmbServer').value='new-nas';$('#dksmbShare').value='Results';await fire('#dksmbServer','input');assert.deepEqual(calls,[]);
 await fire('#dksmbRefresh');assert.deepEqual(calls,[]);
 await fire('#dksmbShares');assert.deepEqual(calls,[['pick',{server:'new-nas',share:'Results',folder:''}],['list',choice,'']]);
 assert.equal($('#dksmbServer').value,choice.server);assert.ok($('#dksmbPath').textContent.includes('actual'));
 await fire('#dksmbFavorite');assert.deepEqual(JSON.parse(saved.get(nativeKey)),{last:choice,favorites:[choice]});
 assert.ok(updates.every(([key,value])=>key===nativeKey&&!JSON.stringify(value).includes('password')&&!JSON.stringify(value).includes('username')));
 const favorite={dataset:{favorite:'0'}},target={closest:sel=>sel==='[data-favorite]'?favorite:null};
 await fire('#dksmbNav','click',{isTrusted:false,target});assert.equal(calls.length,2);
 await fire('#dksmbNav','click',{target});assert.deepEqual(calls[2],['pick',choice]);assert.equal(calls.length,3); // canceled, no list
 const last={dataset:{nativeLast:'1'}},lastTarget={closest:sel=>sel==='[data-native-last]'?last:null};
 await fire('#dksmbNav','click',{target:lastTarget});assert.deepEqual(calls[3],['pick',choice]);assert.equal(calls.length,4);
 $('#dksmbServer').value='different';await fire('#dksmbServer','input');assert.equal($('#dksmbCommit').disabled,true);assert.ok(!$('#dksmbList').innerHTML.includes('sample.csv'));
 await fire('#dksmbRefresh');await fire('#dksmbCommit');panel.openSmb();assert.equal(calls.length,4);
 await fire('#dksmbDiscover');assert.deepEqual(calls[4],['pick',null]);assert.equal(calls.length,5); // ordinary browse
 assert.equal(JSON.parse(saved.get(nativeKey)).last.server,'new-nas');assert.equal(JSON.parse(saved.get(legacyKey)).password,'private-password'); // legacy storage untouched
});
test('native explicit Open Last uses stored exact folder hint; merely opening the panel never contacts it',async()=>{
 const last={server:'NAS',share:'Data',folder:'sub/dir'},fixture=setup({storage:{[nativeKey]:JSON.stringify({last,favorites:[]})},choices:[last]});
 fixture.panel.openSmb();assert.deepEqual(fixture.calls,[]);
 await fixture.fire('#dksmbShares');assert.deepEqual(fixture.calls,[['pick',last],['list',last,'']]);
});
test('non-native Electron/Linux-style UI retains existing discover, credentials and share listing',async()=>{
 const fixture=setup({native:false,storage:{[legacyKey]:JSON.stringify({server:'legacy',share:'Data',domain:'domain',username:'user',guest:false,favorites:[]})}});
 fixture.panel.openSmb();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(fixture.calls[0][0],'list');assert.equal(fixture.$('#dksmbServer').readOnly,false);
 assert.equal(fixture.$('#dksmbUser').value,'user');
 await fixture.fire('#dksmbDiscover');await fixture.fire('#dksmbShares');
 assert.ok(fixture.calls.some(row=>row[0]==='discover'));assert.ok(fixture.calls.some(row=>row[0]==='shares'&&row[1].username==='user'));
 assert.ok(!fixture.calls.some(row=>row[0]==='pick'));assert.ok(!fixture.updates.some(([key])=>key===nativeKey));
});

test('pasting a full ordinary UNC supplies only structured hint on explicit open; namespace/dot syntax cannot open',async()=>{
 const choice={server:'NAS',share:'Data',folder:'sub/dir'},fixture=setup({choices:[choice]});
 fixture.panel.openSmb();
 fixture.$('#dksmbServer').value='\\\\?\\UNC\\NAS\\Data';await fixture.fire('#dksmbServer','input');await fixture.fire('#dksmbShares');assert.deepEqual(fixture.calls,[]);
 fixture.$('#dksmbServer').value='\\\\NAS\\Data\\..\\other';await fixture.fire('#dksmbServer','input');await fixture.fire('#dksmbShares');assert.deepEqual(fixture.calls,[]);
 fixture.$('#dksmbServer').value='\\\\NAS\\Data\\sub\\dir\\';await fixture.fire('#dksmbServer','input');assert.deepEqual(fixture.calls,[]);
 await fixture.fire('#dksmbShares');assert.deepEqual(fixture.calls,[['pick',choice],['list',choice,'']]);
});

test('typing a server-only IP/UNC does not call or persist; explicit open uses native server hint and only chosen share can import',async()=>{
 const chosen={server:'127.0.0.1',share:'Results',folder:'chosen'},fixture=setup({choices:[null,chosen]});
 fixture.panel.openSmb();
 fixture.$('#dksmbServer').value='127.0.0.1';await fixture.fire('#dksmbServer','input');
 assert.deepEqual(fixture.calls,[]);assert.deepEqual(fixture.updates,[]);
 await fixture.fire('#dksmbShares','click',{isTrusted:false});assert.deepEqual(fixture.calls,[]);
 await fixture.fire('#dksmbShares');
 assert.deepEqual(fixture.calls,[['pick',{server:'127.0.0.1',share:'',folder:''}]]);
 assert.deepEqual(fixture.updates,[]);assert.equal(fixture.$('#dksmbCommit').disabled,true);
 fixture.$('#dksmbServer').value='\\\\127.0.0.1';await fixture.fire('#dksmbServer','input');await fixture.fire('#dksmbShares');
 assert.deepEqual(fixture.calls,[['pick',{server:'127.0.0.1',share:'',folder:''}],['pick',{server:'127.0.0.1',share:'',folder:''}],['list',chosen,'']]);
 assert.deepEqual(JSON.parse(fixture.saved.get(nativeKey)).last,chosen);
 assert.ok(fixture.updates.every(([key,v])=>key===nativeKey&&!JSON.stringify(v).includes('password')&&!JSON.stringify(v).includes('username')));
});
