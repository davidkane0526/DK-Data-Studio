'use strict';
// Internal SDK writer. Callers bound and validate the entry list first.
// Preserve the existing SDK export's Deflate/STORE choice unless the caller explicitly opts out.
const { deflateRawSync } = require('node:zlib');

const { zipEntry, zipEnd } = require('../../src/core/plugins/format2/zip-records.mjs');

function makeSdkZip(entries, { storeOnly = false } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(String(entry.name).replaceAll('\\', '/'), 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ''), 'utf8');
    const compressed = storeOnly ? data : deflateRawSync(data, { level: 9 });
    const method = compressed.length < data.length ? 8 : 0;
    const payload = method === 8 ? compressed : data;
    const { local, central } = zipEntry(name, data, payload.length, method, offset);
    locals.push(local, payload);
    centrals.push(central);
    offset += local.length + payload.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = zipEnd(entries.length, centralSize, offset);
  return Buffer.concat([...locals, ...centrals, end]);
}

module.exports = Object.freeze({ makeSdkZip });
