// Development-only rehearsal before selection. No package token, install
// plan, source text, files, URLs or authorization ever leave this function.
import { capturePinned, snapshotPin } from '../../../src/core/plugins/format2/bounded-input.mjs';
import { inspectStoreForHost, jsonSource, matchesHost, matchesSource } from '../../../src/core/plugins/format2/store-core.mjs';

const sameIdentity = (pin, m) =>
  ['id', 'version', 'apiVersion'].every(key => pin[key] === m?.[key]);
const report = (status, json = null, store = null) =>
  Object.freeze({ kind: 'read-only-package-preview', status, json, store });
const cancelled = (signal, error) => signal?.aborted || error?.name === 'AbortError';

export async function previewDelivery(inputs, options = {}) {
  const { sha256Hex, normalize, compareStore, signal } = options;
  if (signal?.aborted) return report('CANCELLED');
  if (typeof normalize !== 'function' || typeof sha256Hex !== 'function') return report('HOST_UNAVAILABLE');
  const legacy = inputs?.json;
  if (!legacy?.source) return report('JSON_REQUIRED');
  let pin;
  try { pin = snapshotPin(legacy.pin); }
  catch { return report('JSON_PIN_REQUIRED'); }

  // Snapshot both identities before the first await. Do not even consult
  // the secondary descriptor in default mode. Streams are opened serially.
  let secondary, schema, skip = 'JSON_ONLY';
  if (compareStore === true) {
    const peer = inputs.store;
    if (!peer?.source) skip = 'STORE_REQUIRED';
    else if (!options.schema?.properties) skip = 'STORE_SCHEMA_REQUIRED';
    else {
      try {
        const other = snapshotPin(peer.pin);
        if (!sameIdentity(pin, other)) skip = 'STORE_IDENTITY_MISMATCH';
        else secondary = { source: peer.source, pin: other };
      } catch { skip = 'STORE_PIN_REQUIRED'; }
      if (secondary) {
        try { schema = structuredClone(options.schema); }
        catch { secondary = null; skip = 'STORE_SCHEMA_REQUIRED'; }
      }
    }
  }

  let text, source, primary, stage = 'JSON_READ_REJECTED';
  try {
    const input = await capturePinned(legacy.source, pin, { sha256Hex, signal });
    if (signal?.aborted) return report('CANCELLED');
    stage = 'JSON_SOURCE_REQUIRED';
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input.copyBytes());
    source = jsonSource(text);
    if (!sameIdentity(pin, source.manifest)) return report('JSON_IDENTITY_MISMATCH');
    stage = 'JSON_HOST_REJECTED';
    // Both normalizers receive text, never the raw comparison object.
    primary = normalize(text);
    if (signal?.aborted) return report('CANCELLED');
    if (primary?.schema !== 1 || !sameIdentity(pin, primary.manifest)) return report(stage);
  } catch (error) { return report(cancelled(signal, error) ? 'CANCELLED' : stage); }

  if (!secondary) return report(skip, pin);
  stage = 'STORE_READ_REJECTED';
  try {
    const view = await inspectStoreForHost(secondary.source, secondary.pin, {
      schema, sha256Hex, signal, normalize(value) {
        stage = 'STORE_HOST_REJECTED';
        return normalize(value);
      }
    });
    if (signal?.aborted) return report('CANCELLED');
    if (!matchesSource(view, source)) return report('SOURCE_DIFFERS', pin);
    if (!matchesHost(view, primary)) return report('HOST_DIFFERS', pin);
    // Only claim exact agreement for compact fixtures or the SDK's actual
    // two-space + LF output. Re-encode only after STORE's bounded profile
    // and exact source match. Other JSON stays on its original channel.
    if (text !== JSON.stringify(source) && text !== JSON.stringify(source, null, 2) + '\n') {
      return report('JSON_ENCODING_REVIEW', pin);
    }
    return report('HOST_PAIR_MATCH', pin, Object.freeze({
      bytes: view.bytes, sha256: view.sha256, files: view.files.length,
      sourceBytes: view.files.reduce((sum, file) => sum + file.bytes, 0)
    }));
  } catch (error) {
    if (cancelled(signal, error)) return report('CANCELLED');
    // Identify actual additions in the current JSON host, not an allowlist
    // or a claim that they are the only reason the candidate was rejected.
    if (stage === 'STORE_HOST_REJECTED' && source.manifest.window && primary.manifest.window) {
      const added = ['runtime', 'scripts', 'persistence'].filter(key =>
        !Object.hasOwn(source.manifest.window, key) && Object.hasOwn(primary.manifest.window, key));
      if (added.length) return Object.freeze({
        ...report(stage, pin), jsonWindowFieldsAdded: Object.freeze(added)
      });
    }
    return report(stage, pin);
  }
}
