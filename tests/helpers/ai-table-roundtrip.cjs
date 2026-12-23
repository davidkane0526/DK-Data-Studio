'use strict';
// Optional browser acceptance: run npm run check, then with Playwright available
// use CHROME=/path/to/chromium node tests/helpers/ai-table-roundtrip.cjs.
// Synthetic input, network blocked. Mock only the provider; not the Kernel,
// importer, table store, formula engine, D3, UI, undo, save or project reader.
const {chromium}=require('playwright');
const path=require('node:path'),{pathToFileURL}=require('node:url');
const {readFile}=require('node:fs/promises'),assert=require('node:assert/strict');
const request='请按当前项目的交易数据清洗、去重后计算单价，按商店分组画图。保留原表，导出完整单价表并保存工程。';
const file={name:'orders.csv',
  text:'day,shop,qty,sales [SGD],note\n3,01,2,24,ok\n2,01,1,,hold\n1,02,3,90,ok\n1,02,3,90,repeat\n4,01,0,0,void\n5,02,1,1.23456789012345,"note, X"\n6,01,2,15,ok\n',
  columns:[{header:'day',dtype:'number',unit:'day'},{header:'qty',dtype:'number',unit:'items'},
    {header:'sales [SGD]',key:'sales',dtype:'number',unit:'SGD'}]};
const csv='day [day],shop,qty [items],sales [SGD],note,price [SGD/item]\n'+
  '1,02,3,90,ok,30\n3,01,2,24,ok,12\n5,02,1,1.23456789012345,"note, X",1.23456789012345\n6,01,2,15,ok,7.5';
