'use strict';
const {session,send,file}=require('./renderer.cjs'),assert=require('node:assert/strict');
async function run(p){
 await p.locator('.dkai-status').first().click();
 await p.evaluate(()=>{
  qa.mode='lost';qa.polls=0;
  window.electronAPI.agentProviderRequest=async req=>{
   qa.net.push(req.operation);
   if(req.operation==='respond'){
    if(req.body.background!==true||req.body.store!==true)throw Error('Not a background submission.');
    if(qa.mode==='lost')throw Error('Injected network loss before first ACK.');
    return {ok:true,body:{id:'resp_offline',status:'queued',output:[]}};
   }
   if(req.operation==='retrieve'){
    qa.polls++;
    if(qa.mode==='offline'||qa.mode==='retry'&&qa.polls===1)throw Error('Network timeout');
    if(qa.mode==='hold'){qa.waiting=true;await new Promise(r=>qa.release=r);}
    return {ok:true,body:{id:'resp_offline',status:qa.mode==='stale'?'queued':'completed',model:'offline',
     output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'RESULT-ONLY-IN-THIS-VIEW',annotations:[]}]}]}};
   }
   if(req.operation==='cancel')throw Error('Cancel receipt was lost.');
   throw Error('Unexpected provider operation.');
  };
 });
 const adv=p.locator('#dkaiAdvanced'),dlg=p.locator('#dkdsAiWorkspace');
 const taskTab=()=>dlg.locator('[data-ai-action=tasks]').click();
 async function tasks(){await p.evaluate(()=>window.DKDSCapabilities.invoke('core.ai-workspace','openWorkspace'));await taskTab();}
 async function row(id){
  const el=dlg.locator('details[data-id="'+id+'"]').first();
  if(!await el.evaluate(e=>e.open))await el.locator(':scope > summary').click();return el;
 }
 const ids=()=>dlg.locator('details[data-id]').evaluateAll(es=>es.map(e=>e.dataset.id));
 const close=()=>dlg.locator('[data-ai-action=close]').click();
 async function background(){if(!await p.locator('#dkaiInput').isVisible())await p.locator('.dkai-status').first().click();
  if(!await adv.locator('input[name=background]').isVisible())await adv.locator('summary').first().click();
  await adv.locator('input[name=background]').check();}
 await background();await send(p,'Lose this synthetic response receipt.');
 await p.locator('#dkaiPdfStatus').filter({hasText:'不会自动重复提交'}).waitFor();
 await tasks();const lost=await ids();assert.equal(lost.length,1);const noId=await row(lost[0]);
 await noId.getByText(/没有收到云端任务编号/).waitFor();assert.equal(await noId.locator('[data-ai-action=retrieve],[data-ai-action=cancel-remote]').count(),0);
 await close();const bytes=await file(p,'save');assert(bytes>100);
 // Keep an unsaved local artifact, so duplicate-file handling cannot silently reset the existing tab.
 await p.evaluate(async()=>{await window.DKDSKernel.call('data.artifacts.upsert',{artifact:window.DKDSData.createTable({id:'unsaved-witness',name:'In-memory change',columns:[{key:'n',values:[81]}]})});});
 const original=await p.evaluate(async()=>(await window.DKDSKernel.call('project.list')).find(t=>t.active).id);
 await p.evaluate(()=>window.DKDSKernel.call('project.new',{title:'Other project'}));await tasks();assert.deepEqual(await ids(),[]);await close();
 assert(await file(p,'open'));await tasks();assert.deepEqual(await ids(),lost);await close();
 assert.equal(await p.evaluate(async()=>(await window.DKDSKernel.call('project.list')).find(t=>t.active).id),original);
 assert.equal(await p.evaluate(async()=>(await window.DKDSKernel.call('data.artifacts.get',{id:'unsaved-witness'})).columns[0].values[0]),81);
 // Same ID, divergent saved snapshot: refuse safely with a visible recovery action, without changing any tab.
 const count=await p.evaluate(async()=>{window.originalFile=qaFile;const altered=JSON.parse(await qaFile.text());altered.host.aiWorkspace.tasks[0].goal='An independently edited archive';qaFile=new File([JSON.stringify(altered)],qaFile.name);return (await window.DKDSKernel.call('project.list')).length;});
 const conflicting=file(p,'open');
 const error=p.locator('.dkds-dialog-overlay').filter({hasText:'此工程的另一份记录已打开'});
 await error.getByText(/请先保存并关闭原标签/).first().waitFor();
 await error.locator('button').filter({hasText:/确定|知道了|关闭/}).last().click();assert.equal(await conflicting,false);
 assert.equal(await p.evaluate(async()=>{qaFile=originalFile;return (await window.DKDSKernel.call('project.list')).length;}),count);
 await p.locator('#projectTabs [data-tab-id="'+original+'"] .project-tab-close').click();
 await p.getByRole('button',{name:'不保存删除',exact:true}).click();
 await p.locator('#projectTabs [data-tab-id="'+original+'"]').waitFor({state:'detached'});
 assert(await file(p,'open'));await tasks();assert.deepEqual(await ids(),lost);await close();
 await p.evaluate(()=>{qa.mode='known';});await background();await send(p,'Explicit NEW separate synthetic request.');
 await p.locator('.dkai-reply').filter({hasText:'resp_offline'}).waitFor();
 await tasks();const listed=await ids();assert.equal(listed.length,2);
 const id=listed.find(i=>i!==lost[0]);await p.evaluate(()=>{qa.mode='offline';});
 await (await row(id)).locator('[data-ai-action=retrieve]').click();
 await dlg.getByRole('status').filter({hasText:'不会自动重新提交'}).waitFor();
 assert.deepEqual(await p.evaluate(()=>qa.net),['respond','respond','retrieve','retrieve']);
 await (await row(id)).locator('[data-ai-action=cancel-remote]').click();await (await row(id)).getByText(/取消结果未知/).first().waitFor();
 await p.evaluate(()=>{qa.mode='hold';});await (await row(id)).locator('[data-ai-action=retrieve]').click();
 await p.waitForFunction(()=>qa.waiting);await (await row(id)).locator('[data-ai-action=stop-query]').click();
 await p.evaluate(()=>{qa.release();qa.mode='retry';qa.polls=0;});await (await row(id)).getByText(/本次查询已停止/).first().waitFor();
 await (await row(id)).locator('[data-ai-action=retrieve]').click();await dlg.getByText('RESULT-ONLY-IN-THIS-VIEW',{exact:true}).waitFor();
 await dlg.getByRole('button',{name:'返回任务'}).click();await p.evaluate(()=>{qa.mode='stale';});
 await (await row(id)).locator('[data-ai-action=retrieve]').click();await dlg.getByRole('status').filter({hasText:'不会自动重新提交'}).waitFor();
 const done=await row(id);await done.getByText(/保留已确认终态/).first().waitFor();assert.equal(await done.locator('[data-ai-action=cancel-remote]').count(),0);
 await close();await file(p,'save');
 const result=await p.evaluate(async()=>{
  const text=await qaFile.text(),project=JSON.parse(text),ws=project.host.aiWorkspace;
  return {states:ws.tasks.map(t=>[t.status,t.recovery,t.externalRunId||null]),storedSecret:JSON.stringify(ws).includes('local-fake-not-a-key'),storedAnswer:JSON.stringify(ws).includes('RESULT-ONLY-IN-THIS-VIEW'),ops:qa.net};
 });
 assert.deepEqual(result.states,[['completed','retrieve-by-id','resp_offline'],['requires-user','receipt-unknown',null]]);
 assert(!result.storedAnswer&&!result.storedSecret);
 assert.deepEqual(result.ops,['respond','respond','retrieve','retrieve','cancel','retrieve','retrieve','retrieve','retrieve']);
 return {scenario:'I5 provider and project UI, synthetic transport',...result,bytes,archive:await p.evaluate(()=>qaFile.text())};
}
async function freshClient(archive){return session(async p=>{
 const ordinary=await file(p,'save');assert(ordinary>100);
 const saved=await p.evaluate(()=>qaFile.text());assert.equal(JSON.parse(saved).host.aiWorkspace,undefined);
 const before=await p.evaluate(()=>window.DKDSKernel.call('project.list'));assert(await file(p,'open'));
 const after=await p.evaluate(()=>window.DKDSKernel.call('project.list'));assert.equal(after.length,before.length+1);assert.notEqual(after.find(t=>t.active).id,before.find(t=>t.active).id);
 await p.evaluate(bytes=>{qaFile=new File([bytes],'restored-on-fresh-client.dkds.json');window.electronAPI.agentProviderRequest=async()=>{qa.net.push('UNEXPECTED');throw Error('No automatic external replay');};},archive);
 assert(await file(p,'open'));await p.evaluate(()=>window.DKDSCapabilities.invoke('core.ai-workspace','openWorkspace'));
 const dlg=p.locator('#dkdsAiWorkspace');await dlg.locator('[data-ai-action=tasks]').click();
 assert.equal(await dlg.locator('details[data-id]').count(),2);
 const text=await dlg.locator('details[data-id] > summary').allTextContents();
 assert(text.some(s=>s.includes('已完成'))&&text.some(s=>s.includes('需要确认')));assert.deepEqual(await p.evaluate(()=>qa.net),[]);
 return {emptyBrowserStorageAtStart:true,recoveredTasks:2,autoSubmitOrPoll:0,ordinaryNoJournalCopyIndependent:true};
});}
if(require.main===module)(async()=>{const {archive,...result}=await session(run);const fresh=await freshClient(archive);console.log(JSON.stringify({...result,freshClient:fresh},null,2));})().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={run};
