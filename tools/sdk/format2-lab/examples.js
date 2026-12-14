'use strict';

// Inert text only: the SDK lab does not run plugin source.
const { pluginApiVersion } = require('../../../sdk/contract.json');
const minimal = {
  schema: 1,
  manifest: {
    id: 'org.example.lab-small', name: 'Sample', version: '1.0.0',
    apiVersion: pluginApiVersion, entry: 'plugin.js', pluginType: 'extension', requiresCore: []
  },
  files: { 'plugin.js': '/* Small example. */\n' }
};

const multiple = {
  schema: 1,
  manifest: {
    ...minimal.manifest, id: 'org.example.lab-multiple', name: 'Text example', version: '1.2.0',
    requiresCore: ['ui.components'], scripts: ['lib/label.js', 'plugin.js'], styles: ['ui/base.css'],
    platformPresentation: { desktop: { mode: 'shared' }, mobile: { mode: 'custom', styles: ['ui/mobile.css'] } }
  },
  files: {
    'ui/mobile.css': '/* compact */\n',
    'plugin.js': '/* Entry after label. */\r\n',
    'lib/label.js': '/* 标签 😀 */\n',
    'docs/notes.md': '样本：保留换行。\r\n',
    'ui/base.css': '/* base */\n',
    'locales/en.json': '{"label":"Value"}\n'
  }
};

module.exports = { minimal, multiple };
