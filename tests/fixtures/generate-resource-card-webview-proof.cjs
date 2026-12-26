'use strict';
// Generate a disposable renderer-only page with the production Tauri manager
// markup, production manager JS and identical proven UI assertion sequence.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),fixture=fs.readFileSync(path.join(root,'tests/fixtures/electron-plugin-resource-card-proof.cjs'),'utf8');
const index=fs.readFileSync(path.join(root,'src/index.html'),'utf8'),manager=fs.readFileSync(path.join(root,'src/core/plugins/manager-ui.js'),'utf8');
const css=fs.readFileSync(path.join(root,'src/core.css'),'utf8').replace(/@import url\("(\.\/[^"\n]+)"\) layer\(([^)]+)\);/g,(_all,file,layer)=>'@layer '+layer+'{\n'+fs.readFileSync(path.join(root,'src',file),'utf8')+'\n}');
const i=index.indexOf('<section id="pluginManagerPage"'),j=index.indexOf('</section>',i);
assert(i>=0&&j>i);
const markup=index.slice(i,j+'</section>'.length);
const setupStart=fixture.indexOf('function setup(host){'),setupEnd=fixture.indexOf('\nasync function main(){');
assert(setupStart>=0&&setupEnd>setupStart);
const setup=fixture.slice(setupStart,setupEnd);
const proofStart=fixture.indexOf('`(async()=>{const p=window.proof,check='),proofEnd=fixture.indexOf('})()`',proofStart);
assert(proofStart>=0&&proofEnd>proofStart);
const proof=fixture.slice(proofStart+1,proofEnd+4).replace('${JSON.stringify(host)}','"tauri"');
assert(!proof.includes('${JSON.stringify(host)}'));
const script=setup+'\nsetup("tauri");\n'+manager+'\nPromise.resolve('+proof+').then(result=>fetch("/result",{method:"POST",body:JSON.stringify(result)})).catch(error=>fetch("/result",{method:"POST",body:"FAIL "+String(error?.stack||error)}));';
new Function(script);
assert(!/<\/script/i.test(script)&&!/<\/style/i.test(css));
const page='<!doctype html><html><head><meta charset="utf-8"><style>'+css+'</style><script>document.addEventListener("DOMContentLoaded",()=>{'+script+'});</script></head><body><button id="pluginManagerBtn"></button>'+markup+'</body></html>';
fs.writeFileSync(process.argv[2],page,{flag:'wx'});
