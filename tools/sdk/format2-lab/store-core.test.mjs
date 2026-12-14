import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import schema from '../../../sdk/plugin-manifest.schema.json' with { type: 'json' };
import checks from '../../../src/core/plugins/package-check-runtime.js';
import desktop from '../../../desktop/plugin-package.js';
import { zipEntry, zipEnd } from '../../../src/core/plugins/format2/zip-records.mjs';
import writer from '../deterministic-zip.js';
import codec from './container.js';
import examples from './examples.js';
import { checkEntry, checkIndex, inspectStoreForHost } from '../../../src/core/plugins/format2/store-core.mjs';

const encode = value => Buffer.from(JSON.stringify(value));
const hash = data => createHash('sha256').update(data).digest('hex');
const pin = (data, { manifest: { id, version, apiVersion } }) =>
  ({ bytes: data.length, sha256: hash(data), id, version, apiVersion });
const hosts = { schema, sha256Hex: checks.sha256Hex, normalize: desktop.normalizePluginPackage };
const pack = sample => {
  const bytes = encode(sample);
  return codec.writeFormat2(bytes, pin(bytes, sample));
};

test('shared ZIP32 records: known CRC-32 vector, field layout, size and offset limits', () => {
  const name = Buffer.from('sample.txt'), data = Buffer.from('123456789');
  const { local, central } = zipEntry(name, data, data.length, 0, 27);
  const a = new DataView(local.buffer), b = new DataView(central.buffer);
  assert.equal(a.getUint32(0, true), 0x04034b50);
  assert.equal(b.getUint32(0, true), 0x02014b50);
  assert.equal(a.getUint32(14, true), 0xcbf43926);
  assert.equal(b.getUint32(16, true), 0xcbf43926);
  assert.equal(b.getUint32(42, true), 27);
  assert.deepEqual(local.slice(4, 30), central.slice(6, 32));
  assert.equal(zipEnd(1, central.length, local.length + data.length).length, 22);
  assert.throws(() => zipEnd(65536, 0, 0), RangeError);
  assert.throws(() => zipEnd(1, 0, 2 ** 32), RangeError);
});

const full = { ...examples.minimal, files: { ...examples.minimal.files,
  ...Object.fromEntries(Array.from({ length: 63 }, (_, i) => ['notes/' + i + '.txt', 'Note ' + i])) } };
const ordered = { ...examples.multiple,
  manifest: { ...examples.multiple.manifest, scripts: ['z-setup.js', ...examples.multiple.manifest.scripts] },
  files: { ...examples.multiple.files, 'z-setup.js': '/* first */' } };
for (const [name, sample] of Object.entries({ ...examples, full, ordered })) {
  test(name + ': portable and SDK STORE projections have identical order, bytes and inventory', async () => {
    const original = pack(sample), expected = pin(original, sample);
    const sdk = codec.readPackage(original, expected);
    const padded = new Uint8Array(original.length + 31);
    padded.set(original, 17);
    const bytes = padded.subarray(17, 17 + original.length);
    const calls = [];
    const web = await inspectStoreForHost(bytes, expected, { ...hosts, async sha256Hex(input) {
      const digest = await checks.sha256Hex(input, {}); // Existing non-WebCrypto fallback.
      calls.push(digest);
      input.fill(0); // Input copies must not change the package.
      return digest;
    } });
    assert.equal(calls[0], expected.sha256);
    assert.equal(calls.length, web.files.length + 2);
    assert.equal(web.packageFormat, 2);
    assert.equal(web.bytes, original.length);
    assert.equal(web.sha256, expected.sha256);
    assert.deepEqual(web.manifest, sdk.manifest);
    assert.deepEqual(web.manifest, sample.manifest);
    assert.deepEqual(web.files, sdk.files);
    assert(Object.isFrozen(web) && Object.isFrozen(web.files) && web.files.every(Object.isFrozen));
    for (const file of web.files) {
      assert.equal(web.readText(file.path), sample.files[file.path]);
      assert.equal(hash(web.readText(file.path)), file.sha256);
      assert(calls.includes(file.sha256));
    }
    bytes.fill(0);
    web.schema1Bytes().fill(0);
    const back = Buffer.from(web.schema1Bytes());
    assert.deepEqual(back, sdk.schema1Bytes());
    assert.deepEqual(codec.writeFormat2(back, pin(back, sample)), original);
  });
}

test('each origin has an independent gate: raw pin, descriptor identity, member hash, host and cancellation', async () => {
  const sample = examples.multiple, bytes = pack(sample), expected = pin(bytes, sample);
  let calls = 0;
  const normalize = text => { calls++; return hosts.normalize(text); };
  const options = { ...hosts, normalize };
  await assert.rejects(inspectStoreForHost(bytes, { ...expected, sha256: hash('other') }, options), /SHA-256 mismatch/);
  await assert.rejects(inspectStoreForHost(bytes, { ...expected, version: '2.0.0' }, options), /identity mismatch/);
  await assert.rejects(inspectStoreForHost(bytes, expected, { ...options, schema: undefined }), /trusted SDK schema/);
  let n = 0;
  await assert.rejects(inspectStoreForHost(bytes, expected, { ...options,
    sha256Hex: async data => ++n === 2 ? hash('different fixture') : hash(data)
  }), /inventory mismatch/);
  const controller = new AbortController();
  n = 0;
  await assert.rejects(inspectStoreForHost(bytes, expected, { ...options, signal: controller.signal,
    sha256Hex: async data => { if (++n === 2) controller.abort(); return hash(data); }
  }), { name: 'AbortError' });
  assert.equal(n, 2);
  assert.equal(calls, 0);
  await assert.rejects(inspectStoreForHost(bytes, expected, { ...options, normalize(text) {
    const host = normalize(text);
    host.manifest.scripts.reverse();
    return host;
  } }), /normalization changed/);
  assert.equal(calls, 1);
  const after = new AbortController();
  await assert.rejects(inspectStoreForHost(bytes, expected, { ...hosts, signal: after.signal, normalize(text) {
    after.abort();
    return hosts.normalize(text);
  } }), { name: 'AbortError' });
});

test('ordinary input profile and limits: no JSON fallback, no inflation, bounded projection', async () => {
  const sample = examples.minimal, raw = encode(sample);
  await assert.rejects(inspectStoreForHost(raw, pin(raw, sample), hosts), /entry count/);
  const ordinaryArchive = writer.makeSdkZip([{ name: 'notes.txt', data: 'sample '.repeat(200) }]);
  assert.equal(ordinaryArchive.readUInt16LE(8), 8);
  await assert.rejects(inspectStoreForHost(ordinaryArchive, pin(ordinaryArchive, sample), hosts), /bounded ZIP32 STORE/);
  assert.throws(() => pack({ ...full, files: { ...full.files, 'notes/extra.txt': 'text' } }), /1 to 64/);
  const MiB = 1024 * 1024;
  assert.throws(() => checkEntry('notes.txt', 4 * MiB + 1, true), /byte budget/);
  assert.throws(() => checkEntry('notes.pdf', 1, true), /text asset/);
  const entry = (name, data) => ({ name, data });
  const meta = [entry('plugin.json', raw), entry('integrity.json', raw)];
  const four = new Uint8Array(4 * MiB).fill(65);
  const fullIndex = [...meta, entry('a.txt', four), entry('b.txt', four)];
  checkIndex(fullIndex);
  assert.throws(() => checkIndex([...fullIndex, entry('c.txt', Uint8Array.of(65))]), /content or size/);
  assert.throws(() => checkIndex([...meta, entry('a.txt', new Uint8Array(2 * MiB))]), /projection exceeds/);
});
