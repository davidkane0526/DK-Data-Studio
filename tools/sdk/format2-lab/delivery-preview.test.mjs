import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import schema from '../../../sdk/plugin-manifest.schema.json' with { type: 'json' };
import presentation from '../../../sdk/platform-presentation-contract.js';
import checks from '../../../src/core/plugins/package-check-runtime.js';
import desktop from '../../../desktop/plugin-package.js';
import { previewDelivery } from './delivery-preview.mjs';
import codec from './container.js';
import examples from './examples.js';

const mobile = { window: {}, DKDSPlatformPresentationContract: presentation };
const file = new URL('../../../src/core/host/mobile-plugin-package.js', import.meta.url);
runInNewContext(readFileSync(file, 'utf8'), mobile);
const windows = desktop.normalizePluginPackage, android = mobile.window.DKDSMobilePluginPackage.normalize;
const opts = normalize => ({ normalize, schema, compareStore: true, sha256Hex: checks.sha256Hex });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceBytes = sample => Buffer.from(JSON.stringify(sample, null, 2) + '\n');
const bytes = (source, { manifest: { id, version, apiVersion } }) => ({
  source, pin: { id, version, apiVersion, bytes: source.length, sha256: sha256(source) }
});

function pair(sample) {
  const json = bytes(sourceBytes(sample), sample);
  const store = bytes(codec.writeFormat2(json.source, json.pin), sample);
  // The actual SDK inventory gate is still independent from the host preview.
  for (const row of [json, store]) assert.equal(codec.readPackage(row.source, row.pin).sha256, row.pin.sha256);
  return { json, store };
}

function stream(record, trace, label, hook) {
  return { pin: record.pin, async source({ onChunk }) {
    trace.push('open:' + label);
    try {
      hook?.();
      const source = record.source;
      onChunk(source, { offset: 0, totalSize: source.length, bytesRead: source.length });
      return { bytesRead: source.length, chunks: 1, size: source.length, truncated: false };
    } finally { trace.push('close:' + label); }
  } };
}

