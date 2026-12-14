'use strict';

// Manual Desktop ingestion only. Never interpret pre-existing, unconfirmed
// archives in the installed-plugin directory as an installation request.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { normalizePluginPackage } = require('./plugin-package');
const schema = require('../sdk/plugin-manifest.schema.json');
const { inspectPackageBytes } = require('../sdk/package-inventory');
const { readPackageView, packageFormat } = require('../src/core/plugins/format2/pinned-profile.mjs');
const { MAX_INPUT_BYTES, snapshotPin } = require('../src/core/plugins/format2/bounded-input.mjs');
const { readStoreSync, matchesHost } = require('../src/core/plugins/format2/store-core.mjs');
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

function readPluginPackageFile(file) {
  const bytes = readSelection(file);
  if (packageFormat(bytes) === 1) {
    // Legacy JSON follows the original install plan, including override rules.
    return JSON.parse(bytes.toString('utf8'));
  }

  // A locally measured digest identifies this snapshot, NOT its publisher.
  // The normal trust confirmation, dependency checks and transaction remain.
  let view;
  try {
    view = readStoreSync(bytes, { bytes: bytes.length, sha256: digest(bytes) }, schema, digest);
  } catch {
    throw Error('无法校验插件包。请选择完整的 DKDS ZIP（STORE 格式）或原 JSON 插件包。');
  }
  return projectForDesktop(view);
}

// A pure read-only preload capability, not a picker, install token or grant.
// Return a detached wire object, never a closure or a view of host storage.
function readPinnedPluginPackage(bytes, expected) {
  const pin = { ...snapshotPin(expected), packageFormat: expected.packageFormat };
  return projectForDesktop(readPackageView(bytes, pin, { schema, digest, inventory: inspectPackageBytes }));
}

function projectForDesktop(view) {
  const raw = JSON.parse(new TextDecoder().decode(view.schema1Bytes()));
  const normalized = normalizePluginPackage(raw);
  if (view.packageFormat === 2 && !matchesHost(view, normalized)) {
    throw Error('插件包清单或文件与桌面宿主解析结果不一致。');
  }
  return raw;
}

module.exports = Object.freeze({ readPluginPackageFile, readPinnedPluginPackage });
