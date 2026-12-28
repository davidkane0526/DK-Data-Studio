'use strict';
// Static end-to-end proof fixture routing sanity check BEFORE costly hosted
// Windows compilation. This is not actual native run or authorization.
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
const outer=read('src-tauri/src/mcp_ipc.rs'),inner=read('src-tauri/src/mcp_peer_scoped_status_product.rs');
const js=read('scripts/smoke-tauri-paired-run-product-branded.js'),ps=read('scripts/prove-tauri-native-scoped-run-branded.ps1');
const outerChecks=[...outer.matchAll(/if (?:crate::lan_project_native::paired_run_branded_fixture_root\(&app\)\.is_some\(\)&&)?matches!\(probe\.as_str\(\),([^\n]+)\)\{/g)].map(m=>m[1]);
const allOuter=new Set(outerChecks.flatMap(x=>[...x.matchAll(/"([^"]+)"/g)].map(m=>m[1])));
const brandOuter=outerChecks.find(x=>x.includes('peer-brand-standing-ready'));
assert(brandOuter&&outer.includes('#[cfg(all(windows,feature="paired-run-product-branded-proof"))]'));
const scopedArm=name=>inner.includes('"'+name+'"=>')||inner.includes('"'+name+'" if ');
for(const m of js.matchAll(/probe\('(peer-[a-z-]+)'\)/g)){
 assert(allOuter.has(m[1]),'outer fixture route missing '+m[1]);assert(scopedArm(m[1]),'scoped fixture route missing '+m[1]);
}
// The dynamic busyWindow+1/n expression emits exactly these six literals.
// Request marker may be polled before purpose exists; it must route directly
// to the strict hosted fixture, never the generic MCP status.running fallback.
for(const n of [1,2])for(const suffix of ['request','started','finished']){
 const name='peer-brand-busy-'+n+'-'+suffix,file='brand-busy-'+n+'-'+suffix;
 assert(brandOuter.includes('"'+name+'"'),'missing strict branded outer route '+name);
 assert(inner.includes('"'+name+'" if branded&&project_provider=>'),'missing provider-only scoped route '+name);
 assert(inner.includes('root.join("'+file+'")'),'incorrect fixed marker path '+file);
 assert(ps.includes("'"+file+"'"),'harness missing exact fixed marker '+file);
}
for(const part of ["'peer-brand-busy-'+(busyWindow+1)+'-request'","'peer-brand-busy-'+n+'-started'","'peer-brand-busy-'+n+'-finished'"])
 assert(js.includes(part),'renderer busy route shape changed '+part);
assert(outer.indexOf('paired_run_branded_fixture_root(&app)')<outer.indexOf('Native MCP fixture not running.'));
assert(inner.includes('if proof_root(app)?.as_deref()!=Some(root)'));
// Exact disposable plugin version must match both private witness counts
// and renderer checks; fail before costlier Windows compilation if stale.
const host=read('src/app/modules/paired-routine-native-host.js');
const mounted=[...host.matchAll(/row\.request\.version==='(0\.8\.9\d{3})'/g)].map(m=>m[1]);
const selected=[...js.matchAll(/\.version==='(0\.8\.9\d{3})'/g)].map(m=>m[1]);
assert.equal(mounted.length,2);assert.equal(selected.length,2);assert.deepEqual(mounted,selected);
for(const name of ['peer-brand-time-first-archive-ready','peer-brand-time-partial-request','peer-brand-time-partial-ready']){
 assert(brandOuter.includes('"'+name+'"'),'strict bounded outer time route '+name);
 assert(inner.includes('"'+name+'" if branded&&project_provider=>'),'strict provider-only time route '+name);
 assert(ps.includes("'"+name.slice(5)+"'"),'fixed time harness marker '+name);
}
assert(js.includes('exactTimeData')&&ps.includes('smu-time-system,dc-point-by-point')&&ps.includes('SMU 固定偏置时间测试 (ME1)'));
console.log('PASS exact hosted branded proof outer+inner fixed marker routing, isolated provider guard, all renderer literal probes and both busy windows (static).');

// Actually execute the proof's exact local original-range checker through
// both finite known DO/RD shapes BEFORE Windows builds. In particular a
// lexical shadow of the real raw(id) helper must be caught here, not CI.
(async()=>{
 const start=js.indexOf(' async function exactTimeData('),end=js.indexOf('\n try{',start);
 assert(start>=0&&end>start,'time source checker missing');
 const checker=js.slice(start,end).trim();
 const data=(mode,corrupt=false)=>{
  const stop=mode==='RD',times=stop?[0.05]:[0.05,0.17],repeat=v=>times.map(()=>v);
  const fields={timeS:times,drainCurrentA:stop?[1e-9]:[1e-9,2e-9],drainVoltageV:repeat(0.1),gateVoltageV:repeat(0),gateCurrentA:repeat(0),
   source:repeat('4200A-KXCI-'+mode),measurementCompleteness:repeat(stop?'partial':'complete'),
   rawKxciResponses:times.map((t,i)=>JSON.stringify({timestamp:String(t),V1:'N0.1',I1:i?'N2E-9':'N1E-9',V2:'N0',I2:corrupt?'N9':'N0'})),measurementOrder:repeat(JSON.stringify(['V1','I1','V2','I2']))};
  return {total:times.length,nextOffset:null,source:'kxci-native-acquisition',timeOrigin:'instrument',scope:{pageKind:'time',savedColumns:['timeS','drainCurrentA'],timeSignals:['Id']},settings:{timing:{mode:'native-fixed'}},columns:Object.entries(fields).map(([key,values])=>({key,values}))};
 };
 const row={id:'fixture-run',artifactIds:['fixture-table']};
 function check(mode,corrupt=false){
  const raw=async id=>{assert.equal(id,'fixture-table');return {metadata:{dktsScope:{pageKind:'time'}}};};
  const ask=async(name,args)=>{assert.equal(name,'run_data');assert.equal(args.artifactId,'fixture-table');return data(mode,corrupt);};
  return new Function('raw','ask','stable','assert','return ('+checker+');')(raw,ask,JSON.stringify,assert)(row,mode);
 }
 assert.deepEqual(await check('DO'),{tables:1,count:2});
 assert.deepEqual(await check('RD'),{tables:1,count:1});
 await assert.rejects(check('RD',true),/exact full original per-port literals/);
 console.log('PASS actual proof-local DO/RD source checker, including rejected changed omitted literal.');
})().catch(e=>{console.error(e);process.exitCode=1;});
