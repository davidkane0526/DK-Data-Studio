'use strict';
// Keep the synchronous source-checkout API for downstream packagers (Node >=22.12).
const { readPackage, writeFormat2, writePackage } = require('../../sdk/format2/plugin-package-codec.mjs');
module.exports = Object.freeze({ readPackage, writeFormat2, writePackage });
