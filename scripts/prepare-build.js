'use strict';
const fs=require('fs');
const path=require('path');
const {spawnSync}=require('child_process');

const root=path.resolve(__dirname,'..');
const outPath=path.join(root,'build-info.json');
const builtAtMs=Date.now();
const durationDays=30;
const info={
  schema:1,
  buildType:'packaged-trial',
  durationDays,
  builtAtMs,
  expiresAtMs:builtAtMs+durationDays*24*60*60*1000
};
info.builtAt=new Date(info.builtAtMs).toISOString();
info.expiresAt=new Date(info.expiresAtMs).toISOString();
fs.writeFileSync(outPath,JSON.stringify(info,null,2)+'\n','utf8');
console.log(`Build preparation complete: ${durationDays}-day packaged metadata ${info.builtAt} -> ${info.expiresAt}.`);

// A derived desktop host may package its own application directly after this
// step. Build offline reader assets for every host, not just our installer.
require('../tools/generate-document-reader').buildReader(root,path.join(root,'src'));
const fullWindows=process.argv.includes('--windows-package'),unpackedWindows=process.argv.includes('--windows-unpacked');
if(fullWindows&&unpackedWindows)throw Error('Choose one Windows packaging stage.');
if(fullWindows||unpackedWindows){
  require('../tools/quality/production-package-policy').validate();
  // Packaging is intentionally not a normal desktop development dependency.
  // Ordinary dependency repair needs Electron itself but not the much larger
  // signing/notarization/builder toolchain. Fetch the exact current builder
  // only when a Windows distribution is actually requested.
  const ELECTRON_BUILDER_VERSION='26.15.7';
  const command=process.platform==='win32'?'npx.cmd':'npx';
  const args=[
    '--yes',
    `--package=electron-builder@${ELECTRON_BUILDER_VERSION}`,
    'electron-builder',
    '--win',...(unpackedWindows?['--dir']:['nsis','portable']),'--publish','never'
  ];
  console.log(`Packaging with electron-builder ${ELECTRON_BUILDER_VERSION} (on-demand toolchain).`);
  const result=spawnSync(command,args,{cwd:root,env:process.env,stdio:'inherit',shell:process.platform==='win32'});
  if(result.error){
    console.error(result.error.message||String(result.error));
    process.exit(1);
  }
  process.exit(Number.isInteger(result.status)?result.status:1);
}
