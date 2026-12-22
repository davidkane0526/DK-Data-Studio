'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.join(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const {source}=require('../scripts/tauri-js-authoring-codec.cjs');
const manifest={id:'generated.js.fixture',name:'Generated JS',version:'1.0.0',apiVersion:'1.19.0',entry:'plugin.js',pluginType:'extension',requiresCore:['capabilities'],scripts:['plugin.js'],enabled:true};
const js=`DKDSPlugins.define(${JSON.stringify(manifest)},async ctx=>{ctx.capabilities.register(ctx.manifest.id,{kind:'generated.draft.fixture',title:'Example',methods:{double:({value})=>value*2}});});`;
const body={schema:1,manifest,files:{'plugin.js':js}};
const digest=async bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const makeWindow=({hostname='tauri.localhost',pathname='/src/index.html',invoke=async()=>{}}={})=>({
 location:{hostname,pathname,protocol:'http:'},__TAURI__:{core:{invoke}},DKDSPackageCheck:{sha256Hex:digest}
});
function installCodec(window){
 vm.runInNewContext(source(root),{window,TextEncoder,TextDecoder});
 return window.DKDSTauriJsAuthoringCodec;
}
test('fixed JS authoring codec produces exact STORE bytes without ever invoking compiled source',async()=>{
 const window=makeWindow(),codec=installCodec(window);
 assert.equal(typeof codec.pack,'function');
 const bytes=Buffer.from(await codec.pack(body));
 assert.deepEqual(bytes,Buffer.from(read('tests/fixtures/tauri-js-draft-format2.b64').trim(),'base64'));
 const {writeStore}=await import('../sdk/format2/store-core.mjs');
 assert.deepEqual(bytes,Buffer.from(await writeStore(body,JSON.parse(read('sdk/plugin-manifest.schema.json')),digest)));
 assert.equal(window.DKDSPlugins,undefined);
 for(const input of [
  {...body,manifest:{...manifest,id:'builtin.data-center'}},
  {...body,manifest:{...manifest,tasks:[]}},
  {...body,files:{'plugin.js':js,'other.js':js}},
  {...body,files:{'plugin.js':'a'.repeat(262145)}},
 ])await assert.rejects(codec.pack(input),/bounded new generated/);
 await assert.rejects(codec.pack({...body,files:{'plugin.js':js+'\nctx.ui.scientificPlot.create();'}}),/Plugin source contract failed/);
 assert.equal(installCodec(makeWindow({hostname:'foreign.example'})),undefined);
 assert.equal(installCodec(makeWindow({pathname:'/src/plugin-window/index.html'})),undefined);
});
test('actual manager controls reject fake gestures and pass only canonical bytes, then a one-use export token',async()=>{
 const calls=[],status=[],controls=new Map(),token='a'.repeat(48);let handler,input;
 const window=makeWindow({invoke:async (name,payload)=>{
  calls.push([name,JSON.parse(JSON.stringify(payload))]);
  return name==='plugin_js_draft_stage'?{token}:{name:'generated.dkplugin'};
 }});
 window.navigator={userActivation:{isActive:true}};
 installCodec(window);
 const document={
  getElementById(id){if(!controls.has(id))controls.set(id,{hidden:true,classList:{contains:()=>false}});return controls.get(id);},
  createElement(){input={addEventListener(name,fn){if(name==='change')handler=fn;},remove(){},click(){}};return input;},
  body:{appendChild(){}}
 };
 vm.runInNewContext(read('src/core/host/tauri-js-authoring-ui.js'),{window,document,TextDecoder,btoa:value=>Buffer.from(value,'binary').toString('base64')});
 window.DKDSTauriJsAuthoringUI.configure({host:{setStatus:text=>status.push(text)}});
 const select=controls.get('pluginManagerAuthorJsBtn'),save=controls.get('pluginManagerExportJsBtn');
 const click=(currentTarget,isTrusted=true)=>({currentTarget,isTrusted,type:'click'});
 assert.equal(select.hidden,false);assert.equal(save.hidden,true);
 select.onclick(click(select,false));assert.equal(input,undefined);
 select.onclick(click(select));assert.ok(input);
 const local=(name,text)=>{const bytes=new TextEncoder().encode(text);return {name,size:bytes.length,arrayBuffer:async()=>bytes.buffer};};
 input.files=[local('plugin.json',JSON.stringify(manifest)),local('plugin.js',js)];
 await handler({isTrusted:true});
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0],['plugin_js_draft_stage',{archiveBase64:read('tests/fixtures/tauri-js-draft-format2.b64').trim()}]);
 assert.equal(save.hidden,false);
 save.onclick(click(save,false));assert.equal(calls.length,1);
 save.onclick(click(save));await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls[1],['plugin_js_draft_export',{token}]);
 assert.equal(save.hidden,true);
 save.onclick(click(save));assert.equal(calls.length,2);
 assert.match(status.at(-1),/generated.dkplugin/);
});
