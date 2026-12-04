'use strict';
// DKDS is the shared framework. Instrument and product code (4200A, KXCI, Keithley, DK Test Studio)
// belongs in the DK Test Studio repository, never here. The only allowed mentions are the files that
// remove the old built-in 4200 plugin from existing installations.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const scanned=['src','desktop','mobile','sdk','services','scripts','config','tools','assets','main.js','preload.js','package.json'];
const retiredPluginCleanup=new Set([
  'desktop/main-modules/plugin-package-runtime.js',
  'src/core/plugins/kernel/modules/package-runtime.js',
  'src/web-bridge.js'
]);
const product=/keithley|kxci|4200|\btest studio\b|\bdkts\b|studio\.dk\.test/i;
const files=execFileSync('git',['ls-files','--',...scanned],{cwd:root,encoding:'utf8'}).split(/\r?\n/).filter(Boolean)
  .filter(file=>!file.startsWith('src/generated/')&&/\.(c?js|mjs|ts|tsx|json|html|css|md|ps1|template|java|kt|xml|gradle)$/i.test(file));
assert(files.length>200,'scan found too few files');
const found=[];
for(const file of files){
  if(retiredPluginCleanup.has(file))continue;
  const lines=fs.readFileSync(path.join(root,file),'utf8').split(/\r?\n/);
  lines.forEach((line,i)=>{if(product.test(line))found.push(file+':'+(i+1)+'  '+line.trim().slice(0,120));});
}
assert.deepEqual(found,[],'Instrument or DK Test Studio code belongs in the DK Test Studio repository:\n'+found.join('\n'));
console.log('DKDS contains no instrument or DK Test Studio code: '+files.length+' files PASS');
