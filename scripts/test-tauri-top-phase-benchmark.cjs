'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {parseNativeTrace,parseMainTrace,parseResourceTrace,parseIpcTrace,derivePhases,summarize,verifyAggregateDelivery,partialFailureTrace,outputFingerprint,parseVisibilityTrace,validateFlagWitness}=require('./benchmark-tauri-top-phases.cjs');
const stage=require('./stage-tauri-top-phase-benchmark.cjs');
const native=[['open-entry',100],['session-begin',110],['session-stored',112],['builder-begin',113],
 ['nav-accepted',180],['bootstrap-entry',195],['bootstrap-start',196],['bootstrap-cloned',198],
 ['builder-end',209],['ready-entry',260],['ready-lock',261],['ready-accepted',262],['ready-window-visible',263]];
const line=([k,v],epoch=1798000000000)=>'top-probe-'+k+'\t'+v+'\t'+epoch+'\n';
const valid=()=>native.map(r=>line(r)).join('');
const value={mode:'A',workspaceMs:900,firstShownMs:100,ownerReturnMs:130,firstOpenReadyFrameMs:230,
 owner:{catalogStart:1,catalogEnd:4,captureStart:5,captureEnd:10,selectedStateEnd:12,payloadStart:13,ipcSend:15},
 child:{runtimeEntryFromNavigationMs:8,jsProfileMs:60,readyAckFromRuntimeMs:66,readyIpcMs:3,
 readyFrameFromRuntimeMs:99,readyFrameWaitMs:33,bootstrapMs:8,dependencyMs:15,scriptMs:10,
 activateMs:10,projectRestoreMs:5,activityOpenMs:3}};
test('native marks require a single coherent clock and permit overlapping builder/navigation',()=>{
 const p=parseNativeTrace(valid());assert.equal(p['builder-end'],209);
 const main=parseMainTrace('before-tauri-run\t10\t1798000000000\n'+'host-setup\t50\t1798000000000\n'+'web-js-entry\t1\t1798000000000\n'+'entry-navigation\t60\t1798000000000\n'+'custom-frame-shown\t80\t1798000000000\n'+valid());
 assert.equal(main.mainBeforeRunToHostSetupMs,40);assert.equal(main.mainHostSetupToNavigationMs,10);assert.equal(main.mainNativeFrameShownMs,80);assert.equal(main.mainNativeWorkspaceReadyMs,null);
 assert.equal(p['bootstrap-entry'],195);
 const f=derivePhases(value,p);assert.equal(f.nativeBuilderMs,96);assert.equal(f.nativeBuilderToNavigationMs,67);
 assert.equal(f.nativeBootstrapCloneMs,2);assert.equal(f.nativeOpenToAcceptedReadyMs,162);
 assert.equal(f.ownerCatalogMs,3);assert.equal(f.ownerCaptureAllMs,5);assert.equal(f.childReadyFrameWaitMs,33);
 for(const bad of [valid()+line(native[0]),valid().replace(line(native[5]),''),valid().replace(line(native[5]),line(['bootstrap-start',1])),
  valid().replace(line(native[5]),line(native[5],1798000000001)),valid().replace(line(native[5]),line(['bootstrap-entry',190000])),
  valid().replace(line(native[7]),line(['bootstrap-cloned',193]))]){
  assert.throws(()=>parseNativeTrace(bad));
 }
 assert.throws(()=>derivePhases({...value,owner:{...value.owner,catalogEnd:0}},p));
});
test('5 identical-treatment pairs summarize raw paired noise, not a speedup',()=>{
 const phases=derivePhases(value,parseNativeTrace(valid()));
 const rows=Array.from({length:5},(_,i)=>['A','B'].map(mode=>({pair:i+1,mode,phases:{...phases,
 firstOpenReadyFrameMs:mode==='A'?230+[1,-2,3,-4,5][i]:230},workingSetBytes:1000}))).flat();
 const s=summarize(rows);assert.deepEqual(s.pairedFirstOpenDifferencesMs,[1,-2,3,-4,5]);assert.equal(s.medianAbsolutePairedDifferenceMs,3);
 assert.equal(s.phaseMedians.nativeBuilderMs,96);assert.equal(s.workingSetMedianBytes,1000);
 assert.throws(()=>summarize(rows.slice(1)));assert.throws(()=>summarize(rows.map((r,i)=>i===0?{...r,mode:'B'}:r)));
});
test('fixture seams stay exact in real authored sources and JS is valid',()=>{
 const read=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
 const ids=['dedicated-plugin-windows','startup','floating-docks'];
 const generated='({\n'+ids.map(id=>'    '+JSON.stringify('app/'+id)+':function(module,exports,require){\n'+
  read('src/app/modules/'+id+'.js').replace(/\n$/,'').split('\n').map(r=>'      '+r).join('\n')+'\n    },').join('\n')+'\n});';
 const g=stage.generated(generated),child=stage.child(read('src/plugin-window/runtime.js')),
  owner=stage.ownerBridge(read('src/core/host/tauri-activity-host.js')),
  childOwner=stage.childOwnerBridge(read('src/core/host/tauri-activity-child-host.js')),
  rust=stage.activity(read('src-tauri/src/activity_windows.rs')),main=stage.native(read('src-tauri/src/main.rs'));
 for(const s of [g,child,owner,childOwner])assert.doesNotThrow(()=>new Function(s));
 assert(child.includes('await T.markActivityWindowReady'));assert(child.includes('if(candidateStaged())await hotCandidate.reportReady'));assert(child.indexOf('await T.markActivityWindowReady')<child.indexOf('bus.postMessage({activity:'));
 assert(child.includes("dataset.dkdsNativeTopReady!=='true'"));assert(g.includes("catalogStart"));
 assert(owner.includes("window.__DKDSTopPhaseMark?.('ipcSend')"));assert(childOwner.includes('probe?.markControl(action)'));assert(childOwner.includes("probe.trackIpc('bootstrap',run)"));assert(childOwner.includes("probe.trackIpc('ready',run)"));
 const appearance=stage.appearanceBridge(read('src/core/host/tauri-appearance-host.js')),appearanceRust=stage.appearanceNative(read('src-tauri/src/appearance_ipc.rs'));
 assert.doesNotThrow(()=>new Function(appearance));assert(appearance.includes("probe.trackIpc('appearance',run)"));assert(appearanceRust.includes('top-ipc-reconcile-enter'));assert(appearanceRust.includes('if !authorized(&window)'));assert(rust.includes('top-ipc-bootstrap-command'));assert(rust.includes('top-ipc-state-query'));assert(rust.includes('controller.IsVisible(&mut visible)'));assert(rust.includes('GetForegroundWindow()'));assert(rust.includes('top-vis-controller-visible'));assert(rust.includes('first_navigation.swap(false, Ordering::AcqRel)'));
 assert.equal((rust.match(/top-probe-[a-z-]+/g)||[]).length,13);assert(rust.includes('on_web_resource_request'));assert.equal((rust.match(/top-resource-[a-z-]+/g)||[]).length,2);assert(main.includes('Hosted top benchmark only'));
 assert.throws(()=>stage.activity(''));assert.throws(()=>stage.child(''));
});

