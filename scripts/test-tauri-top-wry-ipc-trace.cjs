'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const stage=require('./stage-tauri-top-wry-ipc-trace.cjs'),{parseWryTrace}=require('./benchmark-tauri-top-phases.cjs');
const read=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
test('Wry trace feature overlay pins existing versions and permits only explicit tracing graph edges',()=>{
 const before=stage.parseLock(read('src-tauri/Cargo.lock'));stage.checkPins(before);
 const after=JSON.parse(JSON.stringify(before)),add=(name,deps)=>{const p=Object.values(after).find(r=>r.name===name);p.deps=[...new Set([...p.deps,...deps])].sort();};
 add('dkds-tauri-desktop',['wry','tracing','tracing-attributes']);add('wry',['tracing']);add('tracing',['tracing-attributes']);
 after['tracing-attributes|0.1.32|registry+https://github.com/rust-lang/crates.io-index']={name:'tracing-attributes',version:'0.1.32',source:'registry+https://github.com/rust-lang/crates.io-index',checksum:'a'.repeat(64),deps:['proc-macro2','quote','syn 3.0.10']};
 assert.equal(stage.verifyLock(before,after),true);
 const badCore=JSON.parse(JSON.stringify(after));Object.values(badCore).find(r=>r.name==='tracing-core').deps.push('once_cell');assert.throws(()=>stage.verifyLock(before,badCore));
 const badMacro=JSON.parse(JSON.stringify(after));Object.values(badMacro).find(r=>r.name==='tracing-attributes').deps=['proc-macro2','quote','syn 2.0.119'];assert.throws(()=>stage.verifyLock(before,badMacro));
 const bad=JSON.parse(JSON.stringify(after));Object.values(bad).find(r=>r.name==='wry').checksum='b'.repeat(64);assert.throws(()=>stage.verifyLock(before,bad));
 const badEdge=JSON.parse(JSON.stringify(after));Object.values(badEdge).find(r=>r.name==='wry').deps.push('unrelated');assert.throws(()=>stage.verifyLock(before,badEdge));
 const badPin=JSON.parse(JSON.stringify(after));Object.values(badPin).find(r=>r.name==='tracing-attributes').version='0.1.99';assert.throws(()=>stage.verifyLock(before,badPin));
 const manifest=stage.manifest(read('src-tauri/Cargo.toml'));assert.ok(manifest.includes('wry = { version = "=0.58.2", default-features = false, features = ["tracing"] }'));
 assert.ok(manifest.includes('tracing = { version = "=0.1.45" }'));assert.ok(manifest.includes('tracing-attributes = "=0.1.32"'));
 const native=stage.native(read('src-tauri/src/main.rs'));assert.ok(native.includes('top_wry_ipc_observer::install()'));assert.ok(native.includes('mod top_wry_ipc_observer;'));
 const seed=require('./stage-tauri-top-phase-benchmark.cjs');
 const nativePoll=stage.mainPollNative(seed.native(read('src-tauri/src/main.rs')));assert.ok(nativePoll.includes('main_poll:MainPoll'));assert.ok(nativePoll.includes('Invalid main polling timing witness'));
 const generated='({\n'+['dedicated-plugin-windows','startup','floating-docks'].map(id=>'    '+JSON.stringify('app/'+id)+':function(module,exports,require){\n'+read('src/app/modules/'+id+'.js').replace(/\n$/,'').split('\n').map(r=>'      '+r).join('\n')+'\n    },').join('\n')+'\n});';
 const js=stage.mainPollJs(seed.generated(generated));assert.doesNotThrow(()=>new Function(js));assert.ok(js.includes('mainPoll:{fixtureStart,stateCalls'));assert.ok(js.includes('i<150'));
 const chrome=stage.mainChromeNative(read('src-tauri/src/main_window_chrome.rs'));assert.ok(chrome.includes('top-main-state-entry'));assert.ok(chrome.includes('local_main(&window)?;'));assert.ok(chrome.includes('window.is_maximized().map_err(err)?'));
 const trace=stage.trace(read('src-tauri/src/startup_trace.rs'));assert.ok(trace.includes('fixture_mark_at'));assert.ok(trace.includes('ms>180_000'));assert.ok(trace.includes('top-wry-bootstrap-event'));
 const observer=read('scripts/top-wry-ipc-observer.rs');assert.ok(observer.includes('meta.target()!="wry::webview2"'));assert.ok(observer.includes('fn record_debug(&mut self,_:&Field,_:&dyn std::fmt::Debug){}'));
 assert.ok(observer.includes('state.admitted[route.idx()]<limit'));assert.ok(observer.includes('state.spans.len()<256'));assert.ok(observer.includes('if route==Route::MainChrome{64}else{16}'));
 assert.ok(!observer.includes('println!'));assert.ok(!observer.includes('format!'));assert.ok(!observer.includes('SetResponse'));assert.ok(!observer.includes('GetDeferral'));
});
test('Wry trace distinguishes native callback arrival from body preparation and preserves preflight ambiguity',()=>{
 const epoch=1798000000000,trace=[
 ['bootstrap-event',1100],['bootstrap-prepared',1101],['bootstrap-return',1102],
 ['bootstrap-event',2100],['bootstrap-prepared',2105],['bootstrap-return',2106],
 ['appearance-event',10],['appearance-prepared',11],['main-chrome-event',30],['main-chrome-prepared',31],['main-mode-event',50],['main-mode-prepared',52]
 ].map(([k,v])=>'top-wry-'+k+'\t'+v+'\t'+epoch+'\n').join('');
 const native={'open-entry':90,'nav-accepted':100,'ready-window-visible':2400},ipc={rows:[{kind:'bootstrap',nativeEntryMs:2110,jsBeginMs:150}]};
 const resource={nativeResourceDocumentMs:120},pre={nav:[1,2,10,20,150]};
 const rows=parseWryTrace(trace,native,ipc,resource,pre,{firstStateBegin:20,firstStateEnd:35,lastStateBegin:20,lastStateEnd:35,modeBegin:40,modeEnd:60},15,55),boot=rows.child.find(r=>r.kind==='bootstrap');
 assert.deepEqual(boot.event,[1100,2100]);assert.deepEqual(boot.prepared,[1101,2105]);assert.equal(boot.nearestPrepareMs,5);
 assert.equal(boot.nearestPreparedToEntryMs,5);assert.equal(boot.anchoredJsToEventMs,1850);
 assert.deepEqual(rows.child.find(r=>r.kind==='appearance').event,[]);assert.equal(rows.main.modeNearestPrepareMs,2);assert.equal(rows.main.modePreparedToEntryMs,3);assert.equal(rows.main.nativeWorkspaceToModeEventMs,35);assert.equal(rows.main.rendererStatePollMs,15);
 assert.throws(()=>parseWryTrace(trace+'top-wry-private-url-event\t2200\t'+epoch+'\n',native,ipc,resource,pre));
});
