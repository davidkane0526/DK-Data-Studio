// Private lab, no Node globals, files or transport of its own. For a host
// session pass options => io.readDataChunks({ ...options, path: selected }).
// A digest match is an input check, never a trust or installation decision.
export const MAX_INPUT_BYTES = 10 * 1024 * 1024;

function active(signal) {
  if (signal?.aborted) throw Object.assign(Error('Package read cancelled.'), { name: 'AbortError' });
}

export function snapshotPin(expected) {
  const { bytes, sha256, id, version, apiVersion } = expected || {};
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_INPUT_BYTES ||
      typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256) ||
      ![id, version, apiVersion].every(value => typeof value === 'string' && value.trim())) {
    throw Error('Expected a bounded byte count, SHA-256 and pinned id/version/apiVersion.');
  }
  return Object.freeze({ bytes, sha256: sha256.toLowerCase(), id, version, apiVersion });
}

async function collect(read, size, signal) {
  const data = new Uint8Array(size);
  let offset = 0, chunks = 0;
  // An unknown-length source needs an EOF observation, not just a matching
  // prefix. Allow a single sentinel byte, never more than the input cap.
  const result = await read({
    signal,
    maxBytes: Math.min(size + 1, MAX_INPUT_BYTES),
    onChunk(chunk, meta) {
      active(signal);
      if (!(chunk instanceof Uint8Array) || !chunk.length || meta?.offset !== offset ||
          meta.bytesRead !== chunk.length || (meta.totalSize !== 0 && meta.totalSize !== size) ||
          chunk.length > size - offset) throw Error('Package byte range or size mismatch.');
      data.set(chunk, offset);
      offset += chunk.length;
      chunks++;
    }
  });
  active(signal);
  if (offset !== size || result?.bytesRead !== size || result.chunks !== chunks ||
      result.truncated !== false || (result.size !== 0 && result.size !== size)) {
    throw Error('Incomplete or truncated package read.');
  }
  return data;
}

export async function capturePinned(source, expected, { sha256Hex, signal } = {}) {
  const pin = snapshotPin(expected);
  active(signal);
  if (typeof sha256Hex !== 'function') throw Error('A host SHA-256 function is required.');
  let bytes;
  if (source instanceof Uint8Array) {
    if (source.length !== pin.bytes) throw Error('Package byte count mismatch.');
    bytes = new Uint8Array(source);
  } else if (typeof source === 'function') {
    bytes = await collect(source, pin.bytes, signal);
  } else {
    throw Error('Expected bytes or a bound Core chunk reader.');
  }
  active(signal);
  // Never expose the backing array, even to the asynchronous digest adapter.
  const digest = await sha256Hex(bytes.slice());
  active(signal);
  if (digest !== pin.sha256) throw Error('Package SHA-256 mismatch.');
  return Object.freeze({ pin, copyBytes: () => bytes.slice() });
}
