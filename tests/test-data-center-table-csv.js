'use strict';
// Production plugin entry point, CSV reader, flow registry, MCP and Kernel.
// Stub only the page mount and Store publication in this unit test.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),owner='builtin.data-center',modules=new Map();
let activate,manifest;
const ctx={console,structuredClone,setTimeout,clearTimeout,
  DKDSPlugins:{define:(m,fn)=>{manifest=m;activate=fn;}},
  DKDSPluginModules:{define:(id,k,v)=>{assert.equal(id,owner);modules.set(k,v);}}};
ctx.window=ctx;ctx.globalThis=ctx;vm.createContext(ctx);
const load=file=>vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),ctx,{filename:file});
for(const file of ['node_modules/d3/dist/d3.min.js','src/core/data/artifact-store.js','src/core/data/model.js','src/core/data/statistics.js','src/core/data/flow-runtime.js',
  'src/core/host/io-runtime.js','src/core/data/formula-engine.js','src/core/host/studio-kernel-runtime.js',
  'src/core/services/mcp-runtime.js'])load(file);
const base='src/plugins/data-center/',definition=require('../'+base+'plugin.json');
for(const name of definition.scripts)if(['table-csv.js','plugin.js'].includes(name))load(base+name);
assert.deepEqual(structuredClone(manifest),definition);
const {DKDSData:D,DKDSKernel:kernel,DKDSDataFlow:flows,DKDSIO:io}=ctx,store=D.createStore();
kernel.configure({artifacts:()=>store,artifactUpsert:a=>{store.upsert(a);return store.get(a.id);}});
const call=async(tool,args={})=>{
  const row=await ctx.DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'kernel_call',arguments:{tool,args}}}));
  if(row.result.isError)throw Error(row.result.content[0].text);
  return JSON.parse(row.result.content[0].text);
};
const importer=payload=>call('data.flows.run',{kind:'importer',id:'table-csv',payload});
const app={manifest,io:io.createScope(owner),data:{flow:flows.createScope(owner),model:D},runtime:{isAuxiliaryWindow:false},
  modules:{require:name=>modules.get(name)||({controller:{create:()=>({})},'shared-views':{create:()=>({})},'super-layout':{mount:async()=>({})}})[name]}};
