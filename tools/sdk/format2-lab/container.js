'use strict';

// Private SDK experiment. Bytes in/out only: no paths on disk, plugin evaluation,
// extraction, host activation, inventory CLI changes or updater integration.
const { createHash } = require('node:crypto');
const { makeSdkZip } = require('../deterministic-zip');
const { MAX_PACKAGE_BYTES, inspectPackageBytes } = require('../../../sdk/package-inventory');
const schema = require('../../../sdk/plugin-manifest.schema.json');

const { DESCRIPTOR, INTEGRITY, checkProfile, checkEntry, checkIndex, compare,
  descriptor, integrity, inventoryRow, readStoreSync, packageView } = require('./store-core.mjs');
const hash = data => createHash('sha256').update(data).digest('hex');
const sdkBytes = data => Buffer.from(data.buffer, data.byteOffset, data.byteLength);

function readPackage(input, expected) {
  if (!(input instanceof Uint8Array) || !input.length || input.length > MAX_PACKAGE_BYTES ||
      !expected || expected.bytes !== input.length || typeof expected.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(expected.sha256)) throw Error('Expected bounded input plus pinned bytes and SHA-256.');
  if (input.length >= 4 && new DataView(input.buffer, input.byteOffset, 4).getUint32(0, true) === 0x04034b50) {
    const view = readStoreSync(input, expected, schema, hash, sdkBytes);
    // Keep the original SDK's independent JSON inventory gate. Do not import
    // Node-only SDK modules into portable code or replace them with shims.
    const info = inspectPackageBytes(view.schema1Bytes());
    if (info.files.length !== view.files.length || info.files.some(({ path, bytes, sha256 }, i) =>
      path !== view.files[i].path || bytes !== view.files[i].bytes || sha256 !== view.files[i].sha256)) {
      throw Error('SDK inventory differs from STORE projection.');
    }
    return view;
  }
  const bytes = Buffer.from(input), sha256 = hash(bytes);
  if (sha256 !== expected.sha256.toLowerCase()) throw Error('Pinned package digest mismatch.');
  const info = inspectPackageBytes(bytes);
  const pkg = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  if (Object.keys(pkg).length !== 3) throw Error('Only the three schema-1 envelope fields can be migrated.');
  for (const key of ['id', 'version', 'apiVersion']) {
    if (expected[key] !== undefined && expected[key] !== info[key]) throw Error('Package identity mismatch.');
  }
  return packageView(pkg, info.files, { bytes: bytes.length, sha256 }, 1, bytes, sdkBytes);
}

function writeFormat2(input, expected) {
  const pkg = readPackage(input, expected);
  if (pkg.packageFormat !== 1) throw Error('Writer requires JSON schema 1.');
  checkProfile(pkg.manifest, schema);
  const entries = [{ name: DESCRIPTOR, data: Buffer.from(descriptor(pkg.manifest)) }];
  for (const row of pkg.files) {
    checkEntry(row.path, row.bytes, true);
    entries.push({ name: row.path, data: Buffer.from(pkg.readText(row.path)) });
  }
  entries.sort(compare);
  const rows = entries.map(entry => inventoryRow(entry, hash(entry.data)));
  entries.push({ name: INTEGRITY, data: Buffer.from(integrity(rows)) });
  checkIndex(entries);
  const zip = makeSdkZip(entries.sort(compare), { storeOnly: true });
  if (zip.length > MAX_PACKAGE_BYTES) throw Error('Prototype ZIP exceeds the package budget.');
  return zip;
}

module.exports = Object.freeze({ readPackage, writeFormat2 });
