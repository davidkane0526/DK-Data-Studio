'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {checkedDraft,createJsDraftRuntime}=require('../desktop/main-modules/plugin-js-draft-runtime');
const {createJsDraftBridge}=require('../desktop/preload-modules/js-draft-intent');
const {readPluginPackageBytes}=require('../desktop/plugin-package-reader');
const fixture=Buffer.from(fs.readFileSync(path.join(__dirname,'fixtures/js-draft-format2.b64'),'utf8').trim(),'base64');
const model=readPluginPackageBytes(fixture);
function createInputs(base,manifest=model.manifest,js=model.files['plugin.js']){
 const m=path.join(base,'plugin.json'),s=path.join(base,'plugin.js');fs.writeFileSync(m,JSON.stringify(manifest));fs.writeFileSync(s,js);return [m,s];
}
const temp=t=>{const base=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-js-authoring-test-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));return base;};
test('canonical Electron authoring ZIP is byte-identical to existing SDK/Tauri fixture and excludes other package types',t=>{
 const base=temp(t);
 assert.deepEqual(checkedDraft(createInputs(base),new Set()).bytes,fixture);
 assert.throws(()=>checkedDraft(createInputs(base),new Set([model.manifest.id])));
 for(const manifest of [{...model.manifest,id:'builtin.data-center'},{...model.manifest,pluginType:'tool'},{...model.manifest,tasks:[]},{...model.manifest,window:{}}])
  assert.throws(()=>checkedDraft(createInputs(base,manifest),new Set()));
 assert.throws(()=>checkedDraft(createInputs(base,{...model.manifest,entry:'other.js'}),new Set()));
 assert.throws(()=>checkedDraft(createInputs(base,model.manifest,Buffer.alloc(256*1024+1,65)),new Set()));
 assert.throws(()=>checkedDraft(createInputs(base,model.manifest,Buffer.from([0xff,0xfe])),new Set()));
 assert.throws(()=>checkedDraft(createInputs(base,model.manifest,model.files['plugin.js']+'\nctx.ui.scientificPlot.create();'),new Set()));
 assert.throws(()=>checkedDraft(['plugin.json','plugin.js'],new Set()));
 assert.throws(()=>checkedDraft([...createInputs(base),'another.js'],new Set()));
});
test('exact selected native paths, one leased export, expiry and owner changes, no overwrite',async t=>{
 const base=temp(t),files=createInputs(base),output=path.join(base,'generated.js.fixture.dkplugin'),owner={},foreign={},handlers={};
 let time=0,doc='a',opened=0,saved=0,blocked=0,cancel=false,filePath=output,serial=0,ownerNow=owner;
 const runtime=createJsDraftRuntime({
  app:{getPath:()=>base},dialog:{
   showOpenDialog:async(_win,options)=>{opened++;assert.deepEqual(options.properties,['openFile','multiSelections']);return {canceled:false,filePaths:files};},
   showSaveDialog:async()=>{saved++;return {canceled:cancel,filePath};}
  },nativeDialogBroker:{run:(_event,_spec,task)=>task({webContents:ownerNow})},
  nativeSaveRuntime:{authorized:p=>p?.__authorized===true,blockMissing:()=>blocked++},
  identify:event=>event?.who===ownerNow?{owner:ownerNow,document:doc}:null,
  builtinPluginIds:()=>new Set(),now:()=>time,nonce:()=> (++serial).toString(16).padStart(48,'0')
 });
 runtime.installIpc({handle:(ch,fn)=>handlers[ch]=fn});
 const choose=event=>handlers['plugins:jsDraftChoose'](event),save=(event,token,authorized=true)=>handlers['plugins:jsDraftExport'](event,{token,__authorized:authorized});
 const event={who:owner};assert.equal(Object.keys(handlers).length,2);
 assert.throws(()=>handlers['plugins:jsDraftChoose'](event,files));
 await assert.rejects(choose({who:foreign}));assert.equal(opened,0);
 const first=await choose(event);
 assert.equal(first.summary.id,model.manifest.id);
 assert.equal(await save(event,first.token,false),null);assert.equal(blocked,1);assert.equal(saved,0);
 await assert.rejects(save(event,'a'.repeat(48)));await assert.rejects(save({who:foreign},first.token));
 assert.equal(saved,0);
 assert.deepEqual(await save(event,first.token),{name:path.basename(output)});assert.deepEqual(fs.readFileSync(output),fixture);
 await assert.rejects(save(event,first.token));assert.equal(saved,1);
 const next=await choose(event);await assert.rejects(save(event,next.token));assert.deepEqual(fs.readFileSync(output),fixture,'pre-existing export must remain intact');
 assert.equal(fs.readdirSync(base).some(f=>f.startsWith('.dkds-js-draft-')),false,'private staging is removed');
 const stale=await choose(event);time+=5*60*1000;await assert.rejects(save(event,stale.token));assert.equal(saved,2);
 const invalidated=await choose(event);doc='b';await assert.rejects(save(event,invalidated.token));assert.equal(saved,2);
 const cancelled=await choose(event);cancel=true;assert.equal(await save(event,cancelled.token),null);await assert.rejects(save(event,cancelled.token));
 cancel=false;const unsafe=await choose(event);filePath=path.join(base,'file:stream.dkplugin');await assert.rejects(save(event,unsafe.token));
 assert.deepEqual(fs.readFileSync(output),fixture);assert.equal(fs.existsSync(filePath),false);
});
test('isolated preload permits only exact visible trusted buttons and single short-lived intent',async()=>{
 const events=[],calls=[],page={classList:{contains:()=>false},contains:button=>Object.values(buttons).includes(button)};
 const buttons=Object.fromEntries(['pluginManagerAuthorJsBtn','pluginManagerExportJsBtn'].map(id=>[id,{id,disabled:false,hidden:false,closest:()=>buttons[id]}]));
 let clock=0;
 const bridge=createJsDraftBridge({eligible:true,document:{addEventListener:(_name,fn)=>events.push(fn),getElementById:id=>id==='pluginManagerPage'?page:buttons[id]},ipcRenderer:{invoke:(...args)=>{calls.push(args);return Promise.resolve(null);}},authorizeSave:payload=>({...payload,__authorized:true}),now:()=>clock}).jsDraft;
 const click=(id,isTrusted)=>events[0]({type:'click',isTrusted,target:buttons[id]});
 await assert.rejects(bridge.choose());click('pluginManagerAuthorJsBtn',false);await assert.rejects(bridge.choose());
 click('pluginManagerAuthorJsBtn',true);await bridge.choose();await assert.rejects(bridge.choose());
 click('pluginManagerExportJsBtn',true);await bridge.export('a'.repeat(48));await assert.rejects(bridge.export('a'.repeat(48)));
 click('pluginManagerAuthorJsBtn',true);clock+=1501;await assert.rejects(bridge.choose());
 buttons.pluginManagerAuthorJsBtn.hidden=true;click('pluginManagerAuthorJsBtn',true);await assert.rejects(bridge.choose());
 assert.deepEqual(calls.map(row=>row[0]),['plugins:jsDraftChoose','plugins:jsDraftExport']);assert.equal(calls[1][1].token,'a'.repeat(48));
});
test('production manager exposes the same canonical JS labels and renderer only stages and exports',async()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),ui=fs.readFileSync(path.join(__dirname,'../src/core/host/electron-js-authoring-ui.js'),'utf8');
 assert.match(html,/id="pluginManagerAuthorJsBtn"[^>]*hidden>从 JavaScript 创建/);
 assert.match(html,/id="pluginManagerExportJsBtn"[^>]*data-dkds-native-save="export"[^>]*hidden>导出 JS 插件/);
 const page={classList:{contains:()=>false}},pick={},save={},by={pluginManagerPage:page,pluginManagerAuthorJsBtn:pick,pluginManagerExportJsBtn:save};
 let chooses=0,exports=0,token='a'.repeat(48);
 const window={navigator:{userActivation:{isActive:true}},electronAPI:{jsDraft:{choose:async()=>{chooses++;return {token};},export:async value=>{exports++;assert.equal(value,token);return {name:'draft.dkplugin'};}}}};
 vm.runInNewContext(ui,{window,document:{getElementById:id=>by[id]}});
 window.DKDSElectronJsAuthoringUI.configure();assert.equal(pick.hidden,false);assert.equal(save.hidden,true);
 pick.onclick({type:'click',currentTarget:pick,isTrusted:false});await new Promise(setImmediate);assert.equal(chooses,0);
 pick.onclick({type:'click',currentTarget:pick,isTrusted:true});await new Promise(setImmediate);assert.equal(chooses,1);assert.equal(save.hidden,false);
 save.onclick({type:'click',currentTarget:save,isTrusted:true});await new Promise(setImmediate);assert.equal(exports,1);assert.equal(save.hidden,true);
 save.onclick({type:'click',currentTarget:save,isTrusted:true});await new Promise(setImmediate);assert.equal(exports,1);
});
