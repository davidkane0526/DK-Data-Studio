// Shared, byte-only STORE parser. The caller owns trust, host policy and installation.
import { zipEntry, zipEnd } from './zip-records.mjs';
import { capturePinned, MAX_INPUT_BYTES } from './bounded-input.mjs';

export const DESCRIPTOR = 'plugin.json', INTEGRITY = 'integrity.json';
const MAX_DESCRIPTOR = 256 * 1024, MAX_INTEGRITY = 64 * 1024;
const MAX_SOURCE = 4 * 1024 * 1024, MAX_TOTAL = 8 * 1024 * 1024;
const MAX_ENTRIES = 64 + 2;
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const decode = bytes => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
export const compare = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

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
const text = new TextEncoder();
const metadata = value => text.encode(JSON.stringify(canonical(value)) + '\n');
export const descriptor = manifest => metadata({ packageFormat: 2, manifest });
export const integrity = files => metadata({ algorithm: 'sha256', files });
export const inventoryRow = ({ name, data }, sha256) => Object.freeze({ path: name, bytes: data.length, sha256 });

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function checkProfile(manifest, schema) {
  const p = schema.properties;
  if (typeof manifest.name !== 'string' || !manifest.name.trim() ||
      typeof manifest.id !== 'string' || !new RegExp(p.id.pattern).test(manifest.id) ||
      typeof manifest.version !== 'string' || !new RegExp(p.version.pattern).test(manifest.version) ||
      manifest.apiVersion !== p.apiVersion.const || !p.pluginType.enum.includes(manifest.pluginType) ||
      !Array.isArray(manifest.requiresCore) || typeof manifest.entry !== 'string' ||
      !new RegExp(p.entry.pattern).test(manifest.entry) ||
      Object.keys(manifest).some(key => !Object.hasOwn(p, key)) ||
      manifest.requiresCore.some(key => !p.requiresCore.items.enum.includes(key)) ||
      new Set(manifest.requiresCore).size !== manifest.requiresCore.length) {
    throw Error('Unsupported plugin manifest.');
  }
}