test('known static asset plan retains URLs/order; observer never logs arbitrary resource paths',async()=>{
 const vm=require('node:vm'),probe=require('./tauri-top-preruntime-probe.cjs');
 const authored=fs.readFileSync('src/plugin-window/index.html','utf8').replace(/\r\n/g,'\n');
 const staged=authored.replace(/<script>([\s\S]*?)<\/script>/g,'<script src="tauri-bootstrap-1.js"></script>');
 const css=fs.readFileSync('src/core.css','utf8');
 const plan=probe.planResources(staged,css);
 assert.equal(plan.scripts.length,53);assert.equal(plan.imports.length,37);assert.equal(plan.assets.length,92);
 assert.equal(plan.assets[0],'/src/core.css');assert.equal(plan.assets[39],'/src/plugin-window/tauri-bootstrap-1.js');
 assert.equal(plan.assets[87],'/src/plugin-window/hot-update-owner.js');
 assert.equal(plan.assets[88],'/src/plugin-window/hot-update-candidate.js');
 assert.equal(plan.assets[89],'/src/plugin-window/artifact-checkpoint-policy.js');
 assert.equal(plan.assets[90],'/src/plugin-window/package-loader.js');
 assert.equal(plan.assets[91],'/src/plugin-window/runtime.js');
 assert.throws(()=>probe.planResources(staged.replace('../core.css','https://example.test/private.css'),css));
 assert.throws(()=>probe.planResources(staged,css.replace('./styles/foundation/foundation.css','https://example.test/private.css')));
 const shared="'use strict';\nvoid 0;";
 assert.ok(probe.patchScript(shared,1,plan).startsWith(shared));
 assert.throws(()=>probe.patchScript(shared,0,plan));assert.throws(()=>probe.patchScript(shared,52,plan));
 const bootstrap=authored.match(/<script>([\s\S]*?)<\/script>/)[1];
 new Function(probe.patchScript(bootstrap,0,plan));
 const files=new Map([['/fixture/src/plugin-window/index.html',staged],['/fixture/src/core.css',css]]);
 for(const file of plan.scripts)files.set('/fixture'+file,file===plan.scripts[0]?bootstrap:shared);
 const writes=[];
 // The real instrumenter uses native path.join (backslashes on Windows).
 // Normalize synthetic fixture keys only, and fail loudly on a missing asset.
 const key=p=>p.replace(/\\/g,'/');
 const mockFs={readFileSync:p=>{const k=key(p);assert.ok(files.has(k),'Missing mock asset: '+k);return files.get(k);},
   writeFileSync:(p,s)=>{const k=key(p);writes.push(k);files.set(k,s);}};
 probe.instrumentStaged(mockFs,'/fixture');
 assert.equal(writes.length,52);assert.equal(files.get('/fixture/src/plugin-window/runtime.js'),shared);
 assert.ok(!writes.some(p=>/\.html$|\.css$/.test(p)));
 let clock=10,listener=null;
 const loc={href:'http://tauri.localhost/src/plugin-window/index.html',origin:'http://tauri.localhost'};
 const asset=(id,start,end)=>({name:loc.origin+plan.assets[id],startTime:start,fetchStart:start,requestStart:start,responseStart:end,responseEnd:end,transferSize:0});
 const entries=[asset(0,5,20),asset(2,20,2700),asset(40,25,100),{...asset(2,20,2000),name:'http://tauri.localhost/private/settings?secret=private'},
   {...asset(2,20,2000),name:'https://external.test'+plan.assets[2]},
   {...asset(2,20,2000),name:'http://ipc.localhost/appearance_get'},
   {...asset(2,21,2001),name:'http://ipc.localhost/appearance_get'},
   {...asset(2,22,2002),name:'http://ipc.localhost/activity_window_control'},
   {...asset(2,20,2000),name:'http://ipc.localhost/activity_window_control?private=secret'},
   {...asset(2,20,2000),name:'http://ipc.localhost/appearance_get?private=secret'},
   {...asset(2,20,2000),name:'http://ipc.localhost/anything_else'},
   {...asset(2,20,2000),name:'http://ipc.localhost.external.test/appearance_get'}];
 const context={window:{},location:loc,URL,document:{readyState:'interactive',body:{},visibilityState:'visible',hasFocus:()=>true,addEventListener:(name,fn,capture)=>{if(name==='DOMContentLoaded'){assert.equal(capture.once,true);return;}assert.equal(name,'load');assert.equal(capture,true);listener=fn;},
   querySelectorAll:selector=>selector==='script[src]'?plan.scripts.map(p=>({src:loc.origin+p})):
    selector==='link[rel="stylesheet"]'?plan.styles.map((p,i)=>({href:loc.origin+p,sheet:{cssRules:i===0?plan.imports.map(q=>({type:3,href:loc.origin+q})):[]}})):[]},
  performance:{now:()=>clock,getEntriesByType:k=>k==='navigation'?[{fetchStart:1,requestStart:2,responseStart:3,responseEnd:4,domInteractive:2750}]:entries}};
 vm.runInNewContext(probe.probeSource(plan),context);
 const obs=context.window.__DKDSTopPreRuntimeProbe;
 clock=12;obs.complete(0);
 clock=2700;listener({target:{tagName:'LINK',rel:'stylesheet',href:loc.origin+plan.styles[0]}});
 clock=2702;obs.complete(1);obs.markControl('state');obs.markControl('not-a-state-private');
 const original=Promise.resolve('original');assert.equal(obs.trackIpc('appearance',()=>original),original);
 clock=2703;await original;await new Promise(resolve=>setImmediate(resolve));
 entries.push({...asset(2,2702,2703),name:'http://ipc.localhost/appearance_get'});
 for(let i=2;i<52;i++){clock+=0.8;obs.complete(i);}
 clock=2750;
 const sample=JSON.parse(JSON.stringify(obs.snapshot()));const evidence=probe.diagnose(sample,2750);
 // Browser can publish the runtime ResourceTiming row only after execution.
 // Settle once at the real frame and exclude requests begun after cutoff.
 entries.push(asset(91,25,2749),asset(41,2800,2850),
   {...asset(2,2800,2850),name:'https://external.test/late-private'});
 clock=2850;
 const settled=JSON.parse(JSON.stringify(obs.finalize(sample)));
 assert.deepEqual(settled.latePublishedIds,[91]);assert.equal(settled.settledAt,2850);
 assert.equal(settled.resources.length,4);assert.equal(settled.externalHttpEntries,5);assert.equal(settled.nativeControlEntries,1);assert.equal(settled.controlStateReads,1);assert.equal(settled.unexpectedControlCalls,1);assert.equal(settled.nativeAppearanceEntries,3);assert.deepEqual(settled.ipcTimes.slice(0,2),[2702,2703]);assert.deepEqual(settled.ipcVisibility[0],[1,1]);assert.deepEqual(settled.ipcResources,[[0,2702,2702,2702,2703,2703]]);assert.equal(settled.otherSameOriginEntries,1);
 assert.deepEqual(settled.dom.scriptIds,Array.from({length:53},(_,i)=>39+i));
 assert.deepEqual(settled.dom.importIds,Array.from({length:37},(_,i)=>2+i));
 assert.equal(probe.diagnose(settled,2750).resourceSettlementMs,100);
 assert.throws(()=>probe.diagnose({...settled,latePublishedIds:[41]},2750));
 assert.equal(sample.resources.length,3);assert.equal(sample.externalHttpEntries,5);assert.equal(sample.nativeControlEntries,1);assert.equal(sample.controlStateReads,1);assert.equal(sample.unexpectedControlCalls,1);assert.equal(sample.nativeAppearanceEntries,3);assert.equal(sample.otherSameOriginEntries,1);assert(!JSON.stringify(sample).includes('private'));
 assert.equal(evidence.coreCssImportLastResponseMs,2700);assert.equal(evidence.coreStyleLoadEventMs,2700);
 assert.equal(evidence.firstBlockingScriptGapMs,2690);assert.equal(evidence.maxScriptGaps[0].script,1);
 assert.equal(evidence.slowAssets[0].asset,2);assert.equal(evidence.slowAssets[0].ms,2680);
 assert.doesNotThrow(()=>obs.complete(1));assert.throws(()=>obs.snapshot());
 assert.throws(()=>probe.diagnose({...sample,resources:[[92,0,0,0,0,0,0]]},2750));
 assert.throws(()=>probe.diagnose({...sample,scripts:sample.scripts.slice(1)},2750));
 assert.throws(()=>probe.diagnose({...sample,snapshotAt:4000},2750));
 const phases=derivePhases(value,parseNativeTrace(valid()));
 const rows=Array.from({length:5},(_,i)=>['A','B'].map(mode=>({pair:i+1,mode,phases,preRuntime:{...evidence,
    runtimeEntryMs:mode==='A'?130:2800,coreStyleLoadEventMs:mode==='A'?120:2700},workingSetBytes:1000}))).flat();
 const groups=summarize(rows).preRuntimeGroups;
 assert.equal(groups.fast.count,5);assert.equal(groups.slow.count,5);assert.equal(groups.mid.count,0);
 assert.equal(groups.fast.medians.coreStyleLoadEventMs,120);assert.equal(groups.slow.medians.coreStyleLoadEventMs,2700);
});

