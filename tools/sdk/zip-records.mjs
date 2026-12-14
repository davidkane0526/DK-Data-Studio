// Canonical ZIP32 metadata shared by the SDK writer and the private STORE
// reader. Pure bytes only: the caller owns policy, ordering and any compression.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function bounded(value, max = 0xffffffff) {
  if (!Number.isInteger(value) || value < 0 || value > max) throw RangeError('ZIP32 field exceeds its limits.');
  return value;
}

export function zipEntry(name, data, payloadBytes, method, offset) {
  bounded(name.length, 0xffff);
  const local = new Uint8Array(30 + name.length);
  const header = new DataView(local.buffer);
  header.setUint32(0, 0x04034b50, true);
  header.setUint16(4, 20, true);
  header.setUint16(6, 0x0800, true);
  header.setUint16(8, bounded(method, 0xffff), true);
  header.setUint16(12, 33, true); // 1980-01-01; all unused fields stay zero.
  header.setUint32(14, crc32(data), true);
  header.setUint32(18, bounded(payloadBytes), true);
  header.setUint32(22, bounded(data.length), true);
  header.setUint16(26, name.length, true);
  local.set(name, 30);

  const central = new Uint8Array(46 + name.length);
  const directory = new DataView(central.buffer);
  directory.setUint32(0, 0x02014b50, true);
  directory.setUint16(4, 20, true);
  central.set(local.subarray(4, 30), 6);
  directory.setUint32(42, bounded(offset), true);
  central.set(name, 46);
  return { local, central };
}

export function zipEnd(count, size, offset) {
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, bounded(count, 0xffff), true);
  view.setUint16(10, count, true);
  view.setUint32(12, bounded(size), true);
  view.setUint32(16, bounded(offset), true);
  return end;
}
