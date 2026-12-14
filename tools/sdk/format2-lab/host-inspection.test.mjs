import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { MAX_INPUT_BYTES, capturePinned } from '../../../src/core/plugins/format2/bounded-input.mjs';
import { inspectForHost } from './host-inspection.mjs';
import codec from './container.js';
import examples from './examples.js';
import inventory from '../../../sdk/package-inventory.js';
import presentation from '../../../sdk/platform-presentation-contract.js';
import desktop from '../../../desktop/plugin-package.js';
import checks from '../../../src/core/plugins/package-check-runtime.js';

// These are trusted host modules from this checkout. Neither the SDK reader
// nor these tests import, parse as JS, or run any package entry.
const source = name => readFileSync(new URL('../../../src/core/host/' + name + '.js', import.meta.url), 'utf8');
const mobile = { window: {}, DKDSPlatformPresentationContract: presentation };
runInNewContext(source('mobile-plugin-package'), mobile);
const desktopNormalize = desktop.normalizePluginPackage;
const mobileNormalize = mobile.window.DKDSMobilePluginPackage.normalize;
const sha256Hex = data => createHash('sha256').update(data).digest('hex');
const encode = sample => Buffer.from(JSON.stringify(sample));
const pin = (data, { manifest: { id, version, apiVersion } }) =>
  ({ bytes: data.length, sha256: sha256Hex(data), id, version, apiVersion });
const worker = { ...examples.multiple,
  manifest: { ...examples.multiple.manifest, requiresCore: ['ui.components', 'execution.tasks'],
    pluginDependencies: [{ id: 'org.example.shared' }],
    tasks: [{ id: 'summary', entry: 'job/summary.js', imports: ['job/helper.js'] }] },
  files: { ...examples.multiple.files, 'job/summary.js': '/* task */', 'job/helper.js': '/* import */' } };
const aligned = { ...examples.minimal, files: { ...examples.minimal.files, 'docs/notes.md': '' } };
aligned.files['docs/notes.md'] = 'x'.repeat(256 * 1024 - encode(aligned).length);
const chunked = { ...examples.multiple, files: { ...examples.multiple.files,
  'docs/notes.md': 'µV 样本 😀\r\n'.repeat(48000) } };

// Exercise the actual Core streaming policy and its close path. Only the
// native transport is a fixture. Do not request a file or use a live bridge.
function session(bytes, { touch = false, known = true, onRead } = {}) {
  const stats = { opens: 0, closes: 0, calls: 0, max: 0, active: 0, peak: 0 };
  const size = known ? bytes.length : 0;
  const electronAPI = {
    async openDataRead() {
      stats.opens++;
      return { token: 'test', size, maxChunkBytes: 512 * 1024 };
    },
    async readDataChunk({ token, offset, length }) {
      assert.equal(token, 'test');
      stats.calls++;
      stats.max = Math.max(stats.max, length);
      stats.peak = Math.max(stats.peak, ++stats.active);
      try {
        await Promise.resolve();
        onRead?.(stats.calls);
        const part = bytes.subarray(offset, offset + length);
        const nextOffset = offset + part.length;
        return { offset, nextOffset, bytesRead: part.length, size, base64: part.toString('base64'),
          eof: known ? nextOffset >= size : part.length < length };
      } finally { stats.active--; }
    },
    async closeDataRead({ token }) { assert.equal(token, 'test'); stats.closes++; return true; }
  };
  const host = { window: { electronAPI }, Uint8Array, atob, DOMException,
    document: { documentElement: { classList: { contains: () => touch } } } };
  runInNewContext(source('io-runtime'), host);
  return { stats, read: options => host.window.DKDSIO.readDataChunks({ ...options, path: 'memory://example' }) };
}