test('aggregate resource delivery keeps exact A/B plan and all expected rows, rejects every unknown or missing asset',()=>{
 const range=(a,b)=>Array.from({length:b-a+1},(_,i)=>a+i);
 const asset=id=>[id,1,1,1,2,2,0];
 const a={externalHttpEntries:0,otherSameOriginEntries:0,nativeAppearanceEntries:2,nativeControlEntries:1,controlStateReads:1,unexpectedControlCalls:0,latePublishedIds:[],resources:range(0,91).map(asset),
  dom:{scriptIds:range(39,91),linkIds:[0,1],importIds:range(2,38),inlineStyles:[]}};
 const b={externalHttpEntries:0,otherSameOriginEntries:0,nativeAppearanceEntries:2,nativeControlEntries:1,controlStateReads:1,unexpectedControlCalls:0,latePublishedIds:[91],resources:[asset(91)],
  dom:{scriptIds:[91],linkIds:[],importIds:[],inlineStyles:[0,1]}};
 assert.doesNotThrow(()=>verifyAggregateDelivery('A',a));assert.doesNotThrow(()=>verifyAggregateDelivery('B',b));
 assert.throws(()=>verifyAggregateDelivery('A',{...a,resources:a.resources.slice(0,-1)}),/"missing":\[91\]/);
 assert.throws(()=>verifyAggregateDelivery('B',{...b,resources:[...b.resources,asset(0)]}),/"extra":\[0\]/);
 assert.throws(()=>verifyAggregateDelivery('A',{...a,externalHttpEntries:1}),/"externalHttpEntries":1/);
 assert.throws(()=>verifyAggregateDelivery('B',{...b,otherSameOriginEntries:1}),/"otherSameOriginEntries":1/);
 assert.throws(()=>verifyAggregateDelivery('B',{...b,nativeAppearanceEntries:5}),/"nativeAppearanceEntries":5/);
 assert.throws(()=>verifyAggregateDelivery('B',{...b,nativeControlEntries:3}),/"nativeControlEntries":3/);
 assert.throws(()=>verifyAggregateDelivery('A',{...a,controlStateReads:0}),/"controlStateReads":0/);
 assert.throws(()=>verifyAggregateDelivery('A',{...a,unexpectedControlCalls:1}),/"unexpectedControlCalls":1/);
 assert.throws(()=>verifyAggregateDelivery('A',{...a,dom:{...a.dom,importIds:[]}}),/"badDom":\["importIds"\]/);
});

