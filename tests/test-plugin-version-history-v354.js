const assert=require('assert');
const fs=require('fs');

const main=fs.readFileSync('desktop/main.js','utf8');
const pluginPackages=fs.readFileSync('desktop/main-modules/plugin-package-runtime.js','utf8');
const preload=fs.readFileSync('desktop/preload.js','utf8');
const kernel=fs.readFileSync('src/generated/runtime/plugin-kernel.js','utf8');
const ui=fs.readFileSync('src/core/plugins/manager-ui.js','utf8');

// SDK 1.33 / App 3.68.76 are current-contract-only. Package history is not a
// compatibility surface: upgrading replaces the current package directly.
for(const [name,source] of [
  ['desktop main',main],
  ['package runtime',pluginPackages],
  ['preload',preload],
  ['plugin kernel',kernel],
  ['plugin manager UI',ui]
]){
  assert(!/plugins:historyList|plugins:rollbackVersion|pluginHistoryList|pluginRollbackVersion|plugin-history-btn|版本历史/.test(source),`${name} must not expose retired package version history / rollback APIs.`);
}
assert(!pluginPackages.includes('plugin-history'),'Package runtime must not retain a plugin-history archive directory.');

// Recovery after a committed package fails to activate stays with the renderer.
// A write that did not commit must never restore a stale dialog snapshot.
assert(kernel.includes('pluginRestorePackage') && kernel.includes('oldPackage'));
const { test } = require('node:test');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { createPluginPackageRuntime } = require('../desktop/main-modules/plugin-package-runtime');
const { createPluginAuthoringRuntime } = require('../desktop/main-modules/plugin-authoring-runtime');
const { readPluginPackageFile } = require('../desktop/plugin-package-reader');
const { minimal } = require('../tools/sdk/format2-lab/examples');
const id = minimal.manifest.id;
const sample = (version, label = version) => ({
  schema: 1, manifest: { ...minimal.manifest, pluginType:'data', version }, files: { 'plugin.js': '/* ' + label + ' */' }
});