for (const [name, sample] of Object.entries({ ...examples, worker, aligned, chunked })) {
  test(name + ': both pinned encodings survive both host normalizers', async () => {
    const json = encode(sample), zip = codec.writeFormat2(json, pin(json, sample));
    const original = desktopNormalize(json.toString());
    for (const bytes of [json, zip]) {
      for (const [normalize, touch] of [[desktopNormalize, false], [mobileNormalize, true]]) {
        const from = session(bytes, { touch, known: !touch });
        for (const input of [bytes, from.read]) {
          const view = await inspectForHost(input, pin(bytes, sample), { normalize });
          assert.equal(view.packageFormat, bytes === zip ? 2 : 1);
          assert.equal(view.sha256, sha256Hex(bytes));
          assert.deepEqual(view.manifest, sample.manifest);
          assert(Object.isFrozen(view) && Object.isFrozen(view.manifest) && Object.isFrozen(view.files));
          const projected = view.schema1Bytes();
          assert.deepEqual(structuredClone(normalize(projected.toString())), original);
          if (bytes === json) assert.deepEqual(projected, bytes);
          for (const [path, value] of Object.entries(sample.files)) assert.equal(view.readText(path), value);
        }
        assert.equal(from.stats.opens, 1);
        assert.equal(from.stats.closes, 1);
        assert(from.stats.max <= 256 * 1024 && from.stats.peak <= (touch ? 1 : 2));
        if (name === 'chunked') assert(from.stats.calls >= 3);
        // Unknown exact-multiple source needs a final 1-byte EOF probe.
        if (touch && name === 'aligned' && bytes === json) assert.equal(from.stats.calls, 2);
      }
    }
    assert.throws(() => inventory.inspectPackageBytes(zip), /ZIP inspection is not enabled/);
  });
}

test('identity and bytes are captured before asynchronous work and cannot be edited via a returned copy', async () => {
  const sample = examples.multiple, bytes = encode(sample), initial = pin(bytes, sample), expected = { ...initial };
  const pending = capturePinned(bytes, expected, { sha256Hex: data => checks.sha256Hex(data, {}) });
  expected.id = 'org.example.replacement';
  bytes.fill(0);
  const received = await pending;
  assert(Object.isFrozen(received) && Object.isFrozen(received.pin));
  assert.deepEqual(received.pin, initial);
  received.copyBytes().fill(0);
  assert.equal(sha256Hex(received.copyBytes()), initial.sha256);
  const fresh = encode(sample);
  const from = session(fresh, { onRead: () => { expected.id = 'org.example.replacement'; } });
  expected.id = initial.id;
  const view = await inspectForHost(from.read, expected, { normalize: desktopNormalize });
  assert.equal(view.manifest.id, initial.id);
});

test('invalid pin, short or longer source, failed read, cancellation and host disagreement do not produce a view', async () => {
  assert.equal(MAX_INPUT_BYTES, inventory.MAX_PACKAGE_BYTES);
  const bytes = encode(examples.minimal), expected = pin(bytes, examples.minimal);
  let normalized = 0;
  const normalize = text => { normalized++; return desktopNormalize(text); };
  const unopened = session(bytes);
  for (const fields of [{ bytes: 0 }, { bytes: MAX_INPUT_BYTES + 1 }, { sha256: '' }, { id: '' }]) {
    await assert.rejects(inspectForHost(unopened.read, { ...expected, ...fields }, { normalize }), /pinned/);
  }
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(inspectForHost(unopened.read, expected, { normalize, signal: pre.signal }), { name: 'AbortError' });
  assert.equal(unopened.stats.opens, 0);
  for (const delta of [-1, 1]) {
    const from = session(bytes, { known: false, touch: true });
    await assert.rejects(inspectForHost(from.read, { ...expected, bytes: bytes.length + delta }, { normalize }), /size mismatch|truncated/);
    assert.equal(from.stats.closes, 1);
  }
  for (const fields of [{ sha256: sha256Hex(encode(examples.multiple)) }, { version: '2.0.0' }]) {
    const from = session(bytes);
    await assert.rejects(inspectForHost(from.read, { ...expected, ...fields }, { normalize }), /mismatch/);
    assert.equal(from.stats.closes, 1);
  }
  for (const cancel of [false, true]) {
    const ac = new AbortController();
    const from = session(bytes, { touch: true, onRead: () => {
      if (cancel) ac.abort();
      else throw Error('Read unavailable.');
    } });
    await assert.rejects(inspectForHost(from.read, expected, { normalize, signal: ac.signal }),
      cancel ? { name: 'AbortError' } : /Read unavailable/);
    assert.equal(from.stats.closes, 1);
  }
  assert.equal(normalized, 0);
  const delayed = new AbortController();
  await assert.rejects(capturePinned(bytes, expected, { signal: delayed.signal,
    sha256Hex: async input => { const sum = sha256Hex(input); delayed.abort(); return sum; }
  }), { name: 'AbortError' });
  await assert.rejects(inspectForHost(bytes, expected, { normalize(text) {
    const copy = desktopNormalize(text);
    copy.manifest.version = '2.0.0';
    return copy;
  } }), /normalization changed/);
});
