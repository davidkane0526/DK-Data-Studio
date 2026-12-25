'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const plain=x=>JSON.parse(JSON.stringify(x));
test('Data Center detached catalogue descriptors preserve classification and real field counts without mutations',()=>{
 let catalog;const window={DKDSPluginModules:{define(id,name,api){assert.equal(id,'builtin.data-center');assert.equal(name,'artifact-catalog');catalog=api;}}};
 vm.runInNewContext(read('src/plugins/data-center/artifact-catalog.js'),{window});
 const raw={kind:'data.table',metadata:{importedSource:true,dataAssignments:['*',5]},columns:[{role:'index',name:'Index'},{name:'Vd'},{name:'vd'},{key:'I'}],lineage:{parents:[]}};
 const derived={kind:'data.series',metadata:{dataAssignments:[]},lineage:{parents:['parent']},xName:'Vd',yName:'Current'};
 const importedSeries={kind:'data.sweep',metadata:{},provenanceTypes:['import'],xName:'Vd',yName:'I'};
 const matrix={kind:'result.matrix',metadata:{},xName:'Time',yName:'Bias',valueName:'I'};
 const before=JSON.stringify([raw,derived,importedSeries,matrix]);
 assert(Object.isFrozen(catalog));assert.deepEqual(plain(catalog.artifactAssignments(raw)),['*','5']);assert.deepEqual(plain(catalog.artifactAssignments(derived)),[]);assert.equal(catalog.artifactAssignments(matrix),null);
 assert.equal(catalog.artifactOrigin(raw),'raw');assert.equal(catalog.artifactOrigin(derived),'derived');assert.equal(catalog.artifactOrigin(importedSeries),'raw');assert.equal(catalog.artifactOrigin(matrix),'derived');
 assert.deepEqual(plain(catalog.artifactFields(raw)),['Vd','I']);assert.deepEqual(plain(catalog.artifactFields(matrix)),['Time','Bias','I']);
 const counts=Object.fromEntries(catalog.availableArtifactFields([raw,derived,importedSeries,matrix]).map(row=>[row.field,row.count]));
 assert.deepEqual(counts,{Vd:3,I:3,Current:1,Time:1,Bias:1});assert.equal(JSON.stringify([raw,derived,importedSeries,matrix]),before);
 assert.deepEqual(Object.keys(catalog),['artifactAssignments','artifactOrigin','artifactFields','availableArtifactFields']);
});
test('Built-in Data Center exact manifest and dedicated runtime register catalogue before feature with same version',()=>{
 const manifest=JSON.parse(read('src/plugins/data-center/plugin.json'));let runtime;
 vm.runInNewContext(read('src/plugins/data-center/plugin.js'),{DKDSPlugins:{define(m){runtime=plain(m);}}});
 assert.deepEqual(runtime,manifest);assert.equal(manifest.version,'1.15.41');
 for(const scripts of [manifest.scripts,manifest.window.scripts])assert(scripts.indexOf('artifact-catalog.js')>scripts.indexOf('artifact-selection.js')&&scripts.indexOf('artifact-catalog.js')<scripts.indexOf('feature-runtime.js'));
 assert(Buffer.byteLength(read('src/plugins/data-center/feature-runtime.js'))<=48*1024);
});
