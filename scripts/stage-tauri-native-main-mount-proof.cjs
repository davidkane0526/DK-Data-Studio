'use strict';
const fs=require('node:fs'),path=require('node:path');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')
 throw Error('Hosted Windows fixture only');
const runtime='dist/tauri-web/src/generated/runtime/app.js';
let text=fs.readFileSync(runtime,'utf8');
const replace=(source,body)=>{
 if(text.split(source).length!==2)throw Error('Core mount instrumentation seam changed');
 text=text.replace(source,body);
};
replace('let activation={};','let activation={},dkdsMountGeneration=0;');
replace('function mountProjectTab(t){\n  activation={};', 'function mountProjectTab(t){\n  activation={};\n  dkdsMountGeneration++;');
replace('function captureProjectScope(){', `Object.defineProperty(window,'__dkdsCoreMountWitness',{value:Object.freeze({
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
replace('setTimeout(()=>{void checkUpdatesOnStartup();},2000);','/* isolated mount proof: no automatic update network */');
fs.writeFileSync(runtime,text);
const conf=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json','utf8'));
const main=conf.app.windows.find(w=>w.label==='main');
if(main.url!=='src/index.html'||main.visible!==false)throw Error('Unexpected bundled window identity');
const overlay={identifier:'com.dk.datastudio.mainmountfixture',app:{windows:conf.app.windows.map(w=>w===main?{...w,url:'about:blank'}:w)}};
fs.writeFileSync(path.resolve(process.argv[2]),JSON.stringify(overlay),{flag:'wx'});
