'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert');
const root=path.resolve(__dirname,'..');
const context={console,structuredClone,ArrayBuffer,Float64Array,Date,Math,JSON,Number,String,Array,Object,Map,Set,WeakMap};context.window=context;context.globalThis=context;vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root,'src/core/data/artifact-store.js'),'utf8'),context,{filename:'artifact-store.js'});vm.runInContext(fs.readFileSync(path.join(root,'src/core/data/model.js'),'utf8'),context,{filename:'model.js'});
vm.runInContext(fs.readFileSync(path.join(root,'src/core/data/statistics.js'),'utf8'),context,{filename:'statistics.js'});
const D=context.DKDSData,table=D.createTable({id:'table:kernel',name:'Kernel table',columns:[{id:'cx',key:'x',name:'X',dtype:'float64',values:[0,1,2,3]},{id:'cy',key:'y',name:'Y',dtype:'float64',values:[10,11,12,13]}]}),store=D.createStore([table]);
let fullGets=0;const artifacts={...store,get(id){fullGets+=1;return store.get(id);},listMetadata:o=>store.listMetadata(o),columnMetadata:id=>store.columnMetadata(id),readColumnRange:(id,ref,o)=>store.readColumnRange(id,ref,o)};
vm.runInContext(fs.readFileSync(path.join(root,'src/core/host/studio-kernel-runtime.js'),'utf8'),context,{filename:'kernel.js'});context.DKDSKernel.configure({artifacts:()=>artifacts});
(async()=>{
 const listed=await context.DKDSKernel.call('data.artifacts.list',{includeTransient:true});assert.strictEqual(fullGets,0,'Kernel metadata listing must not hydrate full Artifacts.');assert.strictEqual(listed[0].columns.length,2);assert(!('values' in listed[0].columns[0]));
 const columns=await context.DKDSKernel.call('data.artifacts.columns',{id:table.id});assert.strictEqual(columns[1].key,'y');assert.strictEqual(fullGets,0);
 const range=await context.DKDSKernel.call('data.artifacts.column-range',{id:table.id,column:'y',start:1,limit:2});assert.deepStrictEqual(Array.from(range.values),[11,12]);assert.strictEqual(range.totalLength,4);assert.strictEqual(fullGets,0);
 const preview=await context.DKDSKernel.call('data.artifacts.preview',{id:table.id,limit:2});assert.strictEqual(fullGets,0,'DataTable preview must use bounded column ranges instead of get().');assert.deepStrictEqual(Array.from(preview.rows,r=>[r.x,r.y]),[[0,10],[1,11]]);assert.strictEqual(preview.truncated,true);
 await assert.rejects(context.DKDSKernel.call('data.artifacts.preview',{artifactId:table.id},{source:'mcp'}),/unknown argument artifactId; missing id/,'MCP calls must name a wrong argument instead of returning null.');
 // The default CSV importer keeps untyped cells as strings. Blanks are
 // missing observations, not measured zeros, and identifiers stay text.
 const sample=D.createTable({id:'batch:source',name:'Batch',columns:[
   {id:'n',key:'signal',unit:'A',values:[0,NaN,3,NaN,6]},
   {id:'e',key:'offline',unit:'mA',values:[NaN,NaN,NaN,NaN,NaN]},
   {id:'t',key:'text',dtype:'string',values:['','  ','0','3','6']},
   {id:'s',key:'code',dtype:'string',values:['01','02','N/A','NaN','CLAMP']}
 ]});
 store.add(sample);
 const stats=(args={},source='mcp')=>context.DKDSKernel.call('data.artifacts.stats',{id:sample.id,...args},{source});
 const measured=await stats(),[signal,empty,decimals,code]=measured.columns.map(c=>c.stats);
 assert.strictEqual(decimals.mean,3);assert.strictEqual(decimals.numericText,3);assert.strictEqual(decimals.missing,2);
 assert.strictEqual(code.finite,0);assert.strictEqual(code.nonNumeric,5);
 assert.strictEqual(empty.count,5);assert.strictEqual(empty.missing,5);assert.strictEqual(empty.mean,null);
 assert.deepStrictEqual([signal.min,signal.max,signal.median,signal.mean,signal.std],[0,6,3,3,3]);
 for(const s of [signal,empty,decimals,code])assert.strictEqual(s.count,s.finite+s.missing+s.nonNumeric+s.nonFinite);
 const approved={id:sample.id,artifactRevision:store.artifactRevision(sample.id),fingerprint:store.fingerprint(sample.id)};
 assert.strictEqual(measured.input.artifactId,sample.id);assert.strictEqual(measured.input.artifactRevision,approved.artifactRevision);
 assert.strictEqual(measured.input.fingerprint,approved.fingerprint);assert.strictEqual(measured.artifactRevision,approved.artifactRevision);
 assert.strictEqual(measured.columns[1].unit,'mA');assert.strictEqual(measured.columns[2].dtype,'string');
 assert.deepStrictEqual(await stats(approved,'ai-agent'),measured);
 assert.strictEqual(fullGets,0,'Statistics must not clone a whole DataTable.');
 const changed=D.createTable({...sample,columns:[{key:'other',values:[8]}]});
 // Another project can reuse both the visible ID and a Store-local stamp.
 const reopened=D.createStore([table,changed]);
 assert.strictEqual(reopened.artifactRevision(sample.id),approved.artifactRevision);
 context.DKDSKernel.configure({artifacts:()=>reopened});
 await assert.rejects(stats(approved),/fingerprint changed/);
 context.DKDSKernel.configure({artifacts:()=>artifacts});
 store.upsert(changed);
 await assert.rejects(stats(approved),/revision changed/);
 await assert.rejects(stats({fingerprint:approved.fingerprint},'ai-agent'),/fingerprint changed/);
 await assert.rejects(stats({artifactRevision:String(store.artifactRevision(sample.id))}),/revision changed/);
 // Large records cross the Store limit. A displayed column name can also
 // coincide with a different column ID; only the position is unambiguous.
 const size=65539,values=Array.from({length:size},(_,i)=>i);
 store.add(D.createTable({id:'batch:large',columns:[
   {id:'one',key:'a',name:'two',values},{id:'two',key:'b',values:values.map(i=>i?NaN:7)}
 ]}));
 const readRange=artifacts.readColumnRange,ranges=[];
 artifacts.readColumnRange=(id,column,options)=>{ranges.push([column,options.start,options.limit]);return readRange(id,column,options);};
 const large=await stats({id:'batch:large'});
 assert.strictEqual(large.columns[0].stats.count,size);assert.strictEqual(large.columns[0].stats.median,32769);
 assert.strictEqual(large.columns[1].stats.finite,1);assert.strictEqual(large.columns[1].stats.mean,7);
 assert.strictEqual(large.columns[1].stats.missing,size-1);assert.strictEqual(fullGets,0);
 assert(ranges.length>=4&&ranges.every(([,start,limit])=>limit>0&&limit<=65536&&start+limit<=size));
 assert(JSON.stringify(large).length<2048,'Never include raw input rows in statistics.');
 for(const corruption of [null,{version:0},{artifactRevision:-1},{bufferRevision:0},{dtype:'text'},{length:0},{values:[]},{owner:{columnId:'wrong'}}]){
   artifacts.readColumnRange=(...args)=>corruption&&{...readRange(...args),...corruption};
   await assert.rejects(stats({id:'batch:large'}),/range changed/);
 }
 artifacts.readColumnRange=readRange;
 const curve=D.createSeries({id:'curve',x:[1,2,3],y:[null,0,8],yUnit:'nA'});
 store.add(curve);const series=await stats({id:curve.id});
 assert.strictEqual(series.y.mean,4);assert.strictEqual(series.y.missing,1);assert.strictEqual(series.yUnit,'nA');
 const matrix=D.createMatrix({id:'grid',x:[0,1],y:[0,1],z:[[null,0],[2,4]],valueUnit:'K'});
 store.add(matrix);const grid=await stats({id:matrix.id});
 assert.strictEqual(grid.z.mean,2);assert.strictEqual(grid.z.missing,1);assert.strictEqual(grid.valueUnit,'K');
 const mixed=D.statistics.numeric([NaN,null,undefined,' ',true,false,{},[],Infinity,-Infinity,'0xFF','1e-3','-2.5','NaN']);
 assert.deepStrictEqual([mixed.finite,mixed.missing,mixed.nonNumeric,mixed.nonFinite,mixed.numericText],[2,4,6,2,2]);
 const high=D.statistics.numeric([Number.MAX_VALUE,Number.MAX_VALUE]);
 assert.strictEqual(high.mean,Number.MAX_VALUE);assert.strictEqual(high.median,Number.MAX_VALUE);assert.strictEqual(high.std,0);
 const tinySpread=D.statistics.numeric(new Float64Array([1e16,1e16+2]));
 assert.strictEqual(tinySpread.std,Math.SQRT2);
 assert.strictEqual(D.statistics.numeric([1e12-1,1e12,1e12+1]).std,1);
 assert(Math.abs(D.statistics.numeric([-1e17,1,1e17]).mean-1/3)<1e-15);
 assert.strictEqual(D.statistics.numeric([-Number.MAX_VALUE,Number.MAX_VALUE]).std,null);
 console.log('v3.68.78 Kernel/MCP metadata + bounded table preview path passed.');
})().catch(err=>{console.error(err?.stack||err);process.exit(2);});
