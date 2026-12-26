'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted disposable result only.');
const out=path.resolve(process.argv[2]),load=kind=>JSON.parse(fs.readFileSync(path.join(out,kind+'.json'),'utf8')).stages;
const electron=load('electron'),tauri=load('tauri'),conditions=[],findings=[];
assert.deepEqual(electron.map(x=>x.stage),['shell','manage','plugins','data-center','workbench']);
assert.deepEqual(tauri.map(x=>x.stage),electron.map(x=>x.stage));
for(const [i,e] of electron.entries()){
 const t=tauri[i],stage=e.stage;
 for(const field of ['viewport','dpr','lang','darkSystem','pngSize'])if(JSON.stringify(e[field])!==JSON.stringify(t[field]))conditions.push({stage,field,electron:e[field],tauri:t[field]});
 if(e.native.dpi!==t.native.dpi)conditions.push({stage,field:'dpi',electron:e.native.dpi,tauri:t.native.dpi});
 if(e.window!==t.window)findings.push({stage,control:'actual host window',field:'main/child',electron:e.window,tauri:t.window});
 for(const key of new Set([...Object.keys(e.controls),...Object.keys(t.controls)])){
  for(const field of ['visible','box','label','color','background','disabled']){
   const a=e.controls[key]?.[field],b=t.controls[key]?.[field];
   if(JSON.stringify(a)!==JSON.stringify(b))findings.push({stage,control:key,field,electron:a??null,tauri:b??null});
  }
 }
}
const result={scope:'Actual immutable signed installed applications, measured native WebView client pixels; no application code modifications. Supported disposable loopback inspection only.',sameCaptureConditions:conditions.length===0,conditions,findings,electron,tauri};
fs.writeFileSync(path.join(out,'comparison.json'),JSON.stringify(result,null,2),{flag:'wx'});
console.log('Captured both actual signed hosts; measured visual deltas: '+findings.length+'. Matched conditions: '+String(result.sameCaptureConditions)+'. This is not a screenshot equality or full application parity claim.');
if(conditions.length!==0)process.exitCode=1;
