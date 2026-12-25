'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {minimal}=require('../tools/sdk/format2-lab/examples');
const {create}=require('../src/core/plugins/kernel/modules/package-upgrade');
const {commandGet,registerCommand,runCommand,reserveUiCommand}=require('../src/core/plugins/kernel/modules/commands/toolbar');
const {createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime');
const {readPinnedPluginPackage,writePluginPackage}=require('../desktop/plugin-package-reader');
const {normalizePluginPackage}=require('../desktop/plugin-package');
const packageCheck=require('../src/core/plugins/package-check-runtime');
const {id,apiVersion,version:from}=minimal.manifest,version='1.0.1';
const sha=data=>createHash('sha256').update(data).digest('hex');
const next={...minimal,manifest:{...minimal.manifest,version}};
const statusName='sample.status',installName='sample.plugin_install';

// Only inert SDK fixtures, no network, file picker or plugin code execution.
// Exercise the same private command dispatcher as UI / MCP.
async function exercise(options={},check){
  const {window:previous,fetch:previousFetch}=global;
  const source={...normalizePluginPackage(minimal),installedAt:'original'};
  const {schema,manifest,files}=source;
  const active=new Map([[id,{}]]),externalPackages=new Map([[id,source]]);
  const target={...next,manifest:{...next.manifest,...options.manifest}};
  const bytes=writePluginPackage(target);
  const row={id,from,version,apiVersion,appId:'org.example.host',minimumCore:'3.72.41',domain:'sample',
    packageFormat:2,idle:{connection:'disconnected',shutdownUnknown:false,run:null},
    availability:'available',notice:'Review saved plans before reconnecting.',
    bytes:bytes.length,sha256:sha(bytes),url:'https://example.invalid/snapshot.dkplugin',...options.pin};
  const plugin={...manifest,enabled:true,active:true,source:'external'};
  const log={reads:0,prompts:0,installs:0,checks:0};
  let upgrade;
  const context={active,source,plugin,log,row,bytes};
  const cleanup=[];
  function register(name,handler,destructive){
    const properties=destructive?{packageText:{type:'string'},sha256:{type:'string'}}:{};
    const domainCommand={domain:row.domain,destructive,replayable:false,inputSchema:{type:'object',properties,additionalProperties:false}};
    cleanup.push(registerCommand(id,name,handler,{domainCommand},from));
  }
  register(statusName,async(args,ctx)=>{
    assert.deepEqual(args,{});assert.equal(ctx.source,'ui');
    log.checks++;
    return {...row.idle,...options.status?.(log.checks)};
  },false);
  register(installName,()=>assert.fail('ZIP must not go through a legacy file-text command'),true);
  const installGeneratedPluginPackage=async (pkg,{reviewNotice}={})=>{
    assert.deepEqual(pkg,target);
    assert.equal(upgrade.pendingFor(pkg),true);
    if(window.electronAPI.isElectronApp){
      const review=await window.electronAPI.pluginApproveGeneratedPackage({package:pkg,notice:reviewNotice});
      if(review.canceled)return null;
    }
    await options.installing?.(context);
    const {expectedPrevious}=await upgrade.beforeCommit(pkg,normalizePluginPackage(pkg));
    assert.deepEqual(expectedPrevious,source);
    await assert.rejects(upgrade.beforeCommit(pkg,normalizePluginPackage(pkg)),/已变更/);
    log.installs++;plugin.version=version;
    return {id,version};
  };
  try{
    global.window={
      DKDSProduct:{appId:row.appId},DKDS_EXTERNAL_UPGRADES:[row],DKDS_BUILTIN_PLUGIN_INDEX_META:{appVersion:'3.72.41'},
      DKDSPlugins:{manager:{get:key=>key===id?plugin:null}},
      DKDSPluginContract:{API_VERSION:apiVersion,validateManifest:()=>({ok:!options.invalid})},
      DKDSPackageCheck:packageCheck,
      DKDSUI:{dialogs:{confirm:async spec=>{
        log.prompts++;
        assert.equal(spec.tone,'warning');
        assert.ok(spec.message.includes(row.notice));
        assert.ok(spec.meta.some(m=>m.value===row.sha256));
        assert.ok(spec.subtitle.includes(from)&&spec.subtitle.includes(version));
        return options.confirm?options.confirm(context):true;
      }}},
      electronAPI:{
        isElectronApp:true,pluginInstallSupportsSnapshot:true,pluginReadPackage:readPinnedPluginPackage,
        pluginExternalList:async()=>({packages:[options.stored?.(source)??source]}),
        pluginValidateGeneratedPackage:async pkg=>({package:normalizePluginPackage(pkg),previousVersion:from,...options.plan}),
        pluginApproveGeneratedPackage:async({package:pkg,notice})=>{
          log.prompts++;assert.deepEqual(pkg,target);assert.equal(notice,row.notice);assert.equal(sha(writePluginPackage(pkg)),row.sha256);
          const approved=options.confirm?await options.confirm(context):true;
          return approved?{ok:true,token:'native-reviewed'}:{ok:true,canceled:true};
        },
        pluginCancelGeneratedPackage(){},
        pluginInstallGeneratedPackage(){throw Error('Must not bypass guarded plugin command');},
        pluginRestorePackage(){},...options.host
      }
    };
    global.fetch=async(url,init)=>{
      log.reads++;
      assert.equal(url,row.url);assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');
      return options.response?options.response(bytes):new Response(bytes);
    };
    const lookup=name=>options.describe?options.describe(commandGet(name)):commandGet(name);
    upgrade=create({active,externalPackages,runCommand,reserveUiCommand,commandGet:lookup,installGeneratedPluginPackage,
      validateGeneratedPluginPackage:window.electronAPI.pluginValidateGeneratedPackage});
    const invoke=()=>upgrade.action(plugin).onInvoke();
    Object.assign(context,{upgrade,invoke});
    await check(context);
    assert.equal(upgrade.pendingFor(source),false);
  }finally{
    cleanup.forEach(fn=>fn());
    global.fetch=previousFetch;
    if(previous===undefined)delete global.window;else global.window=previous;
  }
}

test('App catalog is frozen, product scoped and absent from the built-in list',()=>{
  const {source}=require('../scripts/generate-plugin-index').buildPluginIndexSource();
  const {upgrades}=require('../release-catalog/plugin-upgrades.json');
  const {appId}=require('../src/core/host/product-profile');
  const window={};vm.runInNewContext(source,{window});
  const pins=window.DKDS_EXTERNAL_UPGRADES;
  assert.deepEqual(structuredClone(pins),upgrades.filter(row=>row.appId===appId));
  assert.ok(Object.isFrozen(pins));
  for(const row of pins){
    assert.ok(Object.isFrozen(row)&&Object.isFrozen(row.idle));
    assert.ok(!window.DKDS_BUILTIN_PLUGINS.some(b=>b.id===row.id));
    assert.ok(row.url.includes(row.version));
  }
});

test('Only enabled external source identity without a product / version mismatch is eligible',async()=>{
  await exercise({},async({plugin,upgrade,log})=>{
    const {action}=upgrade;
    assert.equal(action(plugin).label,'检查更新');
    for(const change of [{source:'builtin'},{source:'override'},{id:'other'},{version},{enabled:false},{active:false},{apiVersion:'0'}])
      assert.equal(action({...plugin,...change}),null);
    window.electronAPI.isWebClient=true;assert.equal(action(plugin),null);
    window.electronAPI.isWebClient=false;window.DKDSProduct.appId='another';assert.equal(action(plugin),null);
    assert.equal(log.reads,0);
  });
});

test('Desktop / native-only bridge: consent, exact source and target, one-shot guard',async()=>{
  for(const host of [{},{isElectronApp:false,isNativeClient:true}]){
    await exercise({host,installing:async({upgrade})=>{
      await assert.rejects(upgrade.beforeCommit({...next,files:{}},normalizePluginPackage(next)),/已变更/);
      await assert.rejects(upgrade.beforeCommit(next,{...normalizePluginPackage(next),files:{}}),/已变更/);
      await assert.rejects(runCommand(installName,{packageText:JSON.stringify(next),sha256:sha(JSON.stringify(next))},{source:'mcp'}),/正在进行/);
    }},async({invoke,log,plugin,upgrade})=>{
      assert.equal((await invoke()).version,version);
      assert.deepEqual(log,{reads:1,prompts:1,installs:1,checks:host.isElectronApp===false?4:3});
      assert.equal(upgrade.action(plugin),null);
    });
  }
});

test('Cancel, overlap, stale source, missing capabilities, unsafe states or malformed bytes never commit',async()=>{
  const reject=async(options,prompts=0,reads=0)=>{
    await exercise(options,async({invoke,log})=>{
      await assert.rejects(invoke());
      assert.deepEqual([log.installs,log.prompts,log.reads],[0,prompts,reads]);
    });
  };
  await exercise({confirm:async({invoke})=>{
    await assert.rejects(invoke(),/正在检查/);
    await assert.rejects(runCommand(installName,{}, {source:'mcp'}),/正在进行/);
    return false;
  }},async({invoke,log})=>{
    assert.equal(await invoke(),null);
    assert.equal(log.installs,0);
    reserveUiCommand(installName).release();
  });
  for(const host of [{pluginInstallSupportsSnapshot:false},{pluginRestorePackage:undefined},{isElectronApp:false}])await reject({host});
  for(const change of [{pluginId:'other'},{pluginVersion:'0'},{replayable:true},{domain:'other'},{inputSchema:{}}])
    await reject({describe:cmd=>cmd.id===installName?{...cmd,...change}:cmd});
  await reject({pin:{sha256:'0'.repeat(64)}},0,1);
  await reject({pin:{minimumCore:'4.0.0'}});
  for(const state of [{connection:'connected'},{run:{}},{run:undefined},{shutdownUnknown:true},{shutdownUnknown:undefined}]){
    await reject({status:()=>state});
    await reject({status:i=>i===3?state:{}},1,1);
  }
  await reject({response:()=>{throw TypeError('offline');}},0,1);
  await reject({response:()=>({ok:true,redirected:true})},0,1);
  await reject({response:b=>new Response(b.subarray(1))},0,1);
  await reject({response:b=>new Response(Buffer.concat([b,b]))},0,1);
  await reject({response:b=>new Response(Buffer.alloc(b.length))},0,1);
  await reject({plan:{installationKind:'override'}},0,1);
  await reject({plan:{previousVersion:version}},0,1);
  await reject({invalid:true},0,1);
  for(const manifest of [{id:'org.example.other'},{version:from},{pluginDependencies:[{id:'missing'}]}])
    await reject({manifest},0,1);
  await reject({confirm:({active})=>{active.set(id,{});return true;}},1,1);
  await reject({stored:s=>({...s,installedAt:'reinstalled'})},1,1);
  await reject({stored:s=>({...s,files:{...s.files,'plugin.js':'changed'}})},1,1);
});

test('An in-flight command cannot be reserved, stale reservations cannot run, unrelated commands are unaffected',async()=>{
  let finish;
  const release=new Promise(resolve=>{finish=resolve;});
  const fn=registerCommand(id,installName,()=>release);
  const fn2=registerCommand(id,statusName,()=>42);
  const pending=runCommand(installName);
  assert.throws(()=>reserveUiCommand(installName),/正在进行/);
  finish();await pending;
  const r=reserveUiCommand(installName);
  assert.equal(await runCommand(statusName),42);
  await r.run({});
  assert.throws(()=>r.run({}),/正在进行/);
  r.release();fn();fn2();
});

test('Desktop final commit rejects same-version reinstall and changed content; unguarded old calls still work',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-migration-'));
  try{
    const host=createPluginPackageRuntime({app:{getPath:()=>dir,getAppPath:()=>path.resolve(__dirname,'..')}});
    host.commitPluginInstall(host.pluginInstallPlan(minimal));
    const previous=host.readInstalledExternalPlugins().packages[0];
    assert.ok(previous.installedAt);
    for(const wrong of [{...previous,installedAt:'different'},{...previous,files:{'plugin.js':'different'}}]){
      assert.throws(()=>host.commitPluginInstall(host.pluginInstallPlan(next),{expectedPrevious:wrong}),{code:'PLUGIN_INSTALL_STATE_CHANGED'});
      assert.equal(host.currentPluginPackage(id).manifest.version,from);
    }
    const ok=host.commitPluginInstall(host.pluginInstallPlan(next),{expectedPrevious:previous});
    assert.equal(ok.manifest.version,version);
    assert.equal(ok.previousPackage.manifest.version,from);
    host.restoreInstalledPackage(id,ok.previousPackage);
    assert.equal(host.currentPluginPackage(id).manifest.version,from);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('A held transition is informational only; no request, confirmation or install',async()=>{
  for(const availability of ['hold',undefined,'unknown']){
    const notice='Back up and review your existing project.';
    await exercise({pin:{availability,notice}},async({invoke,log})=>{
      const dialogs=window.DKDSUI.dialogs;
      let count=0;
      dialogs.alert=async spec=>{
        count++;
        assert.equal(spec.tone,'warning');
        assert.ok(spec.message.includes(notice));
        assert.equal(spec.actions,undefined);
      };
      assert.equal((await invoke()).blocked,true);
      assert.equal(count,1);
      delete dialogs.alert;
      await assert.rejects(invoke(),/暂缓/);
      assert.deepEqual(log,{reads:0,prompts:0,installs:0,checks:0});
    });
  }
});

test('Reviewed notices are required, bounded and text-only; invalid catalog cannot enable a held release',()=>{
  const {externalUpgrades}=require('../scripts/generate-plugin-index');
  const {upgrades}=require('../release-catalog/plugin-upgrades.json');
  const pin=upgrades.find(r=>r.id==='com.dkts.keithley-4200'&&r.from==='0.8.106');
  assert.equal(pin.minimumCore,'3.72.43');
  assert.equal(pin.packageFormat,2);
  assert.ok(!upgrades.some(r=>r.id===pin.id&&r.from===pin.from&&r.availability==='available'&&r.version!=='0.8.206'));
  if(pin.availability==='hold')assert.match(pin.notice,/超限.*停止.*继续.*固定偏置.*按段.*首读.*点数.*另存.*导出.*离线.*连接/);
  else assert.match(pin.notice,/ZIP.*保留.*离线.*连接/);
  const validate=p=>externalUpgrades({schema:1,upgrades:[p]},p.appId);
  for(const change of [{availability:'auto'},{availability:undefined},{notice:''},{notice:' x '},
    {notice:null},{notice:'a'.repeat(321)},{notice:'<img>'},{notice:'line\nbreak'},{onInvoke:'ignored'}])
    assert.throws(()=>validate({...pin,...change}),/Invalid external upgrade pin/);
  assert.deepEqual(validate(pin),[pin]);
  assert.deepEqual(externalUpgrades({schema:1,upgrades:[pin]},'another.app'),[]);
});
