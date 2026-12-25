'use strict';
// Synthetic business CSV, no product plugin, network, filesystem dialogs or credentials.
// Exercise the production parser, Artifact store, Kernel, formula and undo/redo
// paths. Capture plot and CSV save requests at the host boundary, not a screenshot or a saved file.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ctx={console,structuredClone};ctx.window=ctx;ctx.globalThis=ctx;vm.createContext(ctx);
for(const file of ['src/science/common.js','src/science/import.js','src/core/data/edit-memory.js','src/core/data/artifact-store.js','src/core/data/model.js','src/core/data/source-catalog.js','src/core/data/statistics.js','src/core/data/flow-runtime.js',
  'src/core/data/formula-engine.js','src/core/project/history.js','src/core/host/io-runtime.js','src/core/scientific/display-runtime.js','src/core/host/studio-kernel-runtime.js','src/core/services/mcp-runtime.js']){
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,'..',file),'utf8'),ctx,{filename:file});
}
const {DKDSData:D,DKDSKernel:K,DKDSScience:S,DKDSDataFlow:flows}=ctx;
global.DKDSStyleGate={KINDS:{RUNTIME_INLINE:'runtime-inline',CONFIG_TOKEN:'config-token'},set(){},remove(){},setToken(){}};
global.document={querySelector(){return null;}};global.d3={select(){return {};}};
global.window=ctx;
const foundation=require('../src/app/modules/foundation'),host=require('../src/app/modules/data-artifact-host');
const {state}=require('../src/app/modules/context');
const history=ctx.DKDSProjectHistory.create(),tab={id:'orders-tab'};
state.artifactStore=D.createStore();
const projectTabs={activeProjectTab:()=>tab,captureActiveProjectTab:()=>{},projectHistorySnapshot:()=>history.snapshot(),recordProjectHistory:e=>history.record(e)};
foundation.configure({projectTabs,imports:{dataConsumerTargets:()=>[],ensureImportTargets:()=>[]}});
host.configure({projectTabs,imports:{dataConsumerTargets:()=>[]},workspace:{refreshOpenAnalysisPage(){},renderAll(){}},
  docks:{systemUndo:()=>history.undo(),systemRedo:()=>history.redo()},windows:{publishCapabilitySnapshot(){}}});
const api=host.artifactHostApi(),projectHistory=host.projectHistoryHostApi();
ctx.electronAPI={saveText:request=>request};
K.configure({artifacts:()=>api,files:()=>ctx.DKDSIO,historyUndo:projectHistory.undo,historyRedo:projectHistory.redo,plotRender:request=>request,
  artifactUpsert(artifact,label){
    const previous=api.get(artifact.id);
    projectHistory.commitArtifactMutation({label,before:previous?{upserts:[previous]}:{removedIds:[artifact.id]},after:{upserts:[artifact]}});
    return api.get(artifact.id);
  }});
