'use strict';
// Actual native product UI proof on two disposable hosted Windows processes.
// Only loopback fixture scope, public pairing cards, synthetic current Stores,
// fixed native owner mailbox, and physical owned user confirmation clicks.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),net=require('node:net'),{randomBytes,createHash}=require('node:crypto'),{spawn,spawnSync}=require('node:child_process');
const {buildFollowerNativeInput,readBoot}=require('./prove-tauri-project-follower.cjs');
const APP_ID='com.dk.datastudio.lanfollowerproof',PHASE='mcp-peer-project';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms,label){const end=Date.now()+ms;do{const value=await fn();if(value)return value;await sleep(150);}while(Date.now()<end);throw Error(label+' timed out');}
async function freePort(){
 for(let i=0;i<8;i++){
  const p=await new Promise((resolve,reject)=>{
   const s=net.createServer();s.once('error',reject);
   s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(err=>err?reject(err):resolve(port));});
  });if(p>=49152)return p;
 }
 throw Error('No fresh bounded loopback port');
}
function folder(parent,name){const f=path.join(parent,name);fs.mkdirSync(f,{recursive:false});return f;}
function mailbox(host,dir,ordinal){
 let seq=0,busy=false;const retained=new Set();
 return {async query(operation,args={}){
   if(busy)throw Error('Native host '+ordinal+' witness concurrently used: '+operation);
   if(++seq>512)throw Error('Native host '+ordinal+' witness request cap: '+operation);
   if(host.exitCode!==null||host.signalCode!==null)throw Error('Native host '+ordinal+' exited before '+operation+' code='+host.exitCode+' signal='+host.signalCode);
   busy=true;const req=path.join(dir,'req-'+seq+'.json'),temp=req+'.new',res=path.join(dir,'res-'+seq+'.json');
   for(const f of [req,temp,res,res+'.new'])retained.add(f);
   try{
     const payload=JSON.stringify({operation,...args});if(Buffer.byteLength(payload)>1024)throw Error('Fixture request too large');
     fs.writeFileSync(temp,payload,{flag:'wx'});fs.renameSync(temp,req);
     const result=await until(()=>{
       if(host.exitCode!==null||host.signalCode!==null)throw Error('Native host '+ordinal+' exited during '+operation+' code='+host.exitCode+' signal='+host.signalCode);
       try{const raw=fs.readFileSync(res);if(!raw.length||raw.length>4224)throw Error('Invalid witness response size');return JSON.parse(raw.toString('utf8'));}
       catch(e){if(e.code==='ENOENT')return null;throw e;}
     },12000,'Native witness '+operation);
     if(result.pid!==host.pid||result.sequence!==seq)throw Error('Native witness process or ordinal mismatch');
     if(result.error){const valid=['not-attested','owner-replaced','profile-mismatch','no-core','wrong-source','stale-completion','script-failed','invalid-result','script-dispatch','webview-dispatch','timeout-dispatch','timeout-owner-attestation','timeout-profile-source','timeout-script-prepare','timeout-script-completion','timeout-completion-attestation','invalid-request'];
       throw Error('Native witness '+operation+' rejected: '+(valid.includes(result.error)?result.error:'unknown'));}
     if(!Object.hasOwn(result,'value'))throw Error('Missing native witness payload');
     return result.value;
   }finally{busy=false;if(fs.existsSync(res))fs.unlinkSync(res);for(const f of [req,temp,res,res+'.new'])if(!fs.existsSync(f))retained.delete(f);}
 },close(){for(const f of retained)try{fs.unlinkSync(f);}catch{}}};
}
const controls=new Set(['manage','lan-panel','peer-entry','peer-initialize','peer-pair','peer-share','peer-receive','peer-stop-share','peer-close-view']);
let inputFile;
function native(host,action,rect={},env={}){
 const args=['-NoProfile','-File',inputFile,'-OwnerPid',String(host.pid),'-Action',action];
 for(const key of ['X','Y','Width','Height','Scale'])if(rect[key]!==undefined)args.push('-'+key,String(rect[key]));
 const result=spawnSync('pwsh',args,{encoding:'utf8',timeout:25000,env:{...process.env,...env}});
 if(['ConfirmShare','CancelShare'].includes(action)){
  const marker=/^DKDS_PROJECT_CONFIRM_(?:EVENT=trusted-framework-click|FAILURE=[a-z-]+);[a-zA-Z0-9;=_-]{1,260}$/;
  const lines=String(result.stdout||'').split(/\r?\n/).filter(line=>marker.test(line)).slice(0,1);
  for(const line of lines)console.log(line);
  if(result.status===0&&!lines.some(line=>line.startsWith('DKDS_PROJECT_CONFIRM_EVENT=')))throw Error('Missing actual trusted framework consent witness');
 }
 if(result.status!==0||result.error)throw Error('Owned native input failed: '+action+' '+String(result.stderr||result.error?.message||'').slice(-480));
}
async function click(entry,control){
 if(!controls.has(control))throw Error('Unrecognized fixed control');
 native(entry.host,'FocusOwner');
 const rect=await until(()=>entry.box.query('geometry',{control}),15000,'Visible actual '+control);
 native(entry.host,'Click',rect);
}
function confirmation(entry,kind,card,port,accept=true){
 native(entry.host,accept?'ConfirmShare':'CancelShare',{},{
  DKDS_PROJECT_CONFIRM_KIND:kind,DKDS_PROJECT_CONFIRM_PEER:card.peer,DKDS_PROJECT_CONFIRM_FP:card.fingerprint,
  DKDS_PROJECT_CONFIRM_ADDRESS:'127.0.0.1:'+port
 });
}
function cardIdentity(raw,identity){
 if(typeof raw!=='string'||raw.length>512)throw Error('Invalid public fixture card');
 const card=JSON.parse(raw);
 assert.equal(card.version,1);assert.equal(card.user,1);
 assert.ok(Array.isArray(card.public_key)&&card.public_key.length===32&&card.public_key.every(x=>Number.isInteger(x)&&x>=0&&x<=255));
 assert.equal(card.stable_peer,'dkds-'+createHash('sha256').update(Buffer.from(card.public_key)).digest('hex'));
 assert.match(identity.own,/^[a-f0-9]{64}$/);
 return {raw,peer:card.stable_peer,fingerprint:identity.own};
}
async function boot(exe,temp,port,entries,ordinal){
 const root=folder(temp,'dkds-peer-product-'+randomBytes(16).toString('hex'));
 const profile=folder(root,'wv2'),dir=folder(root,'mailbox'),roam=folder(root,'roaming'),local=folder(root,'local'),trace=folder(root,'trace'),qa=folder(root,'native-zip-fixture');
 const host=spawn(exe,['--paired-peer-product-proof','--diagnose-startup'],{stdio:'ignore',windowsHide:false,env:{...process.env,
  APPDATA:roam,LOCALAPPDATA:local,TEMP:trace,TMP:trace,WEBVIEW2_USER_DATA_FOLDER:profile,
  DKDS_FIXTURE_NATIVE_MAILBOX:dir,DKDS_FIXTURE_LAN_PORT:String(port),DKDS_TOP_QA_PHASE:PHASE,DKDS_TOP_QA_DIR:qa,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:''
 }});
 const entry={host,box:mailbox(host,dir,ordinal),ordinal,cleaning:false};entries.push(entry);
 host.once('exit',(code,signal)=>{if(!entry.cleaning)console.error('Unexpected native host '+ordinal+' exit code='+code+' signal='+signal);});
 const traceFile=path.join(trace,'dkds-startup-'+host.pid+'.tsv');
 try{
  await until(()=>{if(host.exitCode!==null)throw Error('Native host exited during startup');
    const times=readBoot(traceFile).times;return ['native-project-owner-observer-installed','native-project-mirror-bootstrap-registered','native-project-owner-document-attested','workspace-ready'].every(key=>key in times);
  },90000,'Exact native owner and workspace ready');
  // Give each newly shown native owner the real foreground before its
  // first WebView2 completion, then start the next competing window.
  native(host,'FocusOwner');
  await until(()=>entry.box.query('ready'),15000,'Actual attested native Core Store');
  console.log('Native host '+ordinal+' attested and witness ready');
 }catch(e){console.log('Native host '+ordinal+' startup stages '+JSON.stringify(readBoot(traceFile)));throw e;}
 return entry;
}
async function openAndInitialize(entry){
 await click(entry,'manage');await click(entry,'lan-panel');
 let availability=null;
 try{await until(async()=>{availability=await entry.box.query('peer-availability');return availability?.supported&&availability.lanVisible&&!availability.entryHidden&&!availability.checking;},15000,'Actual native paired project status grants visible entry');}
 catch(error){console.log('Native host '+entry.ordinal+' paired availability '+JSON.stringify(availability));throw error;}
 console.log('Native host '+entry.ordinal+' actual paired project status authorized; entry visible');
 await click(entry,'peer-entry');await click(entry,'peer-initialize');
 const raw=await until(()=>entry.box.query('public-card'),15000,'Actual native public device card');
 const identity=await until(async()=>{const v=await entry.box.query('peer-identity');return /^[a-f0-9]{64}$/.test(v?.own||'')?v:null;},12000,'Actual own card fingerprint');
 return cardIdentity(raw,identity);
}
async function pair(entry,other,port){
 assert.equal(await entry.box.query('prepare-card',{card:other.raw}),true,'Fixture public card input was not ready');
 await click(entry,'peer-pair');confirmation(entry,'pair',other,port);
 await until(async()=>{const v=await entry.box.query('peer-identity');return v?.selected===other.fingerprint;},15000,'Actual paired device selected');
}
async function main(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Disposable hosted Windows only');
 const temp=fs.realpathSync(process.env.RUNNER_TEMP),exe=fs.realpathSync(process.argv[2]);
 if(!exe.toLowerCase().startsWith(temp.toLowerCase()+path.sep)||path.basename(exe)!=='dkds-tauri-desktop.exe')throw Error('Expected disposable native executable');
 for(const name of ['APPDATA','LOCALAPPDATA'])if(fs.existsSync(path.join(process.env[name],APP_ID)))throw Error('Unexpected existing application profile');
 const helperRoot=fs.mkdtempSync(path.join(temp,'dkds-paired-ui-input-'));inputFile=path.join(helperRoot,'input.ps1');
 const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
 fs.writeFileSync(inputFile,buildFollowerNativeInput(read('tauri-project-follower-native-input.ps1'),read('tauri-route-proof-confirm.cs'),read('tauri-paired-project-proof-confirm.ps1')),{flag:'wx'});
 const port=await freePort(),entries=[];
 try{
  const sender=await boot(exe,temp,port,entries,1),receiver=await boot(exe,temp,port,entries,2);
  const originalSender=await sender.box.query('snapshot'),originalReceiver=await receiver.box.query('snapshot');
  assert.ok(originalSender?.privateIntact&&originalReceiver?.privateIntact&&originalSender.tables.length===9&&originalReceiver.tables.length===9);
  assert.equal(await sender.box.query('prepare-sender'),true);
  const senderCard=await openAndInitialize(sender),receiverCard=await openAndInitialize(receiver);
  assert.notEqual(senderCard.peer,receiverCard.peer);
  await pair(sender,receiverCard,port);await pair(receiver,senderCard,port);
  assert.ok(await sender.box.query('prepare-peer-settings'));assert.ok(await receiver.box.query('prepare-peer-settings'));
  // Native Cancel must leave no sharing grant; then explicitly approve.
  await click(sender,'peer-share');confirmation(sender,'share',receiverCard,port,false);
  await until(async()=>!(await sender.box.query('peer-witness'))?.sharing,10000,'Native cancel leaves share closed');
  await click(sender,'peer-share');confirmation(sender,'share',receiverCard,port,true);
  await until(async()=>!!(await sender.box.query('peer-witness'))?.sharing,15000,'Actual native paired project endpoint active');
  await click(receiver,'peer-receive');confirmation(receiver,'receive',senderCard,port,true);
  await until(async()=>{const v=await receiver.box.query('peer-witness');return v?.viewConnected&&v.initialWorkflow&&v.initialValue&&v.privateAbsent;},20000,'Real native receiver displays sender current workflow/test/rows');
  assert.deepEqual(await receiver.box.query('snapshot'),originalReceiver,'Remote view changed local Core Store');
  assert.equal(await sender.box.query('advance-sender'),true);
  await until(async()=>{const v=await receiver.box.query('peer-witness');return v?.viewConnected&&v.updatedWorkflow&&v.updatedValue&&v.privateAbsent&&!v.initialValue;},20000,'Actual committed sender revision and workflow rename update live');
  assert.deepEqual(await receiver.box.query('snapshot'),originalReceiver,'Live receiver changed local Core Store');
  await click(sender,'peer-stop-share');
  await until(async()=>{const v=await receiver.box.query('peer-witness');return v?.cleared&&!v.viewConnected&&v.privateAbsent;},20000,'Native Stop revoked data and cleared stale receiver view');
  await click(receiver,'peer-close-view');
  await until(async()=>!!(await receiver.box.query('peer-witness'))?.viewHidden,12000,'Native receiver view explicitly closed');
  assert.deepEqual(await receiver.box.query('snapshot'),originalReceiver,'Closure changed local Core Store');
  assert.ok((await sender.box.query('snapshot')).privateIntact,'Sender private sentinel changed');
  console.log('PASS actual Windows native product paired cards and physical Share/Receive consent, real sender current workflow/rows, live revision, revoke clears, receiver Store unchanged (isolated loopback).');
 }finally{
  for(const entry of entries){entry.cleaning=true;entry.box.close();if(entry.host.exitCode===null&&entry.host.signalCode===null)spawnSync('taskkill',['/pid',String(entry.host.pid),'/t','/f'],{stdio:'ignore'});}
 }
}
if(require.main===module)main().catch(err=>{console.error(String(err?.message||'Paired native UI proof failed').replace(/\b[a-f0-9]{64}\b/gi,'[redacted]').slice(0,700));process.exitCode=1;});
