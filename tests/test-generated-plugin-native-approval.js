'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {create,wire}=require('../desktop/main-modules/generated-plugin-approval');
const {installReviewedGenerated}=require('../src/core/plugins/kernel/modules/package-generated-client');
const {writePluginPackage}=require('../desktop/plugin-package-reader');
const {minimal}=require('../tools/sdk/format2-lab/examples');
const {createNativeDialogBroker}=require('../desktop/main-modules/native-dialog-broker');
const pkg=(version='1.2.0',text='candidate')=>({...minimal,manifest:{...minimal.manifest,version},files:{'plugin.js':'/* '+text+' */'}});
const hash=p=>crypto.createHash('sha256').update(writePluginPackage(p)).digest('hex');

function fixture(){
  let installed=pkg('1.1.0','old'),document='a',clock=0,decision=true,askHook,commits=0,asks=0;
  const owner={},event={owner},foreign={owner:{}};
  const identify=e=>e.owner===owner?{owner,document}:null;
  const planFor=raw=>{writePluginPackage(raw);return {pkg:structuredClone(raw),manifest:structuredClone(raw.manifest),target:'fixed',
    previousPackage:structuredClone(installed),previousVersion:installed.manifest.version,installationKind:'external',requiresRestart:false};};
  const commit=(plan,opts)=>{assert.deepEqual(opts.confirmedPlan.previousPackage,installed);assert.equal(opts.generatedBy,'native-reviewed-generated');
    if(opts.expectedPrevious!==undefined)assert.deepEqual(opts.expectedPrevious,installed);installed=structuredClone(plan.pkg);commits++;return installed;};
  const approval=create({identify,planFor,commit,encode:writePluginPackage,now:()=>clock,ask:async(_event,_owner,info)=>{
    asks++;assert.equal(info.digest,hash(pkg(info.manifest.version,'candidate')));
    if(askHook)await askHook();return decision;
  }});
  return {approval,owner,event,foreign,identify,planFor,commit,get commits(){return commits;},get asks(){return asks;},
    get installed(){return installed;},set installed(v){installed=v;},set document(v){document=v;},set clock(v){clock=v;},
    set decision(v){decision=v;},set askHook(v){askHook=v;}};
}
test('exact canonical ZIP review, same document, one use, no direct/generatedBy bypass',async()=>{
 const f=fixture(),p=pkg();
 assert.throws(()=>f.approval.install(f.event,{package:p,source:'studio-kernel'}),{code:'PLUGIN_GENERATED_APPROVAL_REQUIRED'});
 await assert.rejects(f.approval.approve(f.foreign,{package:p}),{code:'PLUGIN_GENERATED_APPROVAL_REQUIRED'});
 const review=await f.approval.approve(f.event,{package:p});
 assert.equal(review.packageDigest,hash(p));assert.equal(f.asks,1);assert.equal(f.commits,0);
 assert.throws(()=>f.approval.install(f.foreign,{token:review.token,package:p}),{code:'PLUGIN_GENERATED_APPROVAL_REQUIRED'});
 const result=f.approval.install(f.event,{token:review.token,package:structuredClone(p),expectedPrevious:f.installed});
 assert.equal(result.installed.manifest.version,p.manifest.version);assert.equal(f.commits,1);
 assert.throws(()=>f.approval.install(f.event,{token:review.token,package:p}),{code:'PLUGIN_GENERATED_APPROVAL_REQUIRED'});
});

test('declined, wrong bytes, stale old content/owner, expiry and canceled review never writes',async()=>{
 const f=fixture(),p=pkg(),unchanged=()=>assert.equal(f.commits,0);
 f.decision=false;assert.equal(await f.approval.approve(f.event,{package:p}),null);unchanged();f.decision=true;
 let row=await f.approval.approve(f.event,{package:p});
 assert.throws(()=>f.approval.install(f.event,{token:row.token,package:pkg('1.2.0','different')}),{code:'PLUGIN_INSTALL_STATE_CHANGED'});
 assert.throws(()=>f.approval.install(f.event,{token:row.token,package:p}),{code:'PLUGIN_GENERATED_APPROVAL_REQUIRED'});unchanged();
 row=await f.approval.approve(f.event,{package:p});f.installed=pkg('1.1.0','changed-old');
 assert.throws(()=>f.approval.install(f.event,{token:row.token,package:p}),{code:'PLUGIN_INSTALL_STATE_CHANGED'});unchanged();
 f.askHook=()=>{f.document='b';};await assert.rejects(f.approval.approve(f.event,{package:p}),{code:'PLUGIN_GENERATED_APPROVAL_REQUIRED'});f.askHook=null;
 row=await f.approval.approve(f.event,{package:p});f.clock=120001;
 assert.throws(()=>f.approval.install(f.event,{token:row.token,package:p}),{code:'PLUGIN_GENERATED_APPROVAL_REQUIRED'});unchanged();
 row=await f.approval.approve(f.event,{package:p});assert.equal(f.approval.cancel(f.foreign,row.token),false);
 assert.equal(f.approval.cancel(f.event,row.token),true);assert.throws(()=>f.approval.install(f.event,{token:row.token,package:p}),{code:'PLUGIN_GENERATED_APPROVAL_REQUIRED'});
 unchanged();
});