const call=(id,args={})=>K.call(id,args,{source:'mcp'});
const clean=args=>call('data.clean.table',{id:'orders:raw',...args});
const plain=value=>structuredClone(value);
const csv={name:'orders.csv',text:'day,orders,sales\n3,2,24\n2,1,\n1,3,90\n1,3,90\n4,0,0'};
// A fixture provider binds declared business units to the existing numeric reader.
flows.register('fixture','importer','orders-csv',{async run(file){
  const options={...S.defaultImportOptions(),headerMode:'first'};
  const parser=S.createNumericTableStream(file,options,S.inspectDataText(file,options));
  const lines=file.text.split('\n');await parser.pushLines(lines.slice(0,3),{startLine:1});await parser.pushLines(lines.slice(3),{startLine:4});
  const input=parser.finish();
  return D.createTable({id:'orders:raw',name:'Orders',source:{name:file.name},tags:['synthetic'],
    metadata:{importedSource:true,seriesPath:file.name,business:{site:'example'}},
    rowIds:input.sourceLines.map(line=>'line:'+line),
    columns:input.headers.map((key,i)=>({key,unit:['day','items','SGD'][i],dtype:'float64',values:input.columns[i]})),
    provenance:[{type:'import',providerId:'orders-csv',outputs:['orders:raw']}]});
}});
(async()=>{
  const raw=await call('data.flows.run',{kind:'importer',id:'orders-csv',payload:csv});
  api.add(raw);
  const id=raw.id,outputId='orders:clean',original=api.get(id),before=api.fingerprint(id);
  const catalog=await call('data.artifacts.list');
  const source={artifactId:id,artifactRevision:catalog.find(a=>a.id===id).artifactRevision,fingerprint:before};
  assert.equal(original.rowCount,5);assert(Number.isNaN(original.columns[2].values[1]));
  const options={outputId,dropNonFinite:['sales'],filterFormula:'[orders] > 0',deduplicateBy:['day'],sortBy:[{column:'day'}],
    deriveColumns:[{name:'price',formula:'[sales] / [orders]',unit:'SGD/item'},{name:'cents',formula:'[price] * 100',unit:'cent/item'}]};
  const out=await clean(options);
  assert.equal(out.id,outputId,'Formula steps must not replace the requested output identity');
  assert.deepEqual(plain(out.rowIds),['line:4','line:2']);
  assert.deepEqual(plain(out.columns.map(c=>c.unit)),['day','items','SGD','SGD/item','cent/item']);
  assert.deepEqual(plain(out.columns.at(-1).values),[3000,1200]);
  assert.equal(out.metadata.importedSource,false);assert.equal(out.metadata.business.site,'example');
  assert.equal(out.source.name,csv.name);assert.deepEqual(plain(out.tags),['synthetic']);
  assert.deepEqual(plain(out.lineage.parents),[id]);assert.equal(out.lineage.role,'derived');
  assert.deepEqual(plain(out.lineage.metadata.input),source);
  assert.deepEqual(plain(out.provenance.map(p=>p.type)),['import','clean','formula','formula']);
  for(const step of out.provenance.slice(1)){
    assert.deepEqual(plain(step.inputs),[id]);assert.deepEqual(plain(step.outputs),[outputId]);
    assert.deepEqual(plain(step.environment.input),source);
  }
  assert.equal(api.parents(outputId)[0].id,id);assert.equal(host.dataSourceHostApi().list().length,1);
  assert.equal(history.snapshot().past.length,1);assert.equal(state.artifactStore.size(),2);
  assert.equal(api.fingerprint(id),before);assert.deepEqual(plain(api.get(id)),plain(original));
  const preview=await call('data.artifacts.preview',{id:outputId,limit:1});
  assert.equal(preview.rows.length,1);assert.equal(preview.truncated,true);assert.equal(preview.rowCount,2);
  const plot=await call('plot.render',{artifactIds:[outputId],x:'day',ys:['price'],layout:{yaxis:{title:'SGD/item'}}});
  assert.deepEqual(plain(plot.traces[0].x),[1,3]);assert.deepEqual(plain(plot.traces[0].y),[30,12]);
  assert.equal(plot.layout.yaxis.title,'SGD/item');
  // A preview is not a full export: the second row and all five columns must reach the save request.
  const save=await call('filesystem.save.text',{defaultName:'clean.csv',content:ctx.DKDSIO.csv.table(api.get(outputId))});
  assert.equal(save.defaultName,'clean.csv');
  assert.equal(save.content,'day,orders,sales,price,cents\n1,3,90,30,3000\n3,2,24,12,1200');
  const restored=D.restoreStore(JSON.parse(JSON.stringify(api.serialize())));
  assert.deepEqual(plain(restored.get(outputId).lineage.metadata.input),source);
  assert.deepEqual(plain(restored.get(outputId).rowIds),['line:4','line:2']);
  assert(Number.isNaN(restored.get(id).columns[2].values[1]));
  assert(await call('history.undo'));assert(!api.get(outputId));assert.equal(api.fingerprint(id),before);
  assert(await call('history.redo'));assert.deepEqual(plain(api.get(outputId)),plain(out));
  const wrong=[{outputId:id},{deduplicateBy:['typo']},{filterFormula:'[typo] > 0'},{dropNonFinite:['typo']},
    {selectColumns:['day','typo']},{sortBy:[{column:'typo'}]},{renameColumns:{sales:'orders'}},{deriveColumns:[{name:'price',formula:'[typo]'}]},
    {filterFormula:'[orders]<0',deriveColumns:[{name:'price',formula:'[typo]'}]},{filterFormula:'badFunction([sales])'}];
  for(const request of wrong)await assert.rejects(clean(request));
  assert.equal(history.snapshot().past.length,1,'Rejected requests must not create undo records');
  assert.equal(state.artifactStore.size(),2);assert.equal(api.fingerprint(id),before);
  const sourceRevision=source.artifactRevision;
  const direct=await K.call('data.formula.derive',{id,artifactRevision:sourceRevision,name:'tax',formula:'[sales]*0.1',unit:'SGD'},{source:'ai-agent'});
  assert.equal(direct.metadata.importedSource,false);assert.deepEqual(plain(direct.lineage.metadata.input),source);
  assert.equal(host.dataSourceHostApi().list().length,1);
  api.transactColumn(api.columnBuffer(id,'sales'),values=>{values[0]=30;});
  assert.notEqual(api.artifactRevision(id),sourceRevision);
  const count=history.snapshot().past.length;
  await assert.rejects(clean({artifactRevision:sourceRevision}),/revision/i);
  await assert.rejects(call('data.formula.derive',{id,artifactRevision:sourceRevision,name:'tax',formula:'[sales]*0.1'}),/revision/i);
  assert.equal(history.snapshot().past.length,count);
  assert.deepEqual(plain(api.get(outputId).lineage.metadata.input),source,'A later input edit cannot rewrite old evidence');
  const changed=await clean({...options,artifactRevision:api.artifactRevision(id)});
  assert.equal(changed.id,outputId);assert.deepEqual(plain(changed.columns.at(-1).values),[3000,1500]);
  assert(await call('history.undo'));assert.deepEqual(plain(api.get(outputId)),plain(out));
  // No explicit row IDs: the implicit ID must point to the pre-sort source row.
  const other=D.createTable({id:'other',name:'Other',metadata:{importedSource:true},
    columns:[{key:'amount',unit:'SGD',values:[10,0,5]},{key:'ignore',values:[1,2,3]}]});
  api.add(other);
  await assert.rejects(clean({outputId:other.id}),/already in use/);
  await assert.rejects(clean({outputId:direct.id}),/already in use/);
  await assert.rejects(call('data.clean.table',{id:other.id,outputId}),/already in use/);
  const sorted=await call('data.clean.table',{id:other.id,selectColumns:['amount'],renameColumns:{amount:'net'},
    dropNonFinite:true,sortBy:[{column:'net'}]});
  assert.equal(sorted.columns.length,1);assert.equal(sorted.columns[0].unit,'SGD');
  assert.deepEqual(plain(sorted.columns[0].values),[0,5,10]);
  assert.deepEqual(plain(sorted.rowIds),['row:1','row:2','row:0']);
  assert.deepEqual(plain(sorted.provenance[0].parameters.renameColumns),{amount:'net'});
  assert.equal(host.dataSourceHostApi().list().length,2);
  // Legacy numeric declarations can contain non-numeric cells. Rows are removed,
  // not repaired or reclassified. The named MCP tool executes the same handler as Agent.
  const numericCells=[0,-0,NaN,Infinity,-Infinity,false,true,null,'',' \t\u00a0','0x10','0b11','0o7',[],[1],{},'-.25e+2','+1.2E-03',2,'1e309','1e+','1,25','1.234,56','1e-999','9007199254740993','0e999','5e-324',9007199254740992];
  const specimen=D.createTable({id:'mixed-legacy',name:'Mixed legacy',metadata:{importedSource:true},
    rowIds:numericCells.map((_,i)=>String(i).padStart(3,'0')),
    columns:[{key:'stamp',dtype:'string',values:numericCells.map((_,i)=>' code '+i+' ')},
      {id:'raw-legacy-v',key:'raw',dtype:'float64',unit:'V',values:numericCells},
      {key:'label',dtype:'string',values:numericCells.map((_,i)=>i%2?'':'status')}]});
  api.add(specimen);
  const prior=api.fingerprint(specimen.id),revision=api.artifactRevision(specimen.id);
  const rpc=async(name,args)=>{
    const res=await ctx.DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:41,method:'tools/call',params:{name,arguments:args}}),'2025-11-25');
    assert.equal(res.id,41);assert(!res.result.isError,res.result.content[0].text);return plain(res.result.structuredContent);
  };
  const opts={id:specimen.id,artifactRevision:revision,renameColumns:{raw:'voltage'},dropNonFinite:true};
  const throughMcp=await rpc(K.get('data.clean.table').mcpName,opts);
  const throughAgent=await K.call('data.clean.table',{...opts,dropNonFinite:['raw-legacy-v']},{source:'ai-agent'});
  const valid=[0,1,16,17,18,25,26,27],validIds=valid.map(i=>String(i).padStart(3,'0'));
  const check=result=>{
    assert.deepEqual(plain(result.rowIds),validIds);
    const cols=plain(result.columns);
    assert.deepEqual(cols.map(c=>c.key),['stamp','voltage','label']);
    assert.deepEqual(cols[0].values,valid.map(i=>' code '+i+' '));
    assert.deepEqual(cols[1].values,valid.map(i=>numericCells[i]));assert.equal(cols[1].unit,'V');
    assert.deepEqual(cols[2].values,valid.map(i=>i%2?'':'status'));
  };
  check(throughMcp);check(throughAgent);
  assert.deepEqual(throughMcp.metadata.cleaning.dropNonFinite,['voltage']);
  assert.deepEqual(plain(throughAgent.metadata.cleaning.dropNonFinite),['raw-legacy-v']);
  assert.equal(api.fingerprint(specimen.id),prior);assert.equal(api.artifactRevision(specimen.id),revision);
  const noop=await call('data.clean.table',{id:specimen.id,dropNonFinite:false});
  assert.deepEqual(plain(noop.rowIds),plain(specimen.rowIds));assert.equal(noop.rowCount,numericCells.length);
  // The scientific importer owns explicitly chosen decimal comma and returns numbers before cleaning.
  const locales=[['comma','1,25',1.25],['comma','1.234,56',1234.56],['dot','1,234.56',1234.56]];
  const localeCells=[];
  for(const [decimalSeparator,cell,expected] of locales){
    const file={name:'localized.txt',text:'x;y\n1;'+cell};
    const importOptions={...S.defaultImportOptions(),headerMode:'first',delimiter:'semicolon',decimalSeparator};
    const parser=S.createNumericTableStream(file,importOptions,S.inspectDataText(file,importOptions));
    await parser.pushLines(file.text.split('\n'));
    const parsed=parser.finish().columns[1][0];
    assert.equal(parsed,expected);localeCells.push(parsed);
  }
  const localized=D.createTable({id:'explicit-locale',columns:[{key:'v',dtype:'number',values:localeCells}]});
  api.add(localized);
  const preserved=await call('data.clean.table',{id:localized.id,dropNonFinite:true});
  assert.deepEqual(plain(preserved.columns[0].values),localeCells);

  // Production app tools share the exact same store and history in this
  // fixture, including a rejected late edit and a real MCP call.
  const tableTools=require('../src/app/modules/ai-table-tools');
  const upsert=artifact=>{api.upsert(artifact);return api.get(artifact.id);};
  tableTools.register(K,()=>api,upsert,()=>()=>true);
  const agent=(method,payload)=>K.call(method,payload,{source:'ai-agent',provider:'fixture',model:'offline',runId:'test-1'});
  const ref=id=>({id,artifactRevision:api.artifactRevision(id)});
  const inputNow=ref(id);
  // A plain Studio chat has no measurement plugin or projectToken.
  // Switching tabs during the pointer animation must prevent publication.
  let mounted=true;
  ctx.DKDSAiPresence={run:(name,args,readOnly,execute)=>{mounted=false;return execute();}};
  await assert.rejects(K.call('data.clean.table',{...inputNow,outputId:'late-table'},
    {source:'ai-agent',current:()=>mounted}),/工程上下文已切换/);
  assert.equal(api.get('late-table'),null);
  delete ctx.DKDSAiPresence;
  const summary=await agent('data.clean.table',{...inputNow,...options,outputId:'new:price',summaryOnly:true});
  assert.equal(summary.rowCount,2);assert.equal(summary.columns,undefined);
  assert.equal(summary.fingerprint,api.fingerprint(summary.id));assert.equal(summary.input.fingerprint,api.fingerprint(id));
  assert.deepEqual(plain(api.get(summary.id).provenance.at(-1).environment.agent),
    {provider:'fixture',model:'offline',runId:'test-1',execution:'local'});
  const change={row:1,column:'price',value:15.999999999999998};
  const apply=(target,changes)=>agent('data.derived.edit',{...target,changes});
  const receipt=ref(summary.id),untouched=api.fingerprint(id),same=api.fingerprint(summary.id);
  await assert.rejects(apply(inputNow,[change]),/AI-derived/);
  await assert.rejects(agent('data.artifacts.upsert',{artifact:{...api.get(id),name:'replace'}}),/original/);
  for(const bad of [{...change,row:2},{...change,row:-1},{...change,column:'unknown'},
      {...change,value:'5.5'},{...change,value:Infinity},change]){
    await assert.rejects(apply(receipt,[change,bad]));
    assert.equal(api.fingerprint(summary.id),same,'A rejected batch must be atomic.');
  }
  const changedCell=await apply(receipt,[change]);
  assert.equal(changedCell.changed,1);assert.equal(api.get(summary.id).columns.at(-2).values[1],change.value);
  assert.equal((await apply(ref(summary.id),[change])).changed,0);
  await assert.rejects(apply(receipt,[change]),/revision/);
  await assert.rejects(agent('data.artifacts.export-csv',receipt),/revision/);
  await assert.rejects(agent('data.artifacts.export-csv',{...ref(summary.id),fingerprint:'old'}),/fingerprint/);
  const repeat={...ref(summary.id),sourceId:id,sourceRevision:inputNow.artifactRevision};
  const rerun=await rpc(K.get('data.clean.replay').mcpName,repeat);
  assert.notEqual(rerun.id,summary.id);assert.deepEqual(plain(api.get(rerun.id).columns.at(-2).values),[30,15]);
  assert.equal(api.fingerprint(id),untouched);
  await assert.rejects(agent('data.clean.replay',{...repeat,sourceRevision:inputNow.artifactRevision+1}),/revision/);
  const wrongUnit=api.get(id);wrongUnit.id='new:other-unit';wrongUnit.columns.at(-1).unit='USD';api.add(wrongUnit);
  await assert.rejects(agent('data.clean.replay',{...repeat,sourceId:wrongUnit.id,sourceRevision:api.artifactRevision(wrongUnit.id)}),/units/);
  const empty=D.createTable({id:'blank-test',columns:[{key:'signal',unit:'V',values:[-0,NaN,1.23456789012345,NaN]}]});
  const encoded=ctx.DKDSIO.csv.table(empty,{includeUnits:true,lossless:true});
  assert.equal(encoded,'signal [V]\n-0\n""\n1.23456789012345\n""');
  const status=D.createTable({columns:[{key:'note',dtype:'string',values:[' A ','a,b','"','一\n二','']}]});
  assert.equal(ctx.DKDSIO.csv.table(status,{lossless:true}),'note\n A \n"a,b"\n""""\n"一\n二"\n""');
  // No writes on a failed native intent. The host never receives a preview
  // or an implicit .csv.csv name, and the model never receives a local path.
  const exports=[];
  ctx.DKDSUI={dialogs:{show:async spec=>{assert.equal(spec.actions[1].nativeSave,'export');return 'export';}}};
  ctx.electronAPI.saveText=request=>{exports.push(request);return exports.length===1?false:'/fake-home/renamed.csv';};
  const saveAll=()=>agent('data.artifacts.export-csv',{...ref(summary.id),defaultName:'day.csv.csv'});
  const cancelled=await saveAll();assert.equal(cancelled.saved,false);
  const confirmed=await saveAll();assert.equal(confirmed.saved,true);
  assert(!JSON.stringify(confirmed).includes('fake-home'));
  assert.equal(exports[0].defaultName,'day.csv');assert(exports[0].content.endsWith('15.999999999999998,1500'));
  assert.equal(api.fingerprint(id),untouched);

  console.log('Kernel data: synthetic CSV → revision-bound table → plot + CSV save requests → project round trip / undo / redo PASS.');
})().catch(error=>{console.error(error);process.exit(1);});