test('inline module pair witnesses browser-native deferred entry and fixed native response-ready marks',()=>{
 const dom={scriptIds:[91],linkIds:[],importIds:[],inlineStyles:[0,1],moduleRuntime:0,readyState:1,dclSeen:false,bodyPresent:true};
 const a={dom,resources:[[91,25,25,25,210,210,123]],nav:[1,2,10,20,211],externalHttpEntries:0,otherSameOriginEntries:0,
  nativeAppearanceEntries:1,nativeControlEntries:1,controlStateReads:1,unexpectedControlCalls:0,latePublishedIds:[]};
 const b={...a,dom:{...dom,scriptIds:[],moduleRuntime:1},resources:[]};
 assert.doesNotThrow(()=>verifyAggregateDelivery('A',a,true));assert.doesNotThrow(()=>verifyAggregateDelivery('B',b,true));
 for(const patch of [{readyState:0},{readyState:2},{dclSeen:true},{bodyPresent:false},{moduleRuntime:0}])
   assert.throws(()=>verifyAggregateDelivery('B',{...b,dom:{...b.dom,...patch}},true),/deferredRuntimeSemantics/);
 assert.throws(()=>verifyAggregateDelivery('B',{...b,resources:a.resources},true),/"extra":\[91\]/);
 const native={'nav-accepted':100};
 const trace='top-resource-document\t120\t1798000000000\n'+'top-resource-runtime\t310\t1798000000000\n';
 const r=parseResourceTrace(trace,native,a);assert.equal(r.nativeDocumentFromNavigationMs,20);assert.equal(r.nativeRuntimeFromDocumentMs,190);assert.equal(r.browserRuntimeFromDocumentMs,190);
 assert.equal(parseResourceTrace('',native,b).nativeResourceDocumentMs,null);
 assert.throws(()=>parseResourceTrace(trace+trace,native,a));
});

