'use strict';

// Production Desktop reader; no Electron profile, source evaluation or network.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPluginPackageRuntime } = require('../desktop/main-modules/plugin-package-runtime');
const { normalizePluginPackage, referencedPluginAssets, pluginPackageFileName } = require('../desktop/plugin-package');
const codec = require('../tools/sdk/format2-lab/container');
const { minimal } = require('../tools/sdk/format2-lab/examples');
const { matchesHost } = require('../sdk/format2/store-core.mjs');
const { readPluginPackageFile } = require('../desktop/plugin-package-reader');

const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dkds-desktop-dual-reader-'));
const runtime = () => createPluginPackageRuntime({
  app: { getPath: name => { assert.equal(name, 'userData'); return tmp; }, getAppPath: () => root }
});
const pin = bytes => ({ bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
const pack = pkg => {
  const input = Buffer.from(JSON.stringify(pkg));
  return codec.writeFormat2(input, pin(input));
};
const folder = path.join(root, 'examples/external-plugins/resonance-detector-template');
const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'plugin.json'), 'utf8'));
const files = Object.fromEntries(referencedPluginAssets(manifest).map(file =>
  [file, fs.readFileSync(path.join(folder, file), 'utf8')]));
const sample = { schema: 1, manifest, files };
const id = manifest.id;
const at = version => ({ ...sample, manifest: { ...manifest, version } });
const v1 = Buffer.from(JSON.stringify(sample));
const v2 = pack(at('1.1.0'));
const v3 = pack(at('1.2.0'));

try {
  const host = runtime();
  const installed = path.join(host.ensureExternalPluginDirectory(), pluginPackageFileName(id));
  const selected = path.join(tmp, 'chosen.dkplugin');
  function select(bytes) {
    fs.writeFileSync(selected, bytes);
    return host.pluginInstallPlan(readPluginPackageFile(selected));
  }

  // Installed archives survive startup. JSON is no longer an import format.
  fs.writeFileSync(installed, v2);
  const scan = host.readInstalledExternalPlugins();
  assert.equal(scan.errors.length, 0);
  assert.equal(scan.packages.length, 1);
  assert.equal(runtime().currentPluginPackage(id).manifest.version, '1.1.0');
  assert.deepEqual(fs.readFileSync(installed), v2);
  fs.unlinkSync(installed);
  assert.throws(() => select(v1));
  const first = select(pack(sample));
  assert.deepEqual(first.pkg, normalizePluginPackage(sample));
  assert.equal(first.exists, false);
  host.commitPluginInstall(first);
  assert.equal(fs.readFileSync(installed).readUInt32LE(0), 0x04034b50);
  fs.writeFileSync(installed, v1);
  assert.equal(runtime().currentPluginPackage(id).manifest.version, '1.0.0');
  assert.equal(fs.readFileSync(installed).readUInt32LE(0), 0x04034b50);
  const previousBytes = fs.readFileSync(installed);
  const plan = select(v2);
  assert.equal(plan.exists, true);
  assert.equal(plan.previousVersion, '1.0.0');
  assert.equal(plan.target, installed);
  assert.deepEqual(plan.pkg, normalizePluginPackage(at('1.1.0')));
  assert.deepEqual(fs.readFileSync(installed), previousBytes, 'selection is not installation');

  const damaged = Buffer.from(v2);
  const offset = damaged.indexOf(Buffer.from(files['plugin.js']));
  assert.ok(offset > 0);
  damaged[offset] ^= 1;
  for (const invalid of [v2.subarray(0, v2.length - 1), damaged, Buffer.from('PK')]) {
    assert.throws(() => select(invalid));
    assert.deepEqual(fs.readFileSync(installed), previousBytes);
    assert.equal(runtime().currentPluginPackage(id).manifest.version, '1.0.0');
  }
  const noData = path.join(tmp, 'empty');
  fs.writeFileSync(noData, '');
  assert.throws(() => readPluginPackageFile(noData));
  fs.truncateSync(noData, 10 * 1024 * 1024 + 1);
  assert.throws(() => readPluginPackageFile(noData), { code: 'PLUGIN_PACKAGE_TOO_LARGE' });

  host.commitPluginInstall(plan);
  assert.equal(runtime().currentPluginPackage(id).manifest.version, '1.1.0');
  const update = select(v3);
  assert.equal(update.previousVersion, '1.1.0');
  host.commitPluginInstall(update);
  assert.equal(runtime().currentPluginPackage(id).manifest.version, '1.2.0');
  host.restoreInstalledPackage(id, update.previousPackage);
  assert.equal(runtime().currentPluginPackage(id).manifest.version, '1.1.0');
  host.restoreInstalledPackage(id, plan.previousPackage);
  assert.equal(runtime().currentPluginPackage(id).manifest.version, '1.0.0');
  assert.deepEqual(fs.readdirSync(path.dirname(installed)), [path.basename(installed)]);

  const windowPkg = { ...minimal, manifest: { ...minimal.manifest, platformPresentation: manifest.platformPresentation, window: {
    activity: 'org.example.activity', persistence: 'project'
  } } };
  const windowZip = pack(windowPkg);
  const view = codec.readPackage(windowZip, pin(windowZip));
  const normalized = normalizePluginPackage(windowPkg);
  assert.ok(matchesHost(view, normalized));
  assert.deepEqual(select(windowZip).pkg, normalized);
  for (const change of [{ runtime: 'plugin.js' }, { scripts: ['plugin.js'] }, { persistence: 'memory' }]) {
    const drift = structuredClone(normalized);
    Object.assign(drift.manifest.window, change);
    assert.equal(matchesHost(view, drift), false);
  }
  const implicitPersistence = structuredClone(windowPkg);
  delete implicitPersistence.manifest.window.persistence;
  assert.equal(select(pack(implicitPersistence)).manifest.window.persistence, 'project');
  assert.equal(runtime().currentPluginPackage(id).manifest.version, '1.0.0');
  console.log('Desktop: ZIP-only selection, installed conversion, scan, same-ID replacement and recovery passed.');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
