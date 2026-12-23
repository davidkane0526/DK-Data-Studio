// The standalone SDK CLI and source-checkout tools share this byte-only codec.
// No extraction, entry evaluation, host activation or release-channel choice.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { writeStore } from './store-core.mjs';
import { readPackageView } from './pinned-profile.mjs';

// No JSON import attributes: this CLI also runs on Node 18.
const require = createRequire(import.meta.url);
const { inspectPackageBytes } = require('../package-inventory.js');
const schema = require('../plugin-manifest.schema.json');
const hash = data => createHash('sha256').update(data).digest('hex');
const sdkBytes = data => Buffer.from(data.buffer, data.byteOffset, data.byteLength);

export function readPackage(input, expected) {
  return readPackageView(input, expected, { schema, digest: hash, inventory: inspectPackageBytes, convert: sdkBytes });
}

export function writePackage(model) {
  return sdkBytes(writeStore(model, schema, hash));
}

// Conversion of a source model in memory; no JSON plugin files are published.
export function writeFormat2(input, expected) {
  const source = readPackage(input, expected);
  if (source.packageFormat !== 1) throw Error('Expected a source model.');
  return writePackage(JSON.parse(source.schema1Bytes().toString('utf8')));
}
