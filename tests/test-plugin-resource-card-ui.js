'use strict';
const {run}=require('./helpers/host-unit-renderer.cjs');
module.exports=require('./fixtures/electron-plugin-resource-card-proof.cjs');
if(require.main===module)run(__filename);
