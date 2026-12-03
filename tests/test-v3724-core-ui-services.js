'use strict';
// Language, two-finger zoom, plugin parts, framed TCP replies and the AI light are Core services.
const assert=require('assert'),fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n?/g,'\n');
const CHINESE=/[㐀-鿿]/;

const tables={},window={DKDSLanguage:{register:(id,table)=>{tables[id]=table;}}};
for(const name of ['language-en','language-en-2','language-en-plugins'])vm.runInNewContext(read('src/core/ui/'+name+'.js'),{window});
for(const [id,table] of Object.entries(tables))for(const [zh,en] of Object.entries(table)){
  assert(!CHINESE.test(en),id+': '+zh);
  assert.strictEqual(en.split('§').length,zh.split('§').length,id+': '+zh);
}
const {create}=require('../src/core/ui/language-translate.js'),language=create();
language.build(Object.values(tables));
assert.strictEqual(language.translate('就绪'),'Ready');
assert.strictEqual(language.translate('3 列 · 就绪'),'3 columns · Ready');
assert.strictEqual(language.translate('小王的样品'),'小王的样品','A name somebody typed stays as it is.');
assert.strictEqual(read('mobile/src/host/languageTranslate.js'),read('src/core/ui/language-translate.js'),'The Android shell must use the same translator.');

const {isFramed,readFrame}=require('../desktop/main-modules/tcp-frame');
assert.strictEqual(isFramed({},Buffer.from('A')),false);
assert.strictEqual(isFramed({responseTerminator:'nul'},Buffer.from('A\0')),true);
assert.throws(()=>isFramed({responseTerminator:'nul'},Buffer.from('A')));
let done=0,failed=0;
readFrame(Buffer.from('part'),()=>done++,()=>failed++);
readFrame(Buffer.from('end\0'),()=>done++,()=>failed++);
readFrame(Buffer.from('end\0x'),()=>done++,()=>failed++);
assert.deepStrictEqual([done,failed],[1,1]);

const look=require('../src/core/ui/look.js');
assert.strictEqual(look.layerOf('ui-page.css'),'dkds.plugin-page');
assert.strictEqual(look.layerOf('plugin.css'),'dkds.plugin');
assert.strictEqual(look.layer('anything'),'dkds.plugin');

const stage=require('../tools/mobile/generate-ai-stage.js');
assert.strictEqual(fs.readFileSync(stage.target,'utf8').replace(/\r\n?/g,'\n'),stage.build(),'Run node tools/mobile/generate-ai-stage.js');
const index=read('src/index.html'),dedicated=read('src/plugin-window/index.html');
for(const name of ['ui/plot-pinch','scientific/chart-host','ui/look','ui/parts-runtime','project/recovery-runtime','plugins/package-check-runtime','ui/language-runtime'])
  assert(index.includes('core/'+name+'.js')&&dedicated.includes('core/'+name+'.js'),name+' must load in both windows.');
assert(index.indexOf('scientific/chart-host.js')<index.indexOf('scientific/d3-chart-renderer.js'));
console.log('Core UI services PASS');
