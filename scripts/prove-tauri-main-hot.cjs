'use strict';
// Exact two immutable synthetic packages, disposable hosted Windows profile.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process'),{createHash}=require('node:crypto'),assert=require('node:assert/strict');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||process.env.DKDS_MAIN_HOT_FIXTURE_MINIMAL!=='1')throw Error('Hosted main hot fixture only.');
const pkg=require('../desktop/plugin-package-reader.js');
const original=pkg.readPluginPackageBytes(Buffer.from(fs.readFileSync('tests/fixtures/tauri-format2-hot-owner-sample.b64','utf8').trim(),'base64'));
const ID='org.dkds.fixture.mainhot',activity='fixture-main-hot';
function archive(version,mode){
 const manifest={...original.manifest,id:ID,name:'Disposable Main Hot QA',version,workspace:{...original.manifest.workspace,activity,title:'Disposable Main Hot QA',defaultSuper:true},window:{...original.manifest.window,activity,title:'Disposable Main Hot QA',prewarm:false}};
 let body=original.files[manifest.entry];
 const start=body.indexOf(',async ctx=>{');
 if(start<0)throw Error('Fixture registration seam changed');
 body='DKDSPlugins.define('+JSON.stringify(manifest)+body.slice(start);
 body=body.replaceAll('fixture-native-top',activity).replaceAll('fixtureNativeTopPage','fixtureMainHotPage');
 const seam='  let hotCalls=0,hotHeld=false,hotReleases=0;';
 if(body.split(seam).length!==2)throw Error('Fixture cooperative hook seam changed');
 body=body.slice(0,body.indexOf(seam))+[
 '  const version='+JSON.stringify(version)+';',
 '  let held=false,sourceConnection=null,candidateConnection=null;',
 '  const socketMode='+JSON.stringify(mode.startsWith('receipt'))+';',
 '  const current=()=>ctx.project.current();',
 '  globalThis.__dkdsMainFixture=Object.freeze({',
 '    bindConnection(proof){if(!socketMode||held||sourceConnection||!proof?.nativeGrant?.sessionId)return false;sourceConnection=JSON.parse(JSON.stringify(proof));return true;},',
 '    seed(reading,transient){if(held)throw Error("Fixture lease held");value=reading;ctx.project.capture();',
 '      const base=ctx.data.model.createSeries({id:"main-hot-"+reading,x:[0,1],y:[reading,reading+1]});',
 '      ctx.data.artifacts.add({...base,transient});},',
 '    read(){const scope=current();const artifact=ctx.data.artifacts.get("main-hot-"+value);',
 '      return {version,tabId:scope?.id,projectId:scope?.projectId,value,reading:artifact?.y?.[0],transient:artifact?.transient===true,connectionAdopted:candidateConnection?.nativeGrant?.sessionId||null};}',
 '  });',
 '  const readyOwner=owner=>owner.pluginId==='+JSON.stringify(ID)+'&&owner.version===version;',
  '  const canonical=v=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?"["+v.map(canonical).join(",")+"]":"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";',
 '  const equal=(a,b)=>canonical(a)===canonical(b);',
 '  const sameOwner=(a,b)=>!!a&&!!b&&Object.keys(a).every(k=>a[k]===b[k]);',
 '  function candidateReady(owner,checkpointReceipt){if(!readyOwner(owner))return false;if(!socketMode)return true;',
 '   const receipt=ctx.runtime?.hotUpdateConnectionReceipt?.readCandidate?.();',
 '   if(!receipt||!sameOwner(receipt.owner,owner)||receipt.checkpointReceipt!==checkpointReceipt||receipt.state?.phase!=="connected"||receipt.nativeGrant?.sessionId!==receipt.state.connection?.sessionId)return false;',
 '   if(candidateConnection&&!equal(candidateConnection,receipt))return false;candidateConnection=JSON.parse(JSON.stringify(receipt));return true;}',
 '  return {prepareMainHotUpdate(owner){if(held||!readyOwner(owner))return {ready:false};',
 '    if(!socketMode){held=true;return {ready:true,owner,release(){held=false;return true;}};}',
 '    const host=()=>ctx.runtime?.hotUpdateConnectionReceipt,grant=host()?.canLease?.(owner,sourceConnection?.nativeGrant?.sessionId),leaseId=host()?.nonce?.();',
 '    if(!sourceConnection||!grant||!leaseId||!equal(grant,sourceConnection.nativeGrant))return {ready:false};',
 '    const witness={schema:1,owner,leaseId,nativeGrant:grant,state:{phase:"connected",connection:sourceConnection.connection,identity:{model:"synthetic-loopback",serial:"loopback"},settings:sourceConnection.settings,inventory:null,inventoryError:"",inventoryTrace:[],diagnostic:""},runtimeState:{sharedSessionIds:[grant.sessionId],topologyProfile:null,corunReceipt:null}};',
 '    held=true;return {ready:true,owner,connectionAdoption:witness,verify:()=>held&&equal(host()?.canLease?.(owner,grant.sessionId),grant),release(){if(host()?.canRetire?.(witness)===true)return true;if(host()?.canRelease?.(witness)!==true)return false;held=false;return true;}};},',
 '   hotUpdateReady({owner,checkpointReceipt}){return candidateReady(owner,checkpointReceipt);},commitHotUpdate({owner,checkpointReceipt}){return candidateReady(owner,checkpointReceipt);},',
 '   publishHotUpdate({owner,checkpointReceipt}){return '+(version==='1.1.0'&&mode.endsWith('rollback')?'false':'candidateReady(owner,checkpointReceipt)')+';},rollbackHotUpdate({owner}){candidateConnection=null;return readyOwner(owner);},deactivate(){workbench.dispose?.();}};',
 '});'
 ].join('\n');
 const bytes=pkg.writePluginPackage({...original,manifest,files:{...original.files,[manifest.entry]:body}});
 const check=pkg.readPluginPackageBytes(bytes);assert.equal(check.manifest.id,ID);assert.equal(check.manifest.version,version);
 return bytes;
}
function prove(mode){
const root=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-main-hot-'+mode+'-')),qa=path.join(root,'native-zip-fixture');
fs.mkdirSync(qa);
const old=archive('1.0.0',mode),next=archive('1.1.0',mode),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
fs.writeFileSync(path.join(qa,'main-hot-original.dkplugin'),old,{flag:'wx'});
fs.writeFileSync(path.join(qa,'main-hot-candidate.dkplugin'),next,{flag:'wx'});
try{
 const app=path.resolve('src-tauri/target/release/dkds-tauri-desktop.exe');
 const proc=spawnSync(app,['--diagnose-startup'],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:path.join(root,'webview'),DKDS_TOP_QA_DIR:qa,DKDS_TOP_QA_PHASE:'native-main-hot-proof',DKDS_MAIN_HOT_RECEIPT_PROOF:mode.startsWith('receipt')?'1':'0'},encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:150000});
 if(proc.stdout)process.stdout.write(proc.stdout);if(proc.stderr)process.stderr.write(proc.stderr);
 const traceFile=Number.isInteger(proc.pid)&&proc.pid>0?path.join(os.tmpdir(),'dkds-startup-'+proc.pid+'.tsv'):null;
 if(traceFile&&fs.existsSync(traceFile)&&fs.statSync(traceFile).size<=128*1024){
   console.log('MAIN_HOT_STARTUP_TRACE '+mode+'\\n'+fs.readFileSync(traceFile,'utf8'));
   fs.rmSync(traceFile,{force:true});
 }else console.log('MAIN_HOT_STARTUP_TRACE missing '+mode+' pid='+proc.pid);
 if(proc.error){
   const journalRoot=path.join(qa,'main-hot-transactions');
   if(fs.existsSync(journalRoot))for(const ticket of fs.readdirSync(journalRoot).slice(0,4)){
      const file=path.join(journalRoot,ticket,'journal.json');
      if(fs.existsSync(file)&&fs.statSync(file).size<=64*1024)try{const j=JSON.parse(fs.readFileSync(file));console.log('MAIN_HOT_JOURNAL_PHASE '+String(j.phase));}catch{}
   }
   throw proc.error;
 }assert.equal(proc.status,0);assert.match(proc.stdout,mode.endsWith('rollback')?/PASS native same-main rollback:/:/PASS native same-main hot update:/);
 if(mode.startsWith('receipt'))assert.match(proc.stdout,/PASS native private same-socket source\/candidate receipt and exact publication ACK/);
 if(process.env.DKDS_MAIN_HOT_CONNECTIVITY_PROOF==='1')assert.match(proc.stdout,/PASS native connectivity provider zero-resource lease exact publication/);
 const store=path.join(qa,'plugin-installed',ID);
 assert.equal(fs.readFileSync(path.join(store,'.next-start'),'utf8'),hash(mode.endsWith('rollback')?old:next));
 assert.equal(hash(fs.readFileSync(path.join(store,hash(old)+'.dkplugin'))),hash(old));
 assert.equal(hash(fs.readFileSync(path.join(store,'.revisions',hash(next)+'.dkplugin'))),hash(next));
 const journalRoot=path.join(qa,'main-hot-transactions');
 const tickets=fs.readdirSync(journalRoot);assert.equal(tickets.length,1);
 const dir=path.join(journalRoot,tickets[0]),journal=JSON.parse(fs.readFileSync(path.join(dir,'journal.json'),'utf8'));
 assert.equal(journal.phase,mode.endsWith('rollback')?'rolled-back':'committed');assert.equal(journal.old.version,'1.0.0');assert.equal(journal.newMain.version,'1.1.0');
 if(mode.endsWith('rollback')){
   assert.equal(journal.rollbackMain.version,'1.0.0');assert.match(journal.rollbackTicket,/^[a-f0-9]{48}$/);assert.notEqual(journal.rollbackTicket,journal.ticket);
   for(const field of ['sessionId','documentGeneration'])assert.equal(new Set([journal.old[field],journal.preview[field],journal.newMain[field],journal.rollbackMain[field]]).size,4);
 }
 const snap=fs.readFileSync(path.join(dir,journal.checkpointDigest+'.checkpoint.json'));assert.equal(hash(snap),journal.checkpointDigest);
 const snapshot=JSON.parse(snap);assert.equal(snapshot.tabs.length,2);
 const rows=snapshot.tabs.flatMap(tab=>tab.dataModel.artifacts.filter(row=>String(row.id).startsWith('main-hot-')));
 assert.equal(rows.length,2);assert.deepEqual(rows.map(row=>row.y[0]).sort((a,b)=>a-b),[31,41]);
 assert.equal(rows.filter(row=>row.transient===true).length,1);
 console.log('PASS durable same-main package selector, exact immutable old/new ZIPs and complete checkpoint.');
}finally{
 try{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(error){if(!['ENOTEMPTY','EBUSY','EPERM'].includes(error.code))throw error;console.error('Disposable main hot fixture cleanup: '+error.code);}
}

}
if(process.env.DKDS_MAIN_HOT_RECEIPT_PROOF==='1'){prove('receipt');prove('receipt-rollback');}
else{prove('success');prove('rollback');}
