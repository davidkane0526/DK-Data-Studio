// Development-only composition, not a runtime plugin loader. The SDK
// dual-format adapter still retains the Node-only SDK inventory gate.
import { checkHost } from '../../../src/core/plugins/format2/store-core.mjs';
import { capturePinned } from '../../../src/core/plugins/format2/bounded-input.mjs';
import codec from './container.js';
import checks from '../../../src/core/plugins/package-check-runtime.js';

export async function inspectForHost(source, expected, { normalize, signal } = {}) {
  if (typeof normalize !== 'function') throw Error('A host normalizer is required.');
  const input = await capturePinned(source, expected, { sha256Hex: checks.sha256Hex, signal });
  if (signal?.aborted) throw Object.assign(Error('Package read cancelled.'), { name: 'AbortError' });
  // The single SDK parser independently checks the original container pin,
  // including identity, before we give any JSON text to a host validator.
  const view = codec.readPackage(input.copyBytes(), input.pin);
  return checkHost(view, normalize);
}
