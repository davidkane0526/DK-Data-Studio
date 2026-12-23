const path=require('node:path');
const mobile=path.resolve(__dirname,'../../mobile');
const resolve=name=>require.resolve(name,{paths:[mobile]});
const preset=require(resolve('@react-native/jest-preset/jest-preset'));
module.exports={...preset,rootDir:path.resolve(__dirname,'../..'),testMatch:['**/tests/mobile-rn-status/entry.test.js'],
  moduleDirectories:['node_modules',path.join(mobile,'node_modules')],
  haste:{...preset.haste,defaultPlatform:'android'},
  transform:{...preset.transform,'^.+\\.(js|ts|tsx)$':[resolve('babel-jest'),{presets:[resolve('@react-native/babel-preset')]}]},
  cacheDirectory:process.env.TMPDIR||'/tmp/dkds-rn-status-jest-cache',maxWorkers:1};
