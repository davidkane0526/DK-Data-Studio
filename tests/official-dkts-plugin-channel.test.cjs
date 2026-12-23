'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {create}=require('../desktop/main-modules/official-dkts-plugin-channel');
const {writePluginPackage,readValidatedPluginPackageBytes}=require('../desktop/plugin-package-reader');
const {normalizePluginPackage}=require('../desktop/plugin-package');
const ID='com.dkts.keithley-4200',ACTIVITY='dkts-keithley-4200',URL='https://davidkane0526.github.io/DK-Test-Studio/plugin-2/';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),b64=x=>Buffer.from(x).toString('base64');
function memory(){
 let ino=0,clock=0,fdseq=0,failRename=false;const files=new Map(),dirs=new Set(),fds=new Map(),reads=[];
 const node=bytes=>({bytes:Buffer.from(bytes),ino:++ino,dev:1,mtimeMs:++clock,ctimeMs:clock});
 const missing=()=>Object.assign(Error('ENOENT'),{code:'ENOENT'}),exists=()=>Object.assign(Error('EEXIST'),{code:'EEXIST'});
 const row=p=>{const n=files.get(p);if(!n)throw missing();return n;};
 const stat=n=>({ino:n.ino,dev:n.dev,size:n.bytes.length,mtimeMs:n.mtimeMs,ctimeMs:n.ctimeMs,isFile:()=>true,isDirectory:()=>false,isSymbolicLink:()=>false});
 return {reads,files,failNextRename:()=>{failRename=true;},mkdirSync:p=>dirs.add(p),realpathSync:p=>p,existsSync:p=>dirs.has(p)||files.has(p),
 lstatSync:p=>dirs.has(p)?{isDirectory:()=>true,isSymbolicLink:()=>false}:stat(row(p)),openSync(p,flags){if(flags==='wx'){if(files.has(p))throw exists();files.set(p,node(''));}else row(p);const fd=++fdseq;fds.set(fd,{path:p,node:row(p)});return fd;},
 fstatSync:fd=>stat(fds.get(fd).node),closeSync:fd=>fds.delete(fd),fsyncSync(){},
 writeFileSync(fd,bytes){if(typeof fd==='string'){files.set(fd,node(bytes));return;}const n=fds.get(fd).node;n.bytes=Buffer.from(bytes);n.mtimeMs=n.ctimeMs=++clock;},
 readFileSync(fd){if(typeof fd==='string'){reads.push(fd);return Buffer.from(row(fd).bytes);}const f=fds.get(fd);reads.push(f.path);return Buffer.from(f.node.bytes);},
 renameSync(a,b){if(failRename&&path.basename(b).startsWith('selection-')){failRename=false;throw Error('mock sharing violation');}files.set(b,row(a));files.delete(a);},
 unlinkSync:p=>{if(!files.delete(p))throw missing();},readdirSync:p=>[...files.keys()].filter(f=>path.dirname(f)===p).map(f=>path.basename(f))};
}