async function setup({file,request}){
  const K=window.DKDSKernel,agent=window.DKDSConnectivity.agent;
  // The business CSV importer is a DataFlow provider, not a scientific parser.
  const raw=(await K.call('data.flows.run',{kind:'importer',id:'table-csv',payload:file})).artifacts[0];
  await K.call('data.artifacts.upsert',{artifact:raw});
  const preset=agent.presets().find(x=>x.id==='openai');
  agent.saveSettings({presetId:preset.id,provider:preset.provider,model:preset.models[0],endpoint:preset.endpoint,accessMode:'full'});
  window.flow={log:[],trusted:[]};
  document.addEventListener('click',e=>{
    const action=e.target.closest('[data-dkds-native-save]');
    if(action)window.flow.trusted.push([action.dataset.dkdsNativeSave,e.isTrusted]);
  },true);
  Object.assign(window.electronAPI,{
    agentGetSecret:async()=> 'offline-no-key',
    agentHttpJson:async ({body})=>{
      if(!body.messages.some(m=>m.role==='user'&&m.content.includes(request)))throw Error('Missing user prompt.');
      const logs=body.messages.filter(m=>m.role==='tool');
      const values=logs.map(m=>JSON.parse(m.content));
      const [list,cols,preview,out,,plot,,saved]=values;
      window.flow.log=logs.map((m,i)=>[m.name,values[i]]);
      if(values.some(r=>r?.error))throw Error('Unexpected tool error: '+values.at(-1).error);
      function call(id,args={}){
        const spec=body.tools.find(t=>t.function.description.endsWith('[kernel:'+id+']'));
        if(!spec)throw Error('Tool not advertised: '+id);
        return {id:'flow'+logs.length,type:'function',function:{name:spec.function.name,arguments:JSON.stringify(args)}};
      }
      let next;
      switch(logs.length){
        case 0:next=call('data.artifacts.list',{kind:'data.table'});break;
        case 1:next=call('data.artifacts.columns',{id:list[0].id});break;
        case 2:next=call('data.artifacts.preview',{id:list[0].id,limit:2});break;
        case 3:{
          const sales=cols.find(c=>c.unit==='SGD').key,qty=cols.find(c=>c.unit==='items').key;
          next=call('data.clean.table',{id:preview.id,artifactRevision:preview.artifactRevision,
            name:'Price',dropNonFinite:[qty,sales],filterFormula:'['+qty+']>0',deduplicateBy:['day','shop'],
            sortBy:[{column:'day'}],deriveColumns:[{name:'price',formula:'['+sales+']/['+qty+']',unit:'SGD/item'}],summaryOnly:true});
          break;
        }
        case 4:next=call('data.artifacts.preview',{id:out.id,limit:1});break;
        case 5:next=call('plot.render',{artifactIds:[out.id],artifactRevision:out.artifactRevision,
          x:'day',ys:['price'],groupBy:'shop',groupStyles:[{group:'02',y:'price',color:'#1966CC',dash:'dash'}],title:'Orders',remember:true});break;
        case 6:next=call('plot.inspect');break;
        case 7:next=call('data.artifacts.export-csv',{id:out.id,artifactRevision:out.artifactRevision,
          fingerprint:out.fingerprint,defaultName:'Unit price.csv'});break;
        case 8:next=call('project.save');break;
      }
      const message=next?{role:'assistant',content:null,tool_calls:[next]}:
        {role:'assistant',content:'已导出 '+saved.rowCount+' 行，绘制 '+plot.traceCount+' 组。'};
      return {ok:true,body:{choices:[{message}]}};
    }
  });
  const input=(await K.call('data.artifacts.stats',{id:raw.id})).input;
  return {input,raw:await K.call('data.artifacts.get',{id:raw.id})};
}
async function roundtrip(page){
  const {input,raw}=await page.evaluate(setup,{file,request});
  assert.equal(raw.rowCount,7);assert(Number.isNaN(raw.columns[3].values[1]));
  await page.locator('.dkai-status').first().click();
  await page.locator('#dkaiInput').fill(request);
  await page.locator('#dkaiSend').click();
  async function download(selector){
    const [result]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
    return {name:result.suggestedFilename(),bytes:await readFile(await result.path())};
  }
  const save='[data-dialog-action="export"][data-dkds-native-save="export"]';
  await page.locator(save).waitFor();
  const actual=await download(save);
  assert.equal(actual.name,'Unit price.csv');assert.equal(actual.bytes.toString('utf8'),csv);
  const project=await download('#projectSaveAsBtn');
  await page.locator('.dkai-reply').filter({hasText:'已导出 4 行，绘制 2 组。'}).waitFor();
  const {log,trusted}=await page.evaluate(()=>window.flow);
  assert.deepEqual(trusted,[['export',true],['project',true]]);
  assert.equal(log.length,9);
  const [,columns,source,out,preview,plot,,receipt]=log.map(r=>r[1]);
  assert.deepEqual(columns.map(c=>c.unit),['day','','items','SGD','']);
  assert.deepEqual(source.coverage,{start:0,count:2,sampling:'head'});assert.equal(source.fingerprint,input.fingerprint);
  assert.deepEqual(out.input,input);assert.notEqual(out.id,input.artifactId);assert(!out.columns);
  assert(preview.truncated);assert.equal(preview.rows.length,1);assert.equal(preview.rowCount,4);
  assert.equal(plot.traceCount,2);assert(receipt.saved);assert.equal(receipt.input.fingerprint,out.fingerprint);
  assert.deepEqual(receipt.coverage,{start:0,count:4,sampling:'none'});
  const graph=page.locator('#dkdsKernelPlotPanel [data-dkds-chart-renderer="d3"]');
  await graph.locator('svg').first().waitFor({state:'visible'});
  const drawn=await graph.evaluate(el=>({data:el.data,labels:[el.layout.xaxis.title.text,el.layout.yaxis.title.text],
    paths:el.querySelectorAll('svg path[d]').length,text:el.querySelector('svg').textContent}));
  assert(drawn.paths>1);assert.deepEqual(drawn.labels,['day [day]','price [SGD/item]']);
  assert.deepEqual(drawn.data.map(t=>[t.meta.groupValue,t.x,t.y]),[['02',[1,5],[30,1.23456789012345]],['01',[3,6],[12,7.5]]]);
  assert.equal(drawn.data[0].line.dash,'dash');assert.equal(drawn.data[0].line.color,'#1966CC');
  if(process.env.DKDS_FLOW_SCREENSHOT)await page.screenshot({path:process.env.DKDS_FLOW_SCREENSHOT});
  const call=(id,args={})=>page.evaluate(([id,args])=>window.DKDSKernel.call(id,args,{source:'ai-agent'}),[id,args]);
  const get=id=>call('data.artifacts.get',{id});
  const stats=async id=>(await call('data.artifacts.stats',{id})).input;
  const initial=await get(out.id);
  assert.deepEqual(initial.lineage.metadata.input,input);assert.deepEqual(initial.rowIds,['record:4','record:2','record:7','record:8']);
  assert.deepEqual(initial.provenance.map(p=>p.type),['import','clean','formula']);
  assert.equal(initial.provenance.at(-1).environment.agent.execution,'local');
  assert.deepEqual(await get(input.artifactId),raw);assert.deepEqual(await stats(input.artifactId),input);
  const recipe=await get(plot.savedPlot.id);
  assert.equal(recipe.targetId,out.id);assert.equal(recipe.semanticType,'plot.table-recipe');
  assert.equal(recipe.payload.ys[0].id,initial.columns.at(-1).id);
  assert.equal(recipe.payload.groupBy.key,'shop');assert.equal(recipe.payload.styles[0].group,'02');
  assert(!/1\.23456789|rowIds|values|traces/.test(JSON.stringify(recipe.payload)));
  assert(await call('history.undo'));assert.equal(await get(plot.savedPlot.id),null);
  assert(await call('history.undo'));assert.equal(await get(out.id),null);
  assert(await call('history.redo'));assert.deepEqual(await get(out.id),initial);
  assert(await call('history.redo'));assert.deepEqual(await get(plot.savedPlot.id),recipe);
  const choosing=page.waitForEvent("filechooser");
  const opening=call('project.open');
  const picker=await choosing;
  await picker.setFiles({name:project.name,mimeType:'application/json',buffer:project.bytes});
  assert(await opening);
  const reopened=await get(out.id);
  assert.deepEqual(reopened.columns,initial.columns);assert.deepEqual(reopened.lineage,initial.lineage);
  assert.deepEqual(reopened.provenance,initial.provenance);assert.deepEqual(await get(input.artifactId),raw);
  assert.equal((await stats(input.artifactId)).fingerprint,input.fingerprint);
  const ref=async id=>({id,artifactRevision:(await stats(id)).artifactRevision});
  assert(!await graph.isVisible(),'Previous project plot must not survive a tab switch.');
  assert.deepEqual(await get(plot.savedPlot.id),recipe);
  const plotRef=await ref(plot.savedPlot.id);
  assert.equal((await call('plot.reopen',plotRef)).traceCount,2);
  assert.deepEqual(await graph.evaluate(el=>el.data.map(t=>t.y)),[[30,1.23456789012345],[12,7.5]]);
  assert.equal(await graph.evaluate(el=>el.data[0].line.dash),'dash');
  const id=out.id,changes=[{row:1,column:'price',value:12.0123456789012}];
  const edit=await call('data.derived.edit',{...await ref(id),changes});
  assert.equal(edit.changed,1);assert.equal((await get(id)).columns.at(-1).values[1],12.0123456789012);
  assert(await call('history.undo'));assert.deepEqual(await get(id),reopened);
  assert(await call('history.redo'));assert.equal((await get(id)).columns.at(-1).values[1],12.0123456789012);
  await assert.rejects(call('plot.reopen',plotRef),/input changed/);
  assert.equal((await call('plot.reopen',{...plotRef,targetId:id,targetRevision:(await stats(id)).artifactRevision})).traceCount,2);
  assert.equal(await graph.evaluate(el=>el.data[1].y[0]),12.0123456789012);
  const replay=await call('data.clean.replay',{...await ref(id),sourceId:input.artifactId,
    sourceRevision:(await stats(input.artifactId)).artifactRevision});
  assert.notEqual(replay.id,id);assert.deepEqual((await get(replay.id)).columns.at(-1).values,[30,12,1.23456789012345,7.5]);
  assert.deepEqual(await get(input.artifactId),raw);assert.equal((await stats(input.artifactId)).fingerprint,input.fingerprint);
  assert.equal((await call('plot.reopen',{...plotRef,targetId:replay.id,targetRevision:replay.artifactRevision})).traceCount,2);
  assert.deepEqual(await graph.evaluate(el=>el.data.map(t=>t.y)),[[30,1.23456789012345],[12,7.5]]);
  assert.equal(await graph.evaluate(el=>el.data[0].line.color),'#1966CC');
  const cancel=call('data.artifacts.export-csv',await ref(id));
  await page.locator('[data-dialog-action="cancel"]').click();
  assert.equal((await cancel).cancelled,true);
  assert.equal((await get(id)).columns.at(-1).values[1],12.0123456789012);
  const exporting=assert.rejects(call('data.artifacts.export-csv',await ref(id)),/Project or table changed/);
  await page.locator(save).waitFor();
  await call('project.new',{title:'Not the source project'});
  await page.locator(save).click();
  await exporting;
  assert(!await graph.isVisible());
  assert.equal((await call('data.artifacts.list')).length,0);
  console.log('AI panel PASS: 9 real tools, CSV 7 → 4 rows, 2 D3 traces, precise named CSV '+actual.bytes.length+
    ' bytes, project '+project.bytes.length+' bytes, undo/redo + reopen + edit + replay + reopen charts + cancel + project isolation. Source fingerprint '+input.fingerprint+' unchanged.');
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME||undefined,args:['--allow-file-access-from-files']});
  try{
    const page=await browser.newPage({viewport:{width:1400,height:880},acceptDownloads:true});
    await page.route(/^https?:\/\//,route=>route.abort('blockedbyclient'));
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    // Exercise the web bridge's real browser downloads and input-file picker,
    // not a system File System Access dialog unavailable in headless Chromium.
    await page.addInitScript(()=>{delete window.showSaveFilePicker;delete window.showOpenFilePicker;});
    await page.goto(pathToFileURL(path.resolve(__dirname,'../../src/index.html')).href);
    page.setDefaultTimeout(12000);
    await page.waitForSelector('#dkaiSend',{state:'attached'});
    try{await roundtrip(page);}
    catch(error){
      console.error(await page.evaluate(()=>({last:window.flow?.log?.at(-1)?.[0],reply:document.querySelector('.dkai-chat')?.innerText.slice(-400)})));
      throw error;
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