const columns=[{header:'day',dtype:'number'},{header:'orders',dtype:'number'},{header:'sales [SGD]',key:'sales',unit:'SGD',dtype:'number'}];
const file={name:'orders.csv',encoding:'utf-8',text:'\uFEFFday,store,orders,sales [SGD],status\r\n3,01,2,24,OK\r\n2,01,1,,held\r\n1,02,3,90,"OK, ""manual"""\r\n1,02,3,90,repeat\r\n4,01,0,0,void\r\n5,02,,,"一\r\n二"\r\n6,,,,-\r\n'};
(async()=>{
  await activate(app);
  const reader=(await call('data.flows.list',{kind:'importer'})).find(p=>p.id==='table-csv');
  assert(reader,'Data Center must expose an explicit non-scientific table-csv reader.');
  assert.equal(reader.owner,owner);assert.deepEqual(reader.outputKinds,['data.table']);
  assert.deepEqual(reader.extensions,['csv']);assert.equal(reader.metadata.defaultDtype,'string');
  const plain=(await importer(file)).artifacts[0];
  assert.equal(plain.rowCount,7);assert(plain.columns.every(c=>c.dtype==='string'&&c.unit===''));
  assert.equal(plain.columns[3].values[0],'24');assert.equal(plain.columns[3].values[1],'');
  const source=(await importer({...file,columns})).artifacts[0];
  assert.equal(store.size(),0,'Parsing does not publish or replace data.');
  assert.notEqual(source.id,plain.id);assert.equal(source.kind,'data.table');assert(!source.semanticType);
  assert.equal(source.metadata.importedSource,true);assert.deepEqual(source.metadata.dataAssignments,[]);
  assert.equal(source.provenance[0].providerId,'table-csv');assert.deepEqual(source.provenance[0].outputs,[source.id]);
  assert.equal(source.provenance[0].pluginId,owner);assert.deepEqual(source.provenance[0].parameters.columns,columns);
  assert.equal(source.source.name,file.name);assert.equal(source.source.encoding,file.encoding);
  assert.equal(source.rowCount,7);assert.deepEqual(source.rowIds,['record:2','record:3','record:4','record:5','record:6','record:7','record:8']);
  assert.deepEqual(source.columns.map(c=>c.key),['day','store','orders','sales','status']);
  assert.deepEqual(source.columns.map(c=>c.unit),['','','','SGD','']);
  assert.equal(source.columns[3].name,'sales [SGD]');assert.equal(source.columns[3].metadata.sourceColumn,4);
  assert.deepEqual(source.columns.map(c=>c.dtype),['number','string','number','number','string']);
  assert.deepEqual(source.columns[1].values,['01','01','02','02','01','02','']);
  assert.deepEqual(source.columns[3].values,[24,null,90,90,0,null,null]);
  assert.deepEqual(source.columns[4].values,['OK','held','OK, "manual"','repeat','void','一\r\n二','-']);
  assert(!JSON.stringify(source).includes('day,store,orders'),'No duplicate source text in metadata.');
  await call('data.artifacts.upsert',{artifact:source});
  const id=source.id,fingerprint=store.fingerprint(id),artifactRevision=store.artifactRevision(id);
  assert(Number.isNaN(store.get(id).columns[3].values[1]));
  const parsed=await call('data.clean.table',{id,artifactRevision,dropNonFinite:['sales','orders'],filterFormula:'[orders] > 0',
    deduplicateBy:['day'],sortBy:[{column:'day'}],deriveColumns:[{name:'price',formula:'[sales]/[orders]',unit:'SGD/item'}]});
  assert.equal(parsed.metadata.importedSource,false);assert.deepEqual(parsed.rowIds,['record:4','record:2']);
  assert.deepEqual(parsed.columns.at(-1).values,[30,12]);assert.deepEqual(parsed.columns.map(c=>c.unit),['','','','SGD','','SGD/item']);
  assert.deepEqual(parsed.lineage.metadata.input,{artifactId:id,artifactRevision,fingerprint});
  assert.equal(store.fingerprint(id),fingerprint);
  const restored=D.restoreStore(JSON.parse(JSON.stringify(D.serializeStore(store))));
  assert.equal(restored.fingerprint(id),fingerprint);assert.equal(restored.fingerprint(parsed.id),store.fingerprint(parsed.id));
  const typed=[{header:'x',dtype:'number'}];
  const exact=(await importer({text:'x,y\n1e-3,001\n-2.5,  a  \n+1.30e+02,""\n',columns:typed})).artifacts[0];
  assert.deepEqual(exact.columns[0].values,[.001,-2.5,130]);assert.deepEqual(exact.columns[1].values,['001','  a  ','']);
  const rpcList=await ctx.DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list'}),'2025-11-25');
  const mcpClean=rpcList.result.tools.find(t=>t.name==='dkds_data_clean_table');
  assert.match(mcpClean.inputSchema.properties.dropNonFinite.description,/selected numeric dtype columns/);
  assert.deepEqual(mcpClean.inputSchema.properties.dropNonFinite.oneOf,[{type:'boolean'},{type:'array',items:{type:'string'}}]);
  // The normal MCP tool must keep valid mixed CSV rows, including real zeros.
  // Unselected string columns are never interpreted as measurement columns in bulk mode.
  const bulk=await call('data.clean.table',{id,artifactRevision,dropNonFinite:true});
  assert.deepEqual(bulk.metadata.cleaning.dropNonFinite,['day','orders','sales']);
  assert.deepEqual(bulk.rowIds,['record:2','record:4','record:5','record:6']);
  assert.deepEqual(bulk.columns[1].values,['01','02','02','01']);assert.equal(bulk.columns[3].values[3],0);
  assert.deepEqual(bulk.columns[4].values,['OK','OK, "manual"','repeat','void']);

  // A CSV imported without declarations is plain text: no numeric columns are inferred.
  await call('data.artifacts.upsert',{artifact:plain});
  const textBulk=await call('data.clean.table',{id:plain.id,dropNonFinite:true});
  assert.deepEqual(textBulk.metadata.cleaning.dropNonFinite,[]);
  assert.deepEqual(textBulk.rowIds,plain.rowIds);
  assert.deepEqual(textBulk.columns,plain.columns);
  // Ask explicitly to classify a text column; keep accepted spellings, identifiers and whitespace intact.
  const cells=['','   ','0x10','0b11','0o4','Infinity','-Infinity','NaN','1e309','1e+', '0','  +1.2E+2  ','-2.5e-03','.5','1.','+010','1,25','1e-999','9007199254740993','0e999','5e-324','1,234.56','12 A'];
  const csvText='id,legacy,comment\n'+cells.map((v,i)=>[String(i).padStart(3,'0'),JSON.stringify(v),JSON.stringify(' keep '+i+' ')].join(',')).join('\n');
  const textCases=(await importer({name:'legacy.csv',text:csvText})).artifacts[0];
  await call('data.artifacts.upsert',{artifact:textCases});
  const selected=await call('data.clean.table',{id:textCases.id,dropNonFinite:['legacy']});
  const good=cells.flatMap((v,i)=>['0','  +1.2E+2  ','-2.5e-03','.5','1.','0e999','5e-324'].includes(v)?[i]:[]);
  assert.deepEqual(selected.rowIds,good.map(i=>'record:'+(i+2)));
  assert.deepEqual(selected.columns[0].values,good.map(i=>String(i).padStart(3,'0')));
  assert.deepEqual(selected.columns[1].values,good.map(i=>cells[i]));
  assert.deepEqual(selected.columns[2].values,good.map(i=>' keep '+i+' '));
  assert.equal(selected.columns[1].dtype,'string');
  assert.deepEqual(store.get(textCases.id).columns[1].values,cells);

  const maxColumns=Array.from({length:256},(_,i)=>'v'+i).join(',');
  const max=await flows.run('importer','table-csv',{text:maxColumns+'\n'+('0,'.repeat(255)+'0\n').repeat(256)});
  assert.equal(max.artifacts[0].rowCount,256);assert.equal(max.artifacts[0].columns.length,256);
  const alias=source.columns[0].id;
  for(const bad of [
    {path:'unread.csv'},{name:'dir/unread.csv'},{name:'C:unread.csv'},{encoding:'dir/path'},{truncated:true},{text:''},{text:'day,store'},
    {text:'x,y\n1,2\n3'},{text:'x,y\n1,2,extra'},{text:'x,y\n1,"bad'},{text:'x,y\n1,b"ad'},{text:'x,y\n1,"a"junk'},
    {text:'x,x\n1,2'},{text:'x,\n1,2'},{text:'__proto__,id\n1,2'},
    {columns:[{header:'oops'}]},{columns:[{header:'day',dtype:'date'}]},
    {columns:[{header:'day',key:'store'}]},{columns:[{header:'day',unit:2}]},{columns:[{header:'day',name:'invalid'}]},
    {columns:[{header:'store',key:alias}]},{columns:[{...columns[2],unit:'USD'}]},
    {columns:[columns[0],columns[0]]},{columns:[{header:'store',dtype:'number'}]},
    ...['=3','12 USD','-0','01','1.'+'0'.repeat(129),'2e-999','1e999','1.234567890123456789','9007199254740993'].map(token=>({text:'x,y\n'+token+',a',columns:typed})),
    {text:maxColumns+',extra\n'+('1,'.repeat(256))+'2'},{text:'x,y\n'+('1,a\n').repeat(32769)},{text:'x,y\n'+('x'.repeat(1048577))},{text:'x,y\n1,\u0000'}
  ])await assert.rejects(importer({...file,...bad}),/CSV/i);
  const d3=ctx.d3;ctx.d3=null;await assert.rejects(importer(file),/CSV row decoder unavailable/);ctx.d3=d3;
  assert.equal(store.size(),7);assert.equal(store.fingerprint(id),fingerprint);
  flows.removeOwner(owner);assert.equal(flows.get('importer','table-csv'),null);
  await activate({...app,runtime:{isAuxiliaryWindow:true}});
  assert.equal(flows.get('importer','table-csv'),null,'Only the Studio owner registers the Kernel reader.');
  console.log('Data Center CSV PASS: string defaults, explicit types/units, missing rows, MCP JSON, cleaning, lineage, restoration and negative inputs.');
})().catch(error=>{console.error(error);process.exitCode=1;});
