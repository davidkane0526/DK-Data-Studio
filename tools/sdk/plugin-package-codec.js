'use strict';

// Source-checkout SDK codec. Bytes in/out only: no paths, extraction, code
// evaluation, host activation, release-channel choice or default writer change.
const { createHash } = require('node:crypto');
const { makeSdkZip } = require('./deterministic-zip');
const { MAX_PACKAGE_BYTES, inspectPackageBytes } = require('../../sdk/package-inventory');
const schema = require('../../sdk/plugin-manifest.schema.json');

const { DESCRIPTOR, INTEGRITY, checkProfile, checkEntry, checkIndex, compare,
  descriptor, integrity, inventoryRow } = require('../../src/core/plugins/format2/store-core.mjs');
const { readPackageView } = require('../../src/core/plugins/format2/pinned-profile.mjs');
const hash = data => createHash('sha256').update(data).digest('hex');
const sdkBytes = data => Buffer.from(data.buffer, data.byteOffset, data.byteLength);

function readPackage(input, expected) {
  return readPackageView(input, expected, { schema, digest: hash, inventory: inspectPackageBytes, convert: sdkBytes });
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
  if (zip.length > MAX_PACKAGE_BYTES) throw Error('STORE ZIP exceeds the package budget.');
  return zip;
}

module.exports = Object.freeze({ readPackage, writeFormat2 });
