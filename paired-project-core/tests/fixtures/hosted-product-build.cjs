'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=process.env.DKDS_HOSTED_APP_DIR;
if(!root||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted fixture only');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const modules=[['projection','src/app/modules/lan-owner-projection.js'],['owner','src/app/modules/electron-lan-project-owner.js']];
let harness="'use strict';const factories=Object.create(null),cache=Object.create(null);\n";
for(const [name,rel] of modules)harness+='factories['+JSON.stringify(name)+']=function(module,exports,require){\n'+read(rel)+'\n};\n';
harness+=`
function load(id){if(id==='./lan-owner-projection')id='projection';if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};factories[id](m,m.exports,load);return m.exports;}
const role=new URL(location.href).searchParams.get('role');if(!['server','client'].includes(role))throw Error('Fixture role');
const store=window.DKDSData.createStore();
const metadata={instrument:'KI4200A',rawInstrumentResponse:true,acquisition:{provenance:'source',runId:'fixture'},dktsRun:{provenance:'kxci-native-acquisition'},dktsScope:{pageId:'test',routineId:'flow'}};
function add(id,values){store.publish(window.DKDSData.createTable({id,name:'PRIVATE_CAPTURED_LABEL',semanticType:'science.transport.iv',metadata,columns:[
 {id:'vd',key:'drainVoltageV',name:'Drain',unit:'V',values},
 {id:'raw',key:'rawKxci',name:'Private raw',values:[888888,888888]}]}),{},'dkts-kxci-publish');}
add('measurement',role==='server'?[111111,222222]:[555555,666666]);
let scope={projectId:role+'-current-project',tabId:role+'-owner',mount:1};
const settings={routines:[{id:'flow',name:'Fixture workflow'}],pages:[{id:'test',routineId:'flow',name:'Fixture test',template:'smu-list-pulse'}]};
if(!load('owner').install({win:window,readScope:()=>scope,current:()=>{const old=scope;return ()=>scope===old;},store:()=>store,settings:()=>settings}))throw Error('Actual renderer projection failed');
window.scenario={append:()=>add('new-result',[333333,444444]),rename:()=>{settings.pages[0].name='Renamed current test';},change:()=>{scope={...scope,projectId:role+'-different-project',mount:2};},count:()=>store.size()};
document.getElementById('lanWebSharePublicTablesBtn').addEventListener('click',()=>window.electronAPI.lanWebSharePublicTables().catch(()=>{}));
document.getElementById('status').textContent='Disposable owner ready';
`;
fs.writeFileSync(path.join(root,'src','hosted-owner-harness.js'),harness);
fs.writeFileSync(path.join(root,'src','index.html'),'<!doctype html><meta charset="utf-8"><body><button id="lanWebSharePublicTablesBtn" style="margin:30px;width:240px;height:48px">Run scoped native action</button><p id="status"></p><script src="core/data/table-owner-feed.js"></script><script src="core/data/model.js"></script><script src="hosted-owner-harness.js"></script></body>');
const packageFile=path.join(root,'package.json'),pkg=JSON.parse(fs.readFileSync(packageFile,'utf8'));pkg.main='hosted-owner-fixture.cjs';fs.writeFileSync(packageFile,JSON.stringify(pkg));
