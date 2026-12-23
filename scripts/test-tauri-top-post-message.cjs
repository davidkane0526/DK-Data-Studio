'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const stage=require('./stage-tauri-top-post-message.cjs'),wry=require('./stage-tauri-top-wry-ipc-trace.cjs'),phase=require('./stage-tauri-top-phase-benchmark.cjs'),runner=require('./benchmark-tauri-top-phases.cjs');
const read=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
const mainUrl='http://tauri.localhost/src/index.html?dkdsNativeOwner=1',childUrl='http://tauri.localhost/src/plugin-window/index.html';
function windowFor(label,href){const w={location:{href},__TAURI_INTERNALS__:{__TAURI_PATTERN__:{pattern:'brownfield'},metadata:{currentWindow:{label},currentWebview:{label}}}};w.top=w;return w;}
const msg=(cmd,payload={},options)=>({cmd,payload,options,callback:1,error:2});
test('exact endpoint/window/pattern/shape allowlist, all other commands retain Tauri default routing',()=>{
 const main=windowFor('main',mainUrl),child=windowFor('dkds-top-synthetic',childUrl);
 assert.equal(stage.selectStartupRoute(main,msg('main_window_chrome',{action:'state'})),'mainState');
 assert.equal(stage.selectStartupRoute(main,msg('top_benchmark_mode')),'mainMode');
 for(const [cmd,payload,kind] of [['activity_window_control',{action:'state'},'state'],['appearance_get',{},'appearance'],['activity_window_bootstrap',{},'bootstrap'],['activity_window_ready',{},'ready']])assert.equal(stage.selectStartupRoute(child,msg(cmd,payload)),kind);
 for(const [w,m] of [
 [main,msg('activity_window_bootstrap')],[child,msg('top_benchmark_mode')],[child,msg('main_window_chrome',{action:'state'})],
 [main,msg('main_window_chrome',{action:'close'})],[child,msg('activity_window_control',{action:'close'})],
 [child,msg('activity_window_control',{action:'state',extra:true})],[child,msg('activity_window_bootstrap',new Uint8Array([1]))],
 [child,msg('appearance_get',{extra:true})],[child,msg('appearance_get',{}, {headers:{foo:'bar'}})],
 [child,msg('unknown')],[windowFor('main','http://tauri.localhost/src/index.html'),msg('top_benchmark_mode')],
 [windowFor('other',childUrl),msg('appearance_get')],[windowFor('dkds-top-x',childUrl+'?x=1'),msg('appearance_get')],
 [windowFor('dkds-top-x','https://example.com/src/plugin-window/index.html'),msg('appearance_get')]])assert.equal(stage.selectStartupRoute(w,m),null);
 child.__TAURI_INTERNALS__.metadata.currentWebview.label='main';assert.equal(stage.selectStartupRoute(child,msg('appearance_get')),null);
 child.__TAURI_INTERNALS__.metadata.currentWebview.label='dkds-top-synthetic';child.__TAURI_INTERNALS__.__TAURI_PATTERN__.pattern='isolation';assert.equal(stage.selectStartupRoute(child,msg('appearance_get')),null);
 child.__TAURI_INTERNALS__.__TAURI_PATTERN__.pattern='brownfield';child.top={};assert.equal(stage.selectStartupRoute(child,msg('appearance_get')),null);
});
test('native stage is exact hosted-only; negative checks happen after measured child Ready/frame',()=>{
 const source=read('src-tauri/src/main.rs'),marks=['fn top_benchmark_root(', 'struct MainPoll{', 'top_wry_ipc_observer::install()'];
 const staged=marks.filter(m=>source.includes(m)).length;
 assert.ok(staged===0||staged===marks.length,'Partially staged native source');
 const baseline=staged===marks.length?source:wry.mainPollNative(wry.native(phase.native(source)));
 for(const m of marks)assert.equal(baseline.split(m).length,2,'Duplicate baseline stage seam');
 const s=stage.native(baseline);
 assert.ok(s.includes('builder.invoke_system(include_str!("top-post-message-template.js"))'));assert.ok(s.includes('Hosted transport fixture only'));
 assert.ok(s.includes('p.negative_checks!=[true;3]'));assert.ok(s.includes('local_main(&window)?;top_benchmark_root(&app)?;'));
 const generated='({\n'+['dedicated-plugin-windows','startup','floating-docks'].map(id=>'    '+JSON.stringify('app/'+id)+':function(module,exports,require){\n'+read('src/app/modules/'+id+'.js').replace(/\n$/,'').split('\n').map(r=>'      '+r).join('\n')+'\n    },').join('\n')+'\n});';
 const js=stage.generated(wry.mainPollJs(phase.generated(generated)));assert.doesNotThrow(()=>new Function(js));
 assert.ok(js.indexOf('if(!child||ownerNames')<js.indexOf('const negativeChecks=await'));
 assert.ok(js.includes('rejected("activity_window_bootstrap")'));assert.ok(js.includes('rejected("dkds_hosted_unknown_probe")'));
});
test('actual checksum-verified pinned upstream bridge retains key, callbacks, payload and default fetch; direct selection does not mark global fallback', {skip:process.env.DKDS_TEST_PINNED_TAURI!=='1'},async()=>{
 const {protocol,processor}=stage.readPinned(),rendered=stage.render(protocol,processor).replace('__INVOKE_KEY__','"synthetic-test-key"');
 const child=windowFor('dkds-top-synthetic',childUrl),sent=[],fetches=[],callbacks=[];
 child.ipc={postMessage(data){sent.push(JSON.parse(data));}};child.__TAURI_INTERNALS__.convertFileSrc=(cmd,p)=>'http://'+p+'.localhost/'+cmd;
 child.__TAURI_INTERNALS__.runCallback=(id,data)=>callbacks.push([id,data]);
 const fetch=async(url,opts)=>{fetches.push([url,opts]);return {headers:new Headers({'Tauri-Response':'ok','content-type':'application/json'}),json:async()=>({ok:true})};};
 new Function('window','fetch','Headers',rendered)(child,fetch,Headers);
 child.__TAURI_INTERNALS__.postMessage(msg('appearance_get'));
 assert.equal(sent.length,1);assert.deepEqual(sent[0],{cmd:'appearance_get',callback:1,error:2,options:{customProtocolIpcBlocked:true},payload:{},__TAURI_INVOKE_KEY__:'synthetic-test-key'});
 child.__TAURI_INTERNALS__.postMessage(msg('activity_window_control',{action:'close'}));
 child.__TAURI_INTERNALS__.postMessage(msg('unknown'));
 await new Promise(resolve=>setImmediate(resolve));assert.equal(fetches.length,2);assert.equal(sent.length,1);
 assert.equal(fetches[0][1].headers.get('Tauri-Invoke-Key'),'synthetic-test-key');assert.deepEqual(callbacks,[[1,{ok:true}],[1,{ok:true}]]);
 assert.equal(child.__DKDSHostedPostWitness().appearance,1);
 assert.equal(Object.getOwnPropertyDescriptor(child,'__DKDSHostedPostWitness').writable,false);
});
test('native transport witness requires per-route dispatch evidence, no HTTP in B and proven post-Ready negatives',()=>{
 const p={stateCalls:1,postStateCount:1,postModeCount:1,negativeChecks:[true,true,true],negativeMs:10};
 const r={nativeWorkspaceToReadyMs:100,wry:{main:{poll:p,stateMarks:{entry:[1]},routes:{'main-mode':{event:[]},'main-chrome':{event:[1]}}},child:[{event:[],prepared:[],return:[]}]},nativeAppearanceEntries:0,nativeControlEntries:0,ipc:{rows:[{nativeEntryMs:2,nativeAuthMs:0,jsRoundTripMs:3,requestStartMs:null,responseStartMs:null}]}};
 const mark='top-post-message-treatment\t1\t2\n';assert.doesNotThrow(()=>runner.verifyPostPair('B',{mainPoll:p},r,mark));
 assert.throws(()=>runner.verifyPostPair('B',{mainPoll:{...p,negativeChecks:[true,false,true]}},r,mark));
 assert.throws(()=>runner.verifyPostPair('B',{mainPoll:p},{...r,nativeControlEntries:1},mark));
 assert.throws(()=>runner.verifyPostPair('B',{mainPoll:p},r,''));
 const a={...r,wry:{...r.wry,child:[{event:[1],prepared:[1],return:[1]}],main:{...r.wry.main,routes:{'main-mode':{event:[1]},'main-chrome':{event:[1]}}}}};
 assert.doesNotThrow(()=>runner.verifyPostPair('A',{mainPoll:{...p,postStateCount:0,postModeCount:0}},a,''));
 assert.throws(()=>runner.verifyPostPair('A',{mainPoll:{...p,postStateCount:0,postModeCount:0}},r,''));
});
