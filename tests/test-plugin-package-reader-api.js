'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../src/core/plugins/package-check-runtime.js'), 'utf8');
const host = require('../desktop/plugin-package-reader');
const codec = require('../tools/sdk/plugin-package-codec');
const { multiple } = require('../tools/sdk/format2-lab/examples');
const { id, version, apiVersion } = multiple.manifest;
const json = Buffer.from(JSON.stringify(multiple));
const expected = (bytes, packageFormat) => ({
  id, version, apiVersion, packageFormat, bytes: bytes.length,
  sha256: crypto.createHash('sha256').update(bytes).digest('hex')
});
const zip = codec.writeFormat2(json, expected(json, 1));
function fixture(options = {}) {
  const reads = [], installs = [];
  const window = {
    electronAPI: {
      isElectronApp: true,
      pluginReadPackage(bytes, pin) {
        reads.push({ bytes: bytes.length, pin });
        return structuredClone(host.readPinnedPluginPackage(bytes, pin));
      },
      ...options
    },
    DKDSPlugins: { external: { installPackage(pkg) { installs.push(pkg); } } }
  };
  vm.runInNewContext(source, { window, Uint8Array });
  return { api: window.DKDSPackageCheck.forPlugin(id), reads, installs };
}

test('Desktop: ZIP-only round-trip with exact source, order and identity; no implicit install', async () => {
  const { api, reads, installs } = fixture();
  assert.equal(typeof api.readPackage, 'function');
  await assert.rejects(api.readPackage(json, expected(json, 1)));
  for (const [input, format] of [[zip, 2]]) {
    const data = Buffer.concat([Buffer.alloc(3), input, Buffer.alloc(3)]).subarray(3, input.length + 3);
    const pin = expected(input, format);
    const task = api.readPackage(data, pin);
    data.fill(0);
    pin.id = 'changed';
    const result = await task;
    assert.deepEqual(structuredClone(result), multiple);
    assert.equal(codec.readPackage(input, expected(input, format)).packageFormat, format);
    result.files['plugin.js'] = 'changed';
    assert.deepEqual(await api.readPackage(input, expected(input)), multiple);
  }
  assert.equal(reads.length, 2);
  assert.equal(installs.length, 0);
  assert.throws(() => api.install({ manifest: { id: 'another.plugin' } }));
  assert.equal(installs.length, 0);
  api.install(multiple);
  assert.deepEqual(installs, [multiple]);
});

test('a pin is mandatory; reject wrong identity, digest, format and bounds without fallback', async () => {
  const { api, reads, installs } = fixture();
  const pin = expected(zip, 2);
  const bad = [
    [zip, undefined], [zip, { ...pin, id: 'another.plugin' }], [zip, { ...pin, bytes: 0 }],
    [zip, { ...pin, sha256: '' }], [zip, { ...pin, apiVersion: '' }],
    [json.toString(), pin], [zip, { ...pin, packageFormat: '2' }],
    [new Uint8Array(10 * 1024 * 1024 + 1), { ...pin, bytes: 10 * 1024 * 1024 + 1 }]
  ];
  for (const pair of bad) await assert.rejects(api.readPackage(...pair));
  assert.equal(reads.length, 0);
  for (const [bytes, format] of [[json, 1], [zip, 2]]) {
    const proof = expected(bytes, format);
    for (const change of [{ version: '8.0.0' }, { apiVersion: '2.0.0' }, { sha256: '0'.repeat(64) },
      { packageFormat: 3 - format }]) {
      await assert.rejects(api.readPackage(bytes, { ...proof, ...change }));
      assert.throws(() => codec.readPackage(bytes, { ...proof, ...change }));
    }
  }
  const broken = zip.subarray(0, zip.length - 1);
  await assert.rejects(api.readPackage(broken, expected(broken, 2)));
  assert.equal(installs.length, 0);
});

test('the in-memory installation API is independent of package byte access', () => {
  for (const options of [{ isElectronApp: false }, { pluginReadPackage: undefined }, { isWebClient: true }]) {
    const { api } = fixture(options);
    assert.equal(typeof api.readPackage, 'undefined');
    assert.equal(typeof api.install, 'function');
    assert.equal(typeof api.sha256Hex, 'function');
  }
});

test('pins and returned identity stay bound to the caller; no retry as another format', async () => {
  let calls = 0;
  const { api, installs } = fixture({ pluginReadPackage() {
    calls++;
    return { ...multiple, manifest: { ...multiple.manifest, id: 'other.plugin' } };
  } });
  await assert.rejects(api.readPackage(zip, expected(zip, 2)), /identity/);
  assert.equal(calls, 1);
  assert.equal(installs.length, 0);
  assert.throws(() => codec.writeFormat2(json, expected(json, 2)), /format/);
  assert.deepEqual(codec.writeFormat2(json, expected(json, 1)), zip);
  assert.throws(() => host.readPinnedPluginPackage(json, { ...expected(json, 1), version: undefined }));
  assert.throws(() => host.readPinnedPluginPackage(zip, { ...expected(zip, 2), apiVersion: undefined }));
});