// The first profile deliberately supports only portable ASCII names and
// uncompressed text. Reserved metadata names can never double as source files.
export function checkEntry(name, size, isSource) {
  if (!isSource && name === DESCRIPTOR && size <= MAX_DESCRIPTOR) return;
  if (!isSource && name === INTEGRITY && size <= MAX_INTEGRITY) return;
  if (name.length > 220 || /^(?:plugin|integrity)\.json(?:\/|$)/i.test(name) ||
      name.split('/').some(part => !/^[a-z0-9_-][a-z0-9_.-]*$/i.test(part) || part.endsWith('.'))) {
    throw Error('Unsupported prototype asset name or reserved metadata name.');
  }
  if (!/\.(?:js|css|md|txt|json)$/i.test(name) ||
      name.split('/').some(part => /^(?:aux|con|nul|prn|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw Error('Unsupported prototype text asset.');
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

export function checkIndex(entries) {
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
  if (legacyBudget > MAX_INPUT_BYTES) throw Error('Schema-1 projection exceeds the byte budget.');
  if (total > MAX_TOTAL || !seen.has(DESCRIPTOR) || !seen.has(INTEGRITY)) throw Error('Invalid prototype content or size.');
  for (const name of seen) {
    let index = name.indexOf('/');
    while (index !== -1) {
      if (seen.has(name.slice(0, index))) throw Error('Asset and directory names must be distinct.');
      index = name.indexOf('/', index + 1);
    }
  }
}

const equalAt = (bytes, start, expected) => start + expected.length <= bytes.length &&
  expected.every((value, i) => bytes[start + i] === value);
const equal = (bytes, expected) => bytes.length === expected.length && equalAt(bytes, 0, expected);

// Walk only bounded local STORE records. Compare each header and directory
// field to the actual writer's canonical bytes including CRC and offsets.
// No offset chasing, inflation, extraction or second archive allocation.
function unpack(bytes) {
  const entries = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  while (pos + 30 <= bytes.length && view.getUint32(pos, true) === 0x04034b50) {
    const size = view.getUint32(pos + 22, true), length = view.getUint16(pos + 26, true);
    const start = pos + 30 + length, end = start + size;
    if (entries.length === MAX_ENTRIES || !length || length > 220 || end > bytes.length - 22 ||
        view.getUint16(pos + 6, true) !== 0x0800 || view.getUint16(pos + 8, true) !== 0 ||
        view.getUint32(pos + 18, true) !== size || view.getUint16(pos + 28, true) !== 0) {
      throw Error('Expected bounded ZIP32 STORE entries.');
    }
    const name = decode(bytes.subarray(pos + 30, start));
    checkEntry(name, size, false);
    if (entries.length && entries.at(-1).name >= name) throw Error('Expected canonical prototype order.');
    entries.push({ name, data: bytes.subarray(start, end), offset: pos });
    pos = end;
  }
  checkIndex(entries);
  let cursor = pos;
  for (const { name, data, offset } of entries) {
    const { local, central } = zipEntry(text.encode(name), data, data.length, 0, offset);
    if (!equalAt(bytes, offset, local) || !equalAt(bytes, cursor, central)) {
      throw Error('Expected canonical prototype ZIP.');
    }
    cursor += central.length;
  }
  if (!equal(bytes.subarray(cursor), zipEnd(entries.length, cursor - pos, pos))) {
    throw Error('Expected canonical prototype end record.');
  }
  return entries;
}

// Preserve the SDK text inventory's declaration and metadata budgets in
// both environments. The host's own manifest validation is still required.
function checkReferences(m, files) {
  const declared = new Set();
  function claim(list, suffix = '.js') {
    if (list === undefined) return;
    if (!Array.isArray(list) || list.length > 64) throw Error('Invalid asset references.');
    for (const name of list) {
      if (typeof name !== 'string' || !name.toLowerCase().endsWith(suffix) || !Object.hasOwn(files, name)) {
        throw Error('Missing declared asset.');
      }
      declared.add(name);
    }
  }
  claim([m.entry]);
  for (const group of [m, m.platformPresentation?.desktop, m.platformPresentation?.mobile]) {
    claim(group?.scripts);
    claim(group?.styles, '.css');
  }
  if (m.scripts?.length && !m.scripts.includes(m.entry)) throw Error('Entry missing from script list.');
  claim(m.window?.scripts);
  if (m.window?.runtime !== undefined) claim([m.window.runtime]);
  if (m.tasks !== undefined && (!Array.isArray(m.tasks) || m.tasks.length > 64)) throw Error('Invalid task list.');
  for (const task of m.tasks || []) {
    claim([task?.entry]);
    claim(task?.imports);
  }
  for (const name of Object.keys(files)) {
    if (/\.js$/i.test(name) && !declared.has(name)) throw Error('Undeclared script.');
  }
  function cost(value) {
    if (!value || typeof value !== 'object') return 0;
    const children = Object.values(value);
    return children.reduce((n, child) => n + cost(child), Math.max(children.length, 1));
  }
  if (3 + cost(m) + Object.keys(files).length > 16384) throw Error('Projection metadata exceeds budget.');
}

// One writer for SDK, desktop, Android and Web. Only manifest + source files
// are portable. Installed timestamps and other host state stay on the host.
export function writeStore({ manifest, files }, schema, digest) {
  if (manifest.requiresCore === undefined) manifest = { ...manifest, requiresCore: [] };
  const entries = [{ name: DESCRIPTOR, data: descriptor(manifest) }];
  checkProfile(manifest, schema);
  checkReferences(manifest, files);
  for (const [name, source] of Object.entries(files)) {
    if (typeof source !== 'string' || /[\ud800-\udfff]/u.test(source)) throw Error('Expected well-formed plugin text.');
    const data = text.encode(source);
    checkEntry(name, data.length, true);
    entries.push({ name, data });
  }
  entries.sort(compare);
  const sums = entries.map(({ data }) => digest(data));
  function finish(hashes) {
    const rows = entries.map((entry, i) => inventoryRow(entry, hashes[i]));
    entries.push({ name: INTEGRITY, data: integrity(rows) });
    checkIndex(entries);
    const body = [], directory = [];
    let offset = 0;
    for (const { name, data } of entries.sort(compare)) {
      const { local, central } = zipEntry(text.encode(name), data, data.length, 0, offset);
      body.push(local, data);
      directory.push(central);
      offset += local.length + data.length;
    }
    const size = directory.reduce((n, part) => n + part.length, 0);
    const end = zipEnd(entries.length, size, offset);
    if (offset + size + end.length > MAX_INPUT_BYTES) throw Error('Plugin ZIP exceeds the package budget.');
    const output = new Uint8Array(offset + size + end.length);
    let position = 0;
    for (const part of [...body, ...directory, end]) {
      output.set(part, position);
      position += part.length;
    }
    return output;
  }
  return sums.some(sum => typeof sum?.then === 'function') ? Promise.all(sums).then(finish) : finish(sums);
}

// Hold only the immutable projection, never the archive, digest adapter or
// an open session. Even a host-specific byte conversion receives a copy.
export function packageView(pkg, files, pin, format, legacy, convert = value => value) {
  return Object.freeze({
    packageFormat: format, bytes: pin.bytes, sha256: pin.sha256,
    manifest: freeze(pkg.manifest), files: Object.freeze(files),
    readText(name) {
      if (typeof name !== 'string' || !Object.hasOwn(pkg.files, name)) throw Error('Unknown package asset.');
      return pkg.files[name];
    },
    schema1Bytes: () => convert(new Uint8Array(legacy))
  });
}

// Internal continuation after an outer pin check. Only the digest function
// differs: synchronous SDK crypto or one asynchronous WebView hash at a time.
// The raw, verified input is private. Never hand backing storage to a callback.
function projectStore(bytes, pin, schema, digest, convert) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_INPUT_BYTES ||
      bytes.length !== pin.bytes) throw Error('Invalid pinned STORE input.');
  const entries = unpack(bytes);
  const signed = entries.filter(row => row.name !== INTEGRITY);
  const rows = [];
  function add(sum) {
    if (typeof sum !== 'string' || !/^[a-f0-9]{64}$/.test(sum)) throw Error('Expected SHA-256 hex.');
    rows.push(inventoryRow(signed[rows.length], sum));
    return next();
  }
  function next() {
    if (rows.length === signed.length) return finish();
    const sum = digest(new Uint8Array(signed[rows.length].data));
    return typeof sum === 'string' ? add(sum) : sum.then(add);
  }
  function finish() {
    const file = name => entries.find(row => row.name === name).data;
    if (!equal(file(INTEGRITY), integrity(rows))) throw Error('Package inventory mismatch.');
    const document = JSON.parse(decode(file(DESCRIPTOR)));
    if (!record(document) || document.packageFormat !== 2 || !record(document.manifest) ||
        !equal(file(DESCRIPTOR), descriptor(document.manifest))) throw Error('Invalid Format 2 descriptor.');
    const manifest = document.manifest;
    checkProfile(manifest, schema);
    for (const key of ['id', 'version', 'apiVersion']) {
      if (pin[key] !== undefined && pin[key] !== manifest[key]) throw Error('Package identity mismatch.');
    }
    const files = Object.fromEntries(signed.filter(row => row.name !== DESCRIPTOR)
      .map(({ name, data }) => [name, decode(data)]));
    checkReferences(manifest, files);
    const pkg = { schema: 1, manifest, files };
    const legacy = text.encode(JSON.stringify(pkg));
    if (legacy.length > MAX_INPUT_BYTES) throw Error('Projection exceeds budget.');
    return packageView(pkg, rows.filter(row => row.path !== DESCRIPTOR), pin, 2, legacy, convert);
  }
  return next();
}

// SDK path. Validate the raw bytes independently before any structural read.
export function readStoreSync(input, expected, schema, digest, convert) {
  if (!(input instanceof Uint8Array) || !input.length || input.length > MAX_INPUT_BYTES ||
      input.length !== expected?.bytes || typeof expected.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(expected.sha256)) throw Error('Expected bounded input plus pinned bytes and SHA-256.');
  const bytes = new Uint8Array(input);
  const pin = { ...expected, sha256: expected.sha256.toLowerCase() };
  if (digest(bytes.slice()) !== pin.sha256) throw Error('Pinned package digest mismatch.');
  return projectStore(bytes, pin, schema, digest, convert);
}

function sameValue(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' ||
      Object.prototype.toString.call(a) !== Object.prototype.toString.call(b) ||
      (Array.isArray(a) && a.length !== b.length)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

// Per-platform selection tokens and installed records are not publisher
// inputs. The SDK still runs its independent inventory before this check.
export function jsonSource(text) {
  const pkg = JSON.parse(text);
  if (!record(pkg) || pkg.schema !== 1 || !record(pkg.manifest) || !record(pkg.files) ||
      Object.keys(pkg).length !== 3) throw Error('Only the three schema-1 envelope fields can be migrated.');
  return pkg;
}

function matchesFiles(view, files) {
  return record(files) && Object.keys(files).length === view.files.length &&
    view.files.every(({ path }) => Object.hasOwn(files, path) && files[path] === view.readText(path));
}

export function matchesSource(view, pkg) {
  return pkg?.schema === 1 && sameValue(view.manifest, pkg.manifest) && matchesFiles(view, pkg.files);
}

export function matchesHost(view, host) {
  const m = view.manifest;
  const effective = { ...m, scripts: m.scripts?.length ? m.scripts : [m.entry],
    styles: m.styles || [], enabled: Object.hasOwn(m, 'enabled') ? m.enabled : true };
  // Desktop materializes absent window fields. Mobile can leave them absent.
  // Only recognize these two empty defaults; never discard an explicit value.
  const window = host?.manifest?.window;
  if (record(m.window) && record(window)) {
    effective.window = { ...m.window };
    if (!Object.hasOwn(m.window, 'persistence') && window.persistence === 'project') effective.window.persistence = 'project';
    if (!Object.hasOwn(m.window, 'runtime') && Object.hasOwn(window, 'runtime')) effective.window.runtime = undefined;
    if (!Object.hasOwn(m.window, 'scripts') && Object.hasOwn(window, 'scripts')) effective.window.scripts = [];
  }
  return host?.schema === 1 && sameValue(effective, host.manifest) && matchesFiles(view, host.files);
}

function normalizeProjection(view, normalize) {
  const host = normalize(decode(view.schema1Bytes()));
  if (!matchesHost(view, host)) throw Error('Host normalization changed the manifest or package files.');
  return host;
}

export function checkHost(view, normalize) {
  normalizeProjection(view, normalize);
  return view;
}

// Manual selection has no independent update pin. The checksum describes the
// local snapshot only; the existing host still requires installation consent.
export async function normalizeSelectedStore(input, { schema, sha256Hex, normalize }) {
  if (!(input instanceof Uint8Array) || !input.length || input.length > MAX_INPUT_BYTES ||
      !schema?.properties || typeof sha256Hex !== 'function' || typeof normalize !== 'function') {
    throw Error('Expected a bounded package and host validators.');
  }
  const bytes = new Uint8Array(input);
  const pin = { bytes: bytes.length, sha256: await sha256Hex(bytes.slice()) };
  const view = await projectStore(bytes, pin, schema, sha256Hex);
  return normalizeProjection(view, normalize);
}

// Explicit, private STORE-only path. No picker, fallback, installer, network,
// module loader or default host is available through this function.
export async function inspectStoreForHost(source, expected, { schema, sha256Hex, normalize, signal } = {}) {
  if (!schema?.properties || typeof normalize !== 'function') throw Error('A trusted SDK schema and host are required.');
  const policy = structuredClone(schema);
  function active() {
    if (signal?.aborted) throw Object.assign(Error('Package read cancelled.'), { name: 'AbortError' });
  }
  const captured = await capturePinned(source, expected, { sha256Hex, signal });
  active();
  const view = await projectStore(captured.copyBytes(), captured.pin, policy, async data => {
    active();
    const sum = await sha256Hex(data);
    active();
    return sum;
  });
  active();
  const checked = checkHost(view, normalize);
  active();
  return checked;
}
