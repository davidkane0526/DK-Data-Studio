'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync('src/diagnostics/automation-smoke-cases.js','utf8');
const later=value=>new Promise(resolve=>setImmediate(()=>resolve(value)));
function fixture({invalid=false}={}){
  const registered=[],calls=[],owner='builtin.standard-transport-algorithms';
  const detector={id:'robust-ricker-v1',version:'1.0.0'},metric={id:'baseline-fwhm-v1',version:'1.0.0'};
  const window={
    DKDSScientificAlgorithms:{
      list({category}={}){return category==='peak-detector'?[detector]:category==='peak-metrics'?[metric]:[detector,metric];},
      resolve(ref){return typeof ref==='object'?{owner}:{version:ref.includes('@')?'1.0.0':'2.0.0'};},
      async run(ref,input){
        calls.push(ref.id);
        if(ref.id===detector.id)return later(invalid?[]:[{v:.18}]);
        if(ref.id===metric.id){assert.equal(input.peak.v,.18);return later({fwhm:.15});}
        assert.equal(ref.id,'ter.high-low-ratio');
        assert.equal(input.length,2);
        return later({matrix:invalid?[]:[[0,1],[1,0]],vgs:[0,1],targets:[-.1,.1]});
      },
      register(...row){registered.push(row);},
      removeOwner(){registered.length=0;},
      provenance(ref){return ref;}
    },
    DKDSScience:{preset:()=>({})},
    DKDSScientificTransforms:{
      runCurve:()=>({algorithm:{pluginId:owner,algorithmId:'transport.didv'}}),
      runScalarField:()=>({algorithm:{pluginId:owner,algorithmId:'transport.scalar-field'},vgs:[0,1],targets:[-.2,0,.2]})
    },
    DKDSData:{createSweep:value=>value}
  };
  vm.runInNewContext(source,{window,DKDSStyleGate:{}});return {cases:window.DKDSAutomationSmokeCases,calls,registered};
}
test('resonance diagnostics wait for both actual results and exercise unchanged checks',async()=>{
  const {cases,calls,registered}=fixture();
  const result=await cases.scientificAlgorithmRegistrySmoke();
  assert.deepEqual(calls,['robust-ricker-v1','baseline-fwhm-v1']);
  assert.equal(result.peakCount,1);
  assert.equal(result.fwhm,.15);
  assert.equal(registered.length,0);
});
test('TER diagnostics wait for a matrix and still reject an invalid completed result',async()=>{
  const {cases,calls}=fixture();
  assert.deepEqual([...(await cases.scientificTransportAlgorithmProvidersSmoke()).terShape],[2,2]);
  assert.deepEqual(calls,['ter.high-low-ratio']);
  const invalid=fixture({invalid:true}).cases;
  await assert.rejects(invalid.scientificTransportAlgorithmProvidersSmoke(),/invalid matrix/);
  await assert.rejects(invalid.scientificAlgorithmRegistrySmoke(),/did not return a peak/);
});
