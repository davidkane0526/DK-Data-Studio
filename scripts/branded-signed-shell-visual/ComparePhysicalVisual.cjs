'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted disposable only');
const out=path.resolve(process.argv[2]),read=k=>JSON.parse(fs.readFileSync(path.join(out,k+'-uia.json'),'utf8').replace(/^\uFEFF/,'')),e=read('electron'),t=read('tauri');
const stages=['shell','manage','plugins','data-center'],conditions=[],findings=[];
for(const host of [e,t]){
 assert.deepEqual(host.stages.map(r=>r.stage).filter(stage=>stage!=='presentation'),stages);
 assert(host.stages.filter(r=>r.stage==='presentation').length<=1);
}
const eView=e.stages.some(r=>r.stage==='presentation'),tView=t.stages.some(r=>r.stage==='presentation');
if(eView!==tView)findings.push({stage:'presentation',control:'unique actual page view action',field:'present',electron:eView,tauri:tView});
const sharedStages=['shell',...(eView&&tView?['presentation']:[]),'manage','plugins','data-center'];
function semantic(rows){return rows.map(r=>({label:r.label,type:r.type,enabled:r.enabled,box:r.box})).sort((a,b)=>a.type.localeCompare(b.type)||a.label.localeCompare(b.label)||a.box[1]-b.box[1]||a.box[0]-b.box[0]);}
for(const stage of sharedStages){
 const a=e.stages.find(r=>r.stage===stage),b=t.stages.find(r=>r.stage===stage);
 for(const [label,x,y] of [['client',a.native.client,b.native.client],['dpi',a.native.dpi,b.native.dpi],['language',a.language,b.language]])if(JSON.stringify(x)!==JSON.stringify(y))conditions.push({stage,label,electron:x,tauri:y});
 for(const [kind,row] of [['electron',a],['tauri',b]]){
  const img=fs.readFileSync(path.join(out,kind+'-uia-'+stage+'.png'));
  assert.equal(img.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.deepEqual([img.readUInt32BE(16),img.readUInt32BE(20)],row.native.client);
 }
 if(a.window!==b.window)findings.push({stage,control:'window route',field:'main/child',electron:a.window,tauri:b.window});
 for(const key of new Set([...Object.keys(a.controls),...Object.keys(b.controls)])){
   const x=semantic(a.controls[key]||[]),y=semantic(b.controls[key]||[]);
   if(JSON.stringify(x)!==JSON.stringify(y))findings.push({stage,control:key,field:'UIA label/type/state/native box',electron:x,tauri:y});
 }
}
let result={scope:'Exact signed installed DK Test Studio ordinary Windows owners. Actual physical foreground client (not CSS or screenshot equality). Identical UIA+mouse, no CDP or product debug configuration. Fresh isolated test workspace and empty Data Center; solely observe presentation and generic management, never instrument connection or run. No measurement/hardware parity claim.',sameCaptureConditions:conditions.length===0,conditions,findings,electron:e,tauri:t};
fs.writeFileSync(path.join(out,'physical-comparison.json'),JSON.stringify(result,null,2),{flag:'wx'});
console.log('Actual optional presentation witness Electron='+eView+' Tauri='+tView+'; only exact unique accessible presentation action is used.');
console.log('MATCHED actual physical capture conditions: '+String(result.sameCaptureConditions)+'; '+findings.length+' UIA differences. Not full parity or pixel equality.');
for(const f of findings.filter(f=>f.field==='main/child'||f.field==='present'||!f.electron.length||!f.tauri.length||f.electron.length!==f.tauri.length).slice(0,24))console.log('VISIBLE_DELTA '+JSON.stringify(f).slice(0,850));
for(const f of findings.filter(f=>Array.isArray(f.electron)&&f.electron.length&&f.tauri.length&&f.electron.length===f.tauri.length).slice(0,20))console.log('GEOMETRY_DELTA '+JSON.stringify(f).slice(0,850));
if(conditions.length){console.log('CONDITIONS '+JSON.stringify(conditions));process.exitCode=1;}