function fixture(){
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519'),kid=crypto.randomBytes(8),rawKey=Buffer.concat([Buffer.from('Ed'),kid,publicKey.export({type:'spki',format:'der'}).subarray(-32)]);
 const key=b64('untrusted comment: channel fixture key\n'+b64(rawKey)+'\n');
 const sample=readValidatedPluginPackageBytes(Buffer.from(require('node:fs').readFileSync(path.join(__dirname,'fixtures/electron-main-product-sample.b64'),'utf8').trim(),'base64'));
 function archive(version){
  const manifest={...sample.manifest,id:ID,name:'Disposable signed DKTS identity proof',version,workspace:{...sample.manifest.workspace,activity:ACTIVITY,title:'Fixture',defaultSuper:true},window:{...sample.manifest.window,activity:ACTIVITY,title:'Fixture',prewarm:false}};
  let body=sample.files[manifest.entry],start=body.indexOf(',async ctx=>{');assert.ok(start>0);
  body='DKDSPlugins.define('+JSON.stringify(manifest)+body.slice(start);
  body=body.replaceAll('fixture-native-top',ACTIVITY);
  return writePluginPackage(normalizePluginPackage({...sample,manifest,files:{...sample.files,[manifest.entry]:body}}));
 }
 const baseline=archive('0.8.264'),candidate=archive('0.8.265');
 const file='DKTS-4200A-native-v0.8.265.dkplugin',index={schema:'dkts-plugin-channel-v1',id:ID,version:'0.8.265',apiVersion:'1.19.0',packageFormat:2,bytes:candidate.length,sha256:sha(candidate),file,url:URL+file,commit:'a'.repeat(40),publishedAt:'2026-12-23T00:00:00.000Z',minimumCoreVersion:'3.72.93'};
 const raw=Buffer.from(JSON.stringify(index,null,2)+'\n'),signed=crypto.sign(null,crypto.createHash('blake2b512').update(raw).digest(),privateKey),comment='channel fixture';
 const sig=b64('untrusted comment: proof\n'+b64(Buffer.concat([Buffer.from('ED'),kid,signed]))+'\ntrusted comment: '+comment+'\n'+b64(crypto.sign(null,Buffer.concat([signed,Buffer.from(comment)]),privateKey))+'\n');
 const mem=memory(),directory=path.resolve('official-channel-test');mem.mkdirSync(directory);const calls=[];
 const responseMap=new Map([[URL+'latest-recovery.json',raw],[URL+'latest-recovery.json.sig',Buffer.from(sig)],[index.url,candidate]]);
 const fetcher=async(url,opts)=>{assert.equal(opts.redirect,'error');calls.push(url);const bytes=responseMap.get(url);assert.ok(bytes);return {ok:true,url,redirected:false,headers:{get:()=>String(bytes.length)},body:new ReadableStream({start(controller){controller.enqueue(new Uint8Array(bytes));controller.close();}})};};
 const opts={directory,fsImpl:mem,encodedPublicKey:key,expectedKeySha256:sha(key),coreVersion:'3.72.93',baselineVersion:'0.8.264',baselineArchive:baseline,baselineArchiveSha256:sha(baseline),readPackage:readValidatedPluginPackageBytes,compatibleTop:pkg=>pkg.manifest.window?.activity===ACTIVITY,verifyCheckpoint:(bytes,w)=>sha(bytes)===w.digest,proveExclusiveNativeProcess:()=>true,fetcher};
 return {opts,calls,mem,index,baseline,candidate,archive,responseMap,channel:create(opts)};
}
test('official bounded signature channel stages exact native ZIP only, then durable CAS and fresh crash recovery',async()=>{
 const f=fixture(),c=f.channel,good=()=>true;
 assert.equal((await c.check(good)).available,true);assert.equal(c.selected().revision.version,'0.8.264');
 const staged=await c.stage({version:f.index.version,sha256:f.index.sha256},good);assert.equal(staged.revision.version,'0.8.265');assert.equal(c.selected().revision.version,'0.8.264');
 const checkpoint=Buffer.from('exact synthetic two-tab workspace checkpoint'),checkpointWitness={digest:sha(checkpoint)},args={ticket:'native-ticket',oldDigest:staged.oldDigest,candidateDigest:staged.revision.digest,checkpointDigest:sha(checkpoint),ack:{owner:'fresh',receipt:'exact'}};
 assert.ok(c.begin({expectDigest:staged.oldDigest,candidate:staged.revision,ticket:args.ticket,checkpoint,checkpointWitness}));assert.equal(c.arm(args,()=>true),true);
 let reboot=create(f.opts),recovery=reboot.recover();assert.equal(recovery.state,'recovery-required');assert.equal(recovery.selected.version,'0.8.264');assert.deepEqual(recovery.checkpoint,checkpoint);
 assert.equal(reboot.finalize(args,()=>true),true);reboot=create(f.opts);assert.equal(reboot.recover().selected.version,'0.8.265');assert.equal(reboot.acknowledgeRecovery({...args,selectedDigest:staged.revision.digest},()=>true),true);assert.equal(reboot.recover().state,'ready');
});
test('channel rejects stale owner, tampered signature or archive and absent packaged baseline before mutation',async()=>{
 const f=fixture(),c=f.channel;let checks=0;await assert.rejects(c.check(()=>++checks===1),/Owner\/selection changed/);assert.equal(c.selected().revision.version,'0.8.264');
 await assert.rejects(c.stage({version:f.index.version,sha256:'0'.repeat(64)},()=>true),/changed or is not newer/);assert.equal(f.calls.includes(f.index.url),false);
 f.responseMap.set(f.index.url,Buffer.from('wrong archive'));await assert.rejects(c.stage({version:f.index.version,sha256:f.index.sha256},()=>true));assert.equal(c.selected().revision.version,'0.8.264');
 f.responseMap.set(URL+'latest-recovery.json.sig',Buffer.from('invalid'));await assert.rejects(c.check(()=>true));assert.throws(()=>create({...f.opts,baselineArchiveSha256:'0'.repeat(64)}));
});

