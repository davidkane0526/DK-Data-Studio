'use strict';
const fs=require('fs');
const path=require('path');
const vm=require('vm');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const assert=(ok,msg)=>{if(!ok)throw new Error(msg);};

const pkg=JSON.parse(read('package.json'));


// Execute the real Data Center feature module, then drive Core events. v3.61.12
// failed this lifecycle with `ReferenceError: dom is not defined`; its earlier
// string/data-model tests never executed the renderer mount/refresh path.
const modules=new Map();
const sandbox={
  console,
  window:{DKDSPluginModules:{define:(id,name,obj)=>modules.set(`${id}:${name}`,obj),get:(id,name)=>modules.get(`${id}:${name}`)||null},confirm:()=>true,prompt:()=>null},
  document:{},
  setTimeout,clearTimeout,AbortController,
  requestAnimationFrame:fn=>fn()
};
sandbox.window.window=sandbox.window;
sandbox.globalThis=sandbox.window;
vm.createContext(sandbox);
vm.runInContext(read('src/core/data/state-store.js'),sandbox,{filename:'state-store.js'});
vm.runInContext(read('src/plugins/data-center/artifact-selection.js'),sandbox,{filename:'data-center/artifact-selection.js'});
vm.runInContext(read('src/plugins/data-center/artifact-catalog.js'),sandbox,{filename:'data-center/artifact-catalog.js'});
vm.runInContext(read('src/plugins/data-center/command-runtime.js'),sandbox,{filename:'data-center/command-runtime.js'});
vm.runInContext(read('src/plugins/data-center/domain-runtime.js'),sandbox,{filename:'data-center/domain-runtime.js'});
vm.runInContext(read('src/plugins/data-center/chart-runtime.js'),sandbox,{filename:'data-center/chart-runtime.js'});
vm.runInContext(read('src/plugins/data-center/live-domain-bridge.js'),sandbox,{filename:'data-center/live-domain-bridge.js'});
vm.runInContext(read('src/plugins/data-center/controller.js'),sandbox,{filename:'data-center/controller.js'});
vm.runInContext(read('src/plugins/data-center/feature-runtime.js'),sandbox,{filename:'data-center/feature-runtime.js'});
const feature=modules.get('builtin.data-center:feature-runtime');
assert(feature?.mount,'Data Center feature runtime must register a mount function.');