test('real main IPC wiring displays one parented native exact-package prompt, returns no arbitrary authority',async()=>{
 const f=fixture(),p=pkg(),handlers={},parent={webContents:f.owner,isDestroyed:()=>false};let prompts=0;
 const nativeDialogBroker=createNativeDialogBroker({BrowserWindow:{fromWebContents:e=>e===f.owner?parent:null}});
 wire({ipcMain:{handle:(name,fn)=>handlers[name]=fn},identify:f.identify,planFor:f.planFor,commit:f.commit,encode:writePluginPackage,
   nativeDialogBroker,installPlanError:e=>({code:e.code,message:e.message}),exposed:p=>p,
   confirm:async(target,spec)=>{
     prompts++;assert.equal(target,parent);assert.equal(spec.cancel,'取消');assert.equal(spec.accept,'安装');
     assert(spec.meta.some(([label,value])=>label==='SHA-256'&&value===hash(p)));
     assert(spec.meta.some(([label,value])=>label==='更新说明'&&value==='reviewed notice'));
     assert.match(spec.message,/可执行 JavaScript/);return true;
   }});
 const event={owner:f.owner,sender:f.owner};
 assert.equal((await handlers['plugins:installGeneratedPackage'](event,{package:p})).ok,false);
 const review=await handlers['plugins:approveGeneratedPackage'](event,{package:p,notice:'reviewed notice'});
 assert.equal(review.ok,true);assert.equal(prompts,1);assert.equal(f.commits,0);
 const result=await handlers['plugins:installGeneratedPackage'](event,{package:p,token:review.token});
 assert.equal(result.ok,true);assert.equal(f.commits,1);assert.equal(prompts,1);
 assert.equal((await handlers['plugins:installGeneratedPackage'](event,{package:p,token:review.token})).ok,false);
});

test('actual renderer client reviews once, checks upgrade lease afterward and cancels after failure; Android unchanged',async()=>{
 const p=pkg(),log=[];
 const host={isElectronApp:true,pluginApproveGeneratedPackage:async ({package:model,notice})=>{
   assert.deepEqual(model,p);assert.equal(notice,'review');log.push('review');return {ok:true,token:'native-token'};
 },pluginInstallGeneratedPackage:async row=>{assert.equal(row.token,'native-token');assert.deepEqual(row.expectedPrevious,{fixture:true});log.push('commit');return {ok:true};},
 pluginCancelGeneratedPackage:async token=>{assert.equal(token,'native-token');log.push('release');}};
 assert.deepEqual(await installReviewedGenerated(host,p,'review',async()=>{log.push('idle-recheck');return {expectedPrevious:{fixture:true}};}),{ok:true});
 assert.deepEqual(log,['review','idle-recheck','commit','release']);log.length=0;
 await assert.rejects(installReviewedGenerated(host,p,'review',async()=>{log.push('idle-recheck');throw Error('state-changed');}),/state-changed/);
 assert.deepEqual(log,['review','idle-recheck','release']);
 const canceled={...host,pluginApproveGeneratedPackage:async()=>({ok:true,canceled:true})};
 assert.equal(await installReviewedGenerated(canceled,p,'review',()=>assert.fail('no idle or commit')),null);
 await assert.rejects(installReviewedGenerated({...host,pluginApproveGeneratedPackage:undefined},p,'review',()=>assert.fail('no commit')),/确认不可用/);
 const android={isElectronApp:false,pluginInstallGeneratedPackage:async row=>{assert(!Object.hasOwn(row,'token'));return {ok:true};}};
 assert.equal((await installReviewedGenerated(android,p,undefined,async()=>({}))).ok,true);
});