test('signed global publication uses exact native package generation, all-tab checkpoint and live ACK',async()=>{
 const f=fixture(),c=f.channel,good=()=>true,staged=await c.stage({version:f.index.version,sha256:f.index.sha256},good);
 const {create:createPublication,verifyCheckpoint}=require('../desktop/main-modules/official-dkts-main-publication');
 const {generation}=require('../desktop/main-modules/plugin-hot-runtime'),{workspaceDigest}=require('../desktop/main-modules/main-hot-update-native');
 const oldPackage=readValidatedPluginPackageBytes(f.baseline);
 const old={pluginId:ID,ownerId:'main',projectId:'p2',tabId:'b',activityId:ACTIVITY,sessionId:'old',documentGeneration:'old-doc',version:'0.8.264'};
 const fresh={...old,sessionId:'fresh',documentGeneration:'fresh-doc',version:'0.8.265'};
 const snapshot={schema:1,activeTabId:'b',activityId:ACTIVITY,tabs:[{id:'a',projectId:'p1',host:{projectId:'p1'},artifactRevision:1,dataModel:{artifacts:[{id:'raw',y:[5,-2]}]},pluginState:{}},{id:'b',projectId:'p2',host:{projectId:'p2'},artifactRevision:2,dataModel:{artifacts:[{id:'temp',transient:true}]},pluginState:{}}]};
 const checkpoint={owner:old,leaseId:'lease',receipt:'receipt',snapshot,digest:workspaceDigest(snapshot),oldPackageDigest:generation(oldPackage)};
 function context(authorization,rollback=false){const owner=rollback?{...old,sessionId:'old-fresh',documentGeneration:'old-fresh-doc'}:fresh,pkg=rollback?oldPackage:staged.pkg,ticket=rollback?'rollback-ticket':'restore-ticket';const info={ticket,publicationId:rollback?'rollback-publication':'fresh-publication',packageDigest:generation(pkg),checkpointReceipt:checkpoint.receipt,workspaceDigest:checkpoint.digest,artifactRevision:2};
 return {authorization,pkg,info,descriptor:{phase:rollback?'rollback':'restore',ticket,owner,previousOwner:old,pending:{version:owner.version,packageDigest:info.packageDigest},checkpoint,...(rollback?{rollbackOfTicket:'restore-ticket'}:{})}};}
 const pub=createPublication({channel:c,staged,oldPackage,verifyNative:(phase,x)=>phase===x.authorization});
 assert.equal(pub.begin(context('wrong')),false);assert.equal(pub.begin(context('source-checkpoint')),true);assert.equal(c.selected().revision.version,'0.8.264');
 assert.equal(pub.authorityAllows(context('native-publication')),false);assert.equal(pub.arm(context('local-publication-ack')),true);
 assert.equal(pub.finalize(context('wrong')),false);assert.equal(pub.finalize(context('native-publication')),true);
 assert.equal(c.selected().revision.version,'0.8.265');assert.equal(c.recover().state,'recovery-required');assert.equal(pub.authorityAllows(context('native-publication')),true);
 assert.equal(verifyCheckpoint(c.recover().checkpoint,c.recover().row.transaction.checkpointWitness),true);
 assert.equal(pub.acknowledgeLive(context('wrong')),false);assert.equal(pub.acknowledgeLive(context('live-ack')),true);assert.equal(c.recover().state,'ready');
});
test('old global package remains selected during failed future and fresh rollback ACK, never stale old document',async()=>{
 const f=fixture(),c=f.channel,staged=await c.stage({version:f.index.version,sha256:f.index.sha256},()=>true),oldPackage=readValidatedPluginPackageBytes(f.baseline);
 const {create:createPublication}=require('../desktop/main-modules/official-dkts-main-publication'),{generation}=require('../desktop/main-modules/plugin-hot-runtime'),{workspaceDigest}=require('../desktop/main-modules/main-hot-update-native');
 const old={pluginId:ID,ownerId:'main',projectId:'p',tabId:'a',activityId:ACTIVITY,sessionId:'old',documentGeneration:'old-doc',version:'0.8.264'};
 const snapshot={schema:1,activeTabId:'a',activityId:ACTIVITY,tabs:[{id:'a',projectId:'p',host:{projectId:'p'},artifactRevision:1,dataModel:{artifacts:[]},pluginState:{}}]},checkpoint={owner:old,leaseId:'lease',receipt:'receipt',snapshot,digest:workspaceDigest(snapshot),oldPackageDigest:generation(oldPackage)};
 function row(phase,auth,stale=false){const rollback=phase==='rollback',owner=rollback?{...old,sessionId:stale?'old':'rb',documentGeneration:stale?'old-doc':'rb-doc'}:{...old,version:'0.8.265',sessionId:'new',documentGeneration:'new-doc'},pkg=rollback?oldPackage:staged.pkg,ticket=rollback?'rollback-ticket':'restore-ticket',info={ticket,publicationId:'publication-'+ticket,packageDigest:generation(pkg),checkpointReceipt:'receipt',workspaceDigest:checkpoint.digest,artifactRevision:1};return {authorization:auth,pkg,info,descriptor:{phase,ticket,owner,previousOwner:old,pending:{version:owner.version,packageDigest:info.packageDigest},checkpoint,...(rollback?{rollbackOfTicket:'restore-ticket'}:{})}};}
 const pub=createPublication({channel:c,staged,oldPackage,verifyNative:(phase,x)=>phase===x.authorization});
 assert.equal(pub.begin(row('restore','source-checkpoint')),true);assert.equal(pub.arm(row('rollback','local-publication-ack',true)),false);assert.equal(pub.arm(row('rollback','local-publication-ack')),true);
 assert.equal(pub.finalize(row('rollback','native-publication')),true);assert.equal(c.selected().revision.version,'0.8.264');assert.equal(pub.authorityAllows(row('rollback','native-publication',true)),false);assert.equal(pub.acknowledgeLive(row('rollback','live-ack')),true);assert.equal(c.recover().state,'ready');
});

