'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const policy=require('../src/product/native-analysis-policy');
test('the same closed product policy is immutable in the renderer and the importable kernel',()=>{
 const window={};vm.runInNewContext(read('src/product/native-analysis-policy.js'),{window});
 const renderer=window.DKDSNativeProductPolicy,desc=Object.getOwnPropertyDescriptor(window,'DKDSNativeProductPolicy');
 assert.equal(desc.writable,false);assert.equal(desc.configurable,false);
 assert(Object.isFrozen(renderer)&&Object.isFrozen(renderer.signedBundledTool)&&Object.isFrozen(renderer.nativeTopPresentation)&&Object.isFrozen(renderer.nativeTopPresentation.items));
 assert.deepEqual(JSON.parse(JSON.stringify(renderer.signedBundledTool)),policy.signedBundledTool);
 assert.deepEqual(JSON.parse(JSON.stringify(renderer.nativeTopPresentation)),policy.nativeTopPresentation);
 assert.equal(policy.signedBundledTool.pluginId,'com.dkds.tools.pulse-sampler');
 assert.equal(policy.nativeTopPresentation.owner,'builtin.data-center');
 for(const v of [undefined,null,{},'unknown.plugin','com.dkds.tools.pulse-sampler.extra']){
  assert.equal(renderer.isSignedBundledTool(v),false);assert.equal(renderer.isHotDiagnosticOwner(v),false);
 }
 assert(renderer.isSignedBundledTool(policy.signedBundledTool.pluginId));
 assert(renderer.isHotDiagnosticOwner('builtin.resonance-workbench'));
 assert(!Object.hasOwn(renderer,'register')&&!Object.hasOwn(renderer,'grant'));
 const comp=JSON.parse(read('src/core/plugins/kernel/composition.json'));
 assert(comp.importableModules.some(row=>row.id==='product/native-analysis-policy'&&row.path==='src/product/native-analysis-policy.js'));
 for(const [page,script] of [['src/index.html','product/native-analysis-policy.js'],['src/plugin-window/index.html','../product/native-analysis-policy.js']]){
  const html=read(page),policyAt=html.indexOf('src="'+script+'"'),hostAt=html.indexOf(page==='src/index.html'?'core/host/tauri-activity-host.js':'core/host/tauri-activity-child-host.js'),aiAt=html.indexOf('core/host/ai-window-actions.js');
  assert(policyAt>=0&&hostAt>policyAt&&aiAt>policyAt,page+' policy must be ready before Core consumers');
 }
});