class FakeNode {
  constructor(name='node'){
    this.name=name;this.dataset={};this.style={};this.attrs={};this._innerHTML='';this.textContent='';this.value='';this.disabled=false;this.options=[];this.children=[];this.map=new Map();
    this.classList={contains:()=>false,toggle(){},add(){},remove(){}};
  }
  set innerHTML(value){this._innerHTML=String(value??'');this.children=[];}
  get innerHTML(){return this._innerHTML;}
  querySelector(selector){if(!this.map.has(selector))this.map.set(selector,new FakeNode(selector));return this.map.get(selector);}
  setAttribute(name,value){this.attrs[String(name)]=String(value);}
  getAttribute(name){return this.attrs[String(name)]??null;}
  querySelectorAll(){return [];}
  appendChild(node){this.children.push(node);return node;}
  before(){}
  closest(){return new FakeNode('closest');}
  remove(){}
  replaceChildren(...nodes){this.children=[...nodes];}
  getBoundingClientRect(){return {left:0,bottom:0};}
}
const page=new FakeNode('page');
const handlers=new Map();
const noop=()=>{};
const artifact={
  id:'legacy-table:test',kind:'data.table',name:'VG=0',rowCount:2,transient:true,
  columns:[
    {key:'Vd',name:'Vd',unit:'V',role:'x',values:[0,1]},
    {key:'Id',name:'Id',unit:'A',role:'y',values:[1e-9,2e-9]}
  ],
  provenance:[{type:'import',label:'Legacy project restore'}],
  metadata:{adapter:'legacy-dataset',legacyDatasetPath:'legacy://VG=0',dataAssignments:['*']},
  source:{path:'legacy://VG=0'}
};
const initialState={schema:1,activeArtifactId:null,recipeName:'我的工作流',steps:[],savedRecipes:[],chart:{provider:'xy-line',parameters:{mode:'lines+markers'}}};
const stateStore=sandbox.window.DKDSState.create(initialState),state=stateStore.get();
const menus=new Map(),registry=new Map(),processors=new Map(),analyzers=new Map();
const commands=require('../src/core/plugins/kernel/modules/commands/domain').createDomainCommandRuntime({artifacts:()=>ctx.data.artifacts,resolveCommand:id=>registry.get(id)});
const controller={store:stateStore,getState:()=>stateStore.get(),interaction:{bindView:()=>({dispose:noop})},select:noop};
let frameCalls=0;
let resizeCalls=0;
const D={
  deepClone:value=>JSON.parse(JSON.stringify(value)),
  summarize:value=>({rows:value?.rowCount??0,columns:value?.columns?.length??0,provenance:value?.provenance?.length??0}),
  column:(table,key)=>(table?.columns||[]).find(c=>c.key===key)||null,
  seriesId:(table,key)=>String((table?.columns||[]).find(c=>c.key===key)?.id||(table?.columns||[]).find(c=>c.key===key)?.key||''),
  rowId:(table,index)=>Array.isArray(table?.rowIds)&&table.rowIds[index]!=null?String(table.rowIds[index]):`row:${index}`,
  isArtifact:value=>!!value?.kind,
  hashString:value=>String(value)
};
let catalogRows=[artifact];
const metadataSnapshot=a=>({...a,artifactRevision:1,provenanceCount:a.provenance?.length||0,provenanceTypes:(a.provenance||[]).map(step=>step.type),columns:(a.columns||[]).map(c=>({id:c.key,key:c.key,name:c.name,unit:c.unit,role:c.role,dtype:'number',length:c.values.length,metadata:{}})),provenance:undefined});
const ctx={
  manifest:{id:'builtin.data-center',version:'1.15.37'},
  modules:{require:name=>modules.get(`builtin.data-center:${name}`)},
  commands:{
    register:(id,handler,meta)=>registry.set(id,{id,handler,meta,pluginId:ctx.manifest.id,pluginVersion:ctx.manifest.version}),
    run:(id,args)=>commands.execute(registry.get(id),args,{source:'ui'})
  },
  data:{
    model:D,formula:{},sources:{targets:()=>[]},
    artifacts:{listMetadata:()=>catalogRows.map(metadataSnapshot),columnMetadata:()=>artifact.columns.map(c=>({id:c.key,key:c.key,name:c.name,unit:c.unit,role:c.role,dtype:'number',length:c.values.length,metadata:{}})),readColumnRange:(_id,ref,{start=0,limit})=>{const c=artifact.columns.find(row=>row.key===ref)||artifact.columns[0];return {values:c.values.slice(start,start+limit),start,end:Math.min(c.values.length,start+limit),length:Math.min(limit,c.values.length-start),totalLength:c.values.length,artifactRevision:1};},get:id=>catalogRows.find(row=>row.id===id)||null,revision:()=>1,artifactRevision:()=>1,lineage:()=>({descendants:[]}),syncLegacy:()=>null}
  },
  ui:{
    activities:{add:noop},pages:{add:()=>page},menus:{add:row=>menus.set(row.id,row)},
    dom:{
      query:(selector,root=page)=>root?.querySelector?.(selector)||null,
      all:(selector,root=page)=>Array.from(root?.querySelectorAll?.(selector)||[]),
      create:(tag='div',spec={})=>{const node=new FakeNode(tag);if(spec.html!==undefined)node.innerHTML=spec.html;if(spec.text!==undefined)node.textContent=String(spec.text);if(spec.dataset)Object.assign(node.dataset,spec.dataset);return node;},
      html:(node,value='')=>{if(node)node.innerHTML=value;return node;},
      append:(parent,...nodes)=>{for(const node of nodes.flat())parent?.appendChild?.(node);return parent;},
      replace:(parent,...nodes)=>{parent?.replaceChildren?.(...nodes.flat());return parent;},
      on:()=>noop,delegate:()=>noop,
      frame:fn=>{frameCalls+=1;return fn?.();}
    },
    actions:{mount:noop},topWorkspace:{register:noop},plotViews:{bind:noop},portable:{create:noop},
    scientificPlot:{resize:()=>{resizeCalls+=1;},get:()=>null},styles:{add:noop},
    interactionBehaviors:{create:()=>({bind:noop})},tables:{bind:noop},contextMenus:{open:()=>null}
  },
  workflow:{processors:{register:(id,p)=>processors.set(id,p),list:()=>[]},analyzers:{register:(id,p)=>analyzers.set(id,p),list:()=>[]},recipes:{register:noop,list:()=>[]},buildSequentialRecipe:()=>({})},
  charts:{register:noop,list:()=>[]},
  parameters:{defaults:(_schema,value)=>value||{},render:(_host,_schema,{value}={})=>({getValue:()=>value||{},validate:()=>({ok:true}),destroy:noop})},
  runtime:{isAuxiliaryWindow:false},workspace:{openPage:()=>true},status:{set:noop},
  io:{clipboard:{writeText:noop}},platform:{onChange:()=>noop},
  events:{on:(name,fn)=>{const rows=handlers.get(name)||[];rows.push(fn);handlers.set(name,rows);}}
};
const artifactListNode=page.querySelector('#dcArtifactList');
const artifactListUnit={element:artifactListNode,setItems(specs=[]){artifactListNode.replaceChildren();for(const spec of specs){const row=new FakeNode('row');Object.assign(row.dataset,spec.dataset||{});row.setAttribute('role',String(spec.role||'option'));row.setAttribute('aria-label',String(spec.ariaLabel||spec.title||''));const body=new FakeNode('body'),title=new FakeNode('title'),meta=new FakeNode('meta');title.textContent=String(spec.title||'');meta.textContent=String(spec.meta||'');body.appendChild(title);body.appendChild(meta);if(spec.leading)row.appendChild(spec.leading);row.appendChild(body);artifactListNode.appendChild(row);}return artifactListNode.children.slice();},items(){return artifactListNode.children.slice();}};
const multiSelectModes=[];
const presentationStub={workbench:{},showMultiSelect:enabled=>multiSelectModes.push(enabled),artifactList:artifactListNode,artifactListUnit,objectHeader:{meta:page.querySelector('#dcArtifactCount')},objects:{element:page.querySelector('.dc-artifact-pane')},showPreviewTable:(_columns,rows)=>{const host=page.querySelector('#dcTablePreview');host.replaceChildren();for(const row of rows||[]){const tr=new FakeNode('tr');tr.textContent=JSON.stringify(row);host.appendChild(tr);}return true;},showPreviewEmpty:message=>{page.querySelector('#dcTablePreview').textContent=String(message||'');return true;},showPreviewJson:value=>{page.querySelector('#dcTablePreview').textContent=String(value||'');return true;},renderFormulaRefs:noop,mountParameterForm:(_host,_schema,{value}={})=>({getValue:()=>value||{},validate:()=>({ok:true}),destroy:noop}),dispose:noop};
const views={pageHtml:()=>'',attach:()=>presentationStub};

