'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const core=require('../src/core/project/recovery-runtime'),format=require('../src/core/project/format'),lanOwnerProjection=require('../src/app/modules/lan-owner-projection');
if(!globalThis.crypto)globalThis.crypto=require('node:crypto').webcrypto;
const state={projectTabSeq:0,projectTabs:[],importDraft:{files:[]},mainView:{}};
let writes=0,finish;
const window={DKDSRecovery:core,DKDSProjectFormat:format,
 DKDSData:{createStore:()=>({artifacts:[],schema:2}),serializeStore:store=>store,restoreStore:store=>store},
 electronAPI:{saveProject:()=>{writes++;return new Promise(resolve=>{finish=resolve;});}}};
function load(name){
 const module={exports:{}};
 const require=id=>{
  if(id==='./context')return {state,$:()=>null};
  if(id==='./lan-owner-projection')return lanOwnerProjection;
  if(id==='./foundation')return {setStatus(){},projectBaseName:p=>p,snapshotArtifactRows:()=>[],
    diffArtifactRows:()=>({upserts:[],removedIds:[]})};
  throw Error(id);
 };
 vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../src/app/modules/'+name+'.js'),'utf8'),{module,window,require});
 return module.exports;
}
const tabs=load('project-tabs-history'),projects=load('project-persistence');
tabs.configure({projects});
projects.configure({projectTabs:{...tabs,captureActiveProjectTab(){},renderProjectTabs(){},scheduleProjectDirtyCheck(){}},workspace:{clearMainView(){}}});
function fresh(){
 const t=tabs.blankProjectTab();
 state.projectTabs.push(t);state.activeProjectTabId=t.id;
 state.projectPath=null;state.artifactStore=t.artifactStore;state.importDraft=t.importDraft;
 return t;
}
(async()=>{
 const a=fresh(),id=a.projectId;
 assert(core.validProjectId(id));assert(!core.validProjectId(a.id));
 const b=fresh();
 assert.notEqual(id,b.projectId);
 assert.equal(tabs.restoreProjectIdentity(id,b.id),false,'an open tab already owns it');
 assert.equal(tabs.restoreProjectIdentity(core.newProjectId(),a.id),false,'caller observed a stale tab');
 assert.equal(tabs.restoreProjectIdentity('other',b.id),false);
 const target=core.newProjectId();
 for(const props of [{dirty:true},{savedProject:{}},{projectPath:'saved'}]){
  Object.assign(b,props);assert.equal(tabs.restoreProjectIdentity(target,b.id),false);
  Object.assign(b,{dirty:false,savedProject:null,projectPath:null});
 }
 state.artifactStore.listMetadata=()=>[{}];assert.equal(tabs.restoreProjectIdentity(target,b.id),false);
 delete state.artifactStore.listMetadata;
 state.importDraft.files.push('draft');assert.equal(tabs.restoreProjectIdentity(target,b.id),false);
 state.importDraft.files=[];
 assert(tabs.restoreProjectIdentity(target,b.id));
 assert.equal(tabs.restoreProjectIdentity(core.newProjectId(),b.id),false);
 const project=projects.makeProject();
 assert.equal(project.host.projectId,target);
 project.host.custom='untouched';
 const canonical=format.parseProjectBytes(Buffer.from(format.serializeProject(project))).project;
 const dup=fresh();projects.loadProjectIntoActive(canonical,'duplicate');
 assert.notEqual(dup.projectId,target,'duplicate open file cannot share live identity');
 state.projectTabs=[];
 const reopened=fresh();projects.loadProjectIntoActive(canonical,'original');
 assert.equal(reopened.projectId,target);assert.equal(projects.makeProject().host.custom,'untouched');
 assert.equal(await projects.saveProject({mode:'current'}),'original');assert.equal(writes,0);
 assert.equal(tabs.restoreProjectIdentity(core.newProjectId(),reopened.id),false);
 const legacy=JSON.parse(JSON.stringify(canonical));delete legacy.host.projectId;
 const old=fresh();projects.loadProjectIntoActive(legacy,'old');
 assert.equal(await projects.saveProject({mode:'current'}),'old');assert.equal(writes,0);
 const save=projects.saveProject({mode:'saveAs'});
 assert.equal(writes,1);
 const current=fresh();
 finish('new-file');assert.equal(await save,'new-file');
 assert.equal(old.savedProject.host.projectId,old.projectId);assert.equal(old.projectPath,'new-file');
 assert.equal(current.projectPath,null);assert.equal(state.projectPath,null);assert.equal(current.savedProject,undefined);
 console.log('Project identity: empty-tab guards, duplicate rejection, format round trip, legacy no-op and async Save As PASS');
})().catch(error=>{console.error(error);process.exitCode=1;});