test('secondary signed reader pins stable selected archive and never writes or reads recovery checkpoint',async()=>{
 const f=fixture(),c=f.channel,good=()=>true,staged=await c.stage({version:f.index.version,sha256:f.index.sha256},good);
 const before=()=>JSON.stringify([...f.mem.files].map(([p,n])=>[p,n.bytes.toString('base64')]));
 const checkpoint=Buffer.from('private recovery fixture'),w={digest:sha(checkpoint)};assert.ok(c.begin({expectDigest:staged.oldDigest,candidate:staged.revision,ticket:'fresh',checkpoint,checkpointWitness:w}));
 const oldFiles=before(),readStart=f.mem.reads.length,r=create({...f.opts,readOnly:true,proveExclusiveNativeProcess:()=>false});
 assert.equal(r.writer,false);assert.equal(r.selected().revision.version,'0.8.264');assert.equal(r.selected().recoveryRequired,true);assert.equal(r.stage,undefined);assert.equal(r.recover,undefined);
 assert.equal(before(),oldFiles);assert.equal(f.mem.reads.slice(readStart).some(p=>p.endsWith('.checkpoint')),false);
 const args={ticket:'fresh',oldDigest:staged.oldDigest,candidateDigest:staged.revision.digest,checkpointDigest:sha(checkpoint),ack:{owner:'fresh'}};
 assert.equal(c.arm(args,()=>true),true);assert.equal(c.finalize(args,()=>true),true);
 const committed=create({...f.opts,readOnly:true});assert.equal(committed.selected().revision.version,'0.8.265');assert.equal(r.selected().revision.version,'0.8.264');
 const missing=path.resolve('missing-selector');const absent=create({...f.opts,directory:missing,readOnly:true,proveExclusiveNativeProcess:()=>false});assert.equal(absent.selected().revision.version,'0.8.264');assert.equal(f.mem.existsSync(missing),false);
});

