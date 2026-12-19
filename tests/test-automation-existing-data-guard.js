'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const effects=[];
let protectedMode=true,providerAvailable=true;
const toolList=[
  {id:'fixture.connect',readOnly:false,preservesExistingData:true},
  {id:'fixture.read',readOnly:true},
  {id:'fixture.replace',readOnly:false},
];
const win={DKDSCapabilities:{localProxy:()=>providerAvailable?({tools:()=>toolList,protectExistingData:()=>protectedMode}):null},
  DKDSPlugins:{commands:{run:(...args)=>effects.push(args)}}};
const context=vm.createContext({window:win,structuredClone,console});
for(const file of ['automation-data-policy.js','studio-kernel-runtime.js'])
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/core/host',file),'utf8'),context,{filename:file});
const kernel=win.DKDSKernel;
kernel.configure({artifactRemove:id=>effects.push(['manual',id]),projectNew:args=>effects.push(['new',args])});
(async()=>{
  const blocked={code:'EXISTING_DATA_PROTECTED'};
  for(const source of ['ai-agent','mcp','mcp-resource']){
    const auth={source};
    for(const [id,args] of [
      ['data.artifacts.remove',{id:'old'}],['data.artifacts.upsert',{artifact:{id:'old'}}],
      ['data.clean.table',{id:'input',outputId:'old'}],['fixture.replace',{}],
      ['commands.run',{id:'fixture.replace'}],['commands.run',{id:'hidden.delete'}],
      ['commands.replay',{executionId:'prior'}],['ui.action.invoke',{id:'delete'}],
      ['filesystem.save.text',{text:'overwrite'}],['plugin.package.install',{}],['workflow.run',{}],['history.undo',{}]
    ])await assert.rejects(kernel.call(id,args,auth),blocked,id+' / '+source);
    const start=effects.length;
    await kernel.call('fixture.connect',{},auth);
    await kernel.call('commands.run',{id:'fixture.connect',payload:{}},auth);
    assert.equal(effects.length,start+2);
    assert.equal(effects.at(-1)[0],'fixture.connect');
  }
  const policy=win.DKDSAutomationDataPolicy;
  assert.equal(policy.allows('data.clean.table',{id:'src'},{readOnly:false}),true);
  assert.equal(policy.allows('data.clean.table',{id:'src',outputId:'old'},{readOnly:false}),false);
  await kernel.call('data.artifacts.remove',{id:'owner-choice'},{source:'view'});
  assert.deepEqual(effects.at(-1),['manual','owner-choice']);
  protectedMode=false;
  await kernel.call('data.artifacts.remove',{id:'unprotected-project'},{source:'mcp'});
  assert.deepEqual(effects.at(-1),['manual','unprotected-project']);
  const product=require('../tools/product-profile.cjs');
  const generic={name:'Lab Fixture',appId:'example.lab',protectExistingData:true};
  assert.equal(product.validate(generic).protectExistingData,true);
  assert.throws(()=>product.validate({...generic,protectExistingData:'false'}),/protectExistingData/);
  providerAvailable=false;
  win.DKDSProduct=product.validate(generic);
  await assert.rejects(kernel.call('data.artifacts.remove',{id:'old-while-inactive'},{source:'mcp'}),blocked);
  await assert.rejects(kernel.call('commands.run',{id:'fixture.connect'},{source:'ai-agent'}),blocked);
  delete win.DKDSProduct;
  console.log('existing-data tool guard: equivalent MCP/Agent policy, no raw invoke/replay/file/code paths; independent ordinary UI');
})().catch(e=>{console.error(e);process.exitCode=1;});
