'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');

function assertFolderAvailability(packageRuntime){
  const declaration=packageRuntime.match(/\bfolderAvailable:\s*(\(\)=>[^\n,]+),/);
  assert(declaration,'Plugin package runtime must expose folderAvailable.');
  const available=window=>vm.runInNewContext(`(${declaration[1]})()`,{window});
  const electronAPI={pluginOpenFolder(){throw new Error('availability must not open a folder');}};
  assert.strictEqual(available({electronAPI}),true,'Electron desktop must expose folder navigation.');
  assert.strictEqual(available({DKDSTauriPluginStageHost:{openFolder:electronAPI.pluginOpenFolder}}),true,'Tauri desktop must expose folder navigation through its native stage host.');
  assert.strictEqual(available({electronAPI:{...electronAPI,isWebClient:true}}),false,'Web must hide a dead directory action.');
  assert.strictEqual(available({electronAPI:{...electronAPI,isNativeClient:true}}),false,'Mobile native shell must hide a dead directory action.');
  assert.strictEqual(available({}),false,'A host without directory navigation must not expose it.');
}
module.exports={assertFolderAvailability};
