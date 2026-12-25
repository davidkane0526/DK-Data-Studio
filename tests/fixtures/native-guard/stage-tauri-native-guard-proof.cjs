'use strict';
// Test-only staged fixture, no live hardware, no extra UI action authority.
// Fresh project is populated before its ordinary mount; round-trip through
// actual Store serialization exactly as historical archived data is reopened.
const fs=require('node:fs'),path=require('node:path');
const APP_ID='com.dk.datastudio.nativeguardproof';
const APP_URL='http://tauri.localhost/src/index.html';
const title='DKDS Disposable Native Guard';
const RAW='dkts:kxci:proof-native-archive';
const mount="  else{const initialTab=blankProjectTab('项目 1');state.projectTabs.push(initialTab);state.activeProjectTabId=initialTab.id;mountProjectTab(initialTab);}";
function replaceInFactory(runtime,id,needle,replacement){
 const rows=runtime.split('\n'),header='    '+JSON.stringify(id)+':function(module,exports,require){';
 const matches=rows.flatMap((row,i)=>row.replace(/\r$/,'')===header?[i]:[]);
 if(matches.length!==1)throw Error('Unique generated factory required: '+id);
 const begin=matches[0]+1;
 const end=rows.findIndex((row,i)=>i>=begin&&/^    \},?\r?$/.test(row));
 if(end<begin||rows.slice(begin,end).some(row=>!row.startsWith('      ')))throw Error('Unexpected Core factory framing: '+id);
 const source=rows.slice(begin,end).map(row=>row.slice(6).replace(/\r$/,''));
 const at=source.flatMap((row,i)=>row===needle?[i]:[]);
 if(at.length!==1)throw Error('Unique proof staging hook required: '+needle);
 source.splice(at[0],1,...replacement.split('\n'));
 rows.splice(begin,end-begin,...source.map(row=>'      '+row));
 return rows.join('\n');
}
function seed(D,tab){
 tab.title='Disposable archived acquisition';
 tab.artifactStore.add(D.createTable({
  id:'dkts:kxci:proof-native-archive',name:'Hosted fixture historical archive',semanticType:'science.transport.iv',
  // Canonical historical shape is intentional. These are fixed synthetic
  // fixture values, never an actual acquisition or instrument result.
  metadata:{fixtureOnly:true,instrument:'KI4200A',rawInstrumentResponse:true,acquisition:{runId:'proof-native-archive',provenance:'source'},dktsRun:{provenance:'kxci-native-acquisition'}},
  lineage:{producer:'com.dkts.keithley-4200',role:'source',operation:'acquisition'},
  rowIds:['guard-a','guard-b','guard-c'],
  columns:[{id:'raw-v',key:'drainVoltageV',role:'x',dtype:'float64',unit:'V',values:[-1,0,2]},{id:'raw-i',key:'drainCurrentA',role:'y',dtype:'float64',unit:'A',values:[-1e-8,0,3e-8]}]
 }));
 tab.artifactStore.add(D.createTable({id:'guard-unrelated',name:'Ordinary disposable table',columns:[{id:'unrelated-v',key:'voltage',dtype:'float64',values:[4,5]}]}));
 const prior=tab.artifactStore.get('dkts:kxci:proof-native-archive');
 if(!prior||!tab.artifactStore.hasProtectedAcquisition(prior.id))throw Error('Missing canonical historical fixture.');
 tab.artifactStore=D.restoreStore(D.serializeStore(tab.artifactStore));
 if(!tab.artifactStore.hasProtectedAcquisition(prior.id)||JSON.stringify(tab.artifactStore.get(prior.id))!==JSON.stringify(prior))throw Error('Historical fixture round trip failed.');
}
function instrument(runtime){
 const replacement=mount.replace('state.projectTabs.push(initialTab);',
  'if(window===window.top&&location.href==='+JSON.stringify(APP_URL)+'){('+seed.toString()+')(window.DKDSData,initialTab);}state.projectTabs.push(initialTab);');
 const result=replaceInFactory(runtime,'app/startup',mount,replacement);
 return replaceInFactory(result,'app/floating-docks','setTimeout(()=>{void checkUpdatesOnStartup();},2000);',
  '/* Hosted fixture: no production update polling. */');
}
function stage(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_REF!=='refs/heads/feat/tauri-dormant-acquisition-native-proof')throw Error('Dedicated hosted Windows only.');
 const overlay=path.resolve(process.argv[2]),p='dist/tauri-web/src/generated/runtime/app.js';
 const conf=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json','utf8')),main=conf.app.windows.find(row=>row.label==='main');
 if(main?.url!=='src/index.html'||main.visible!==false)throw Error('Unexpected main configuration');
 fs.writeFileSync(overlay,JSON.stringify({identifier:APP_ID,app:{windows:conf.app.windows.map(row=>row===main?{...row,title}:row)}}),{flag:'wx'});
 fs.writeFileSync(p,instrument(fs.readFileSync(p,'utf8')));
}
if(require.main===module)stage();
module.exports=Object.freeze({instrument,seed,APP_ID,APP_URL,RAW,title});
