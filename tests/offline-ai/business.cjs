'use strict';
const {session,send,file}=require('./renderer.cjs'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const csv='order,shop,day [d],gross [SGD],fee [SGD],note\r\nA3,West,3,8,1,not-selected\r\nA1,East,1,24.5,1.25,not-selected\r\nA2,West,1,10,2,not-selected\r\nA2,West,1,10,2,duplicate\r\nA4,East,2,,1,missing\r\nA5,East,3,19,4,not-selected\r\n';
async function run(p){
 const input=await p.evaluate(async text=>{
  const K=window.DKDSKernel,call=(n,a={})=>K.call(n,a);
  const columns=window.DKDSIO.csv.parseRows(text)[0].map(header=>{const m=/^(.*?) \[(.*?)\]$/.exec(header);return m?{header,key:m[1],dtype:'number',unit:m[2]}:{header,dtype:'string'};});
  const {artifacts:[t]}=await call('data.flows.run',{kind:'importer',id:'table-csv',payload:{name:'orders-synthetic.csv',text,columns}});
  await call('data.artifacts.upsert',{artifact:t});
  const ref=(await call('data.artifacts.stats',{id:t.id})).input;qa.ref=ref;
  window.electronAPI.agentHttpJson=async({body})=>{
   const prior=body.messages.filter(x=>x.role==='tool').map(x=>JSON.parse(x.content));
   if(prior.some(r=>r.error))throw Error(JSON.stringify(prior.filter(r=>r.error)));
   const msg=m=>({ok:true,body:{choices:[{message:m}]}});
   const tool=(id,args)=>{const name=K.get(id).mcpName;if(!body.tools.some(t=>t.function.name===name))throw Error(id+' not offered');
    qa.tools.push(id);return msg({content:null,tool_calls:[{id:'fixture'+qa.tools.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]});};
   if(!qa.result){
    if(!prior.length)return tool('data.artifacts.columns',{id:t.id});
    if(prior.length===1){if(prior[0].find(c=>c.key==='gross')?.unit!=='SGD')throw Error('Wrong schema');
     return tool('data.clean.table',{id:t.id,artifactRevision:ref.artifactRevision,name:'Clean orders',deduplicateBy:['order'],dropNonFinite:['gross'],sortBy:[{column:'day',direction:'asc'}],summaryOnly:true});}
    qa.clean=prior[1];
    if(prior.length===2)return tool('data.clean.replay',{id:qa.clean.id,artifactRevision:qa.clean.artifactRevision,sourceId:t.id,sourceRevision:ref.artifactRevision,name:'Repeat clean'});
    qa.repeat=prior[2];return msg({content:'FIXTURE-CLEANED'});
   }
   if(!prior.length)return tool('data.artifacts.columns',{id:qa.result.id});
   if(prior.length===1){
    const col=n=>prior[0].find(c=>c.name===n).key;
    return tool('plot.render',{artifactIds:[qa.result.id],artifactRevision:qa.result.artifactRevision,x:col('day'),ys:[col('net')],groupBy:col('shop'),groupStyles:[{group:'East',y:col('net'),color:'#1256aa',dash:'dash',width:3},{group:'West',y:col('net'),color:'#c34527',dash:'dot',width:2}],layout:{xaxis:{range:[0,4]},yaxis:{range:[0,30]}},title:'Net by shop',remember:true});
   }
   qa.plot=prior[1];return msg({content:'FIXTURE-PLOTTED'});
  };
  window.electronAPI.agentProviderRequest=async({operation,body})=>{try{
   qa.net.push(operation);
   if(operation!=='respond'||body.tools?.[0]?.type!=='code_interpreter'||body.tool_choice!=='required'||body.text?.format?.type!=='json_schema')throw Error('Did not use requested calculation adapter');
   const prompt=body.input[0].content[0].text;
   if(!prompt.includes('gross - fee')||prompt.includes('not-selected'))throw Error('Scope mismatch');
   const cols=JSON.parse(prompt.split('\n')[1]).find(r=>r.source==='显式选择的工程表范围').data.columns;
   const d=Object.fromEntries(cols.map(c=>[c.key||c.name.replace(/ \[.*\]$/,''),c.values]));qa.sentCols=Object.keys(d);
   const results={summary:'FIXTURE-CALCULATED (local, not cloud)',columns:['day [d]','shop','net [SGD]'],rows:d.day.map((day,i)=>[day,d.shop[i],d.gross[i]-d.fee[i]])};
   return {ok:true,body:{id:'resp_synthetic_business',model:'offline-calculator',status:'completed',output:[
    {type:'code_interpreter_call',id:'ci_fixture',container_id:'cntr_fixture',status:'completed',code:'net = gross - fee  # local fixture',outputs:[{type:'logs',logs:'Scoped calculation only.'}]},
    {type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(results),annotations:[]}]}]}};
  }catch(e){qa.fixtureError=e.message;throw e;}};
  return {raw:await call('data.artifacts.get',{id:t.id}),ref};
 },csv);
 assert.equal(input.raw.rowCount,6);assert.equal(input.raw.lineage.role,'raw');
 await p.locator('.dkai-status').first().click();await send(p,'Clean the orders and replay the recipe on the same source.');
 await p.locator('.dkai-reply').filter({hasText:'FIXTURE-CLEANED'}).waitFor();
 const pick=p.waitForEvent('filechooser');await p.locator('#dkaiUploadPdf').click();
 await (await pick).setFiles({name:'method.txt',mimeType:'text/plain',buffer:Buffer.from('Method: net = gross - fee. Synthetic data.')});
 await p.locator('#dkaiScope').click();await p.locator('#dkaiReadPage').click();await p.locator('#dkaiUsePage').click();
 await p.locator('#dkaiDataSelect').selectOption(await p.locator('#dkaiDataSelect option').filter({hasText:'Clean orders'}).getAttribute('value'));
 for(const i of [1,2,3,4])await p.locator('#dkaiDataColumns input').nth(i).check();
 await p.locator('#dkaiApplyDoc').click();const adv=p.locator('#dkaiAdvanced');await adv.locator('summary').first().click();
 for(const k of ['compute','schema'])await adv.locator('input[name='+k+']').check();
 await send(p,'Compute net on the selected rows only.');
 await p.locator('.dkai-reply').filter({hasText:'FIXTURE-CALCULATED'}).waitFor();
 await p.locator('[data-doc-save]').last().click();await p.locator('#dkaiMessages').getByText(/已保存，另存一份/).waitFor();
 const e=await p.evaluate(async()=>{
  const call=(n,a={})=>window.DKDSKernel.call(n,a),get=id=>call('data.artifacts.get',{id});
  const all=await Promise.all((await call('data.artifacts.list',{kind:'data.table'})).map(r=>get(r.id)));
  const t=all.find(r=>r.metadata?.aiDocument?.responseId==='resp_synthetic_business');
  qa.result={id:t.id,artifactRevision:(await call('data.artifacts.stats',{id:t.id})).input.artifactRevision};
  return {t,source:await get(qa.ref.artifactId),clean:await get(qa.clean.id),repeat:await get(qa.repeat.id),cols:qa.sentCols,rev:qa.clean.artifactRevision};
 });
 assert.deepEqual(e.cols,['shop','day','gross','fee']);assert.deepEqual(e.source,input.raw);
 assert.equal(e.clean.rowCount,4);assert.deepEqual(e.clean.lineage.metadata.input,input.ref);
 assert.deepEqual(e.clean.columns,e.repeat.columns);assert.deepEqual(e.clean.rowIds,e.repeat.rowIds);
 assert.equal(e.t.lineage.parents.length,2);assert(e.t.lineage.parents.includes(e.clean.id));assert.equal(e.t.metadata.aiDocument.source.document.name,'method.txt');assert.equal(e.t.metadata.aiDocument.source.table.artifactRevision,e.rev);
 assert.equal(e.t.lineage.role,'derived');assert.equal(e.t.metadata.aiDocument.model,'offline-calculator');
 assert.deepEqual(e.t.columns.map(c=>c.values),[[1,1,3,3],['East','West','West','East'],[23.25,8,7,15]]);
 await p.locator('#dkaiRemovePdf').click();
 for(const k of ['compute','schema'])await adv.locator('input[name='+k+']').uncheck();
 await send(p,'Plot net by shop on native axes and remember the chart.');
 await p.locator('.dkai-reply').filter({hasText:'FIXTURE-PLOTTED'}).waitFor();
 const plot=await p.evaluate(async()=>{
  const call=(n,a={})=>window.DKDSKernel.call(n,a),el=document.querySelector('#dkdsKernelPlotPanel .dkds-kernel-plot');
  const raw=window.DKDSD3Renderer.rawState(el),recipe=await call('data.artifacts.get',{id:qa.plot.savedPlot.id});
  const inspected=(await call('plot.inspect',{limit:50})).find(x=>x.traces.some(t=>t.meta?.input?.artifactId===qa.result.id));
  const png=await window.DKDSChartExport.toImage(el,{format:'png',width:480,height:220,scale:2});
  return {recipe,inspected:!!inspected,renderer:el.dataset.dkdsChartRenderer,axes:[raw.layout.xaxis,raw.layout.yaxis],traces:raw.data.map(t=>[t.meta.groupValue,t.x,t.y,t.line]),png:png.split(',')[1],width:el.clientWidth};
 });
 assert.equal(plot.renderer,'d3');assert(plot.inspected);assert.deepEqual(plot.recipe.lineage.parents,[e.t.id]);
 assert.deepEqual(plot.axes.map(a=>a.range),[[0,4],[0,30]]);assert.match(JSON.stringify(plot.axes),/SGD/);
 assert.deepEqual(plot.traces,[['East',[1,3],[23.25,15],{color:'#1256aa',dash:'dash',width:3}],['West',[1,3],[8,7],{color:'#c34527',dash:'dot',width:2}]]);
 const png=Buffer.from(plot.png,'base64');assert.equal(png.toString('ascii',1,4),'PNG');assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[960,440]);assert.notEqual(plot.width,960);
 await p.setViewportSize({width:860,height:780});
 await p.waitForFunction(w=>document.querySelector('.dkds-kernel-plot').clientWidth!==w,plot.width);
 const imgSave=p.waitForEvent('download');
 const pngSaved=p.evaluate(()=>window.DKDSChartExport.saveImage(document.querySelector('.dkds-kernel-plot'),'offline-shop-net','png',{pngSize:{width:480,height:220,scale:2}}));
 const pngDownload=await imgSave;await pngSaved;const resizedPNG=fs.readFileSync(await pngDownload.path());
 assert.deepEqual([resizedPNG.readUInt32BE(16),resizedPNG.readUInt32BE(20)],[960,440]);
 await p.setViewportSize({width:1366,height:860});
 const dl=p.waitForEvent('download'),pending=p.evaluate(()=>window.DKDSKernel.call('data.artifacts.export-csv',qa.result));
 await p.getByRole('button',{name:'导出 CSV',exact:true}).click();const downloaded=await dl,receipt=await pending,bytes=fs.readFileSync(await downloaded.path());
 assert(receipt.saved);assert.equal(receipt.coverage.count,4);const cells=await p.evaluate(s=>window.DKDSIO.csv.parseRows(s),bytes.toString());
 assert.deepEqual(cells.slice(1).map(r=>r[2]),['23.25','8','7','15']);
 const edit=await p.evaluate(async()=>{
  const call=(n,a={})=>window.DKDSKernel.call(n,a),r=qa.result,get=()=>call('data.artifacts.get',{id:r.id});
  const t=await get(),value=async()=>(await get()).columns[2].values[0];
  await call('data.derived.edit',{...r,changes:[{row:0,column:t.columns[2].key,value:23.250000000000004}]});
  const edited=await value();await call('history.undo');const undone=await value();await call('history.redo');const redone=await value();
  await call('history.undo');return [edited,undone,redone];
 });
 assert.deepEqual(edit,[23.250000000000004,23.25,23.250000000000004]);
 const size=await file(p,'save');assert(size>100);assert(await file(p,'open'));
 const rt=await p.evaluate(async refs=>{
  const call=(n,a={})=>window.DKDSKernel.call(n,a),recipe=(await call('data.artifacts.list')).find(t=>t.id===refs.recipe);
  return {raw:await call('data.artifacts.get',{id:refs.raw}),out:await call('data.artifacts.get',{id:refs.result}),draw:await call('plot.reopen',{id:refs.recipe,artifactRevision:recipe.artifactRevision})};
 },{raw:input.raw.id,result:e.t.id,recipe:plot.recipe.id});
 assert.deepEqual(rt.raw,input.raw);assert.deepEqual(rt.out.columns,e.t.columns);assert.equal(rt.draw.traceCount,2);
 return {G1:'offline provider, genuine application',G2:'native D3',inputRows:6,outputRows:4,netSGD:[23.25,8,7,15],replay:true,undoRedo:true,preservedOriginal:true,plot:plot.traces,plotExportPx:[960,440],viewports:[1366,860],pngBytes:png.length,downloadedPngBytesAtSecondViewport:resizedPNG.length,csvBytes:bytes.length,csvSha256:crypto.createHash('sha256').update(bytes).digest('hex'),projectBytes:size,reopened:true,...await p.evaluate(()=>({toolCalls:qa.tools,providerOps:qa.net}))};
}
if(require.main===module)session(run).then(x=>console.log(JSON.stringify(x,null,2))).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={run};
