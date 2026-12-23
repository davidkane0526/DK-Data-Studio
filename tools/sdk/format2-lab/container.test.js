'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { inspectPackageBytes } = require('../../../sdk/package-inventory');
const { readPackage, writeFormat2 } = require('./container');
const { minimal, multiple } = require('./examples');
const encode = obj => Buffer.from(JSON.stringify(obj));
const pin = bytes => ({ bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
const reverse = obj => Object.fromEntries(Object.entries(obj).reverse());
// Golden ZIP32 STORE bytes, also checked independently by Python zipfile.
const golden = {
  minimal: { bytes: 772, sha256: '9692a6e3f153265a7ca0f2ce28dda83fd4074adc1b7153a585458f1397524344' },
  multiple: { bytes: 2126, sha256: 'f110caf6d14ef53932fcec0daa19b00166d0233ca6606facd88377214558c82f' }
};

for (const [name, sample] of Object.entries({ minimal, multiple })) {
  test(name + ': deterministic ZIP and JSON use one immutable package view', () => {
    const raw = encode(sample), expected = pin(raw), copy = Buffer.from(raw);
    const json = readPackage(raw, expected);
    const zip = writeFormat2(raw, expected);
    assert.deepEqual(pin(zip), golden[name]);
    const same = Buffer.from(JSON.stringify({
      ...sample, manifest: reverse(sample.manifest), files: reverse(sample.files)
    }, null, 2) + '\n');
    assert.deepEqual(writeFormat2(same, pin(same)), zip);
    assert.deepEqual(writeFormat2(raw, expected), zip);
    assert.deepEqual(raw, copy);
    assert.equal(zip.readUInt32LE(0), 0x04034b50);
    assert.equal(zip.readUInt16LE(8), 0);
    const view = readPackage(zip, { ...golden[name], id: sample.manifest.id, version: sample.manifest.version });
    assert.equal(view.packageFormat, 2);
    assert.equal(json.packageFormat, 1);
    assert.deepEqual(json.schema1Bytes(), raw);
    assert.deepEqual(view.manifest, sample.manifest);
    assert.deepEqual(view.files, json.files);
    assert.equal(view.sha256, pin(zip).sha256);
    assert.equal(view.bytes, zip.length);
    assert(Object.isFrozen(view) && Object.isFrozen(view.files) && Object.isFrozen(view.manifest.requiresCore));
    assert.throws(() => view.manifest.requiresCore.push('capabilities'), TypeError);
    for (const [path, value] of Object.entries(sample.files)) {
      assert.equal(view.readText(path), value);
      assert.equal(json.readText(path), value);
    }
    const back = view.schema1Bytes();
    assert.deepEqual(JSON.parse(back), sample);
    assert.deepEqual(writeFormat2(back, pin(back)), zip);
    assert.notEqual(view.schema1Bytes(), back);
    assert.throws(() => view.readText('not-present.txt'), /Unknown package asset/);
    // This experiment does not turn on ZIP in the shipped JSON inspector.
    assert.throws(() => inspectPackageBytes(zip), /ZIP inspection is not enabled/);
  });
}

test('unsupported policies stop on ordinary data without executing an entry', () => {
  const data = encode(minimal), expected = pin(data), zip = writeFormat2(data, expected);
  assert.throws(() => readPackage(zip), /pinned bytes/);
  assert.throws(() => readPackage(zip, expected), /pinned bytes/);
  assert.throws(() => readPackage(zip, { ...pin(zip), sha256: expected.sha256 }), /digest mismatch/);
  assert.throws(() => readPackage(zip, { ...pin(zip), id: multiple.manifest.id }), /identity mismatch/);
  assert.throws(() => writeFormat2(zip, pin(zip)), /requires JSON/);
  const version = encode({ ...minimal, schema: 3 });
  assert.throws(() => readPackage(version, pin(version)), /schema 1/);
  const localName = encode({ ...minimal, files: { ...minimal.files, '说明.txt': '资料' } });
  assert.equal(readPackage(localName, pin(localName)).readText('说明.txt'), '资料');
  assert.throws(() => writeFormat2(localName, pin(localName)), /Unsupported prototype asset name/);
});
