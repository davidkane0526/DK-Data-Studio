'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{createHash}=require('node:crypto');
const probe=require('./tauri-top-preruntime-probe.cjs'),{aggregate}=require('./stage-tauri-top-aggregate.cjs');
test('aggregate exact authored assets preserves individual script bytes, parser placement and layer order',()=>{
 const read=p=>fs.readFileSync(p.slice(1),'utf8').replace(/\r\n/g,'\n');
 let bootstrap;
 const html=read('/src/plugin-window/index.html').replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>/gi,'')
     .replace(/<script>([\s\S]*?)<\/script>/g,(_,body)=>{assert.equal(bootstrap,undefined);bootstrap=body;return '<script src="tauri-bootstrap-1.js"></script>';});
 const css=read('/src/core.css'),plan=probe.planResources(html,css);
 const stage=require('./stage-tauri-top-phase-benchmark.cjs');
 const patched=new Map(plan.scripts.slice(0,-1).map((p,i)=>[p,probe.patchScript(i===0?bootstrap:p==='/src/core/host/tauri-activity-child-host.js'?stage.childOwnerBridge(read(p)):p==='/src/core/host/tauri-appearance-host.js'?stage.appearanceBridge(read(p)):read(p),i,plan)]));
 const runtime=stage.child(read(plan.scripts.at(-1)));
 const get=p=>patched.has(p)?patched.get(p):p===plan.scripts.at(-1)?runtime:read(p);
 const result=aggregate(html,get),manifest=result.manifest;
 assert.equal(manifest.classicCount,52);assert.equal(manifest.layerCount,37);assert.equal(manifest.deferredCount,1);
 assert.equal((result.html.match(/<script\b[^>]*src=|<link\b[^>]*href=/g)||[]).length,1);
 assert.equal(manifest.scriptSha256.length,52);
 const digest=s=>createHash('sha256').update(s).digest('hex');
 assert.deepEqual(manifest.scriptSha256,[...patched.values()].map(digest));assert.equal(manifest.htmlSha256,digest(result.html));
 const full=aggregate(html,get,true),moduleTag='<script type="module" data-dkds-fixture-runtime="1">'+runtime+'</script>';
 assert.equal(full.html,result.html.replace('<script defer src="./runtime.js"></script>',()=>moduleTag));
 assert.equal(full.manifest.inlineRuntime,true);assert.equal(full.manifest.runtimeSha256,digest(runtime));assert.deepEqual(full.manifest.scriptSha256,manifest.scriptSha256);assert.deepEqual(full.manifest.cssSha256,manifest.cssSha256);
 assert.equal((full.html.match(/<script\b[^>]*src=|<link\b[^>]*href=/g)||[]).length,0);
 assert.throws(()=>aggregate(html,p=>p===plan.scripts.at(-1)?runtime.replace('start();','void document.currentScript;start();'):get(p),true),/module semantics/);
 assert.throws(()=>aggregate(html,p=>p===plan.scripts.at(-1)?runtime.replace('start();','import(\"./other.js\");start();'):get(p),true),/module semantics/);
 const inline=[...result.html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
 for(const script of inline)assert.doesNotThrow(()=>new Function(script));
 const core=result.html.match(/<style data-dkds-fixture-style="0">([\s\S]*?)<\/style>/)[1];
 let cursor=0;
 const imports=[...css.matchAll(/@import\s+url\("([^"]+)"\)\s+layer\(([^)]*)\);/g)];
 for(let i=0;i<imports.length;i++){
  const expected='@layer '+imports[i][2]+' {\n'+read(plan.imports[i])+'\n}';
  const at=core.indexOf(expected,cursor);assert.ok(at>=cursor);cursor=at+expected.length;
 }
 assert.equal(result.html.match(/<style data-dkds-fixture-style="1">([\s\S]*?)<\/style>/)[1],read(plan.styles[1]));
 assert.throws(()=>aggregate(html,p=>p===plan.imports[0]?get(p)+'\na{background:url("../private.png")}':get(p)),/rebasing/);
 assert.throws(()=>aggregate(html,p=>p===plan.scripts[1]?get(p)+'\nvoid document.currentScript;':get(p)),/semantics/);
 assert.throws(()=>aggregate(html,p=>p===plan.scripts[1]?get(p)+'\n// <\/script>':get(p)),/semantics/);
 assert.throws(()=>aggregate(html.replace('<script defer src="./runtime.js"></script>','<script src="./runtime.js"></script>'),get));
});
