'use strict';
// Production Kernel, Store and MCP dispatch; count calls at the renderer boundary.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const ctx={console,structuredClone};ctx.window=ctx;vm.createContext(ctx);
for(const file of ['data/artifact-store','data/model','scientific/display-runtime','host/studio-kernel-runtime','services/mcp-runtime']){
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
  // A single immutable table drives the grouped view: no copied coordinates from the caller.
  const put=(id,groups,ys,rowIds)=>store.upsert(D.createTable({id,name:id,rowIds,columns:[
    {key:'bucket',id:'g',name:'Store',dtype:'string',values:groups},
    {key:'day',id:'d',name:'Day',unit:'d',values:groups.map((_,i)=>groups.length-i)},
    {key:'sales',id:'s',name:'Sales',unit:'SGD',values:ys},
    {key:'fees',id:'f',name:'Fees',unit:'SGD',values:groups.map((_,i)=>i/10)}
  ]}));
  put('raw',['02','01','02','02','01'],[5,9,null,3,8],['a','z','e','h','q']);
  const input={artifactId:'raw',artifactRevision:store.artifactRevision('raw'),fingerprint:store.fingerprint('raw')};
  const pinned={artifactIds:['raw'],x:'day',ys:['sales'],artifactRevision:input.artifactRevision};
  const plain=await render(pinned);
  assert.equal(plain.length,1);assert.deepEqual(plain[0].meta.input,input);
  assert.equal(plain[0].meta.groupBy,undefined);assert.equal(plain[0].name,'Sales [SGD]');
  assert.deepEqual(plain[0].rowIds,['a','z','e','h','q']);
  assert.equal(renders.at(-1).layout.xaxis.title,'Day [d]');
  assert.equal(renders.at(-1).layout.yaxis.title,'Sales [SGD]');
  await assert.rejects(mcp({...pinned,artifactRevision:input.artifactRevision+1}),/revision/);
  await assert.rejects(render({traces:explicit,remember:true}),/revision/);
  const query={artifactIds:['raw'],x:'day',ys:['s','Sales'],groupBy:'Store',artifactRevision:input.artifactRevision,
    groupStyles:[{group:'01',y:'sales',color:'#1256aa',dash:'dash',width:2}],layout:{xaxis:{range:[0,6]}}};
  const before=structuredClone(store.get('raw')),grouped=await render(query),request=renders.at(-1);
  assert.deepEqual(grouped.map(t=>[t.meta.groupValue,t.x,t.y,t.rowIds]),[
    ['02',[5,3,2],[5,NaN,3],['a','e','h']],['01',[4,1],[9,8],['z','q']]]);
  assert.deepEqual(grouped[1].line,{color:'#1256aa',dash:'dash',width:2});
  assert.equal(grouped[0].meta.validCount,2);assert.equal(grouped[0].meta.rowCount,3);
  assert.equal(grouped[0].meta.y.unit,'SGD');assert.equal(grouped[1].meta.groupBy.id,'g');
  assert.deepEqual(grouped[0].meta.input,input);assert.equal(grouped[1].artifactId,'raw');
  assert.deepEqual(structuredClone(request.layout.xaxis),{range:[0,6],title:'Day [d]'});
  assert.equal(request.layout.yaxis.title,'Sales [SGD]');
  assert.deepEqual(await mcp({...query,groupBy:'g',ys:['sales'],x:'Day'}),JSON.parse(JSON.stringify(grouped)));
  const multiple=await K.call('plot.render',{...query,ys:['fees','sales']},{source:'ai-agent'});
  assert.deepEqual(structuredClone(multiple.map(t=>[t.meta.groupValue,t.meta.y.key])),[['02','sales'],['02','fees'],['01','sales'],['01','fees']]);
  assert.equal(new Set(multiple.map(t=>t.seriesId)).size,4);assert.equal(multiple[2].seriesId,grouped[1].seriesId);
  assert.equal(ctx.DKDSScientificDisplay.sampleTrace(grouped[0]).points.filter(p=>p.gap).length,1);
  assert.deepEqual(structuredClone(store.get('raw')),before);
  const typed=['01','1',1,true,'true',null,'','(missing)','__proto__','/A','A','01'];
  put('typed',typed,typed.map((_,i)=>String(i)));
  const distinct=await mcp({artifactIds:['typed'],x:'d',ys:['s'],groupBy:'bucket'});
  assert.deepEqual(distinct.map(t=>t.meta.groupValue),typed.slice(0,-1));
  assert.equal(new Set(distinct.map(t=>t.seriesId)).size,11);
  assert.deepEqual(distinct[0].rowIds,['row:0','row:11']);assert.deepEqual(distinct[0].y,[0,11]);
  assert.deepEqual(distinct[10].rowIds,['row:10']);assert(distinct[10].mode.includes('markers'));
  put('many',Array.from({length:65},(_,i)=>i),Array(65).fill(1));
  put('bad',['ok',{}],[1,2]);put('mixed',['ok','ok'],[1,'wrong']);put('empty',['ok'],[null]);
  const last=renders.length,base={artifactIds:['raw'],x:'d',ys:['s'],groupBy:'g'};
  for(const run of [render,mcp]){
    for(const invalid of [
      {x:null},{x:'g'},{ys:['g']},{ys:['d']},{ys:[]},{groupBy:''},{groupBy:[]},{groupBy:null},{groupBy:'??'},
      {artifactIds:['a','raw']},{artifactIds:['series']},{artifactIds:['missing']},{artifactIds:[]},
      {artifactIds:['c'],x:'day',ys:['orders'],groupBy:'Sales'},
      {artifactIds:['many']},{artifactIds:['bad']},{artifactIds:['mixed']},{artifactIds:['empty']},
      {traces:[]},{traces:[{x:[1],y:[2]}]},{artifactRevision:input.artifactRevision+1},
      {layout:{xaxis:{range:[2,2]}}},{layout:{yaxis:{range:[0,'1']}}},{layout:{xaxis:{type:'category'}}},
      {groupStyles:null},{groupStyles:{}},{groupStyles:[null]},{groupStyles:[{group:1,y:'sales',color:'#0380f1'}]},
      {groupStyles:[{group:'01',y:'fees',width:3}]},{groupStyles:[{group:'01',y:'s',width:0}]},
      {groupStyles:[{group:'01',y:'s',color:'url(#x)'}]},{groupStyles:[{group:'01',y:'s',dash:'bad'}]},
      {groupStyles:[{group:'01',y:'s',x:[999]}]},{groupStyles:[...query.groupStyles,{group:'01',y:'s',width:3}]}
    ]){
      await assert.rejects(run({...base,...invalid}));
      assert.equal(renders.length,last,'Bad group/axis/style must not redraw a plot.');
    }
    await assert.rejects(run({artifactIds:['raw'],x:'d',ys:['s'],groupStyles:[]}));
    assert.equal(renders.length,last);
  }
  assert.equal(store.artifactRevision('raw'),input.artifactRevision);
  assert.deepEqual(structuredClone(store.get('raw')),before);
  const duplicate=D.createTable({id:'duplicate',rowIds:['source:8','source:3','source:4','source:5'],
    columns:[
      {id:'bucket:id',key:'bucket',name:'Series',values:['A',null,'A',null]},
      {id:'x:id',key:'x',name:'Time',values:[0,0,2,1]},
      {id:'y:1',key:'v1',name:'Series',values:[0,1,null,0]},
      {id:'y:2',key:'v2',name:'Series',values:[4,3,0,8]}
    ]});
  store.upsert(duplicate);
  const labels={artifactIds:['duplicate'],x:'x:id',groupBy:'bucket:id',ys:['y:2','y:1'],
    groupStyles:[{group:null,y:'y:1',width:1}]};
  const dup=await render(labels);
  assert.deepEqual(dup.map(t=>[t.meta.groupValue,t.meta.y.id,t.rowIds,t.x,t.y]),[
    ['A','y:1',['source:8','source:4'],[0,2],[0,NaN]],['A','y:2',['source:8','source:4'],[0,2],[4,0]],
    [null,'y:1',['source:3','source:5'],[0,1],[1,0]],[null,'y:2',['source:3','source:5'],[0,1],[3,8]]
  ]);
  assert.equal(new Set(dup.map(t=>t.name)).size,4);assert.equal(dup[2].line.width,1);
  assert.deepEqual(ctx.DKDSScientificDisplay.sampleTrace(dup[0]).points.map(p=>p.rowId).join(','),'source:8');
  assert.deepEqual((await mcp(labels)).map(t=>t.meta.seriesId),dup.map(t=>t.seriesId));
  const countBeforeAmbiguous=renders.length;
  await assert.rejects(render({...labels,groupBy:'Series'}),/ambiguous/);
  await assert.rejects(mcp({...labels,ys:['Series']}),/ambiguous/);
  assert.equal(renders.length,countBeforeAmbiguous);
  const rows=32768;
  put('limit',Array.from({length:rows},(_,i)=>i%32),Array(rows).fill(0));
  const limit=await render({...base,artifactIds:['limit'],ys:['f','s']});
  assert.equal(limit.length,64);assert.equal(limit.reduce((n,t)=>n+t.meta.validCount,0),65536);
  assert.equal(limit.at(-1).rowIds.at(-1),'row:32767');
  put('over',Array(rows+1).fill('a'),Array(rows+1).fill(0));
  const countAtLimit=renders.length;
  await assert.rejects(mcp({...base,artifactIds:['over'],ys:['f','s']}),/65536/);
  assert.equal(renders.length,countAtLimit);
  console.log('Grouped Kernel plot PASS: typed groups, style by identity, order, row lineage, gaps, guards, MCP/AI parity.');
  console.log('Kernel plot column selection PASS: invalid axes rejected before drawing; aliases, input order and default projections preserved.');
})().catch(error=>{console.error(error);process.exitCode=1;});
