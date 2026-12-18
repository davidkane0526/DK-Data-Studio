'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, webcrypto } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const desktop = require('../../desktop/plugin-package-reader');
const presentation = require('../../sdk/platform-presentation-contract');
const { mobilePluginArchive } = require('../../mobile/scripts/mobile-plugin-archive');

const root = path.resolve(__dirname, '../..');
const source = p => fs.readFileSync(path.join(root, p), 'utf8');
const jsonCopy = obj => JSON.parse(JSON.stringify(obj));

// Actual Android archive/normalization and digest code. No Android device,
// native picker, package installation or plugin activation is involved.
function mobileReader(crypto) {
  const window = { ReactNativeWebView: { postMessage() {} }, DKDSPlatformPresentationContract: presentation };
  const context = vm.createContext({ window, DKDSPlatformPresentationContract: presentation, crypto,
    Uint8Array, ArrayBuffer, TextEncoder, TextDecoder, structuredClone });
  for (const js of [source('src/core/host/mobile-plugin-package.js'),
    source('src/core/plugins/package-check-runtime.js'), mobilePluginArchive(root)]) vm.runInContext(js, context);
  return window.DKDSMobilePluginArchive;
}

module.exports = async function verifyAuthoringZip(minimalPackage, sdk) {
  const template = 'sdk/templates/algorithm-provider';
  const guide = sdk.read('docs/PLUGIN_PACKAGES.md').content;
  const readers = [mobileReader(webcrypto), mobileReader(undefined)];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dkds-authoring-zip-'));
  try {
    fs.mkdirSync(path.join(temp, 'ping-src'));
    // The exact returned model, not a hard-coded test facsimile.
    assert.equal(minimalPackage.manifest.entry, 'plugin.js');
    assert.deepEqual(Object.keys(minimalPackage.files), ['plugin.js']);
    fs.writeFileSync(path.join(temp, 'ping-src/plugin.json'), JSON.stringify(minimalPackage.manifest));
    fs.writeFileSync(path.join(temp, 'ping-src/plugin.js'), minimalPackage.files['plugin.js']);
    const manifest = JSON.parse(sdk.read(template + '/plugin.json').content);
    const files = Object.fromEntries(['plugin.js', 'README.md'].map(p => [p, sdk.read(template + '/' + p).content]));
    const algorithm = { schema: minimalPackage.schema, manifest, files };
    for (const [dir, out, model] of [[template, 'scale-y.dkplugin', algorithm], ['ping-src', 'ping.dkplugin', minimalPackage]]) {
      const cli = (...args) => {
        assert(guide.includes(['node', 'sdk/tools/dkds-plugin.js', ...args].join(' ')), 'command missing from bundled guide');
        return execFileSync(process.execPath, [path.join(root, 'sdk/tools/dkds-plugin.js'), ...args], {
          cwd: temp, encoding: 'utf8', timeout: 20000
        });
      };
      if (dir === template) {
        // Use the sources shipped in the Agent authoring catalog, verbatim.
        fs.mkdirSync(path.join(temp, dir), { recursive: true });
        for (const p of ['plugin.json', ...Object.keys(files)])
          fs.writeFileSync(path.join(temp, dir, p), sdk.read(dir + '/' + p).content);
      }
      cli('validate', dir);
      cli('package', dir, out);
      const artifact = path.join(temp, out), bytes = fs.readFileSync(artifact);
      const report = JSON.parse(cli('inspect', out));
      const { id, version, apiVersion } = model.manifest;
      const pin = { id, version, apiVersion, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), packageFormat: 2 };
      assert.equal(bytes.readUInt32LE(0), 0x04034b50);
      for (const [k, v] of Object.entries(pin)) assert.equal(report[k], v, k);
      cli('package', dir, out);
      assert.deepEqual(fs.readFileSync(artifact), bytes, 'same sources must produce identical bytes');
      assert.deepEqual(desktop.readPluginPackageFile(artifact), model);
      assert.deepEqual(desktop.readPinnedPluginPackage(bytes, pin), model);
      for (const mobile of readers) {
        assert.deepEqual(jsonCopy(await mobile.readPackage(bytes, pin)), model);
        const selected = await mobile.normalizeStore(bytes);
        assert.equal(selected.manifest.id, id);
        assert.deepEqual(jsonCopy(selected.files), model.files);
      }
      console.log(`SDK ZIP: ${id}@${version} ${pin.bytes} bytes SHA-256 ${pin.sha256} (Desktop and Android readers passed).`);
    }
    // Execute only the bundled SDK example's pure calculation with a recording
    // register facade: this is not an installed-app activation test.
    let activate, definition;
    vm.runInNewContext(files['plugin.js'], { DKDSPlugins: { define: (_manifest, fn) => { activate = fn; } } });
    await activate({ analysis: { algorithms: { register(id, item) { assert.equal(id, 'example.scale-y'); definition = item; } } } });
    const input = { y: [2, -3] };
    assert.deepEqual(jsonCopy(definition.run(input, { parameters: { factor: 2 } })).y, [4, -6]);
    assert.deepEqual(input.y, [2, -3]);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
};