function setup(t, bundled = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dkds-install-transaction-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (bundled) {
    const base = path.join(dir, 'src', 'plugins', 'example');
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(path.join(base, 'plugin.json'), JSON.stringify({...minimal.manifest,pluginType:'data'}));
    fs.writeFileSync(path.join(base, 'plugin.js'), minimal.files['plugin.js']);
  }
  const app = { getPath: () => path.join(dir, 'profile'), getAppPath: () => dir };
  const host = createPluginPackageRuntime({ app });
  const original = host.pluginInstallPlan(sample('1.1.0'));
  host.commitPluginInstall(original, { generatedBy: 'test' });
  const target = original.target;
  const chosen = path.join(dir, 'selected.dkplugin');
  const candidate = sample('1.2.0');
  fs.writeFileSync(chosen, require('../desktop/plugin-package-reader').writePluginPackage(candidate));
  const handlers = {};
  const ipcMain = { handle: (name, fn) => { handlers[name] = fn; } };
  // Register the shipped Desktop handlers with only a temporary picker/profile.
  const source = main.slice(main.indexOf('  const installPlanError='), main.indexOf("  ipcMain.handle('plugins:exportPackage'"));
  // Non-hot data fixtures preserve the existing ordinary install/activation rollback contract.
  // Ordinary extension hot-stage and CAS are covered by electron-plugin-hot-transaction.
  const pluginHotModule=require('../desktop/main-modules/plugin-hot-runtime');
  const {EventEmitter}=require('node:events');
  const owner=new EventEmitter();owner.isDestroyed=()=>false;owner.mainFrame={url:'file:///fixture/src/index.html'};
  const ownerEvent={sender:owner,senderFrame:owner.mainFrame},foreignEvent={sender:{},senderFrame:{url:owner.mainFrame.url}};
  const identifyPluginDocument=pluginHotModule.createOwnerIdentity({primary:()=>({webContents:owner}),expectedUrl:owner.mainFrame.url,revoke:()=>{}});
  const {create,sameOwner}=require('../desktop/main-modules/plugin-activation-rollback');
  const writePluginPackage=require('../desktop/plugin-package-reader').writePluginPackage;
  const activationRollback=create({identify:identifyPluginDocument,lookup:id=>host.installedExternalPluginPackages().find(pkg=>pkg.manifest.id===id),
    restore:host.restoreInstalledPackage,encode:writePluginPackage});
  const nativeDialogBroker={run:(_event,_meta,show)=>show({webContents:owner})};
  vm.runInNewContext(source, { ...host, ipcMain, readPluginPackageFile, crypto, Buffer,identifyPluginDocument,pluginHotModule,
    sameOwner,activationRollback,validPluginId:require('../desktop/plugin-package').validPluginId,
    BrowserWindow:{fromWebContents:()=>({webContents:owner})},
    wireGeneratedPluginApproval:require('../desktop/main-modules/generated-plugin-approval').wire,
    writePluginPackage,nativeDialogBroker,confirmGeneratedPlugin:async()=>true,
    pluginHotRuntime:{stage(){throw Error('Non-hot data plugin must not enter staged route');}},
    dialog:{showOpenDialog:async()=>({filePaths:[chosen]})} });
  const authoring=createPluginAuthoringRuntime({...host,app,identify:identifyPluginDocument,nativeDialogBroker});
  authoring.installIpc(ipcMain);
  const select=async()=>{
    const picked=await handlers['plugins:selectPackage'](ownerEvent);
    assert(picked.ok,picked.error?.message);
    return ()=>handlers['plugins:installPackage'](ownerEvent,picked.token);
  };
  const generated=async pkg=>{
    const reviewed=await handlers['plugins:approveGeneratedPackage'](ownerEvent,{package:pkg});
    if(!reviewed.ok)return reviewed;
    return handlers['plugins:installGeneratedPackage'](ownerEvent,{package:pkg,token:reviewed.token});
  };
  const bytes = () => fs.readFileSync(target);
  const unchanged = before => {
    assert.deepStrictEqual(bytes(), before);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)]);
  };
  return {host,target,candidate,authoring,select,generated,bytes,unchanged,handlers,owner,ownerEvent,foreignEvent,identifyPluginDocument};
}

for (const kind of ['override', 'external', 'external-same-version']) {
  test('confirmation cannot replace a competing ' + kind + ' install', async t => {
    const { select, generated, bytes, unchanged } = setup(t, kind === 'override');
    const confirm = await select();
    const concurrent = sample(kind === 'external-same-version' ? '1.1.0' : '1.3.0', 'competing');
    assert((await generated(concurrent)).ok);
    const before = bytes();
    const result = await confirm();
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error.code, kind === 'override' ? 'PLUGIN_VERSION_NOT_NEWER' : 'PLUGIN_INSTALL_STATE_CHANGED');
    unchanged(before);
    assert.strictEqual((await confirm()).error.code, 'PLUGIN_INSTALL_SESSION_EXPIRED');
  });
}

for (const route of ['picker', 'generated', 'authoring']) {
  // Deterministic replace-denied models, not a native Windows lock test.
  for (const fault of ['EIO', 'EPERM', 'EACCES', 'EBUSY', 'ENOSPC']) {
    test(route + ': ' + fault + ' never removes or rewrites the active file', async t => {
      const { select, generated, candidate, authoring, target, bytes, unchanged } = setup(t);
      const confirm = await select();
      const before = bytes();
      const rename = fs.renameSync;
      const write = fs.writeFileSync;
      let failures = 0;
      const fail = () => { failures++; throw Object.assign(Error('simulated storage fault'), { code: fault }); };
      t.mock.method(fs, 'renameSync', (from, to) => {
        if (to === target && fault !== 'ENOSPC' && (fault !== 'EIO' || !failures)) return fail();
        return rename(from, to);
      });
      t.mock.method(fs, 'writeFileSync', (file, ...args) => {
        if (fault === 'ENOSPC' && (typeof file === 'number' || String(file).startsWith(target + '.tmp-'))) {
          write(file, 'partial');
          return fail();
        }
        return write(file, ...args);
      });
      if (route === 'authoring') {
        // Only the ordinary post-build installer, not the source interpreter.
        assert.throws(() => authoring.install({ package: candidate }), { code: fault });
      } else {
        const response = route === 'picker' ? await confirm() : await generated(candidate);
        assert.strictEqual(response.ok, false);
        assert.strictEqual(response.error.code, fault);
      }
      assert.strictEqual(failures, 1);
      unchanged(before);
    });
  }
}

