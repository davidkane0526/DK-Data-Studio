'use strict';
// Compatibility adapter for the source-checkout build (Node >=22.12).
const { makeSdkZip } = require('../../sdk/format2/deterministic-zip.mjs');
module.exports = Object.freeze({ makeSdkZip });
