'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {parseNativeTrace,derivePhases,summarize}=require('./benchmark-tauri-top-phases.cjs');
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
  rust=stage.activity(read('src-tauri/src/activity_windows.rs')),main=stage.native(read('src-tauri/src/main.rs'));
 for(const s of [g,child,owner])assert.doesNotThrow(()=>new Function(s));
 assert(child.includes('await T.markActivityWindowReady'));assert(child.indexOf('await T.markActivityWindowReady')<child.indexOf('bus.postMessage({activity:'));
 assert(child.includes("dataset.dkdsNativeTopReady!=='true'"));assert(g.includes("catalogStart"));
 assert(owner.includes("window.__DKDSTopPhaseMark?.('ipcSend')"));assert(rust.includes('first_navigation.swap(false, Ordering::AcqRel)'));
 assert.equal((rust.match(/top-probe-[a-z-]+/g)||[]).length,13);assert(main.includes('Hosted top benchmark only'));
 assert.throws(()=>stage.activity(''));assert.throws(()=>stage.child(''));
});
