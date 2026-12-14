// The standalone SDK CLI and source-checkout tools share this byte-only codec.
// No extraction, entry evaluation, host activation or release-channel choice.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { makeSdkZip } from './deterministic-zip.mjs';
import { DESCRIPTOR, INTEGRITY, checkProfile, checkEntry, checkIndex, compare,
  descriptor, integrity, inventoryRow } from './store-core.mjs';
import { readPackageView } from './pinned-profile.mjs';

// No JSON import attributes: this CLI also runs on Node 18.
const require = createRequire(import.meta.url);
const { MAX_PACKAGE_BYTES, inspectPackageBytes } = require('../package-inventory.js');
const schema = require('../plugin-manifest.schema.json');
const hash = data => createHash('sha256').update(data).digest('hex');
const sdkBytes = data => Buffer.from(data.buffer, data.byteOffset, data.byteLength);

export function readPackage(input, expected) {
  return readPackageView(input, expected, { schema, digest: hash, inventory: inspectPackageBytes, convert: sdkBytes });
}

export function writeFormat2(input, expected) {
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
  if (zip.length > MAX_PACKAGE_BYTES) throw Error('STORE ZIP exceeds the package budget.');
  return zip;
}
