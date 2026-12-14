// Byte-only source view shared by the checkout SDK and the pinned Desktop
// reader. Inventory and digest are trusted host adapters, never plugin options.
import { MAX_INPUT_BYTES } from './bounded-input.mjs';
import { packageView, readStoreSync, jsonSource } from './store-core.mjs';

export function packageFormat(input) {
  return input.length >= 4 && new DataView(input.buffer, input.byteOffset, 4).getUint32(0, true) === 0x04034b50 ? 2 : 1;
}

export function readPackageView(input, expected, { schema, digest, inventory, convert } = {}) {
  if (!(input instanceof Uint8Array) || !input.length || input.length > MAX_INPUT_BYTES ||
      !expected || expected.bytes !== input.length || typeof expected.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(expected.sha256)) throw Error('Expected bounded input plus pinned bytes and SHA-256.');
  const format = packageFormat(input);
  if (expected.packageFormat !== undefined && expected.packageFormat !== format) throw Error('Package format mismatch.');
  if (format === 2) {
    const view = readStoreSync(input, expected, schema, digest, convert);
    const info = inventory(view.schema1Bytes());
    if (info.files.length !== view.files.length || info.files.some(({ path, bytes, sha256 }, i) =>
      path !== view.files[i].path || bytes !== view.files[i].bytes || sha256 !== view.files[i].sha256)) {
      throw Error('SDK inventory differs from STORE projection.');
    }
    return view;
  }

  const bytes = new Uint8Array(input), sha256 = digest(bytes);
  if (sha256 !== expected.sha256.toLowerCase()) throw Error('Pinned package digest mismatch.');
  const info = inventory(bytes);
  const pkg = jsonSource(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  for (const key of ['id', 'version', 'apiVersion']) {
    if (expected[key] !== undefined && expected[key] !== info[key]) throw Error('Package identity mismatch.');
  }
  return packageView(pkg, info.files, { bytes: bytes.length, sha256 }, 1, bytes, convert);
}