test('lost native writer authority cannot mutate or check shared selector',async()=>{
 const f=fixture();let live=true;const c=create({...f.opts,proveExclusiveNativeProcess:()=>live}),before=JSON.stringify([...f.mem.files].map(([p,n])=>[p,n.bytes.toString('base64')]));
 live=false;await assert.rejects(c.check(()=>true),/authority unavailable/);await assert.rejects(c.stage({version:f.index.version,sha256:f.index.sha256},()=>true),/authority unavailable/);
 assert.equal(JSON.stringify([...f.mem.files].map(([p,n])=>[p,n.bytes.toString('base64')])),before);
});

test('exclusive signed startup recovery recreates exact selected old or candidate from journal; fresh scope only',async()=>{
 const {create:createPublication,createStartup}=require('../desktop/main-modules/official-dkts-main-publication'),{generation}=require('../desktop/main-modules/plugin-hot-runtime'),{workspaceDigest}=require('../desktop/main-modules/main-hot-update-native');
 for(const selectedOld of [true,false]){
  const f=fixture(),staged=await f.channel.stage({version:f.index.version,sha256:f.index.sha256},()=>true),oldPackage=readValidatedPluginPackageBytes(f.baseline),newPackage=staged.pkg;
  const oldOwner={pluginId:ID,ownerId:'main',projectId:'p',tabId:'a',activityId:ACTIVITY,sessionId:'old',documentGeneration:'old-doc',version:'0.8.264'},trial={...oldOwner,sessionId:'trial',documentGeneration:'trial-doc',version:'0.8.265'};
  const snapshot={schema:1,activeTabId:'a',activityId:ACTIVITY,tabs:[{id:'a',projectId:'p',host:{projectId:'p'},artifactRevision:1,dataModel:{artifacts:[{id:'raw',rows:[31,-4]}]},pluginState:{}}]},checkpoint={owner:oldOwner,leaseId:'lease',receipt:'receipt',snapshot,digest:workspaceDigest(snapshot),oldPackageDigest:generation(oldPackage)};
  const make=(owner,pkg,phase,ticket,authorization,rollbackOfTicket)=>({authorization,pkg,info:{ticket,publicationId:'publication-'+ticket,packageDigest:generation(pkg),checkpointReceipt:'receipt',workspaceDigest:checkpoint.digest,artifactRevision:1},
    descriptor:{phase,ticket,owner,previousOwner:oldOwner,pending:{version:owner.version,packageDigest:generation(pkg)},checkpoint,...(rollbackOfTicket?{rollbackOfTicket}:{})}});
  const verifyNative=(phase,c)=>phase===c.authorization;
  const pub=createPublication({channel:f.channel,staged,oldPackage,verifyNative});
  assert.equal(pub.begin(make(trial,newPackage,'restore','original-ticket','source-checkpoint')),true);
  assert.equal(pub.arm(make(trial,newPackage,'restore','original-ticket','local-publication-ack')),true);
  if(!selectedOld)assert.equal(pub.finalize(make(trial,newPackage,'restore','original-ticket','native-publication')),true);
  // Process dies here, before any live/recovery acknowledgement.
  const reboot=create(f.opts),startup=createStartup({channel:reboot,readPackage:readValidatedPluginPackageBytes,verifyNative});assert.equal(startup.plan.selectedOld,selectedOld);assert.deepEqual(startup.plan.checkpoint.snapshot,snapshot);
  const chosen=selectedOld?oldPackage:newPackage,phase=selectedOld?'rollback':'restore',fresh={...oldOwner,version:chosen.manifest.version,sessionId:'fresh-boot',documentGeneration:'fresh-boot-doc'},context=auth=>make(fresh,chosen,phase,'boot-ticket',auth,selectedOld?'original-ticket':undefined);
  assert.equal(startup.hooks.authorityAllows(context('native-publication')),false);
  assert.equal(startup.hooks.arm(make(oldOwner,oldPackage,phase,'boot-ticket','local-publication-ack',selectedOld?'original-ticket':undefined)),false);
  assert.equal(startup.hooks.arm(context('local-publication-ack')),true);assert.equal(startup.hooks.finalize(context('native-publication')),true);
  assert.equal(reboot.selected().revision.version,chosen.manifest.version);assert.equal(reboot.recover().state,'recovery-required');
  assert.equal(startup.hooks.authorityAllows(context('native-publication')),true);assert.equal(startup.hooks.acknowledgeLive(context('live-ack')),true);assert.equal(reboot.recover().state,'ready');
  assert.equal(createStartup({channel:reboot,readPackage:readValidatedPluginPackageBytes,verifyNative}),null);
 }
});
test('higher packaged baseline authenticates historical pending journal and only promotes after exact recovery ACK',async()=>{
 const f=fixture(),c=f.channel,staged=await c.stage({version:f.index.version,sha256:f.index.sha256},()=>true);
 const checkpoint=Buffer.from('original protected workspace including unfinished exact handoff'),checkpointWitness={digest:sha(checkpoint)};
 const args={ticket:'migration-reserved',oldDigest:staged.oldDigest,candidateDigest:staged.revision.digest,checkpointDigest:sha(checkpoint),ack:{owner:'fresh'}};
 assert.ok(c.begin({expectDigest:staged.oldDigest,candidate:staged.revision,ticket:args.ticket,checkpoint,checkpointWitness}));
 const bundled=f.archive('0.8.266'),base={...f.opts,baselineVersion:'0.8.266',baselineArchive:bundled,baselineArchiveSha256:sha(bundled)};
 const saved=[...f.mem.files].map(([k,v])=>[k,Buffer.from(v.bytes)]);
 assert.throws(()=>create(base),/trust\/identity verification failed/);
 for(const [name,bytes] of saved)assert.deepEqual(f.mem.files.get(name)?.bytes,bytes,'unverifiable pending journal untouched');
 const historical={...base,historicalBaselines:[{version:'0.8.264',sha256:sha(f.baseline)}]},reboot=create(historical);
 assert.equal(reboot.recover().state,'recovery-required');assert.equal(reboot.selected().revision.version,'0.8.264');assert.deepEqual(reboot.recover().checkpoint,checkpoint);
 assert.deepEqual(reboot.recoveryArchives().old.bytes,f.baseline);assert.deepEqual(reboot.recoveryArchives().candidate.bytes,f.candidate);
 await assert.rejects(reboot.check(()=>true),/recovery is pending/);
 assert.equal(reboot.arm(args,()=>true),true);assert.equal(reboot.finalize(args,()=>true),true);
 const published=create(historical);assert.equal(published.recover().state,'recovery-required');assert.equal(published.selected().revision.version,'0.8.265');assert.deepEqual(published.recover().checkpoint,checkpoint);
 assert.equal(published.acknowledgeRecovery({...args,selectedDigest:staged.revision.digest},()=>true),true);
 await assert.rejects(published.check(()=>true),/已恢复旧版工程/);
 const acknowledged=[...f.mem.files].map(([k,v])=>[k,Buffer.from(v.bytes)]),oldPointer=acknowledged.find(([k])=>path.basename(k).startsWith('selection-'))[1];
 const promoted=create(historical);assert.equal(promoted.recover().state,'ready');assert.equal(promoted.selected().revision.version,'0.8.266');assert.equal(promoted.recover().row.transaction,null);
 for(const [name,bytes] of acknowledged.filter(([k])=>!path.basename(k).startsWith('selection-')))assert.deepEqual(f.mem.files.get(name)?.bytes,bytes,'historical archive/checkpoint untouched');
 assert.ok([...f.mem.files].some(([k,v])=>path.basename(k).startsWith('journal-')&&v.bytes.equals(oldPointer)),'exact acknowledged pointer retained as immutable journal');
 assert.equal((await promoted.check(()=>true)).available,false);await assert.rejects(promoted.stage({version:f.index.version,sha256:f.index.sha256},()=>true),/not newer/);
});
test('acknowledged historical signed selection can promote without old baseline witness, and newer installed archive never downgraded',async()=>{
 const f=fixture(),c=f.channel,staged=await c.stage({version:f.index.version,sha256:f.index.sha256},()=>true),checkpoint=Buffer.from('preserved historical project'),checkpointWitness={digest:sha(checkpoint)};
 const args={ticket:'acknowledged',oldDigest:staged.oldDigest,candidateDigest:staged.revision.digest,checkpointDigest:sha(checkpoint),ack:{owner:'ack'}};
 assert.ok(c.begin({expectDigest:staged.oldDigest,candidate:staged.revision,ticket:args.ticket,checkpoint,checkpointWitness}));assert.equal(c.arm(args,()=>true),true);assert.equal(c.finalize(args,()=>true),true);assert.equal(c.acknowledgeRecovery({...args,selectedDigest:staged.revision.digest},()=>true),true);
 const unchanged=create(f.opts);assert.equal(unchanged.selected().revision.version,'0.8.265','newer signed selection retained over old packaged baseline');assert.equal(unchanged.recover().row.transaction,null);
 const bundled=f.archive('0.8.266'),promoted=create({...f.opts,baselineVersion:'0.8.266',baselineArchive:bundled,baselineArchiveSha256:sha(bundled)});assert.equal(promoted.selected().revision.version,'0.8.266');
});