test('IPC timing distinguishes JS wait, native authorization and main-thread execution without mixing clocks',()=>{
 const epoch=1798000000000,trace=[
 ['appearance-entry',1000],['appearance-auth',1600],['appearance-reply',1605],
 ['state-entry',1020],['state-auth',1100],['state-lock',1102],['state-query',1103],['state-reply',1113],
 ['bootstrap-command',1800],['ready-command',2200],['reconcile-enqueue',500],['reconcile-enter',900],['reconcile-exit',905],['reconcile-enqueued',502]
 ].map(([k,v])=>'top-ipc-'+k+'\t'+v+'\t'+epoch+'\n').join('');
 const native={'bootstrap-entry':1810,'bootstrap-cloned':1812,'ready-entry':2201,'ready-accepted':2204};
 const pre={nav:[1,2,10,20,150],ipcTimes:[80,700,90,600,150,1400,1800,1900],
  ipcResources:[[2,150,150,151,1390,1391],[0,80,80,81,690,691]]};
 const r=parseIpcTrace(trace,native,pre,{nativeResourceDocumentMs:400});
 assert.equal(r.rows[0].nativeAuthMs,600);assert.equal(r.rows[2].jsRoundTripMs,1250);assert.equal(r.rows[2].nativeAuthMs,10);
 assert.equal(r.rows[2].anchoredEntryGapMs,1270);assert.equal(r.rows[2].jsToBrowserRequestMs,1);
 assert.equal(r.reconcileQueueMs,400);assert.equal(r.stateNativeWindowQueryMs,10);
 assert.throws(()=>parseIpcTrace(trace+'top-ipc-bad\t1\t'+epoch+'\n',native,pre,{nativeResourceDocumentMs:400}));
});

