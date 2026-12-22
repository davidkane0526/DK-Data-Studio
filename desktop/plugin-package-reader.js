'use strict';

// Shared desktop ZIP reader and writer for picker, updates, storage and export.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { normalizePluginPackage } = require('./plugin-package');
const schema = require('../sdk/plugin-manifest.schema.json');
const { inspectPackageBytes } = require('../sdk/package-inventory');
const { readPackageView } = require('../sdk/format2/pinned-profile.mjs');
const { MAX_INPUT_BYTES, snapshotPin } = require('../sdk/format2/bounded-input.mjs');
const { readStoreSync, writeStore, matchesHost } = require('../sdk/format2/store-core.mjs');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function readSelection(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || !stat.size) throw Error('请选择非空的插件包文件。');
    if (stat.size > MAX_INPUT_BYTES) {
      throw Object.assign(Error('插件包超过 10 MB 限制。'), {
        code: 'PLUGIN_PACKAGE_TOO_LARGE', title: '插件包过大'
      });
    }
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const n = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!n) throw Error('读取时插件包已改变，请重新选择。');
      offset += n;
    }
    if (fs.readSync(fd, Buffer.alloc(1), 0, 1, offset)) throw Error('读取时插件包已改变，请重新选择。');
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

function writePluginPackage(pkg) {
  return Buffer.from(writeStore(pkg, schema, digest));
}

function readPluginPackageFile(file) {
  return readPluginPackageBytes(readSelection(file));
}

function readPluginPackageBytes(bytes) {
  return readDesktopPackage(bytes).raw;
}

// Installed ZIP readers need the exact canonical model already checked here,
// not a second lexical audit of the same immutable decoded source strings.
function readValidatedPluginPackageBytes(bytes) {
  return readDesktopPackage(bytes).normalized;
}

function readDesktopPackage(bytes) {
  const view = readStoreSync(bytes, { bytes: bytes.length, sha256: digest(bytes) }, schema, digest);
  return projectForDesktop(view);
}

// A pure read-only preload capability, not a picker, install token or grant.
// Return a detached wire object, never a closure or a view of host storage.
function readPinnedPluginPackage(bytes, expected) {
  if (expected.packageFormat !== undefined && expected.packageFormat !== 2) throw Error('Package format mismatch.');
  const pin = { ...snapshotPin(expected), packageFormat: 2 };
  return projectForDesktop(readPackageView(bytes, pin, { schema, digest, inventory: inspectPackageBytes })).raw;
}

function projectForDesktop(view) {
  const raw = JSON.parse(new TextDecoder().decode(view.schema1Bytes()));
  const normalized = normalizePluginPackage(raw, { allowBuiltinId: true });
  if (view.packageFormat === 2 && !matchesHost(view, normalized)) {
    throw Error('插件包清单或文件与桌面宿主解析结果不一致。');
  }
  return { raw, normalized };
}

module.exports = Object.freeze({ readPluginPackageFile, readPluginPackageBytes, readValidatedPluginPackageBytes, readPinnedPluginPackage, writePluginPackage });