test('historical signature proves recovery only and cannot begin a newly staged obsolete candidate even from restored older owner',async()=>{
 const f=fixture(),c=f.channel,staged=await c.stage({version:f.index.version,sha256:f.index.sha256},()=>true),checkpoint=Buffer.from('protected previous owner'),checkpointWitness={digest:sha(checkpoint)};
 const args={ticket:'old-reserved',oldDigest:staged.oldDigest,candidateDigest:staged.revision.digest,checkpointDigest:sha(checkpoint),ack:{owner:'ack'}};
 assert.ok(c.begin({expectDigest:staged.oldDigest,candidate:staged.revision,ticket:args.ticket,checkpoint,checkpointWitness}));
 const bundled=f.archive('0.8.266'),higher=create({...f.opts,baselineVersion:'0.8.266',baselineArchive:bundled,baselineArchiveSha256:sha(bundled),historicalBaselines:[{version:'0.8.264',sha256:sha(f.baseline)}]});
 assert.equal(higher.abort(args,()=>true),true);assert.equal(higher.acknowledgeRecovery({...args,selectedDigest:staged.oldDigest},()=>true),true);
 assert.equal(higher.selected().revision.version,'0.8.264');
 assert.throws(()=>higher.begin({expectDigest:staged.oldDigest,candidate:staged.revision,ticket:'obsolete-new',checkpoint,checkpointWitness}),/Invalid official DKTS plugin signature/);
 assert.equal(higher.selected().revision.version,'0.8.264');assert.equal(higher.recover().state,'ready');
});

