'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const source=read('src/plugin-window/package-loader.js');

function harness(){
  const scripts=[],inline=[],styles=[],profiles=[],listeners=new Map(),calls=[];
  let bootstrap={pluginWindow:{pluginFolder:'bundle-one',activity:'pending-activity'},capabilitySnapshot:{revision:8}},remote=null,writeAllowed=true;
  const window={
    addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:(type,fn)=>{assert.equal(listeners.get(type),fn);listeners.delete(type);},
    DKDSLook:{layer:v=>v,expand:v=>'expanded:'+v},DKDSCharts:{configureRuntime:row=>calls.push(['charts',row])},
    DKDSPlugins:{activities:{active:()=>''}},DKDSUI:{host:{configure:row=>calls.push(['ui',row])}},
    DKDSCapabilities:{importRemote:(row,invoke)=>{calls.push(['remote',row]);remote=invoke;}},
    electronAPI:{invokeOwnerCapability:payload=>{calls.push(['invoke',payload]);return {ok:true};}}
  };
  const document={createElement:kind=>({kind,dataset:{},remove(){this.removed=true;}}),head:{appendChild(node){
    if(node.kind==='style'){styles.push(node);return;}
    assert.equal(node.async,false);
    if(node.src){scripts.push(node.src);if(node.src==='missing.js')node.onerror();else node.onload();return;}
    inline.push(node);
    if(node.textContent.startsWith('throw-me'))listeners.get('error')({error:new Error('inline failure')});
  }}};
  const context=vm.createContext({window,document,URL,location:{href:'https://tauri.localhost/src/plugin-window/index.html'}});
  vm.runInContext(source,context,{filename:'package-loader.js'});
  const startupProfile={dependencies:[]};
  const status=value=>calls.push(['status',value]);
  const api=window.DKDSPluginWindowPackageLoader.create({
    measure:async(id,fn,bucket,meta)=>{assert.equal(bucket,startupProfile.dependencies);profiles.push([id,meta.src]);return await fn();},
    startupProfile,readBootstrap:()=>bootstrap,setStatus:status,assertCandidateWritable:()=>{if(!writeAllowed)throw Error('candidate held');}
  });
  return {api,scripts,inline,styles,profiles,listeners,calls,window,status,remote:()=>remote,setBootstrap:value=>{bootstrap=value;},hold:()=>{writeAllowed=false;}};
}

test('dedicated shell mounts the actual loader before runtime, then preserves requested and fixed dependency order',async()=>{
  const html=read('src/plugin-window/index.html'),runtime=read('src/plugin-window/runtime.js');
  assert(html.includes('<script src="./package-loader.js"></script>'));
  assert(html.indexOf('src="./package-loader.js"')<html.indexOf('src="./runtime.js"'));
  assert(runtime.includes('window.DKDSPluginWindowPackageLoader.create({'));
  const h=harness();
  await h.api.loadDependencies({dependencies:['data-model','scientific-renderer','science-common','scientific-transform-runtime','data-model','plugin-kernel']});
  const order=['d3','data-artifact-store','data-model','data-statistics','science-common','scientific-transform-runtime','platform','state-store','scientific-unit-runtime','scientific-viewport-link-runtime','scientific-legend-link-runtime','entity-runtime','io-runtime','plot-presentation-runtime','native-touch-drag','scientific-display-runtime','heatmap-canvas-runtime','heatmap-selection-overlay-runtime','d3-chart-renderer','chart-export-runtime','chart-runtime','performance-runtime','scientific-plot-runtime','component-runtime','data-flow-runtime','service-runtime','plugin-contract-runtime','plugin-module-runtime','ui-infrastructure','plugin-devtools','capability-runtime','plugin-kernel'];
  assert.deepEqual(h.profiles.map(row=>row[0]),order);
  assert.deepEqual(h.scripts,h.profiles.map(row=>row[1]));
  assert.equal(new Set(h.scripts).size,h.scripts.length);
  assert.equal(h.scripts[0],'../../node_modules/d3/dist/d3.min.js');
  assert.equal(h.scripts[1],'../core/data/artifact-store.js');assert.equal(h.scripts[2],'../core/data/model.js');assert.equal(h.scripts[3],'../core/data/statistics.js');
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0])),['charts',{preferredRenderer:'d3',host:'dedicated-top'}]);
  assert.equal(h.calls[1][1].activity(),'pending-activity');assert.equal(h.calls[1][1].status,h.status);
  assert.deepEqual(h.calls[2],['remote',{revision:8}]);
  h.setBootstrap({pluginWindow:{activity:'new-activity'}});assert.equal(h.calls[1][1].activity(),'new-activity');
  assert.deepEqual(h.remote()({action:'allowed'}),{ok:true});
  h.hold();assert.throws(()=>h.remote()({action:'denied'}),/candidate held/);assert.equal(h.calls.filter(row=>row[0]==='invoke').length,1);
  const invalid=harness();await assert.rejects(invalid.api.loadDependencies({dependencies:['../../foreign.js']}),/未受支持/);assert.equal(invalid.scripts.length,0);
});

test('actual script/style/package helpers preserve exact path checks and inline error cleanup',async()=>{
  const h=harness();assert(Object.isFrozen(h.api));
  assert.throws(()=>h.window.DKDSPluginWindowPackageLoader.create({}),/already bound/);
  assert.equal(h.api.pluginUrl('plugin.js'),'https://tauri.localhost/src/plugins/bundle-one/plugin.js');
  assert.equal(h.api.pluginUrl('a b.js','other'),'https://tauri.localhost/src/plugins/other/a%20b.js');
  for(const invalid of ['../bad.js','a/b.js','a\\\\b.js','.','..',''])assert.throws(()=>h.api.pluginUrl(invalid),/非法插件入口/);
  for(const invalid of ['../other','a/b','a\\\\b','.','..'])assert.throws(()=>h.api.pluginUrl('x.js',invalid),/非法插件路径/);
  h.setBootstrap({pluginWindow:{pluginFolder:'bundle-two'}});assert.equal(h.api.pluginUrl('plugin.js'),'https://tauri.localhost/src/plugins/bundle-two/plugin.js');
  assert.equal(h.api.externalPackageFile({packageFiles:{'plugin.js':'code'}},'plugin.js'),'code');
  assert.throws(()=>h.api.externalPackageFile({packageFiles:{bad:3}},'bad'),/文件缺失/);
  assert.equal(await h.api.loadScript('supported.js'),'supported.js');await assert.rejects(h.api.loadScript('missing.js'),/无法加载/);
  assert.equal(await h.api.loadInlineScript('code','bundle/id'),'bundle/id');
  assert.equal(h.inline[0].textContent,'code\n//# sourceURL=dkds-window-plugin://bundle%2Fid');
  assert.equal(h.inline[0].dataset.dkdsExternalWindow,'bundle/id');assert.equal(h.inline[0].removed,true);assert.equal(h.listeners.size,0);
  await assert.rejects(h.api.loadInlineScript('throw-me','bad'),/inline failure/);assert.equal(h.inline[1].removed,true);assert.equal(h.listeners.size,0);
  const style=h.api.loadInlineStyle('a{}','bundle/css','dkds.plugin-platform');
  assert.equal(style.dataset.dkdsExternalWindowStyle,'bundle/css');assert.equal(style.dataset.dkdsExternalWindowStyleLayer,'dkds.plugin-platform');
  assert.equal(style.textContent,'@layer dkds.plugin-platform {\nexpanded:a{}\n}');assert.equal(h.styles[0],style);
});