(async()=>{
  controller.hotUpdate=modules.get('builtin.data-center:controller').createHotUpdateAdmission(ctx);
  const mounted=await feature.mount(ctx,controller,views,{});
  assert(mounted?.deactivate,'Data Center mount must return a disposable runtime.');
  assert(multiSelectModes[0]===false,'mount must display single-select state');
  mounted.domain.actions.setMultiSelect({value:true});
  assert(multiSelectModes.at(-1)===true,'actual domain selection action must update presentation');
  mounted.domain.actions.setMultiSelect({value:false});
  assert(multiSelectModes.at(-1)===false,'single-select restored through actual owner');

  // A populated canonical Store must seed the production Unit tree during mount.
  // No analysis:opened or data:artifacts-changed event is allowed to be required
  // merely to make already-existing project data visible.
  const seededList=page.querySelector('#dcArtifactList');
  const seededCount=page.querySelector('#dcArtifactCount');
  assert(seededCount.textContent==='1 个',`Data Center mount must seed the current Artifact count, got ${JSON.stringify(seededCount.textContent)}.`);
  assert(seededList.children.length===1,'Data Center mount must render existing Artifacts before any refresh event.');
  assert(seededList.children[0].getAttribute('aria-label')==='VG=0','Initial seeded row must preserve the canonical Artifact label.');

  const layout=(handlers.get('layout:resize')||[])[0];
  assert(typeof layout==='function','Data Center must subscribe to Core layout resize.');
  layout();
  assert(frameCalls>0,'Data Center layout callback must route work through ctx.ui.dom.frame().');
  assert(resizeCalls>0,'Data Center layout callback must reach ScientificPlot resize without throwing.');

  const changed=(handlers.get('data:artifacts-changed')||[])[0];
  assert(typeof changed==='function','Data Center must subscribe to Artifact changes.');
  changed({type:'replace'});
  const list=page.querySelector('#dcArtifactList');
  const count=page.querySelector('#dcArtifactCount');
  assert(count.textContent==='1 个',`Data Center must render the live Artifact count, got ${JSON.stringify(count.textContent)}.`);
  assert(list.children.length===1,'Data Center must render one Artifact row after a Core data refresh.');
  assert(list.children[0].getAttribute('aria-label')==='VG=0','Rendered Artifact row must expose the source table name through its canonical selectable-row label.');
  assert(page.querySelector('#dcActiveName').textContent==='VG=0','Data Center preview must activate the first DataTable.');
  // Store replacement may restart its local revision counter at the same numeric
  // value. The artifacts-changed event must invalidate the catalog by lifecycle,
  // not by revision equality alone, and metadata-only rows must still paint.
  const restored2={...artifact,id:'legacy-table:test-2',name:'VG=5',metadata:{...artifact.metadata,legacyDatasetPath:'legacy://VG=5'},source:{path:'legacy://VG=5'}};
  catalogRows=[artifact,restored2];
  changed({type:'owner-live-replace'});
  assert(count.textContent==='2 个',`Same-revision store replacement must rebuild the catalog, got ${JSON.stringify(count.textContent)}.`);
  assert(list.children.length===2,'Same-revision project/store replacement must repaint all metadata rows.');
  assert(list.children[1].getAttribute('aria-label')==='VG=5','Metadata-only restored row must paint without projectArtifact() side effects.');
  assert(mounted.domain?.snapshot&&mounted.domain?.actions,'Data Center production runtime must expose the live-domain projection/action seam for Unit shadow reconstruction.');
  const liveState=mounted.domain.snapshot();
  assert(Array.isArray(liveState.artifacts)&&liveState.artifacts.length===2,'Data Center live-domain snapshot must project the production Artifact catalog.');
  assert(liveState.active?.id===artifact.id,'Data Center live-domain snapshot must expose the same active production Artifact.');
  assert(liveState.active?.preview?.kind==='table','Data Center live-domain snapshot must expose a bounded table projection for the active DataTable.');
  assert(liveState.active.preview.rows.length===2&&liveState.active.preview.rows.length<=18,'Data Center live-domain preview must use the same bounded <=18 row window as production presentation.');
  assert(liveState.active.preview.columns.length===artifact.columns.length,'Data Center live-domain preview must expose real production column metadata.');

  // Exercise the mounted Data Center exporter, not the generic Core CSV helper.
  // Reopen its bytes through the registered reader with the original declarations.
  const strict=require('node:assert/strict');
  for(const file of ['node_modules/d3/dist/d3.min.js','src/core/data/model.js','src/core/data/statistics.js','src/core/host/io-runtime.js','src/plugins/data-center/table-csv.js'])
    vm.runInContext(read(file),sandbox,{filename:file});
  const model=sandbox.window.DKDSData,io=sandbox.window.DKDSIO.createScope(ctx.manifest.id);
  D.COLUMN_BUFFER_DTYPES=model.COLUMN_BUFFER_DTYPES;
  let importer;
  modules.get('builtin.data-center:table-csv').register({manifest:ctx.manifest,io,data:{model,
    flow:{importers:{register:(id,provider)=>{strict.equal(id,'table-csv');importer=provider;}}}}});
  const exportTable=async columns=>{
    const table=model.createTable({name:'orders',columns});
    catalogRows=[table];state.activeArtifactId=table.id;changed({type:'replace'});
    let output;
    ctx.io.saveCsv=async(text,name)=>{strict.equal(name,'orders.csv');output=text;};
    await mounted.domain.actions.exportActiveTableCsv();
    return output;
  };
  const declared=[{header:'price',dtype:'number',unit:'SGD'}];
  const mixed='price,status\n,NaN\n0,01\n-2.5,"OK, ""manual"""\n,"line\r\nbreak"\n,';
  const readTable=text=>importer.run({text,columns:declared}).artifacts[0];
  const initial=readTable(mixed),saved=await exportTable(initial.columns);
  strict.equal(saved,mixed);strict.deepEqual(readTable(saved).columns,initial.columns);
  // Filtered cells and their original CSV record identities move together.
  // The plot provider and the table selection owner both use model.rowId.
  D.derive=model.derive;
  const finite=(input,columns=['price'],mode='all')=>processors.get('table.finite-rows').run({inputs:{input},parameters:{columns,mode}});
  const kept=finite(initial);
  strict.deepEqual(Array.from(kept.rowIds),['record:3','record:4']);
  strict.deepEqual(Array.from(kept.columns[0].values),[0,-2.5]);
  strict.deepEqual(Array.from(kept.columns[1].values),['01','OK, "manual"']);
  strict.equal(kept.rowCount,kept.rowIds.length);strict.equal(kept.columns[0].unit,'SGD');
  strict.equal(kept.metadata.importedSource,false);strict.equal(kept.lineage.parents[0],initial.id);
  strict.equal(kept.provenance.at(-1).providerId,'table.finite-rows');
  strict.deepEqual(Array.from(initial.rowIds),['record:2','record:3','record:4','record:5','record:6']);
  strict.deepEqual(Array.from(model.createStore([kept]).get(kept.id).rowIds),['record:3','record:4']);
  const samples=model.createTable({columns:[
    {key:'price',values:[NaN,0,3,NaN,6]},{key:'other',values:[NaN,2,NaN,NaN,5]}]});
  const some=finite(samples,['price','other'],'any'),both=finite(some,['price','other']);
  strict.deepEqual(Array.from(some.rowIds),['row:1','row:2','row:4']);
  strict.deepEqual(Array.from(both.rowIds),['row:1','row:4']);
  strict.equal(model.rowId(both,1),'row:4');
  strict.equal(model.rowId(both,2),'');
  strict.equal(samples.rowIds,undefined);
  const none=finite(readTable('price\n""\n""'));
  strict.equal(none.rowCount,0);strict.equal(none.rowIds.length,0);
  strict.equal(finite(model.createTable({columns:[{key:'price',values:[0,1]}]})).rowIds,undefined);
  strict.deepEqual(Array.from(finite(both).rowIds),['row:1','row:4']);
  // Summary must not drop a selected, entirely missing measurement or
  // label a detached intermediate as the current Store's input revision.
  D.createAnalysisResult=model.createAnalysisResult;D.statistics=model.statistics;
  const summarize=(input,columns=[])=>analyzers.get('table.summary').run({inputs:{input},parameters:{columns}});
  const readings=importer.run({text:'sample,price,loss\n01,0,\n02,,\n03,6,',columns:[...declared,{header:'loss',unit:'%',dtype:'number'}]}).artifacts[0];
  const summary=summarize(readings),rows=summary.tables[0].rows;
  strict.deepEqual(Array.from(rows,r=>r.key),['price','loss']);
  strict.deepEqual([rows[0].count,rows[0].total,rows[0].missing,rows[0].mean],[2,3,1,3]);
  strict.deepEqual([rows[1].count,rows[1].total,rows[1].missing,rows[1].mean,rows[1].unit],[0,3,3,null,'%']);
  strict.equal(summary.lineage.parents[0],readings.id);strict.equal(summary.lineage.producer,'table.summary');
  strict.equal(summary.source.fingerprint,model.fingerprintArtifact(readings));
  strict.equal(summary.source.artifactRevision,undefined);
  strict.equal(summarize(readings,['sample']).tables[0].rows[0].nonNumeric,3);
  strict.throws(()=>summarize(readings,['price','unknown']),/unknown/i);
  const initialStore=ctx.data.artifacts;
  ctx.data.artifacts=model.createStore([readings]);
  const owned=summarize(readings).source;
  strict.equal(owned.artifactRevision,ctx.data.artifacts.artifactRevision(readings.id));
  ctx.runtime.isAuxiliaryWindow=true;
  const mirrored=summarize(readings).source;
  strict.equal(mirrored.artifactRevision,undefined);
  strict.equal(mirrored.fingerprint,owned.fingerprint);
  ctx.runtime.isAuxiliaryWindow=false;
  const edits=model.deepClone(readings);edits.columns[1].values[0]=91;
  ctx.data.artifacts.upsert(edits);
  strict.equal(summarize(readings).source.artifactRevision,undefined);
  strict.throws(()=>model.statistics.fromStore(ctx.data.artifacts,{id:readings.id,fingerprint:mirrored.fingerprint}),/fingerprint changed/);
  const secondStore=model.createStore([edits]);
  strict.equal(secondStore.artifactRevision(readings.id),owned.artifactRevision);
  strict.throws(()=>model.statistics.fromStore(secondStore,{id:readings.id,fingerprint:mirrored.fingerprint}),/fingerprint changed/);
  ctx.data.artifacts=initialStore;
  // Exercise the dedicated renderer's own manifest-based loader. Running
  // only src/index.html cannot catch a missing dependency in a separate TOP.
  const runtime=read('src/plugin-window/runtime.js'),dedicated={window:{DKDSPlugins:{}},startupProfile:{},measure:(_id,fn)=>fn()};
  const scriptNames=[];
  vm.createContext(dedicated);
  const dedicatedHtml=read('src/plugin-window/index.html');
  strict.ok(dedicatedHtml.indexOf('./dependency-scripts.js')>=0&&dedicatedHtml.indexOf('./dependency-scripts.js')<dedicatedHtml.indexOf('./runtime.js'),'Dependency allowlist must be loaded before the dedicated runtime.');
  vm.runInContext(read('src/plugin-window/dependency-scripts.js'),dedicated,{filename:'dedicated/dependency-scripts.js'});
  dedicated.loadScript=src=>{
    if(!src.startsWith('../core/data/'))return;
    scriptNames.push(src);
    if(src.endsWith('/model.js')||src.endsWith('/statistics.js'))vm.runInContext(read(path.join('src/plugin-window',src)),dedicated);
  };
  const loader=vm.runInContext([
    runtime.slice(runtime.indexOf('const DEPENDENCY_SCRIPTS'),runtime.indexOf('let bootstrap =')),
    runtime.slice(runtime.indexOf('async function loadDependencies'),runtime.indexOf('function beginDeclaredChartPreload')),
    'loadDependencies'
  ].join('\n'),dedicated);
  const spec=JSON.parse(read('src/plugins/data-center/plugin.json')).window;
  await loader({...spec,dependencies:[...spec.dependencies,'data-model']});
  strict.equal(scriptNames.filter(p=>p.endsWith('/statistics.js')).length,1);
  strict.equal(dedicated.window.DKDSData.statistics.summaryRows(readings)[0].mean,3);
  // A final bare empty line is discarded by CSV readers. The quoted empty
  // field keeps a missing last row, including in a one-cell table.
  for(const values of [[NaN],[NaN,1,NaN,NaN]]){
    const output=await exportTable([{key:'price',dtype:'number',values}]);
    strict.equal(output,['price',...values.map(v=>Number.isNaN(v)?'""':String(v))].join('\n'));
    strict.deepEqual(Array.from(readTable(output).columns[0].values),values);
  }
  // A single empty text cell is also a record. It must survive export even
  // without a numeric declaration, including the last (or only) record.
  const plain=text=>importer.run({text}).artifacts[0];
  for(const csv of ['code\n""','code\n""\n""\n""','code\nNaN\n01\n0\n""',
    'code\n""\n"一\r\n二"\n""\n"A, ""quoted"""\n""']){
    const source=plain(csv),out=await exportTable(source.columns);
    strict.equal(out,csv);
    const reopened=plain(out);
    strict.deepEqual(reopened.rowIds,source.rowIds);
    strict.deepEqual(reopened.columns,source.columns);
  }
  const typed=model.COLUMN_BUFFER_DTYPES.map(dtype=>({key:dtype,dtype,values:[NaN,0]}));
  strict.equal(await exportTable(typed),[typed.map(c=>c.key).join(','),typed.map(()=>'').join(','),typed.map(()=>'0').join(',')].join('\n'));
  strict.equal(await exportTable([{key:'n',dtype:'number',values:[Infinity,-Infinity,'NaN']},
    {key:'u',dtype:'unknown',values:[NaN,'01','NaN']}]),'n,u\nInfinity,NaN\n-Infinity,01\nNaN,NaN');
  strict.throws(()=>readTable('price\nNaN'),/unambiguous decimal/);

  // Save dialogs can cancel, return a document URI, or acknowledge the
  // write without disclosing the chosen name. A suggestion isn't a receipt.
  for(const [title,suggested,result,message] of [
    ['sample.csv','sample.csv',false,'未导出 CSV。'],
    ['sample.CSV.csv','sample.csv',null,'未导出 CSV。'],
    ['sample','sample.csv',true,'已导出 CSV。'],
    ['a/b\\c:*?"<>|.CSV','a_b_c_.csv',true,'已导出 CSV。'],
    ['sample.csv','sample.csv','chosen.CSV.csv','已导出 chosen.CSV.csv。'],
    ['sample.csv','sample.csv','C:\\private\\chosen.csv','已导出 chosen.csv。'],
    ['sample.csv','sample.csv','content://provider/document/251','已导出 CSV。']
  ]){
    const table=model.createTable({name:title,columns:[{key:'code',dtype:'string',values:['01']}]});
    catalogRows=[table];state.activeArtifactId=table.id;changed({type:'replace'});
    const notices=[];
    let target;
    ctx.status.set=text=>notices.push(text);
    ctx.io.saveCsv=async(text,name)=>{strict.equal(text,'code\n01');target=name;return result;};
    const saved=await mounted.domain.actions.exportActiveTableCsv();
    strict.deepEqual(notices,[message]);
    strict.equal(target,suggested);
    strict.equal(saved,!!result);
  }

  // Project restore replaces the Store value, not just the active id. A
  // completed result belongs to the old scope even if ids/revisions collide.
  const {actions,snapshot}=mounted.domain,store=ctx.data.artifacts;
  const table=(name,x,id=name)=>model.createTable({id,name,columns:[
    {key:'x',dtype:'number',values:[x,x+1]},{key:'y',dtype:'number',values:[2,3]}]});
  const a=table('A',7),b=table('B',150),result=table('B-result',152);
  const csv=menus.get('dc-export-table-csv'),png=menus.get('dc-export-chart-png');
  const status=page.querySelector('#dcWorkflowStatus');
  let chart=page.querySelector('#dcChart');
  presentationStub.renewChartHost=()=>{
    chart=new FakeNode('#dcChart');page.map.set('#dcChart',chart);return chart;
  };
  const writes=[],notices=[];
  let downloaded=null;
  store.columnMetadata=id=>metadataSnapshot(store.get(id)).columns;
  store.readColumnRange=(id,key)=>({values:D.column(store.get(id),key).values});
  store.publish=store.upsert=output=>{
    writes.push(output.id);catalogRows.push(output);changed({type:'upsert'});return output;
  };
  store.batch=fn=>fn(store);
  ctx.io.saveCsv=async text=>{downloaded=text;return true;};
  ctx.status.set=text=>notices.push(text);
  ctx.workflow.buildSequentialRecipe=recipe=>({...recipe,nodes:recipe.steps});
  const provider={id:'xy-line',render:({artifact,container})=>{container.plot=artifact.id;}};
  ctx.charts.list=()=>[provider];
  ctx.ui.scientificPlot.purge=node=>{node.plot=null;};
  ctx.ui.scientificPlot.saveImage=()=>chart.plot;
  const open=async(source,reason='project-restore')=>{
    catalogRows=source?[source]:[];
    const next={...state,activeArtifactId:source?.id||null,recipeName:source?.name||'Empty',
      chart:{provider:'xy-line',parameters:{}},steps:[{type:'processor',provider:'example',parameters:{}}]};
    stateStore.restore(next,{reason});
    await Promise.resolve();
  };
  const execution={id:'old-run',outputs:{result},nodeResults:{last:result}};
  ctx.workflow.run=async()=>execution;
  await open(b);
  await actions.deriveFormula({artifactId:b.id});
  strict.equal(commands.history()[0].outputs[0].artifactId,result.id);
  strict.equal(snapshot().formula.lastOutputArtifactId,result.id);
  await csv.onClick();strict.equal(downloaded,'x,y\n152,2\n153,3');
  await open(a);
  await actions.exportActiveTableCsv();strict.equal(downloaded,'x,y\n7,2\n8,3');
  strict.equal(csv.availability(),true);strict.equal(png.availability(),true);
  strict.equal(png.onClick(),a.id);strict.equal(snapshot().active.preview.rows[0].x,7);
  strict.equal(snapshot().formula.lastOutputArtifactId,'');strict.equal(snapshot().workflow.lastExecution,null);
  strict.equal(snapshot().state.activeArtifactId,a.id);strict.equal(snapshot().chart.artifactId,a.id);
  strict.equal(page.querySelector('#dcRecipeName').value,'A');
  actions.setRecipeName({value:'A only'});actions.setStepParameters({index:0,value:{n:42}});
  strict.equal(stateStore.get().recipeName,'A only');strict.equal(stateStore.get().steps[0].parameters.n,42);
  strict.equal(state.recipeName,'我的工作流');

  // A valid current execution may export an intermediate table even if
  // the final result isn't a table. Keep this behavior and publish once.
  ctx.workflow.run=async()=>({id:'valid',outputs:{result:{id:'summary',kind:'result.analysis'}},nodeResults:{step:{table:result}}});
  writes.length=0;
  await actions.runWorkflow();
  strict.deepEqual(writes,[result.id,'summary']);
  strict.equal(snapshot().workflow.status.state,'done');strict.equal(snapshot().workflow.lastExecution.outputArtifactId,result.id);
  await csv.onClick();strict.equal(downloaded,'x,y\n152,2\n153,3');
  await open(null,'project-reset');
  strict.equal(csv.availability(),false);strict.equal(png.availability(),false);
  strict.equal(snapshot().chart.artifactId,'');strict.equal(snapshot().workflow.lastExecution,null);
  await strict.rejects(actions.exportActiveTableCsv(),/DataTable/);

  // Providers may ignore cancellation, fail late or trigger a switch
  // synchronously while publishing. None may repopulate the next scope.
  const gate=()=>{
    let resolve,reject;
    const promise=new Promise((ok,fail)=>{resolve=ok;reject=fail;});
    return {promise,resolve,reject};
  };
  for(const route of ['formula','workflow'])for(const lateError of [false,true]){
    for(const destination of ['other','bounce','reopen','reset']){
      await open(b);
      const pending=gate();let request;
      ctx.workflow.run=(_recipe,args)=>{request=args;return pending.promise;};
      writes.length=0;notices.length=0;
      const run=route==='formula'?actions.deriveFormula({parameters:{}}):actions.runWorkflow();
      strict.equal(request.inputs.main.id,b.id);
      if(destination==='bounce')await open(a);
      const target=destination==='other'?a:table('Reopened',77,b.id);
      await open(target,destination==='reset'?'reset':'project-restore');
      strict.equal(request.signal.aborted,true);
      request.onProgress?.({index:2,total:3,provider:{name:'ignored'}});
      if(lateError)pending.reject(new Error('late failure'));else pending.resolve(execution);
      if(route==='formula'){
        await strict.rejects(run,{name:'AbortError',code:'WORKFLOW_PROJECT_CHANGED'});
        strict.equal(commands.history()[0].outputs.length,0);
        strict.notEqual(commands.history()[0].status,'completed');
      }else await run;
      strict.deepEqual(writes,[]);strict.deepEqual(notices,[]);
      strict.equal(status.textContent,'尚未运行。');
      const now=snapshot();
      strict.equal(now.workflow.status.state,'idle');strict.equal(now.workflow.lastExecution,null);
      strict.equal(now.formula.lastOutputArtifactId,'');strict.equal(now.chart.artifactId,target.id);
      strict.equal(now.active.name,target.name);strict.equal(now.state.activeArtifactId,target.id);
      strict.equal(now.workflow.recipeName,target.name);
      strict.equal(JSON.stringify(stateStore.snapshot()).includes(result.id),false);
      await csv.onClick();strict.equal(downloaded,target===a?'x,y\n7,2\n8,3':'x,y\n77,2\n78,3');
    }
  }

  // The designated current result wins even when the last published
  // intermediate table is a different one. Explicit selection clears it.
  const other=table('intermediate',42);
  await open(b);
  ctx.workflow.run=async()=>({outputs:{result},nodeResults:{first:result,second:other}});
  await actions.runWorkflow();
  strict.equal(snapshot().active.id,other.id);strict.equal(snapshot().chart.artifactId,result.id);
  await csv.onClick();strict.equal(downloaded,'x,y\n152,2\n153,3');
  actions.activateArtifact({id:other.id});
  await csv.onClick();strict.equal(downloaded,'x,y\n42,2\n43,3');

  // Synchronous artifact listeners can switch projects during the first
  // write. They must not redirect a second write, history output or UI.
  const upsert=store.upsert;
  for(const formula of [true,false]){
    await open(b);
    writes.length=0;notices.length=0;
    store.publish=store.upsert=output=>{upsert(output);void open(a);return output;};
    if(formula){
      await strict.rejects(actions.deriveFormula({parameters:{}}),{code:'WORKFLOW_PROJECT_CHANGED'});
      strict.deepEqual(commands.history()[0].outputs,[]);
    }else await actions.runWorkflow();
    strict.deepEqual(writes,[result.id]);strict.deepEqual(notices,[]);
    strict.deepEqual(catalogRows,[a]);strict.equal(snapshot().chart.artifactId,a.id);
    strict.equal(snapshot().workflow.lastExecution,null);
  }
  store.publish=store.upsert=upsert;

  // A stale renderer writes AFTER the next project is ready and waits
  // indefinitely before settling. Inspect the live export in that window.
  const draw=provider.render;
  for(const target of [a,null])for(const rejectLate of [false,true]){
    const pending=gate(),settle=gate();
    provider.render=async request=>{
      if(request.artifact.id!==b.id)return draw(request);
      await pending.promise;draw(request);await settle.promise;
      if(rejectLate)throw new Error('late chart error');
    };
    await open(b);const previous=chart;await open(target);
    pending.resolve();await new Promise(done=>setImmediate(done));
    strict.equal(previous.plot,b.id);
    strict.equal(chart.plot,target?.id||null);
    strict.notEqual(previous,chart);
    strict.equal(png.onClick(),target?.id||false);
    settle.resolve();await new Promise(done=>setImmediate(done));
    strict.equal(chart.plot,target?.id||null);
    strict.equal(png.availability(),!!target);
    if(!target)strict.equal(png.onClick(),false);
  }
  provider.render=draw;
  await open(a);
  ctx.workflow.run=async()=>{throw new Error('current failure');};
  await actions.runWorkflow();strict.equal(snapshot().workflow.status.state,'error');
  strict.match(status.textContent,/current failure/);
  const pending=gate();
  ctx.workflow.run=()=>pending.promise;
  const running=actions.deriveFormula({parameters:{}});
  writes.length=0;
  mounted.deactivate();pending.resolve(execution);
  await strict.rejects(running,{name:'AbortError'});strict.deepEqual(writes,[]);
  strict.equal(stateStore.listeners.size,0);
  const oldText=status.textContent;
  stateStore.restore(initialState,{reason:'project-restore'});
  strict.equal(status.textContent,oldText);
  console.log('v3.61.14 Data Center executable mount + Artifact render smoke passed.');
})().catch(err=>{console.error(err?.stack||err);process.exit(2);});
