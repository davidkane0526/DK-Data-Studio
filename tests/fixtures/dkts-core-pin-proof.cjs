'use strict';
// Same committed-file digest as DKTS tools/core-source-integrity.cjs.
// This is proof-only; the official DKTS pin updater independently verifies it.
const path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),git=(args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024});
const ignored=new Set(['.git','node_modules','dist','.expo','.gradle','.cache','coverage','build']),generated=new Set(['assets/dkds-icon.png','mobile/assets/adaptive-icon.png','mobile/assets/icon.png','src/generated/dkds-sdk-export.zip','src/generated/plugin-index.js','src/generated/runtime/app.js','src/generated/runtime/plugin-kernel.js','src/generated/runtime/ui-infrastructure.js','src/generated/sdk-authoring-reference.js']);
const isGenerated=rel=>generated.has(rel)||rel==='src/generated/plugins'||rel.startsWith('src/generated/plugins/')||rel==='src/generated/document-reader'||rel.startsWith('src/generated/document-reader/');
const commit=git(['rev-parse','HEAD']).trim();assert.match(commit,/^[0-9a-f]{40}$/);
const rows=git(['ls-tree','-rz','--full-tree',commit]).split('\0').filter(Boolean).map(line=>{const m=/^100(?:644|755) blob ([0-9a-f]{40})\t(.+)$/.exec(line);assert.ok(m,'DKDS pin contains non-file entry: '+line);return [m[2],m[1]];});
assert.ok(!rows.some(([rel])=>isGenerated(rel)||rel.split('/').some(p=>ignored.has(p))),'DKDS pin tracks an excluded output');
const digest=crypto.createHash('sha256').update(JSON.stringify(rows.sort(([a],[b])=>a<b?-1:a>b?1:0))).digest('hex'),version=require('../../package.json').version;
console.log('DKTS EXACT CORE PIN PROOF: '+JSON.stringify({commit,version,sourceTreeSha256:digest,fileCount:rows.length}));