test('failure diagnostic retains partial fixed native stages without leaking paths or payloads',()=>{
 const trace='rust-entry\t0\t1798000000000\n'+'host-setup\t420\t1798000000000\n'+'top-fixture-failed-child\t950\t1798000000000\n'+'https://private.example/token\t10\t1798000000000\n'+'top-resource-document\t180001\t1798000000000\n'+'private-path C:\\token';
 const result=partialFailureTrace(trace);
 assert.deepEqual(result.accepted,[['rust-entry',0],['host-setup',420],['top-fixture-failed-child',950]]);
 assert.equal(result.ignored,3);assert(!JSON.stringify(result).includes('private'));
 const capped=partialFailureTrace('rust-entry\t1\t1798000000000\n'.repeat(300));
 assert.equal(capped.accepted.length,256);assert.equal(capped.overflow,44);
 const fingerprint=outputFingerprint(Buffer.from('TypeError: Failed to fetch https://private.example/token'));
 assert.deepEqual(fingerprint.classes,['fetch','js-error']);assert.equal(fingerprint.sha256.length,64);assert(!JSON.stringify(fingerprint).includes('private'));
});
test('normal TOP fixture excludes isolated main-hot renderer bridge and preserves owner stage',()=>{
 const read=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
 const prepare=read('scripts/prepare-tauri-desktop.cjs'),html=read('src/index.html').replace(/<html\b/i,'<html data-dkds-tauri-top="enabled"');
 assert.ok(prepare.includes('minimalMainHot||source!==mainHotBridge'));assert.ok(prepare.includes("entry==='src/index.html'&&minimalMainHot"));
 assert.doesNotThrow(()=>stage.assertNormalStaging(html,false,undefined));
 assert.throws(()=>stage.assertNormalStaging(html,true,undefined),/normal product staging/);
 assert.throws(()=>stage.assertNormalStaging(html,false,'1'),/normal product staging/);
 assert.throws(()=>stage.assertNormalStaging(html+'<script src="tauri-main-hot-update-host.js"></script>',false,undefined),/normal product staging/);
 assert.throws(()=>stage.assertNormalStaging(read('src/index.html'),false,undefined),/normal product staging/);
 const native=stage.native(read('src-tauri/src/main.rs'));
 assert.ok(native.includes('top-fixture-report-enter'));assert.ok(native.includes('top-fixture-report-written'));assert.ok(native.includes('top-fixture-failed-child'));
 assert.ok(stage.mainJS.includes('phase:fixturePhase'));assert.ok(stage.mainJS.includes('fixturePhase=5'));
});

test('occlusion experiment uses exact fixed browser argument witness and passive visibility states',()=>{
 const a={webview:4,readable:4,roots:1,flagged:0,flaggedRoots:0},b={...a,flagged:2,flaggedRoots:1};
 assert.deepEqual(validateFlagWitness(a,'A'),a);assert.deepEqual(validateFlagWitness(b,'B'),b);
 assert.throws(()=>validateFlagWitness(b,'A'));assert.throws(()=>validateFlagWitness(a,'B'));
 assert.throws(()=>validateFlagWitness({...b,roots:2},'B'));assert.throws(()=>validateFlagWitness({...a,roots:0},'A'));
 assert.throws(()=>validateFlagWitness({...b,flaggedRoots:2},'B'));assert.throws(()=>validateFlagWitness(null,'B'));
 const epoch=1798000000000,trace=[['top-fixture-mode-enter',100],['top-fixture-mode-enter',200],['top-vis-controller-visible',250],['top-vis-hwnd-visible',251],['top-vis-foreground-no',252],['top-vis-minimized-no',253]].map(([k,v])=>k+'\t'+v+'\t'+epoch+'\n').join('');
 const observed=parseVisibilityTrace(trace);assert.deepEqual(observed.state,{controller:'visible',hwnd:'visible',foreground:'no',minimized:'no'});assert.equal(observed.modeFirst,100);
 assert.deepEqual(parseVisibilityTrace('').state,{});
 assert.throws(()=>parseVisibilityTrace(trace+'top-vis-controller-hidden\t300\t'+epoch+'\n'));
 assert.throws(()=>parseVisibilityTrace('top-vis-foreground-private-data\t300\t'+epoch+'\n'));
});
