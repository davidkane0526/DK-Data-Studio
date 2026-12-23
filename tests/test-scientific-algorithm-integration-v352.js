const assert=require('assert');const fs=require('fs');const read=f=>fs.readFileSync(f,'utf8');
const index=read('src/index.html'),runtime=(read('src/plugin-window/dependency-scripts.js')+'\n'+read('src/plugin-window/runtime.js')),manager=read('desktop/plugin-window-manager.js'),contract=read('src/core/plugins/contract-runtime.js'),kernel=read('src/generated/runtime/plugin-kernel.js'),schema=read('docs/plugin-manifest.schema.json'),plugin=read('src/plugins/resonance-detector-robust/plugin.js'),manifest=JSON.parse(read('src/plugins/resonance-detector-robust/plugin.json')),workbench=read('src/plugins/resonance-workbench/plugin.js'),views=read('src/plugins/resonance-workbench/view-components.js'),feature=read('src/plugins/resonance-workbench/feature-runtime.js'),peakFeature=read('src/plugins/resonance-workbench/feature-peak-runtime.js'),featureContext=read('src/plugins/resonance-workbench/feature-context.js'),automation=(read('src/diagnostics/automation-test-runtime.js')+read('src/diagnostics/automation-smoke-cases.js'));
assert(index.includes('core/scientific/algorithm-runtime.js'),'Main renderer must load Scientific Algorithm Runtime.');
assert(runtime.includes("'scientific-algorithm-runtime':'../core/scientific/algorithm-runtime.js'"),'Dedicated TOP runtime must allow Scientific Algorithm Runtime.');
assert(!runtime.includes("'scientific-transform-runtime','scientific-algorithm-runtime','service-runtime'"),'Algorithm Runtime must only load when the resolved TOP contract requests it.');
assert(manager.includes("'analysis.algorithms':Object.freeze(['scientific-algorithm-runtime'])"),'requiresCore.analysis.algorithms must derive the TOP dependency.');
assert(contract.includes("'analysis.algorithms':api=>!!api?.analysis?.algorithms"),'Plugin Contract must expose analysis.algorithms.');assert(schema.includes('"analysis.algorithms"'),'Manifest schema must allow analysis.algorithms.');
assert(manifest.scripts?.includes('algorithm.js')&&manifest.requiresCore.includes('analysis.algorithms'),'Built-in resonance algorithms must package their implementation and require Algorithm Registry.');
assert(plugin.includes("category:'peak-detector'")&&plugin.includes("category:'peak-metrics'")&&plugin.includes("'robust-ricker-v1'")&&plugin.includes("'baseline-fwhm-v1'"),'Standard algorithm plugin must register versioned detector and FWHM providers.');
assert(!plugin.includes('S.detectPeaks(')&&!plugin.includes('S.peakMetrics('),'Algorithm plugin entry must not delegate algorithm execution back to Core science implementations.');
assert(workbench.includes('"analysis.algorithms"')&&views.includes("ctx.analysis.algorithms?.list?.({category:'peak-detector'})")&&views.includes("ctx.analysis.algorithms?.list?.({category:'peak-metrics'})"),'Resonance Workbench must discover detector and FWHM algorithms from Algorithm Registry.');
assert(peakFeature.includes("pipeline.register('peaks.detect'")&&peakFeature.includes("pipeline.register('peaks.metrics'")&&peakFeature.includes('algorithms.run(ref'),'Peak/FWHM execution must route through Pipeline and Algorithm Resolver from the Peak runtime owner.');
assert(feature.includes('FeatureContext.createDerivedArtifactSync({artifacts,D,blocked:hot.blocked,getWorkspace:()=>workspace')&&featureContext.includes("operation:'peak-detection',parameters:{algorithmRef:getWorkspace().activeDetector||''")&&featureContext.includes("metricAlgorithmRef:getWorkspace().activeMetricAlgorithm||''"),'Published PeakSet lineage must lock detector and metrics algorithm references through the actual derived-artifact owner.');
// Execute the extracted, real publication owner (not just a source substring).
// Its derived PeakSet must keep both exact version references and settings,
// preserve the source rows and refuse publication under hot-update admission.
const vm=require('node:vm');let featureApi;
vm.runInNewContext(featureContext,{window:{DKDSPluginModules:{define(_id,name,value){if(name==='feature-context')featureApi=value;}}}});
assert.strictEqual(typeof featureApi?.createDerivedArtifactSync,'function');
const detector='robust-ricker-v1@1.0.0',metrics='baseline-fwhm-v1@1.0.0',settings={threshold:3};
const ws={activeDetector:detector,activeMetricAlgorithm:metrics,detectorSettings:{[detector]:settings},peaks:[{id:'p1',sweepId:'s1'}]};
const source={id:'raw',kind:'data.table',semanticType:'science.transport.iv',metadata:{seriesPath:'series'}},before=JSON.stringify(source);
let blocked=true;const published=[],artifacts={list:()=>[source],publish:value=>published.push(value)};
const synchronize=featureApi.createDerivedArtifactSync({artifacts,D:{createSweep:value=>value,createPeakSet:value=>value},blocked:()=>blocked,getWorkspace:()=>ws,getSweeps:()=>[{id:'s1',datasetPath:'series',points:[{v:1,i:2}],direction:'forward'}],directionName:v=>v});
assert.strictEqual(synchronize({force:true}),false);assert.strictEqual(published.length,0);
blocked=false;assert.strictEqual(synchronize(),true);assert.strictEqual(published.length,2);
const peakSet=published[1];assert.strictEqual(peakSet.metadata.algorithmRef,detector);assert.strictEqual(peakSet.metadata.metricAlgorithmRef,metrics);
assert.strictEqual(peakSet.lineage.parameters.algorithmRef,detector);assert.strictEqual(peakSet.lineage.parameters.metricAlgorithmRef,metrics);assert.strictEqual(peakSet.lineage.parameters.settings,settings);
assert.strictEqual(JSON.stringify(source),before);assert.strictEqual(synchronize(),false);
assert(kernel.includes("kind:'analysis.algorithm'")&&kernel.includes('algorithmVersion')&&kernel.includes('algorithmList'),'Plugin Kernel must transport algorithms as remote capabilities with explicit versions.');
assert(automation.includes("algorithms.registry")&&automation.includes("Scientific Algorithm Registry & Version Lock"),'Built-in automation must exercise Algorithm Registry/version locking.');
console.log('Scientific Algorithm integration v3.52 checks passed.');