test('ordinary already-exact selected startup verifies archive once without redundant baseline promotion',()=>{
 const f=fixture(),before=[...f.mem.files].map(([k,v])=>[k,Buffer.from(v.bytes)]);f.mem.reads.length=0;
 const reopened=create(f.opts),packageReads=f.mem.reads.filter(p=>path.basename(p).startsWith('package-'));
 assert.equal(packageReads.length,1,'actual immutable selected archive still verified; no redundant read/lock');
 for(const [name,bytes] of before)assert.deepEqual(f.mem.files.get(name)?.bytes,bytes);
 assert.equal(reopened.selected().revision.version,'0.8.264');
});

test('only exact explicit official approval survives fresh host without network; old selection remains until native transaction ACK',async()=>{
 const f=fixture(),c=f.channel,good=()=>true,staged=await c.stage({version:f.index.version,sha256:f.index.sha256},good);
 let reboot=create(f.opts);assert.equal(reboot.approved(),null,'immutable archive alone is not approval');
 assert.throws(()=>c.approve({...staged,oldDigest:'a'.repeat(64)}),/could not be persisted/);
 f.mem.failNextRename();assert.throws(()=>c.approve(staged),/sharing violation/);
 assert.equal(create(f.opts).approved(),null);assert.equal(c.selected().revision.version,'0.8.264');
 assert.equal(c.approve(staged),true);assert.equal(c.approve(staged),true);
 const networkBefore=f.calls.length;
 const offline={...f.opts,fetcher:async()=>{throw Error('network must not be needed for approved archive');}};
 reboot=create(offline);const recovered=reboot.approved();
 assert.equal(recovered.revision.digest,staged.revision.digest);assert.equal(recovered.oldDigest,staged.oldDigest);
 assert.equal(recovered.bytes,f.candidate.length);assert.equal(recovered.pkg.manifest.version,'0.8.265');assert.equal(f.calls.length,networkBefore);
 assert.equal(reboot.selected().revision.version,'0.8.264','approval cannot select before checkpoint/ACK');
 assert.equal(typeof create({...offline,readOnly:true}).approved,'undefined','secondary reader cannot use approval');
 const checkpoint=Buffer.from('synthetic exact workspace for approved restart'),checkpointWitness={digest:sha(checkpoint)};
 const args={ticket:'pending-reboot-ticket',oldDigest:staged.oldDigest,candidateDigest:staged.revision.digest,checkpointDigest:sha(checkpoint)};
 assert.ok(reboot.begin({expectDigest:recovered.oldDigest,candidate:recovered.revision,ticket:args.ticket,checkpoint,checkpointWitness}));
 reboot=create(offline);assert.equal(reboot.approved(),null,'in-flight journal blocks approved restart');
 assert.equal(reboot.abort(args,()=>true),true);assert.equal(reboot.acknowledgeRecovery({...args,selectedDigest:staged.oldDigest},()=>true),true);
 reboot=create(offline);assert.equal(reboot.approved(),null,'activation rollback consumes failed approval, no automatic repeated trial');
 assert.equal(reboot.selected().revision.version,'0.8.264');
});
test('explicit approved signed archive tampering cannot be restored or selected',async()=>{
 const f=fixture(),c=f.channel,staged=await c.stage({version:f.index.version,sha256:f.index.sha256},()=>true);
 assert.equal(c.approve(staged),true);
 const archive=path.join(f.opts.directory,'package-'+staged.revision.digest+'.dkplugin');
 f.mem.writeFileSync(archive,Buffer.from('tampered bytes'));
 const reboot=create(f.opts);assert.equal(reboot.selected().revision.version,'0.8.264');
 assert.throws(()=>reboot.approved(),/immutable package changed/i);
});
