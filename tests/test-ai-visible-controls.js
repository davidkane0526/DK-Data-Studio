// Headless registration/transport contract. Geometry, hit tests and the motion
// itself are verified in Chromium by tools/quality/ai-visible-controls.cjs.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=name=>fs.readFileSync(name,'utf8');
const c={console,structuredClone,setTimeout,clearTimeout,performance,URLSearchParams};
c.window=c;vm.createContext(c);
for(const file of ['src/product/native-analysis-policy.js','src/core/host/ai-window-actions.js','src/core/host/ai-control-geometry.js','src/core/host/studio-kernel-runtime.js','src/core/services/mcp-runtime.js'])vm.runInContext(read(file),c);
const row=c.DKDSKernel.get('ui.controls.tree');
assert.ok(row?.readOnly);assert.equal(row.domain,'ui');assert.equal(row.mcpName,'dkds_ui_controls_tree');
assert.equal(row.inputSchema.additionalProperties,false);assert.equal(row.inputSchema.properties.limit.maximum,300);
assert.equal(c.DKDSMcpRuntime.tools().filter(t=>t.name===row.mcpName).length,1);
assert.equal(c.DKDSKernel.list({domain:'ui'}).some(t=>/coordinate.*click|click.*coordinate|click_at/i.test(t.id)),false);
const mobile=require('../tools/mobile/generate-ai-stage');
// Git for Windows checks this tracked TypeScript wrapper out with CRLF.
assert.ok(read(mobile.target).replace(/\r\n/g,'\n')===mobile.build(),'Android must ship the same visual owner as the page');
const hit=[];
c.DKDSAiPresence={run:(id,_args,readOnly,run,source)=>{hit.push([id,readOnly,source]);return run();}};
(async()=>{
 const res=await c.DKDSMcpRuntime.handle(JSON.stringify({id:42,jsonrpc:'2.0',method:'resources/read',params:{uri:'dkds://kernel'}}));
 assert.ok(res.result.contents[0].text.includes('DK Data Studio Kernel'));
 assert.deepEqual(hit,[['kernel.describe',true,'mcp-resource']]);
 await c.DKDSKernel.call('kernel.describe',{}, {source:'ai-agent'});assert.equal(hit.at(-1)[2],'ai-agent');
 await c.DKDSKernel.call('kernel.describe',{}, {source:'user-interface'});assert.equal(hit.length,2);
 console.log('AI visible controls: shared read-only descriptor, source attribution, generated mobile owner and no coordinate-click capability PASS');
})().catch(e=>{console.error(e);process.exitCode=1;});
