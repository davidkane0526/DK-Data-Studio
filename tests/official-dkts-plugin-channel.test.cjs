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
 const file='DKTS-4200A-native-v0.8.265.dkplugin',index={schema:'dkts-plugin-channel-v1',id:ID,version:'0.8.265',apiVersion:'1.19.0',packageFormat:2,bytes:candidate.length,sha256:sha(candidate),file,url:URL+file,commit:'a'.repeat(40),publishedAt:'2026-12-23',minimumCoreVersion:'3.72.93'};
 const raw=Buffer.from(JSON.stringify(index)),signed=crypto.sign(null,crypto.createHash('blake2b512').update(raw).digest(),privateKey),comment='channel fixture';
 const sig=b64('untrusted comment: proof\n'+b64(Buffer.concat([Buffer.from('ED'),kid,signed]))+'\ntrusted comment: '+comment+'\n'+b64(crypto.sign(null,Buffer.concat([signed,Buffer.from(comment)]),privateKey))+'\n');
 const mem=memory(),directory=path.resolve('official-channel-test');mem.mkdirSync(directory);const calls=[];
 const responseMap=new Map([[URL+'latest-recovery.json',raw],[URL+'latest-recovery.json.sig',Buffer.from(sig)],[index.url,candidate]]);
 const fetcher=async(url,opts)=>{assert.equal(opts.redirect,'error');calls.push(url);const bytes=responseMap.get(url);assert.ok(bytes);return {ok:true,url,redirected:false,headers:{get:()=>String(bytes.length)},body:new ReadableStream({start(controller){controller.enqueue(new Uint8Array(bytes));controller.close();}})};};
 const opts={directory,fsImpl:mem,encodedPublicKey:key,expectedKeySha256:sha(key),coreVersion:'3.72.93',baselineVersion:'0.8.264',baselineArchive:baseline,baselineArchiveSha256:sha(baseline),readPackage:readValidatedPluginPackageBytes,compatibleTop:pkg=>pkg.manifest.window?.activity===ACTIVITY,verifyCheckpoint:(bytes,w)=>sha(bytes)===w.digest,proveExclusiveNativeProcess:()=>true,fetcher};
 return {opts,calls,mem,index,baseline,candidate,responseMap,channel:create(opts)};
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
