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
assert(outer.includes('probe.strip_prefix("peer-brand-recovery-witness:")')&&inner.includes('action.strip_prefix("peer-brand-recovery-witness:")'));
assert(outer.includes('h.len()==64')&&inner.includes('hash.len()!=64'));
assert(js.includes('peer-brand-recovery-witness:')&&ps.includes('brand-recovery-before-archive-ack'));
assert(ps.includes('Restart-OwnedProvider')&&ps.includes('Read-MatchingPrefix')&&ps.includes('afterLog[$beforeLog.Length+40] -ne 13'));

// The signed disposable fixture version must agree in both renderer
// assertions and both private subscription counts. It is not an auth token.
const host=read('src/app/modules/paired-routine-native-host.js');
const mounted=[...host.matchAll(/row\.request\.version==='(0\.8\.9\d{3})'/g)].map(m=>m[1]);
const selected=[...js.matchAll(/\.version==='(0\.8\.9\d{3})'/g)].map(m=>m[1]);
assert.equal(mounted.length,2,'expected two independent private witness counts');
assert.equal(selected.length,2,'expected both selected version assertions');
assert.deepEqual(mounted,selected,'private witness must count the actual signed disposable version');

console.log('PASS exact hosted branded proof outer+inner fixed marker routing, isolated provider guard, all renderer literal probes and both busy windows (static).');