for (const [name, normalize] of [['desktop', windows], ['mobile', android]]) {
  test(name + ': current JSON alone is the default and both inputs are checked before a paired result', async () => {
    const { json, store } = pair(examples.multiple);
    const trace = [];
    const inputs = { json: stream(json, trace, 'v1'), get store() { throw Error('Not opted in.'); } };
    const { compareStore, ...ordinary } = opts(normalize);
    for (const option of [undefined, false, 'true']) {
      const info = await previewDelivery(inputs, { ...ordinary, compareStore: option });
      assert.equal(info.status, 'JSON_ONLY');
      assert.equal(info.store, null);
      assert.deepEqual(info.json, json.pin);
    }
    assert.deepEqual(trace, Array(3).fill(['open:v1', 'close:v1']).flat());
    trace.length = 0;
    const saved = { ...store.pin }, observed = [];
    const preview = await previewDelivery({
      json: stream(json, trace, 'v1', () => { store.pin.version = '9.0.0'; }),
      store: stream(store, trace, 'v2')
    }, { ...opts(normalize), normalize(text) {
      observed.push(typeof text);
      return normalize(text);
    } });
    assert.deepEqual(observed, ['string', 'string']);
    assert.equal(preview.status, 'HOST_PAIR_MATCH');
    assert.deepEqual(trace, ['open:v1', 'close:v1', 'open:v2', 'close:v2']);
    assert(Object.isFrozen(preview) && Object.isFrozen(preview.json) && Object.isFrozen(preview.store));
    assert.deepEqual(Object.keys(preview), ['kind', 'status', 'json', 'store']);
    assert.deepEqual(preview.json, json.pin);
    assert.deepEqual(preview.store, { bytes: saved.bytes, sha256: saved.sha256, files: 6,
      sourceBytes: Object.values(examples.multiple.files).reduce((n, text) => n + Buffer.byteLength(text), 0) });
    assert.equal(preview.kind, 'read-only-package-preview');
    assert(!JSON.stringify(preview).includes('plugin.js'));
  });

  test(name + ': no reading unpinned, mismatched, unavailable or cancelled companions', async () => {
    const { json, store } = pair(examples.minimal);
    const trace = [], peer = stream(store, trace, 'v2');
    const run = (inputs, extra) => previewDelivery(inputs, { ...opts(normalize), ...extra });
    assert.equal((await run({ store: peer })).status, 'JSON_REQUIRED');
    const legacy = stream(json, trace, 'v1');
    const incomplete = { id: json.pin.id, version: json.pin.version, sha256: json.pin.sha256 };
    assert.equal((await run({ json: { ...legacy, pin: incomplete }, store: peer })).status, 'JSON_PIN_REQUIRED');
    assert.deepEqual(trace, []);
    for (const [input, expected] of [
      [{ json }, 'STORE_REQUIRED'],
      [{ json, store: { ...peer, pin: incomplete } }, 'STORE_PIN_REQUIRED'],
      [{ json, store: { ...peer, pin: { ...peer.pin, version: '2.0.0' } } }, 'STORE_IDENTITY_MISMATCH'],
      [{ json: { ...json, pin: { ...json.pin, sha256: store.pin.sha256 } }, store: peer }, 'JSON_READ_REJECTED'],
      [{ json: { ...json, pin: { ...json.pin, id: 'org.example.other' } }, store: peer }, 'JSON_IDENTITY_MISMATCH'],
      [{ json: store, store: peer }, 'JSON_SOURCE_REQUIRED'],
      [{ json: bytes(sourceBytes({ ...examples.minimal, installedAt: 'example' }), examples.minimal),
        store: peer }, 'JSON_SOURCE_REQUIRED']
    ]) {
      const info = await run(input);
      assert.equal(info.status, expected);
      assert.equal(info.store, null);
    }
    assert.equal((await run({ json, store: peer }, { schema: undefined })).status, 'STORE_SCHEMA_REQUIRED');
    const stopped = new AbortController();
    const cancelled = await run({ json, store: peer }, { signal: stopped.signal, normalize(raw) {
      stopped.abort();
      return normalize(raw);
    } });
    assert.equal(cancelled.status, 'CANCELLED');
    assert.deepEqual(trace, []);
    const denied = await run({ json, store: { ...peer, pin: { ...peer.pin, sha256: json.pin.sha256 } } });
    assert.equal(denied.status, 'STORE_READ_REJECTED');
    assert.equal(denied.store, null);
    assert.deepEqual(trace, ['open:v2', 'close:v2']);
  });

  test(name + ': matching version is not matching content, even when host defaults align', async () => {
    const sample = examples.multiple;
    const { json, store } = pair(sample);
    for (const other of [
      { ...sample, files: { ...sample.files, 'plugin.js': '/* same ID, different text */' } },
      { ...sample, manifest: { ...sample.manifest, scripts: [...sample.manifest.scripts].reverse() } },
      { ...sample, manifest: { ...sample.manifest, enabled: true } }
    ]) {
      const result = await previewDelivery({ json, store: pair(other).store }, opts(normalize));
      assert.equal(result.status, 'SOURCE_DIFFERS');
      assert.equal(result.store, null);
    }
    const pretty = bytes(Buffer.from(JSON.stringify(sample, null, 4)), sample);
    assert.equal((await previewDelivery({ json: pretty, store }, opts(normalize))).status, 'JSON_ENCODING_REVIEW');
    const info = await previewDelivery({ json, store }, { ...opts(normalize), normalize() {
      throw Error('An internal diagnostic must not appear in a receipt.');
    } });
    assert.equal(info.status, 'JSON_HOST_REJECTED');
    assert(!JSON.stringify(info).includes('internal diagnostic'));
  });
}

test('a sparse window exposes per-host normalization differences; one receipt cannot certify both', async () => {
  const sample = examples.multiple;
  const limited = { ...sample, manifest: { ...sample.manifest, window: { activity: 'notes' } } };
  const other = { ...sample, manifest: { ...sample.manifest, window: {
    activity: 'notes', runtime: 'pane.js', scripts: ['pane-helper.js'], persistence: 'project' } },
    files: { ...sample.files, 'pane.js': '/* window */', 'pane-helper.js': '/* helper */' } };
  const sparse = pair(limited);
  const report = await previewDelivery(sparse, opts(windows));
  assert.equal(report.status, 'STORE_HOST_REJECTED');
  assert.deepEqual(report.jsonWindowFieldsAdded, ['runtime', 'scripts', 'persistence']);
  assert(Object.isFrozen(report.jsonWindowFieldsAdded));
  assert.equal((await previewDelivery(sparse, opts(android))).status, 'HOST_PAIR_MATCH');
  const explicit = pair(other);
  const left = await previewDelivery(explicit, opts(windows));
  assert.equal(left.status, 'HOST_PAIR_MATCH');
  assert.deepEqual(left, await previewDelivery(explicit, opts(android)));
});
