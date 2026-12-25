'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash, webcrypto } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { mobilePluginArchive } = require('../mobile/scripts/mobile-plugin-archive');
const { minimal } = require('../tools/sdk/format2-lab/examples');
const { writeFormat2 } = require('../tools/sdk/plugin-package-codec');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const limit = 10 * 1024 * 1024, chunk = 512 * 1024;
const legacy = Buffer.from(JSON.stringify(minimal));
const zip = bytes => writeFormat2(bytes, { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
const archive = zip(legacy);
const script = mobilePluginArchive(root);

// Exercise the real RN request router and file service. The only native inputs
// are inert picker results, in-memory byte streams and Expo cache substitutes.
function hook(name, bindings) {
  const src = stripTypeScriptTypes(read('mobile/src/host/' + name + '.ts'), { mode: 'transform' })
    .replace(/^import .*$/gm, '').replace('export function ', 'function ');
  return vm.runInNewContext(src + '\n' + name, { ...bindings, useCallback: fn => fn }, { filename: name + '.ts' });
}

function fixture(bytes, opts = {}) {
  const size = opts.size ?? bytes.length, reported = opts.reported ?? size;
  const calls = [], reads = [], pickerOptions = [], transactions = [], packages = new Map(), grants = new Map(), streams = new Set();
  const asset = { name: opts.name || 'selected.dkplugin', size, uri: opts.uri || (opts.expo ? 'file:///cache/selected' : 'content://fixture/selected') };
  const nativeHost = opts.expo ? undefined : {
    openDocumentsExtended: () => opts.cancel ? [] : [asset],
    openDocumentRead: opts.unsupported ? undefined : () => {
      streams.add('stream');
      return { token: 'stream', size: reported, maxChunkBytes: chunk };
    },
    readDocumentReadChunk(token, offset, length) {
      reads.push({ token, offset, length });
      if (opts.readError) throw Error('Read interrupted.');
      const data = bytes.subarray(offset, offset + length);
      const row = { bytesRead: data.length, nextOffset: offset + data.length, size: reported,
        eof: data.length < length || (reported > 0 && offset + data.length >= reported), base64: data.toString('base64') };
      return { ...row, ...opts.chunk };
    },
    closeDocumentRead: token => streams.delete(token)
  };
  const DocumentPicker = { getDocumentAsync: options => { pickerOptions.push(options); return opts.cancel ? { canceled: true } : { assets: [asset] }; } };
  const FileSystem = {
    cacheDirectory: 'file:///cache/', EncodingType: { Base64: 'base64' },
    readAsStringAsync(uri, options) {
      reads.push({ uri, ...options });
      return bytes.subarray(options.position, options.position + options.length).toString('base64');
    }
  };
  const files = hook('useNativeFileService', { useRef: () => ({ current: grants }), nativeHost, DocumentPicker, FileSystem })();
  const window = { addEventListener() {}, DKDS_BUILTIN_PLUGINS: opts.builtins };
  const reply = (...args) => window.__DKDS_NATIVE_RESOLVE__(...args);
  const route = hook('useNativeRequestRouter', { nativeHost })(() => false, reply, files);
  if (!opts.web) window.ReactNativeWebView = { postMessage(data) {
    calls.push(JSON.parse(data));
    void route({ nativeEvent: { data } });
  } };
  // Only the approval branch should write to the package store.
  const indexedDB = { open() {
    const open = { result: { close() {}, transaction(name, mode) {
      const operations = [name, mode];
      transactions.push(operations);
      let pending = 0;
      const tx = { objectStore() {
        const request = result => {
          const r = { result, onsuccess: null };
          pending++;
          queueMicrotask(() => { r.onsuccess?.(); if (--pending === 0) tx.oncomplete(); });
          return r;
        };
        return {
          get(id) { operations.push('get'); return request(structuredClone(packages.get(id))); },
          getAll() { operations.push('getAll'); return request(structuredClone([...packages.values()])); },
          put(pkg) { operations.push('put'); return request(packages.set(pkg.manifest.id, structuredClone(pkg))); },
          delete(id) { operations.push('delete'); return request(packages.delete(id)); }
        };
      } };
      return tx;
    } } };
    queueMicrotask(() => open.onsuccess());
    return open;
  } };
  const platform = require('../sdk/platform-presentation-contract');
  const context = vm.createContext({ window, indexedDB, DKDSStyleGate: {}, DKDSPlatformPresentationContract: platform,
    document: { addEventListener() {}, documentElement: { classList: { add() {} }, dataset: { dkdsHost: 'mobile' } } },
    location: { search: '?reactNative=1' }, URLSearchParams, crypto: opts.noSubtle ? {} : webcrypto,
    TextEncoder, TextDecoder, atob, setTimeout, clearTimeout, structuredClone });
  for (const source of [read('src/core/host/mobile-plugin-package.js'), script,
    read('src/web-bridge.js'), read('src/core/plugins/package-check-runtime.js')]) vm.runInContext(source, context);
  async function select() {
    const before = structuredClone(packages);
    const result = await window.electronAPI.pluginSelectPackage();
    assert.equal(grants.size, 0);
    assert.equal(streams.size, 0);
    assert(!calls.some(c => c.type === 'readFile'));
    assert(!calls.some(c => JSON.stringify(c).includes(asset.uri)));
    assert.deepEqual(packages, before);
    return result;
  }
  return { select, api: window.electronAPI, recovery: window.DKDSMobilePackageRecoveryHost, window, reads, calls, packages, transactions, pickerOptions, grants };
}

test('Android pinned ZIP verification and normalized re-export work with and without native crypto', async () => {
  for (const noSubtle of [false,true]) {
    const f=fixture(archive,{noSubtle});
    const {id,version,apiVersion}=minimal.manifest;
    const api=f.window.DKDSPackageCheck.forPlugin(id);
    const pin={id,version,apiVersion,packageFormat:2,bytes:archive.length,sha256:createHash('sha256').update(archive).digest('hex')};
    // A host-owned Uint8Array from the actual renderer bridge.
    const input=await f.window.DKDSMobilePluginArchive.writePackage(minimal);
    assert.deepEqual(Buffer.from(input),archive);
    const pkg=await api.readPackage(input,pin);
    assert.deepEqual(structuredClone(pkg),minimal);
    await assert.rejects(api.readPackage(input,{...pin,sha256:'0'.repeat(64)}));
    await assert.rejects(api.readPackage(input,{...pin,packageFormat:1}));
    assert((await f.api.pluginInstallGeneratedPackage({package:pkg})).ok);
    const installed=f.packages.get(id);
    const exported=await f.window.DKDSMobilePluginArchive.writePackage(installed);
    // Installed hosts materialize omitted defaults (enabled/scripts/styles).
    const reopened=await f.window.DKDSMobilePluginArchive.normalizeStore(exported);
    assert.deepEqual(structuredClone(reopened.manifest),installed.manifest);
    assert.deepEqual(structuredClone(reopened.files),minimal.files);
    assert.deepEqual(Buffer.from(exported),require('../desktop/plugin-package-reader').writePluginPackage(installed));
  }
});

test('Android PDF reference picker neither copies, returns a URI, nor grants a content read', async () => {
  const f=fixture(Buffer.from('synthetic PDF bytes'),{name:'paper.pdf',uri:'content://private/synthetic-document'});
  assert.deepEqual(structuredClone(await f.api.pickPdfReference()),{name:'paper.pdf',size:19});
  assert.deepEqual(structuredClone(f.pickerOptions),[{type:'application/pdf',multiple:false,copyToCacheDirectory:false}]);
  assert(f.calls.some(row=>row.type==='pickPdfReference'));
  assert(!f.calls.some(row=>['openFiles','readFile','openFileRead','readFileReadChunk'].includes(row.type)));
  assert.equal(f.reads.length,0);
  assert.equal(f.grants.size,0);
  const cancel=fixture(archive,{cancel:true});
  assert.equal(await cancel.api.pickPdfReference(),null);
});

test('Web/preview cannot select a package; native picker cancellation grants nothing', async () => {
  const web = fixture(archive, { web: true });
  assert.equal((await web.select()).canceled, true);
  assert.equal(web.window.DKDSMobilePluginArchive, undefined);
  assert.equal((await web.api.pluginInstallGeneratedPackage({ package: minimal })).ok, false);
  assert.equal(web.calls.length, 0);
  const cancelled = fixture(archive, { cancel: true });
  assert.equal((await cancelled.select()).canceled, true);
  assert.equal(cancelled.reads.length, 0);
});

test('Android accepts ZIP only and applies the confirmation gate', async () => {
  for (const data of [legacy, Buffer.concat([Buffer.from([239,187,191]), legacy])])
    assert.equal((await fixture(data).select()).ok, false);
  for (const data of [archive]) {
    const f = fixture(data, { noSubtle: data === archive });
    const chosen = await f.select();
    assert(chosen.ok, chosen.error?.message);
    assert.equal(chosen.manifest.id, minimal.manifest.id);
    assert(f.calls.find(c => c.type === 'openFiles').payload.type.includes('application/zip'));
    assert.equal(await f.api.pluginCancelInstall(chosen.token), true);
    assert.equal((await f.api.pluginInstallPackage(chosen.token)).ok, false);
    const next = await f.select();
    assert.equal((await f.api.pluginInstallPackage(next.token)).ok, true);
    assert.equal((await f.api.pluginInstallPackage(next.token)).ok, false);
    const installed = f.packages.get(minimal.manifest.id);
    assert.equal(installed.schema, 1);
    assert.deepEqual(installed.files, minimal.files);
    assert.equal(f.packages.size, 1);
  }
});

test('Known and unknown sizes are bounded, contiguous and must reach physical EOF', async () => {
  const exact = Buffer.alloc(limit, 32);
  legacy.copy(exact);
  for (const size of [limit, 0]) {
    const f = fixture(exact, { size });
    const chosen = await f.select();
    assert.equal(chosen.ok, false); // exact-length non-ZIP reached EOF but is not installable
    assert.equal(f.reads.length, 21);
    assert(f.reads.every((r, i) => r.offset === i * chunk && r.length === (i === 20 ? 1 : chunk)));
  }
  const over = Buffer.concat([exact, Buffer.from(' ')]);
  for (const size of [limit+1, 0, limit]) {
    const f = fixture(over, { size });
    assert.match((await f.select()).error.message, /10 MiB/);
    assert.equal(f.reads.length, size > limit ? 0 : 21);
  }
});

test('Interrupted, extra, short, unsupported and damaged input never stage an install', async () => {
  const damaged = Buffer.from(archive);
  damaged[damaged.indexOf(minimal.files['plugin.js'])] ^= 1;
  for (const [data, options] of [
    [archive.subarray(0, -1)], [damaged], [legacy, { unsupported: true }], [legacy, { readError: true }],
    [legacy, { size: legacy.length + 1 }], [legacy, { size: legacy.length - 1 }], [legacy, { reported: 1 }],
    [legacy, { chunk: { bytesRead: -1 } }], [legacy, { chunk: { nextOffset: 1 } }],
    [legacy, { chunk: { base64: '' } }], [legacy, { chunk: { eof: false } }]
  ]) {
    const result = await fixture(data, options).select();
    assert.equal(result.ok, false);
    assert.equal(result.token, undefined);
  }
});

test('Expo adapter only accepts bounded picker cache copies, never a fallback after SAF errors', async () => {
  for (const bytes of [archive]) {
    const f = fixture(bytes, { expo: true });
    const chosen = await f.select();
    assert(chosen.ok, chosen.error?.message);
    assert.deepEqual(f.reads, [{ uri: 'file:///cache/selected', encoding: 'base64', position: 0, length: bytes.length + 1 }]);
  }
  for (const options of [{ size: 0 }, { size: limit+1 }, { uri: 'content://fixture/selected' }, { size: 5 }]) {
    const f = fixture(archive, { expo: true, ...options });
    assert.equal((await f.select()).ok, false);
    assert.equal(f.reads.length, options.size === 5 ? 1 : 0);
  }
});

test('Pending ZIP confirmations never overwrite a different same-ID record', async () => {
  const id = minimal.manifest.id;
  const old = { ...minimal, installedAt: 'before' };
  const newer = { ...old, manifest: { ...old.manifest, version: '2.0.0' } };
  for (const data of [archive]) {
    for (const [before, latest] of [
      [undefined, newer], [old, undefined], [old, newer], [old, { ...old, installedAt: 'after' }],
      [old, { ...old, files: { 'plugin.js': '/* new bytes; same metadata */' } }]
    ]) {
      const f = fixture(data);
      if (before) f.packages.set(id, before);
      const chosen = await f.select();
      assert(chosen.ok);
      if (latest) f.packages.set(id, latest); else f.packages.delete(id);
      const stale = await f.api.pluginInstallPackage(chosen.token);
      assert.equal(stale.error?.code, 'mobile-install-state-changed');
      assert.deepEqual(f.transactions.at(-1), ['packages', 'readwrite', 'get']);
      assert.deepEqual(f.packages.get(id), latest);
      assert.equal((await f.api.pluginInstallPackage(chosen.token)).error.code, 'mobile-install-token-expired');

      // The same external package can still be deliberately chosen again.
      const current = await f.select();
      const approved = await f.api.pluginInstallPackage(current.token);
      assert.equal(approved.ok, true);
      assert.deepEqual(f.transactions.at(-1), ['packages', 'readwrite', 'get', 'put']);
      assert.deepEqual(approved.package.previousPackage, latest || null);
      assert.deepEqual(f.packages.get(id).files, minimal.files);
    }
  }
});

test('Android opted algorithm updates stage only the exact higher provider for restart', async () => {
  const template = require('../sdk/templates/cooperative-algorithm-provider/plugin.json');
  const version = v => ({schema:1,manifest:{...template,version:v,
    algorithmProvides:[{...template.algorithmProvides[0],version:v}]},files:{'plugin.js':'// inert provider fixture'}});
  const id=template.id;
  const f=fixture(zip(Buffer.from(JSON.stringify(version('1.1.0')))));
  const initial=await f.api.pluginInstallGeneratedPackage({package:version('1.0.0')});
  assert.equal(initial.ok,true);
  assert.equal(initial.package.requiresRestart,undefined);
  const old=structuredClone(f.packages.get(id));
  const selected=await f.select();
  assert.equal(selected.ok,true);
  assert.equal(selected.requiresRestart,true);
  assert.equal(selected.previousVersion,'1.0.0');
  assert.deepEqual(f.packages.get(id),old);
  const accepted=await f.api.pluginInstallPackage(selected.token);
  assert.equal(accepted.ok,true);
  assert.equal(accepted.package.requiresRestart,true);
  assert.equal(accepted.package.installationKind,'external');
  assert.deepEqual(structuredClone(accepted.package.previousPackage),old);
  assert.equal(f.packages.get(id).manifest.version,'1.1.0');
  assert.equal(f.packages.get(id).requiresRestart,undefined);
  assert.deepEqual(f.transactions.at(-1),['packages','readwrite','get','put']);
  const next=await f.api.pluginInstallGeneratedPackage({package:version('1.2.0')});
  assert.equal(next.ok,true);
  assert.equal(next.package.requiresRestart,true);
  assert.equal(next.package.previousPackage.manifest.version,'1.1.0');
  assert.deepEqual(f.transactions.at(-1),['packages','readwrite','get','put']);
  const ready=structuredClone(f.packages.get(id));
  const changed=version('1.3.0'); changed.manifest.algorithmProvides[0].title='Other';
  for(const packageCandidate of [version('1.1.0'),version('1.2.0'),changed]){
    const denied=await f.api.pluginInstallGeneratedPackage({package:packageCandidate});
    assert.equal(denied.ok,false);
    assert.deepEqual(f.packages.get(id),ready);
  }
  assert.equal((await f.select()).ok,false);
  assert.deepEqual(f.packages.get(id),ready);
});

test('Android rollback tries only the last confirmed same-ID override, not an intermediate draft', async () => {
  const id = minimal.manifest.id;
  const version = v => ({ ...minimal, manifest: { ...minimal.manifest, version: v } });
  const old = { ...version('1.2.0'), installedAt: 'confirmed' };
  const baseline = { id, manifest: version('1.0.0').manifest };
  const data = zip(Buffer.from(JSON.stringify(version('1.3.0'))));
  const f = fixture(data, { builtins: [baseline] });
  f.packages.set(id, old);
  const selected = await f.select();
  assert(selected.ok);
  assert.equal(selected.installationKind,'override');
  assert.equal(await f.api.pluginCancelInstall(selected.token),true);
  assert.deepEqual(f.packages.get(id),old);
  const accepted = await f.api.pluginInstallPackage((await f.select()).token);
  assert.equal(accepted.requiresRestart,true);
  assert.deepEqual(structuredClone(accepted.package.previousPackage),old);
  assert.equal(Object.hasOwn(accepted.package,'androidOverrideTrial'),false);
  const second = await f.api.pluginInstallGeneratedPackage({package:version('1.4.0')});
  assert.equal(second.ok,true);
  let scanned = await f.api.pluginOverrideList();
  assert.deepEqual(structuredClone(scanned.trialIds),[id]);
  assert.equal(scanned.packages[0].manifest.version,'1.4.0');
  assert.equal(Object.hasOwn(scanned.packages[0],'androidOverrideTrial'),false);
  assert.equal((await f.api.pluginSettleMobileOverride(id,'ignore')).ok,false);
  assert.deepEqual(structuredClone(await f.api.pluginSettleMobileOverride(id,'restore')),{ok:true,package:old});
  const {androidRollback,...restored}=f.packages.get(id);
  assert.deepEqual(restored,old);
  assert.equal(androidRollback.confirmed,false);
  assert.equal(await f.recovery.read(id,'1.2.0','override'),null);
  assert.equal(await f.recovery.confirm(id,'1.2.0','override'),true);
  assert.deepEqual(structuredClone(await f.recovery.read(id,'1.2.0','override')),
    {schema:1,id,failedVersion:'1.4.0',restoredVersion:'1.2.0',activeVersion:'1.2.0',confirmed:true});
  assert.equal((await f.api.pluginSettleMobileOverride(id,'restore')).ok,false);

  // No stable previous override: this recovery removes only the failed
  // overlay, allowing cold startup to resume from the installed APK baseline.
  f.packages.clear();
  await f.api.pluginInstallPackage((await f.select()).token);
  scanned = await f.api.pluginOverrideList();
  assert.deepEqual(structuredClone(scanned.trialIds),[id]);
  assert.deepEqual(structuredClone(await f.api.pluginSettleMobileOverride(id,'restore')),{ok:true,package:null});
  const marker=f.packages.get(id);
  assert.equal(marker.manifest.version,'0.0.0');
  assert.equal(marker.files,undefined);
  assert.deepEqual(structuredClone((await f.api.pluginOverrideList()).packages),[]);
  assert.equal(await f.recovery.read(id,'1.0.0','builtin'),null);
  assert.equal(await f.recovery.confirm(id,'1.0.0','builtin'),true);
  assert.equal((await f.recovery.read(id,'1.0.0','builtin')).failedVersion,'1.3.0');
  // Cancelling a same-version retry preserves the old outcome. Approving it
  // removes that outcome in the same CAS that stages the new attempt.
  assert.equal(await f.api.pluginCancelInstall((await f.select()).token),true);
  assert.equal((await f.recovery.read(id,'1.0.0','builtin')).confirmed,true);
  await f.api.pluginInstallPackage((await f.select()).token);
  assert.equal(await f.recovery.read(id,'1.0.0','builtin'),null);
  assert.equal(Object.hasOwn(f.packages.get(id),'androidRollback'),false);
  await f.api.pluginOverrideList();
  assert.equal((await f.api.pluginSettleMobileOverride(id,'keep')).ok,true);
  assert.equal(f.packages.get(id).manifest.version,'1.3.0');
  assert.equal(Object.hasOwn(f.packages.get(id),'androidOverrideTrial'),false);
  assert.deepEqual(structuredClone((await f.api.pluginOverrideList()).trialIds),[]);
});

test('A stale Android WebView cannot confirm or roll back a more recent installed record', async () => {
  const id = minimal.manifest.id;
  const version = v => ({ ...minimal, manifest: { ...minimal.manifest, version: v } });
  for(const decision of ['keep','restore']){
    const f = fixture(zip(Buffer.from(JSON.stringify(version('1.2.0')))),{ builtins:[{id,manifest:minimal.manifest}] });
    assert.equal((await f.api.pluginInstallPackage((await f.select()).token)).ok,true);
    const scanned = await f.api.pluginOverrideList();
    assert.deepEqual(structuredClone(scanned.trialIds),[id]);
    const other = { ...version('1.4.0'), installedAt:'new' };
    f.packages.set(id, other);
    assert.equal((await f.api.pluginSettleMobileOverride(id,decision)).ok,false);
    assert.deepEqual(f.transactions.at(-1),['packages','readwrite','get']);
    assert.deepEqual(f.packages.get(id),other);
  }
  const web = fixture(archive,{web:true});
  assert.equal((await web.api.pluginSettleMobileOverride(id,'restore')).ok,false);
  assert.equal(web.transactions.length,0);
  assert.equal(typeof web.window.DKDSPackageCheck.forPlugin(id).readPackage,'undefined');
  assert.equal(web.recovery,undefined);
});

test('An older recovered activation cannot overwrite a newly staged retry receipt', async () => {
  const id = minimal.manifest.id;
  const draft = { ...minimal, manifest: { ...minimal.manifest, version:'1.2.0' } };
  const f = fixture(zip(Buffer.from(JSON.stringify(draft))),{ builtins:[{id,manifest:minimal.manifest}] });
  assert((await f.api.pluginInstallPackage((await f.select()).token)).ok);
  await f.api.pluginOverrideList();
  assert((await f.api.pluginSettleMobileOverride(id,'restore')).ok);
  const marker=f.packages.get(id);
  assert.equal(await f.recovery.read(id,'1.0.0','builtin'),null);
  assert.equal(await f.recovery.confirm(id,'1.0.0','override'),null);
  assert.equal(await f.recovery.read('org.example.other','1.0.0','builtin'),null);
  assert((await f.api.pluginInstallPackage((await f.select()).token)).ok);
  const retry=f.packages.get(id);
  assert.equal(await f.recovery.confirm(id,'1.0.0','builtin'),false);
  assert.deepEqual(f.packages.get(id),retry);
  assert.equal(await f.recovery.read(id,'1.0.0','builtin'),null);
  await f.api.pluginOverrideList();
  assert((await f.api.pluginSettleMobileOverride(id,'restore')).ok);
  assert.notEqual(f.packages.get(id).androidRollback.attemptId,marker.androidRollback.attemptId);
  assert.equal(await f.recovery.confirm(id,'1.0.0','builtin'),true);
  assert.equal((await f.recovery.read(id,'1.0.0','builtin')).confirmed,true);
  await f.api.pluginUninstall(id);
  assert.equal(await f.recovery.read(id,'1.0.0','builtin'),null);
});

test('Non-canonical legacy update labels preserve recovery without claiming a structured receipt', async () => {
  const id=minimal.manifest.id;
  for(const version of ['1.2.0-old suffix','01.2.0','100000000.2.0']){
    const draft={...minimal,manifest:{...minimal.manifest,version}};
    const f=fixture(archive,{builtins:[{id,manifest:minimal.manifest}]});
    assert((await f.api.pluginInstallGeneratedPackage({package:draft})).ok);
    await f.api.pluginOverrideList();
    assert((await f.api.pluginSettleMobileOverride(id,'restore')).ok);
    assert(!f.packages.has(id));
    assert.equal(await f.recovery.confirm(id,'1.0.0','builtin'),null);
    assert.equal(await f.recovery.read(id,'1.0.0','builtin'),null);
  }
});

test('Mobile picker and self-update share one per-ID owner until settlement; other IDs and Desktop remain independent', async t => {
  const previous = { window: global.window, style: global.DKDSStyleGate };
  t.after(() => {
    if (previous.window === undefined) delete global.window; else global.window = previous.window;
    if (previous.style === undefined) delete global.DKDSStyleGate; else global.DKDSStyleGate = previous.style;
  });
  const item = id => ({ ...minimal, manifest: { ...minimal.manifest, id } });
  const a = item('org.example.first'), b = item('org.example.other');
  const cancelled = [], commits = [];
  let confirm = true, picks = 0, barrier = null;
  async function apply(pkg) {
    commits.push(pkg.manifest.id);
    if (barrier) {
      const mine = barrier;
      barrier = null;
      mine.entered();
      await mine.wait;
    }
    return { ok: true, package: {...pkg,installationKind:'external',requiresRestart:true}, requiresRestart: true };
  }
  function hold() {
    let entered, release, fail;
    const started = new Promise(resolve => { entered = resolve; });
    const wait = new Promise((resolve, reject) => { release = resolve; fail = reject; });
    barrier = { entered, wait };
    return { started, release, fail };
  }
  const api = {
    isNativeClient: true,
    pluginSelectPackage: async () => ({ ok: true, manifest: a.manifest, token: 'selected-' + ++picks }),
    pluginCancelInstall: async token => cancelled.push(token),
    pluginInstallPackage: () => apply(a),
    pluginValidateGeneratedPackage: async pkg => ({ ok: true, package: pkg }),
    pluginInstallGeneratedPackage: ({ package: pkg }) => apply(pkg)
  };
  global.DKDSStyleGate = {};
  global.window = { electronAPI: api, DKDSUI: { dialogs: { confirm: () => confirm } } };
  require('../src/core/plugins/kernel/modules/package-runtime');
  const packages = require('../src/core/plugins/package-check-runtime');
  const pick = window.DKDSPlugins.external.install;
  const self = packages.forPlugin(a.manifest.id);
  const other = packages.forPlugin(b.manifest.id);
  assert.throws(() => self.install(b), /only update itself/);
  const busy = { code: 'mobile-install-in-progress' };

  confirm = false;
  assert.equal(await pick(), null);
  confirm = true;
  assert.deepEqual(cancelled, ['selected-1']);
  const pending = hold();
  const first = pick();
  await pending.started;
  try {
    await assert.rejects(self.install(a), busy);
    await assert.rejects(pick(), busy);
    assert.deepEqual(cancelled, ['selected-1', 'selected-3']);
    assert.equal((await other.install(b)).installationKind, 'external');
    assert.deepEqual(commits, [a.manifest.id, b.manifest.id]);
  } finally { pending.release(); }
  await first;
  const update = hold();
  const second = self.install(a);
  await update.started;
  try { await assert.rejects(pick(), busy); }
  finally { update.fail(Error('Expected install failure.')); }
  await assert.rejects(second, /Expected install failure/);
  assert.equal((await pick()).requiresRestart, true);

  api.isNativeClient = false;
  const desktop = hold();
  const third = pick();
  await desktop.started;
  try { assert.equal((await self.install(a)).requiresRestart, true); }
  finally { desktop.release(); }
  await third;
});

test('External card update: same-version replacement invalidates consent; approved snapshot uses one transaction', async () => {
  const f=fixture(legacy), id=minimal.manifest.id;
  const source={...minimal,installedAt:'original'};
  const next={...minimal,manifest:{...minimal.manifest,version:'1.0.1'}};
  f.packages.set(id,source);
  assert.equal(f.api.pluginInstallSupportsSnapshot,true);
  const expectedPrevious=(await f.api.pluginExternalList()).packages[0];
  f.packages.set(id,{...source,files:{'plugin.js':'/* changed */'}});
  const blocked=await f.api.pluginInstallGeneratedPackage({package:next,expectedPrevious});
  assert.equal(blocked.ok,false);
  assert.equal(f.packages.get(id).files['plugin.js'],'/* changed */');
  f.packages.set(id,{...source,installedAt:'reinstalled'});
  assert.equal((await f.api.pluginInstallGeneratedPackage({package:next,expectedPrevious})).ok,false);
  assert.equal(f.packages.get(id).installedAt,'reinstalled');
  f.packages.set(id,source);
  assert.equal((await f.api.pluginInstallGeneratedPackage({package:next,expectedPrevious})).ok,true);
  assert.deepEqual(f.transactions.at(-1),['packages','readwrite','get','put']);
  assert.equal(f.packages.get(id).manifest.version,'1.0.1');
});
