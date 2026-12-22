'use strict';
const fs=require('node:fs'),path=require('node:path');
// Pinned to generate-runtime-compositions.js factory framing. Never match
// hooks in another module, and tolerate CRLF in checked-out module sources.
function replaceInFactory(runtime,id,instrument){
 const rows=runtime.split('\n');
 const header='    '+JSON.stringify(id)+':function(module,exports,require){';
 const matches=rows.flatMap((row,i)=>row.replace(/\r$/,'')===header?[i]:[]);
 if(matches.length!==1)throw Error('Expected a unique generated factory: '+id);
 const start=matches[0]+1;
 const end=rows.findIndex((row,i)=>i>=start&&/^    \},?\r?$/.test(row));
 if(end<start||rows.slice(start,end).some(row=>!row.startsWith('      ')))throw Error('Unexpected factory framing: '+id);
 const source=rows.slice(start,end).map(row=>row.slice(6).replace(/\r$/,''));
 const replaceOnce=(needle,replacement)=>{
  const expected=needle.split('\n');
  const found=source.flatMap((row,i)=>row===expected[0]&&expected.every((part,n)=>source[i+n]===part)?[i]:[]);
  if(found.length!==1)throw Error('Expected a unique Core seam in '+id+': '+expected[0]);
  source.splice(found[0],expected.length,...replacement.split('\n'));
 };
 instrument(replaceOnce);
 rows.splice(start,end-start,...source.map(row=>'      '+row));
 return rows.join('\n');
}
function instrumentRuntime(runtime){
 let text=replaceInFactory(runtime,'app/project-tabs-history',replaceOnce=>{
  replaceOnce('let activation={};','let activation={},dkdsMountGeneration=0;');
  replaceOnce('async function prepareApplicationClose(signal){',`async function prepareApplicationClose(signal){
  const closeTrace=window.__dkdsCloseTrail;
  if(closeTrace)closeTrace.guard='entered';`);
  replaceOnce('  if(dirty.length){',`  if(closeTrace){closeTrace.dirty=dirty.length;closeTrace.guard=dirty.length?'dirty-prompt':'clean';}
  if(dirty.length){`);
  replaceOnce('  const results=await Promise.all(checks);',`  if(closeTrace)closeTrace.guard='waiting-vetoes';
  const results=await Promise.all(checks);
  if(closeTrace)closeTrace.guard='vetoes-settled';`);
  replaceOnce('  ownerMount++;','  ownerMount++;\n  dkdsMountGeneration++;');
  replaceOnce('function captureProjectScope(){', `Object.defineProperty(window,'__dkdsCoreMountWitness',{value:Object.freeze({
 current(){
  const tab=activeProjectTab(),current=captureProjectScope();
  return current()&&dkdsMountGeneration>0?{projectId:tab.projectId,tabId:tab.id,generation:dkdsMountGeneration}:null;
 },
 remount(){
  const previous=activeProjectTab(),check=captureProjectScope();
  createProjectTab('Disposable B',true);
  const b=this.current();
  switchProjectTab(previous.id);
  return [b,this.current(),check()];
 }
})});
function captureProjectScope(){`);
 });
 return replaceInFactory(text,'app/floating-docks',replaceOnce=>{
  replaceOnce('setTimeout(()=>{void checkUpdatesOnStartup();},2000);',`/* Fixture-only status request: check=false; no network or updater action. */
void (async()=>{
 const host=window.DKDSTauriPreviewUpdateHost;
 let snapshot={state:'missing-bridge'};
 if(typeof host?.status==='function'){
  try{
   const result=await host.status();
   const version=String(result?.version??'');
   snapshot={state:result?.status==='unsupported'?'unsupported':'unexpected',
    enabled:result?.enabled===true,version:version.length<=24&&/^[0-9.]+$/.test(version)?version:''};
  }catch{snapshot={state:'status-error'};}
 }
 Object.defineProperty(window,'__dkdsUpdaterStatusWitness',{value:Object.freeze(snapshot)});
})();`);
 });
}
function stage(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')
  throw Error('Hosted Windows fixture only');
 const runtime='dist/tauri-web/src/generated/runtime/app.js';
 const text=instrumentRuntime(fs.readFileSync(runtime,'utf8'));
const conf=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json','utf8'));
const main=conf.app.windows.find(w=>w.label==='main');
if(main.url!=='src/index.html'||main.visible!==false)throw Error('Unexpected bundled window identity');
const overlay={identifier:'com.dk.datastudio.mainmountfixture',app:{windows:conf.app.windows.map(w=>w===main?{...w,url:'about:blank'}:w)}};
fs.writeFileSync(path.resolve(process.argv[2]),JSON.stringify(overlay),{flag:'wx'});
fs.writeFileSync(runtime,text);
 const closeFile='dist/tauri-web/src/core/host/tauri-close-host.js';
 let close=fs.readFileSync(closeFile,'utf8').replace(/\r\n/g,'\n');
 const patch=(a,b)=>{
  if(close.split(a).length!==2)throw Error('Close bridge seam must be unique');
  close=close.replace(a,b);
 };
 patch('  let guard=null,pending=null;',`  let guard=null,pending=null;
  const trail={bridge:'loaded',guard:'not-entered',dirty:null,reply:'not-sent',updateCheck:'disabled-fixture'};
  Object.defineProperty(win,'__dkdsCloseTrail',{value:trail});`);
 patch('    guard=check;',`    guard=check;
    trail.bridge='guard-installed';`);
 patch("    if(pending?.token===token)return;","    trail.bridge='normal-request-entered';\n    if(pending?.token===token)return;");
 patch("    try{await invoke('project_close_response',{token,allow});}catch{}",
  "    trail.reply=allow?'invoking-allow':'invoking-deny';\n    try{await invoke('project_close_response',{token,allow});trail.reply='ack';}catch{trail.reply='ipc-error';}");
 fs.writeFileSync(closeFile,close);
}
if(require.main===module)stage();
module.exports={instrumentRuntime};
