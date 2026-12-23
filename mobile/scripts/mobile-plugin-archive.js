'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');

// Android loads file:///android_asset/... . Do not enable cross-origin file
// imports. Link only this closed, dependency-free set of named declarations
// into one classic script at build time, not a second parser in the WebView.
function mobilePluginArchive(root) {
  const graph = {
    'zip-records.mjs': [],
    'bounded-input.mjs': [],
    'store-core.mjs': [
      "import { zipEntry, zipEnd } from './zip-records.mjs';",
      "import { capturePinned, MAX_INPUT_BYTES } from './bounded-input.mjs';"
    ]
  };
  const modules = Object.entries(graph).map(([file, expected]) => {
    const source = fs.readFileSync(path.join(root, 'sdk/format2', file), 'utf8');
    const lines = source.split(/\r?\n/);
    const imports = lines.filter(line => /^\s*import\b/.test(line));
    if (imports.join('\n') !== expected.join('\n')) throw Error('Review mobile package dependencies: ' + file);
    return '// ' + file + '\n' + lines.filter(line => !imports.includes(line)).join('\n')
      .replace(/^export (?=(?:async )?function |const )/gm, '');
  });
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'sdk/plugin-manifest.schema.json'), 'utf8'));
  const script = `(() => {
'use strict';
if (!window.ReactNativeWebView?.postMessage) return;
${modules.join('\n')}
const schema = freeze(${JSON.stringify(schema)});
Object.defineProperty(window, 'DKDSMobilePluginArchive', { value: Object.freeze({
  maxBytes: MAX_INPUT_BYTES,
  writePackage: pkg => writeStore(pkg, schema, window.DKDSPackageCheck.sha256Hex),
  async readPackage(bytes, pin) {
    if (pin.packageFormat !== undefined && pin.packageFormat !== 2) throw Error('Package format mismatch.');
    const view = await inspectStoreForHost(bytes, pin, {
      schema, sha256Hex: window.DKDSPackageCheck.sha256Hex,
      normalize: window.DKDSMobilePluginPackage.normalize
    });
    return JSON.parse(decode(view.schema1Bytes()));
  },
  normalizeStore: bytes => normalizeSelectedStore(bytes, {
    schema, sha256Hex: window.DKDSPackageCheck?.sha256Hex,
    normalize: window.DKDSMobilePluginPackage?.normalize
  })
}) });
})();
`;
  new Script(script, { filename: 'mobile-plugin-archive.js' }); // syntax / declaration collisions only
  return script;
}

module.exports = { mobilePluginArchive };
