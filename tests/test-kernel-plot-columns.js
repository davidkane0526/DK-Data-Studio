'use strict';
// Production Kernel, Store and MCP dispatch; count calls at the renderer boundary.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const ctx={console,structuredClone};ctx.window=ctx;vm.createContext(ctx);
for(const file of ['data/model','host/studio-kernel-runtime','services/mcp-runtime']){
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../src/core',file+'.js'),'utf8'),ctx,{filename:file});
}
const {DKDSData:D,DKDSKernel:K}=ctx,store=D.createStore(),renders=[];
K.configure({artifacts:()=>store,plotRender:request=>{renders.push(request);return structuredClone(request.traces);}});
const table=(id,cols)=>store.upsert(D.createTable({id,name:id,columns:cols.map(([key,name,values])=>({id:'col:'+key,key,name,values}))}));
const day=['day','Day',[3,8]],orders=['orders','Orders',[20,30]],sales=['sales','Sales',[100,90]];
table('a',[day,orders,sales]);table('b',[day,sales]);table('c',[day,['orders','Sales',orders[2]],sales]);
table('d',[day,['col:day','Other',[1,2]],orders]);
store.upsert(D.createSeries({id:'series',x:[1,2],y:[3,4]}));
store.upsert(D.createSweep({id:'sweep',x:[1,2],y:[3,4]}));
store.upsert(D.createTransform({id:'transform',x:[1,2],y:[3,4]}));
store.upsert(D.createMatrix({id:'matrix',x:[3,5],y:[7],z:[[2,3]]}));
const render=args=>K.call('plot.render',args);
const mcp=async args=>{
  const result=await ctx.DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',
    params:{name:K.get('plot.render').mcpName,arguments:args}}));
  if(result.result.isError)throw new Error(result.result.content[0].text);
  return JSON.parse(result.result.content[0].text);
};
(async()=>{
  const selection={artifactIds:['a'],x:'Day',ys:['orders']},reference=await render(selection);
  assert.deepEqual(reference.map(t=>[t.x,t.y]),[[day[2],orders[2]]]);
  const count=renders.length;
  for(const run of [render,mcp]){
    for(const invalid of [
      {x:'typo'},{x:''},{x:null},{x:' Day '},{ys:['typo']},{ys:['orders','bad']},{ys:['']},{ys:[null]},
      {ys:'orders'},{ys:null},{ys:['day','orders']},{artifactIds:['c'],x:'Sales'},{artifactIds:['c'],ys:['Sales']},
      {artifactIds:['a','b']},{artifactIds:['a','absent']},{artifactIds:['d'],x:'col:day'},{artifactIds:'a'},{artifactIds:['series']},{artifactIds:[]},{groupBy:'oops'},{group:'Sales'},
      {traces:[{x:[8],y:[99]}],x:'bad'}
    ]){
      await assert.rejects(run({...selection,...invalid}),/column|argument/i);
      assert.equal(renders.length,count,'An invalid selection must not change the current plot.');
    }
  }
  assert.deepEqual(await mcp({artifactIds:['a'],x:'col:day',ys:['col:orders']}),reference);
  const selected=await render({artifactIds:['a'],x:'Sales',ys:['Orders','day','col:orders']});
  assert.deepEqual(selected.map(t=>[t.x,t.y]),[[sales[2],day[2]],[sales[2],orders[2]]]);
  const defaults=await render({artifactIds:['a']});
  assert.deepEqual(defaults.map(t=>[t.x,t.y]),[[day[2],orders[2]],[day[2],sales[2]]]);
  assert.deepEqual(await render({artifactIds:['a'],ys:[]}),defaults);
  const other=await render({artifactIds:['missing','series','matrix']});
  assert.deepEqual(other.map(t=>t.type),['scatter','heatmap']);assert.deepEqual(other[1].z,[[2,3]]);
  for(const id of ['series','sweep','transform']){
    const pair=await render({...selection,artifactIds:[id,'a']});
    assert.deepEqual(pair.map(t=>t.y),[[3,4],orders[2]]);
  }
  const explicit=[{x:[3,8],y:[2,1],name:'Group 01',line:{color:'#456789'}}];
  assert.deepEqual(await mcp({traces:explicit}),explicit);
  console.log('Kernel plot column selection PASS: invalid axes rejected before drawing; aliases, input order and default projections preserved.');
})().catch(error=>{console.error(error);process.exitCode=1;});