test('ordinary replacement keeps the previous target until rename and supports activation recovery', async t => {
  const {host,select,target,bytes,handlers,ownerEvent}=setup(t);
  const confirm = await select();
  const before = bytes();
  const rename = fs.renameSync;
  let replaced = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === target && !replaced++) {
      assert.strictEqual(path.dirname(from), path.dirname(target));
      assert.deepStrictEqual(bytes(), before);
    }
    return rename(from, to);
  });
  const response = await confirm();
  assert(response.ok, response.error?.message);
  assert.strictEqual(replaced, 1);
  assert.strictEqual(host.currentPluginPackage(id).manifest.version, '1.2.0');
  assert(response.package.rollbackToken);
  assert(handlers['plugins:restorePackage'](ownerEvent,{id,rollbackToken:response.package.rollbackToken}).ok);
  assert.strictEqual(host.currentPluginPackage(id).manifest.version, '1.1.0');
});

test('foreign and old main documents cannot select, commit, restore, uninstall or use a compiler lease',async t=>{
  const {host,target,handlers,owner,ownerEvent,foreignEvent,candidate,bytes,unchanged,authoring,identifyPluginDocument}=setup(t);
  const before=bytes();
  assert.equal((await handlers['plugins:selectPackage'](foreignEvent)).ok,false);
  const picked=await handlers['plugins:selectPackage'](ownerEvent);assert(picked.ok);
  assert.equal(await handlers['plugins:cancelInstall'](foreignEvent,picked.token),false);
  assert.equal((await handlers['plugins:installPackage'](foreignEvent,picked.token)).ok,false);
  assert.throws(()=>handlers['plugins:restorePackage'](foreignEvent,{id,package:candidate}),/已确认安装/);
  assert.throws(()=>handlers['plugins:restorePackage'](ownerEvent,{id,package:candidate}),/已确认安装/);
  await assert.rejects(handlers['plugins:uninstall'](foreignEvent,id),/current main document/);
  assert.equal((await handlers['plugins:authoringSelectSource'](foreignEvent)).ok,false);
  const token='fixture-compiler-session';
  authoring.sessions.set(token,{package:candidate,createdAt:Date.now(),owner:identifyPluginDocument(ownerEvent)});
  for(const route of ['authoringBuild','authoringSelectRoots','authoringInstall'])
    assert.equal((await handlers['plugins:'+route](foreignEvent,{token})).ok,false);
  unchanged(before);
  owner.emit('did-start-navigation');
  assert.equal((await handlers['plugins:installPackage'](ownerEvent,picked.token)).ok,false);
  assert.equal((await handlers['plugins:authoringInstall'](ownerEvent,{token})).ok,false);
  unchanged(before);
  // Exact owner selection and ordinary uninstall remain local user actions.
  const current=await handlers['plugins:selectPackage'](ownerEvent);
  const result=await handlers['plugins:installPackage'](ownerEvent,current.token);assert(result.ok,result.error?.message);
  const installed=bytes();assert.equal(host.currentPluginPackage(id).manifest.version,'1.2.0');
  assert.throws(()=>handlers['plugins:restorePackage'](foreignEvent,{id,rollbackToken:result.package.rollbackToken}),/已确认安装/);
  assert.equal(handlers['plugins:finishInstallRollback'](foreignEvent,result.package.rollbackToken),false);
  owner.emit('did-start-navigation');
  assert.throws(()=>handlers['plugins:restorePackage'](ownerEvent,{id,rollbackToken:result.package.rollbackToken}),/已确认安装/);
  unchanged(installed);
  assert((await handlers['plugins:uninstall'](ownerEvent,id)).ok);assert.equal(fs.existsSync(target),false);
});
