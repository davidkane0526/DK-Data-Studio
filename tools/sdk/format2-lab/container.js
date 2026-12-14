'use strict';

// Private SDK experiment. Bytes in/out only: no paths on disk, plugin evaluation,
// extraction, host activation, inventory CLI changes or updater integration.
const { createHash } = require('node:crypto');
const { makeSdkZip } = require('../deterministic-zip');
const { MAX_PACKAGE_BYTES, inspectPackageBytes } = require('../../../sdk/package-inventory');
const schema = require('../../../sdk/plugin-manifest.schema.json');

const DESCRIPTOR = 'plugin.json', INTEGRITY = 'integrity.json';
const MAX_DESCRIPTOR = 256 * 1024, MAX_INTEGRITY = 64 * 1024;
const MAX_SOURCE = 4 * 1024 * 1024, MAX_TOTAL = 8 * 1024 * 1024;
const MAX_ENTRIES = 64 + 2;
const hash = data => createHash('sha256').update(data).digest('hex');
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const decode = bytes => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
const pack = entries => makeSdkZip(entries, { storeOnly: true });
const compare = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

function canonical(value, depth = 0) {
  if (depth > 32) throw Error('Prototype metadata is too deep.');
  if (Array.isArray(value)) return value.map(item => canonical(item, depth + 1));
  if (record(value)) {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key], depth + 1)]));
  }
  if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0) ||
    (Number.isInteger(value) && !Number.isSafeInteger(value)))) throw Error('Unsupported metadata number.');
  if (typeof value === 'string' && /[\ud800-\udfff]/u.test(value)) throw Error('Malformed metadata text.');
  return value;
}
const metadata = value => Buffer.from(JSON.stringify(canonical(value)) + '\n');
const descriptor = manifest => metadata({ packageFormat: 2, manifest });
function integrity(entries) {
  const files = entries.filter(row => row.name !== INTEGRITY)
    .map(({ name, data }) => ({ path: name, bytes: data.length, sha256: hash(data) }));
  return metadata({ algorithm: 'sha256', files });
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function checkProfile(manifest) {
  if (manifest.id.startsWith('builtin.') || !new RegExp(schema.properties.entry.pattern).test(manifest.entry) ||
      Object.keys(manifest).some(key => !Object.hasOwn(schema.properties, key)) ||
      manifest.requiresCore.some(key => !schema.properties.requiresCore.items.enum.includes(key)) ||
      new Set(manifest.requiresCore).size !== manifest.requiresCore.length) {
    throw Error('Unsupported prototype manifest.');
  }
}

// The first profile deliberately supports only portable ASCII names and
// uncompressed text. Reserved metadata names can never double as source files.
function checkEntry(name, size, isSource) {
  if (!isSource && name === DESCRIPTOR && size <= MAX_DESCRIPTOR) return;
  if (!isSource && name === INTEGRITY && size <= MAX_INTEGRITY) return;
  if (name.length > 220 || /^(?:plugin|integrity)\.json(?:\/|$)/i.test(name) ||
      name.split('/').some(part => !/^[a-z0-9_-][a-z0-9_.-]*$/i.test(part) || part.endsWith('.'))) {
    throw Error('Unsupported prototype asset name or reserved metadata name.');
  }
  if (size > MAX_SOURCE) throw Error('Prototype text asset exceeds its byte budget.');
}

// Bound the legacy adapter too: quoting control characters can make the
// equivalent schema-1 JSON larger than the sum of stored UTF-8 member sizes.
function quotedBytes(data) {
  let count = data.length;
  for (const b of data) {
    if (b === 34 || b === 92 || b === 8 || b === 9 || b === 10 || b === 12 || b === 13) count++;
    else if (b < 32) count += 5;
  }
  return count;
}

function checkIndex(entries) {
  if (entries.length < 3 || entries.length > MAX_ENTRIES) throw Error('Invalid prototype entry count.');
  const seen = new Set();
  let total = 0, legacyBudget = 64;
  for (const { name, data } of entries) {
    checkEntry(name, data.length, false);
    const key = name.toLowerCase();
    if (seen.has(key)) throw Error('Duplicate prototype entry.');
    seen.add(key);
    if (name === DESCRIPTOR) legacyBudget += data.length;
    else if (name !== INTEGRITY) {
      total += data.length;
      legacyBudget += quotedBytes(data) + name.length + 6;
    }
  }
  if (legacyBudget > MAX_PACKAGE_BYTES) throw Error('Schema-1 projection exceeds the byte budget.');
  if (total > MAX_TOTAL || !seen.has(DESCRIPTOR) || !seen.has(INTEGRITY)) throw Error('Invalid prototype content or size.');
  for (const name of seen) {
    let index = name.indexOf('/');
    while (index !== -1) {
      if (seen.has(name.slice(0, index))) throw Error('Asset and directory names must be distinct.');
      index = name.indexOf('/', index + 1);
    }
  }
}

// Parse sequential local records only. Before exposing text, require the
// complete byte-identical STORE encoding: this also verifies every CRC,
// timestamp, flag, central directory field/offset, attribute and end record.
// No general ZIP features, offset chasing or inflation are implemented.
function unpack(bytes) {
  const entries = [];
  let pos = 0;
  while (pos + 30 <= bytes.length && bytes.readUInt32LE(pos) === 0x04034b50) {
    const size = bytes.readUInt32LE(pos + 22), length = bytes.readUInt16LE(pos + 26);
    const start = pos + 30 + length, end = start + size;
    if (entries.length === MAX_ENTRIES || !length || length > 220 || end > bytes.length - 22 ||
        bytes.readUInt16LE(pos + 6) !== 0x0800 || bytes.readUInt16LE(pos + 8) !== 0 ||
        bytes.readUInt32LE(pos + 18) !== size || bytes.readUInt16LE(pos + 28) !== 0) {
      throw Error('Expected bounded ZIP32 STORE entries.');
    }
    const name = decode(bytes.subarray(pos + 30, start));
    checkEntry(name, size, false);
    entries.push({ name, data: bytes.subarray(start, end) });
    pos = end;
  }
  checkIndex(entries);
  entries.sort(compare);
  if (!pack(entries).equals(bytes)) throw Error('Expected canonical prototype ZIP.');
  const file = name => entries.find(row => row.name === name).data;
  if (!integrity(entries).equals(file(INTEGRITY))) throw Error('Package inventory mismatch.');
  const document = JSON.parse(decode(file(DESCRIPTOR)));
  if (!record(document) || document.packageFormat !== 2 || !record(document.manifest) ||
      !descriptor(document.manifest).equals(file(DESCRIPTOR))) throw Error('Invalid Format 2 descriptor.');
  const files = Object.fromEntries(entries.filter(row => row.name !== DESCRIPTOR && row.name !== INTEGRITY)
    .map(({ name, data }) => [name, decode(data)]));
  return { schema: 1, manifest: document.manifest, files };
}

function readPackage(input, expected) {
  if (!(input instanceof Uint8Array) || !input.length || input.length > MAX_PACKAGE_BYTES ||
      !expected || expected.bytes !== input.length || typeof expected.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(expected.sha256)) throw Error('Expected bounded input plus pinned bytes and SHA-256.');
  const bytes = Buffer.from(input), sha256 = hash(bytes);
  if (sha256 !== expected.sha256.toLowerCase()) throw Error('Pinned package digest mismatch.');
  const zipped = bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50;
  const decoded = zipped ? unpack(bytes) : null;
  const legacy = zipped ? Buffer.from(JSON.stringify(decoded)) : bytes;
  const info = inspectPackageBytes(legacy);
  const pkg = decoded || JSON.parse(decode(legacy));
  if (Object.keys(pkg).length !== 3) throw Error('Only the three schema-1 envelope fields can be migrated.');
  if (zipped) checkProfile(pkg.manifest);
  for (const key of ['id', 'version', 'apiVersion']) {
    if (expected[key] !== undefined && expected[key] !== info[key]) throw Error('Package identity mismatch.');
  }
  return Object.freeze({
    packageFormat: zipped ? 2 : 1, bytes: bytes.length, sha256,
    manifest: freeze(pkg.manifest), files: info.files,
    readText(name) {
      if (typeof name !== 'string' || !Object.hasOwn(pkg.files, name)) throw Error('Unknown package asset.');
      return pkg.files[name];
    },
    schema1Bytes: () => Buffer.from(legacy)
  });
}

function writeFormat2(input, expected) {
  const pkg = readPackage(input, expected);
  if (pkg.packageFormat !== 1) throw Error('Writer requires JSON schema 1.');
  checkProfile(pkg.manifest);
  const entries = [{ name: DESCRIPTOR, data: descriptor(pkg.manifest) }];
  for (const row of pkg.files) {
    checkEntry(row.path, row.bytes, true);
    entries.push({ name: row.path, data: Buffer.from(pkg.readText(row.path)) });
  }
  entries.sort(compare);
  entries.push({ name: INTEGRITY, data: integrity(entries) });
  checkIndex(entries);
  const zip = pack(entries.sort(compare));
  if (zip.length > MAX_PACKAGE_BYTES) throw Error('Prototype ZIP exceeds the package budget.');
  return zip;
}

module.exports = Object.freeze({ readPackage, writeFormat2 });
