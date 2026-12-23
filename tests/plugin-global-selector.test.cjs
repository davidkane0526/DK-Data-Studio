'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {create}=require('../desktop/main-modules/plugin-global-selector');
const {writePluginPackage,readValidatedPluginPackageBytes}=require('../desktop/plugin-package-reader');
const {normalizePluginPackage}=require('../desktop/plugin-package');
const id='org.dkds.selector-proof',digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
function archive(version){const manifest={id,name:'Synthetic selector',version,apiVersion:'1.19.0',entry:'plugin.js',pluginType:'extension',requiresCore:[]};return writePluginPackage(normalizePluginPackage({schema:1,manifest,files:{'plugin.js':'DKDSPlugins.define('+JSON.stringify(manifest)+',async()=>({}));'}}));}
const baseline=archive('1.0.0'),candidate=archive('2.0.0'),oldDigest=digest(baseline);
const signed=bytes=>({digest:digest(bytes),signature:crypto.sign(null,bytes,privateKey).toString('base64')});
const inspect=bytes=>{const m=readValidatedPluginPackageBytes(bytes).manifest;return {id:m.id,version:m.version,digest:digest(bytes)};};
const checkpoint=Buffer.from(JSON.stringify({schema:1,activeTabId:'b',tabs:[{id:'a',projectId:'A',dirty:true,dataModel:{artifacts:[{id:'raw',rows:[7,9]}]}},{id:'b',projectId:'B',dirty:false,dataModel:{artifacts:[{id:'transient',rows:[3],transient:true}]}}]}));
const checkpointWitness={digest:digest(checkpoint),projectId:'B',tabId:'b'};
function options(directory,fsImpl){return {directory,fsImpl,verifyBaseline:(bytes,w)=>digest(bytes)===oldDigest&&w.digest===oldDigest?inspect(bytes):null,verifyArchive:(bytes,w)=>w.digest===digest(bytes)&&crypto.verify(null,bytes,publicKey,Buffer.from(w.signature,'base64'))?inspect(bytes):null,verifyCheckpoint:(bytes,w)=>digest(bytes)===w.digest&&w.projectId==='B'&&w.tabId==='b',isNewer:(a,b)=>a==='2.0.0'&&b==='1.0.0'};}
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
function flow(directory,fsImpl,testRename=false){
 const opts=options(directory,fsImpl),old={digest:oldDigest},selector=create(opts);
 const sentinel=path.join(directory,'measurement-existing.json'),before=Buffer.from('{"measurement":[-6,17],"protected":true}');
 fsImpl.writeFileSync(sentinel,before);
 assert.equal(selector.initialize(baseline,old),true);
 assert.throws(()=>selector.stageOfficial(candidate,signed(baseline)),/not verified/);
 const staged=selector.stageOfficial(candidate,signed(candidate));assert.equal(selector.selectedPackage(id).revision.version,'1.0.0');
 assert.equal(selector.begin({id,expectDigest:'a'.repeat(64),candidate:staged,ticket:'stale',checkpoint,checkpointWitness}),null);
 const begun=selector.begin({id,expectDigest:oldDigest,candidate:staged,ticket:'current',checkpoint,checkpointWitness});assert.equal(begun.phase,'reserved');
 const args={ticket:'current',oldDigest,candidateDigest:staged.digest,checkpointDigest:digest(checkpoint),ack:{provider:'exact',owner:'fresh'}};
 let reopened=create(opts),recover=reopened.recover(id);assert.equal(recover.state,'recovery-required');assert.equal(recover.selected.version,'1.0.0');assert.deepEqual(recover.checkpoint,checkpoint);
 assert.equal(reopened.arm(id,args,()=>false),false);assert.equal(reopened.arm(id,args,(_tx,a)=>a.provider==='exact'),true);
 assert.equal(reopened.finalize(id,{...args,ack:{provider:'wrong'}},()=>true),false);
 if(testRename){fsImpl.failNextRename();assert.throws(()=>reopened.finalize(id,args,()=>true),/sharing violation/);reopened=create(opts);assert.equal(reopened.recover(id).selected.version,'1.0.0');}
 assert.equal(reopened.finalize(id,args,()=>true),true);
 reopened=create(opts);recover=reopened.recover(id);assert.equal(recover.selected.version,'2.0.0');assert.equal(recover.state,'recovery-required');assert.deepEqual(recover.checkpoint,checkpoint);
 assert.equal(reopened.acknowledgeRecovery(id,{...args,selectedDigest:oldDigest},()=>true),false);
 assert.equal(reopened.acknowledgeRecovery(id,{...args,selectedDigest:staged.digest},()=>true),true);
 assert.equal(reopened.recover(id).state,'ready');
 const readStart=fsImpl.reads?.length;assert.equal(reopened.selectedPackage(id).pkg.version,'2.0.0');
 if(readStart!=null)assert.equal(fsImpl.reads.slice(readStart).some(p=>p.endsWith('.checkpoint')),false);
 assert.deepEqual(fsImpl.readFileSync(sentinel),before);
}
test('global selector actual signed ZIP, crash/atomic CAS, recovery checkpoint and warm read isolation (memory FS)',()=>{
 const mem=memory(),dir=path.resolve('synthetic-selector-dir');mem.mkdirSync(dir);flow(dir,mem,true);
});
test('aborted global selector never chooses failed candidate; exact old checkpoint retained and stale ACK rejected',()=>{
 const mem=memory(),dir=path.resolve('other-selector-dir');mem.mkdirSync(dir);const opts=options(dir,mem),s=create(opts);
 assert.equal(s.initialize(baseline,{digest:oldDigest}),true);const staged=s.stageOfficial(candidate,signed(candidate));
 const begin=s.begin({id,expectDigest:oldDigest,candidate:staged,ticket:'abort',checkpoint,checkpointWitness});assert.ok(begin);
 const args={ticket:'abort',oldDigest,candidateDigest:staged.digest,checkpointDigest:digest(checkpoint)};
 assert.equal(s.abort(id,args,()=>false),false);assert.equal(s.abort(id,args,()=>true),true);
 const reopened=create(opts),r=reopened.recover(id);assert.equal(r.selected.version,'1.0.0');assert.deepEqual(r.checkpoint,checkpoint);
 assert.equal(reopened.acknowledgeRecovery(id,{...args,selectedDigest:oldDigest},()=>true),true);
 assert.equal(reopened.selectedPackage(id).revision.digest,oldDigest);
 const name='pointer-'+digest(Buffer.from(id)),lock=path.join(dir,name+'.lock');mem.writeFileSync(lock,Buffer.from(JSON.stringify({schema:1,kind:'dkds-global-selector-lock',name,processId:123})));
 assert.equal(reopened.reconcileAbandonedLocks(()=>false),false);assert.equal(mem.existsSync(lock),true);
 assert.equal(reopened.reconcileAbandonedLocks(()=>true),true);assert.equal(mem.existsSync(lock),false);
});
test('global selector exact signed archives and recovery on real disposable disk',{skip:process.env.DKDS_SELECTOR_MEMORY_ONLY==='1'},()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-global-selector-proof-'));try{flow(directory,fs,false);}finally{fs.rmSync(directory,{recursive:true,force:true});}
});

