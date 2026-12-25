'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const {install}=require('../desktop/main-modules/paired-native-bindings');
test('native peer/project IPC is exact primary owner only',async()=>{
 const callbacks={},owner={},calls=[];
 install({ipcMain:{handle:(channel,cb)=>callbacks[channel]=cb},ownerCoordinator:{fromEvent:event=>event===owner?owner:null},host:{request:(win,domain,request)=>{calls.push({win,domain,request});return {ok:true}}}});
 assert.deepEqual(Object.keys(callbacks).sort(),['pairedNative:peer','pairedNative:project']);
 assert.throws(()=>callbacks['pairedNative:peer']({}, {action:'status'}),/主窗口/);
 assert.throws(()=>callbacks['pairedNative:project']({}, {action:'share'}),/主窗口/);
 assert.equal(calls.length,0);
 assert.deepEqual(await callbacks['pairedNative:project'](owner,{action:'status'}),{ok:true});
 assert.deepEqual(calls,[{win:owner,domain:'project',request:{action:'status'}}]);
});
test('native launcher strictly uses packaged helper and exact owned child with no startup launch',()=>{
 const s=read('desktop/main-modules/paired-native-launcher.js'),main=read('desktop/main.js'),preload=read('desktop/preload.js');
 assert.match(s,/require\('original-fs'\)/);assert.match(s,/forProfile\(require\('\.\.\/\.\.\/src\/core\/host\/product-profile'\)\)/);
 assert.match(s,/path\.basename\(exe\)!==NATIVE_PRODUCT\.parentExe/);const products=read('desktop/main-modules/paired-native-product.js');assert.match(products,/DK Data Studio\.exe/);assert.match(products,/DK Test Studio\.exe/);assert.match(s,/dkds-paired-project-host\.exe/);assert.match(s,/--dkds-paired-project-owner-v1/);
 assert.match(s,/verifyPinnedSignature\(source\.helper\)/);assert.match(s,/lifecycle\.attach\(child/);
 assert.match(s,/if\(domain==='project'&&request\?\.action==='status'&&!session\?\.current\(\)\)return idle\(\)/);
 assert.match(preload,/event\.isTrusted&&id==='lanProjectPeerBtn'/);assert.match(preload,/pairedProjectClick=null/);
 assert.match(preload,/action==='status'&&!pairedPanelOpened/);assert.match(main,/ownerCoordinator,confirmWindow/);
 assert.match(main,/stopPairedNative:\(\)=>pairedNativeHost\?\.stopForQuit\(\)/);
});
test('both installer paths must await exact helper exit before application replacement',()=>{
 const direct=read('desktop/native-update.js'),lan=read('desktop/update-client.js');
 const a=direct.indexOf('drain=await prepareNativeReplacement()'),b=direct.indexOf('const setup=spawn(staged');
 assert.ok(a>=0&&b>a);assert.match(direct.slice(a,b),/drain\?\.drained/);assert.match(direct.slice(a,b),/finalHash/);
 const x=lan.indexOf('drain=await this.prepareNativeReplacement()'),y=lan.indexOf('updater.quitAndInstall(false,true)',x);
 assert.ok(x>=0&&y>x);assert.match(lan.slice(x,y),/drain\?\.drained/);
});

test('bounded native signature accepts only exact OS verified root code and existing publisher pin',async()=>{
 const {verifyPinnedSignature}=require('../desktop/main-modules/paired-native-signature');
 const {WINDOWS_SIGNERS}=require('../desktop/native-update'),pin=WINDOWS_SIGNERS[0];
 const run=result=>verifyPinnedSignature('fixture',async()=>result);
 assert.equal(await run({accepted:true,code:'00000000',thumbprint:pin}),true);
 assert.equal(await run({accepted:true,code:'800B0109',thumbprint:pin}),true);
 await assert.rejects(run({accepted:true,code:'UnknownError',thumbprint:pin}),/签名无效/);
 await assert.rejects(run({accepted:true,code:'80096010',thumbprint:pin}),/签名无效/);
 await assert.rejects(run({accepted:false,code:'800B0109',thumbprint:pin}),/签名无效/);
 await assert.rejects(run({accepted:true,code:'800B0109',thumbprint:'0'.repeat(40)}),/固定证书/);
});
