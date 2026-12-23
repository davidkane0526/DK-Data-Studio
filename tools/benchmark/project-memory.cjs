'use strict';
// Usage: node --expose-gc tools/benchmark/project-memory.cjs [source-checkout]
// Independent processes per metric; GC before both retained samples. Dirty "after"
// is the allocation at return, not an OS-wide high-water measurement.
const {execFileSync}=require('node:child_process'),path=require('node:path'),os=require('node:os');
const {performance}=require('node:perf_hooks');
const root=path.resolve(process.argv[2]||path.resolve(__dirname,'../..'));
const {DKDS_MEMORY_CASE:scenario}=process.env;
if(!scenario){
  const rows={};for(const s of ['history','nohistory','dirty']){
    rows[s]=Array.from({length:3},()=>JSON.parse(execFileSync(process.execPath,['--expose-gc',__filename,root],{encoding:'utf8',env:{...process.env,DKDS_MEMORY_CASE:s}})));
  }
  console.log(JSON.stringify({runtime:process.version,platform:os.platform(),arch:os.arch(),rows:65536,columns:8,edits:5,results:rows},null,2));
}else (async()=>{
  const f=require('../../tests/helpers/project-memory-host.cjs')(root,Array.from({length:8},(_,i)=>({id:'c'+i,key:'c'+i,dtype:'float64',values:Array.from({length:65536},(_,j)=>j*0.125+i*0.001)})));
  const mb=n=>+(n/1048576).toFixed(3),mem=()=>{global.gc();return process.memoryUsage();};
  const before=mem(),started=performance.now();
  if(scenario==='dirty'){
    await f.tabs.refreshProjectDirty(f.tab);const ms=performance.now()-started,after=process.memoryUsage(),retained=mem();
    console.log(JSON.stringify({ms:+ms.toFixed(2),heapAtReturnMiB:mb(after.heapUsed-before.heapUsed),retainedHeapMiB:mb(retained.heapUsed-before.heapUsed),dirty:f.tab.dirty}));
  }else{
    for(let i=0;i<5;i++)f.api.transactColumn(f.api.columnBuffer(f.id,'c0'),draft=>{draft[i]+=123;},{history:scenario==='history'});
    const ms=performance.now()-started,after=mem();
    console.log(JSON.stringify({ms:+ms.toFixed(2),retainedHeapMiB:mb(after.heapUsed-before.heapUsed),retainedArrayBufferMiB:mb(after.arrayBuffers-before.arrayBuffers),historyCount:f.tab.history.snapshot().past.length,last:f.api.readColumnRange(f.id,'c0',{start:4,limit:1}).values[0]}));
  }
  f.dispose();
})().catch(error=>{console.error(error);process.exitCode=1;});