test('an approved package is selected for the next start only from the exact settled selection',()=>{
 const directory=path.resolve('/selector-restart'),fsImpl=memory(),selector=create(options(directory,fsImpl));
 selector.initialize(baseline,{digest:oldDigest});
 const next=selector.stageOfficial(candidate,signed(candidate));
 assert.equal(selector.selectOfficial({id,expectDigest:'0'.repeat(64),candidate:next}),false);
 assert.equal(selector.selectOfficial({id,expectDigest:oldDigest,candidate:{...next,trust:'baseline'}}),false);
 assert.equal(selector.selectedPackage(id).revision.version,'1.0.0');
 assert.equal(selector.selectOfficial({id,expectDigest:oldDigest,candidate:next}),true);
 const restarted=create(options(directory,fsImpl)).recover(id);
 assert.equal(restarted.state,'ready');assert.equal(restarted.selected.version,'2.0.0');
 assert.equal(selector.selectOfficial({id,expectDigest:next.digest,candidate:next}),false);
});
test('an open page transaction is recovered first and never skipped',()=>{
 const directory=path.resolve('/selector-restart-open'),selector=create(options(directory,memory()));
 selector.initialize(baseline,{digest:oldDigest});
 const next=selector.stageOfficial(candidate,signed(candidate));
 assert.ok(selector.begin({id,expectDigest:oldDigest,candidate:next,ticket:'t',checkpoint,checkpointWitness}));
 assert.equal(selector.selectOfficial({id,expectDigest:oldDigest,candidate:next}),false);
 assert.equal(selector.recover(id).selected.version,'1.0.0');
});
