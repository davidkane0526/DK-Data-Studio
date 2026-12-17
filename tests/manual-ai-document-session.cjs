'use strict';
// Opt-in offline renderer acceptance. Use a locally installed Playwright and
// Chromium; no account, provider, instrument or real project is involved.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{createHash}=require('node:crypto');
const widths=process.argv.slice(2).map(Number);
const answer='## 模型分析\n原文见第 2 页。\n\n| X (V) | Y (A) |\n| --- | --- |\n| 1.0000000000000002 | 2.5e-8 |\n| 3 | 4 |';
const fname='Synthetic-only-042.pdf';
(async()=>{
  const browser=await chromium.launch({...(process.env.CHROME?{executablePath:process.env.CHROME}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    const output=await browser.newPage();
    await output.setContent('<section style="page-break-after:always">Confidential-first-page</section>Selected-evidence-436');
    const pdf=await output.pdf(),digest=createHash('sha256').update(pdf).digest('hex');
    await output.close();
    for(const width of widths.length?widths:[1280,360]){
      const page=await browser.newPage({viewport:{width,height:width<500?740:840},hasTouch:width<500});
      page.setDefaultTimeout(6500);
      const exceptions=[];
      page.on('pageerror',error=>{console.log('PAGE ERROR',error.message.slice(0,160));exceptions.push(error);});
      page.on('console',m=>{if(m.type()==='error')console.log('console',m.text().slice(0,210));});
      await page.route(/^https?:\/\//,route=>route.abort('blockedbyclient'));
      const snapshot=async stage=>{if(process.env.AI_SHOTS)await page.locator('.dkai-chat').screenshot({path:path.join(process.env.AI_SHOTS,'doc-'+width+'-'+stage+'.png')});};
      try{
        await page.goto(pathToFileURL(path.resolve(process.env.AI_DOCUMENT_HTML||'src/index.html')).href);
        await page.waitForSelector('#dkaiUploadPdf',{state:'attached'});
        await page.evaluate(async ({answer,width})=>{
          const agent=window.DKDSConnectivity.agent;
          const preset=agent.presets().find(x=>x.id===(width<500?'anthropic':'openai'));
          agent.saveSettings({presetId:preset.id,provider:preset.provider,model:preset.models[0],endpoint:preset.endpoint});
          window.audit={calls:[],cancel:[],ordinary:[],reads:0};
          const read=File.prototype.arrayBuffer;File.prototype.arrayBuffer=function(){audit.reads++;return read.call(this);};
          Object.assign(window.electronAPI,{
            isWebClient:false,agentGetSecret:async()=> 'offline-dummy',
            agentPdfHttpJson:async data=>{
              audit.calls.push(data);
              if(audit.defer)await new Promise(res=>audit.finish=res);
              return {ok:true,body:width<500?{content:[{type:'text',text:answer}]}:{choices:[{message:{content:answer}}]}};
            },agentCancelPdf:async id=>{audit.cancel.push(id);return true;},
            agentHttpJson:async data=>{audit.ordinary.push(JSON.stringify(data.body.messages));
              if(audit.holdNormal)await new Promise(res=>audit.finishNormal=res);
              return {ok:true,body:width<500?
              {content:[{type:'text',text:'普通回复'}]}:{choices:[{message:{content:'普通回复'}}]}};}
          });
          await window.DKDSKernel.call('data.artifacts.upsert',{artifact:window.DKDSData.createTable({id:'test-source',name:'Original',
            source:{path:'/secret-folder/sensitive-source'},metadata:{notes:'not-selected'},
            columns:[{id:'f',key:'field',name:'field',unit:'V',values:[66,1.0000000000000002,null,33]},
              {id:'extra',key:'other',name:'private-column',values:[123,4321,123,4321]}]})});
        },{answer,width});
        const click=selector=>page.locator(selector).click(),field=(selector,text)=>page.locator(selector).fill(text);
        const text=selector=>page.locator(selector).innerText();
        const select=async()=>{
          const event=page.waitForEvent('filechooser');
          await click('#dkaiUploadPdf');
          const chooser=await event;
          await chooser.setFiles({name:fname,mimeType:'application/pdf',buffer:pdf});
          await page.waitForSelector('#dkaiScope');
        };
        const send=async(question,expected,wait=true)=>{
          await field('#dkaiInput',question);await click('#dkaiSend');
          await page.waitForFunction(n=>audit.calls.length===n,expected);
          if(wait)await page.waitForFunction(()=>!document.querySelector('#dkaiSend').disabled);
          return page.evaluate(()=>audit.calls.at(-1).body.messages.at(-1).content);
        };
        const list=()=>page.evaluate(()=>window.DKDSKernel.call('data.artifacts.list',{includeTransient:false}));
        const get=id=>page.evaluate(key=>window.DKDSCapabilities.invoke('core.project-artifacts','get',key),id);
        const original=await get('test-source');
        await click('.dkai-status');
        await select();await field('#dkaiInput','No auto upload');await page.locator('#dkaiInput').press('Enter');
        assert.deepEqual(await page.evaluate(()=>[audit.calls.length,audit.reads]),[0,0]);
        const raw=await send('Original content?',1);
        assert.deepEqual(Buffer.from(width<500?raw[0].source.data:raw[0].file.file_data.split(',')[1],'base64'),pdf);
        assert.equal(raw[1].text,'Original content?');
        await snapshot('reply');
        assert(await page.locator('#dkaiFollow').isChecked());
        const follow=await send('Follow-up question',2);
        assert(follow[1].text.includes('Original content?')&&follow[1].text.includes('模型分析'));
        assert.equal((await list()).length,1);
        await click('#dkaiScope');
        await field('#dkaiSearchTerm','Selected-evidence-436');
        await click('#dkaiFind');
        await page.waitForFunction(()=>!document.querySelector('#dkaiUsePage').disabled);
        assert.match(await text('#dkaiDocEvidence'),/2\/2/);
        assert.equal(await text('#dkaiDocText'),'Selected-evidence-436');
        await click('#dkaiUsePage');await click('#dkaiRemember');
        await page.waitForFunction(()=>document.querySelector('#dkaiDocFeedback').textContent.includes('SHA-256'));
        await page.locator('#dkaiDataSelect').selectOption('0');
        await page.locator('#dkaiDataColumns input').first().check();
        await field('#dkaiDataFrom','2');await field('#dkaiDataTo','3');await click('#dkaiPreview');
        assert.match(await text('#dkaiDataPreview'),/1\.0000000000000002/);
        await page.locator('#dkaiDataPreview').scrollIntoViewIfNeeded();
        await snapshot('scope');
        await click('#dkaiApplyDoc');
        const response=await send('Selected context?',3);
        const request=typeof response==='string'?response:response[0].text;
        for(const key of ['Selected-evidence-436','物理页 2/2','1.0000000000000002','null','"unit":"V"'])assert(request.includes(key),key);
        for(const key of ['Confidential-first-page','模型分析','Original content?','private-column','4321','secret-folder','not-selected','data:application/pdf',fname])assert(!request.includes(key),key);
        assert.equal(await page.evaluate(()=>audit.calls[2].body.tools),undefined);
        await page.locator('[data-doc-save]').last().click();
        const refs=await page.evaluate(()=>window.DKDSCapabilities.invoke('core.ai-context','references','p.2'));
        assert.equal(refs.items.length,1);assert.equal(refs.items[0].sha256,digest);
        const all=await list(),result=all.find(x=>x.id!=='test-source'&&x.kind==='data.table');
        assert(result,'No derived data table');
        const derived=await get(result.id);
        assert.equal(derived.lineage.role,'derived');
        assert.deepEqual(derived.lineage.parents,[refs.items[0].id,'test-source']);
        assert.equal(derived.columns[0].unit,'V');
        assert.equal(derived.columns[0].values[0],1.0000000000000002);
        assert.equal(derived.columns[1].values[0],2.5e-8);
        assert.equal(derived.metadata.aiDocument.source.document.locator.number,2);
        assert.equal(derived.metadata.aiDocument.verifiedComputation,false);
        assert.deepEqual(await get('test-source'),original);
        await page.evaluate(()=>window.DKDSKernel.call('history.undo'));
        assert(!(await list()).some(r=>r.id===result.id));
        await page.evaluate(()=>window.DKDSKernel.call('history.redo'));
        assert.deepEqual(await get(result.id),derived);
        const edited=await page.evaluate(async id=>{
          const K=window.DKDSKernel;
          const {artifactRevision}=(await K.call('data.artifacts.stats',{id})).input;
          return K.call('data.derived.edit',{id,artifactRevision,changes:[{row:0,column:'result_2',value:4.000000000000001}]});
        },result.id);
        assert.equal(edited.changed,1);
        assert.equal((await get(result.id)).columns[1].values[0],4.000000000000001);
        assert.deepEqual(await get('test-source'),original);
        await page.evaluate(()=>window.DKDSKernel.call('history.undo'));
        assert.deepEqual(await get(result.id),derived);
        await snapshot('saved');
        const geometry=await page.evaluate(()=>['.dkai-chat','.dkai-messages','.dkai-compose'].map(sel=>{const el=document.querySelector(sel);return [el.clientWidth,el.scrollWidth,el.clientHeight];}));
        assert(geometry.every(([cw,sw,h])=>sw-cw<=1&&h>5),JSON.stringify(geometry));
        await click('#dkaiRemovePdf');await field('#dkaiInput','普通提问');await click('#dkaiSend');
        await page.waitForFunction(()=>audit.ordinary.length>0&&!document.querySelector('#dkaiSend').disabled);
        const normal=await page.evaluate(()=>audit.ordinary[0]);
        for(const secret of ['Selected-evidence-436','Original content?','Follow-up question','data:application/pdf'])assert(!normal.includes(secret));
        await select();await page.evaluate(()=>audit.defer=true);await send('cancel request',4,false);
        await click('#dkaiRemovePdf');await page.waitForFunction(()=>audit.cancel.length===1);
        await page.evaluate(()=>{audit.finish();audit.finish=null;});
        await select();await send('ignored late reply',5,false);
        await click('#newProjectTabBtn');
        await page.waitForFunction(()=>audit.cancel.length===2);
        await page.evaluate(()=>audit.finish());
        assert.equal(await page.locator('[data-doc-save]').count(),0);
        assert.equal(await page.locator('#dkaiPdfRow').isVisible(),false);
        assert.equal(await page.locator('#dkaiInput').inputValue(),'');
        assert.equal(await page.locator('#dkaiDocText').textContent(),'');
        // Standalone projects have no measurement journal. Delayed ordinary responses
        // must not appear in the next tab, including generic cancellation errors.
        await page.evaluate(()=>audit.holdNormal=true);
        await field('#dkaiInput','This text belongs to B');
        await click('#dkaiSend');
        await page.waitForFunction(()=>!!window.audit.finishNormal);
        await click('#newProjectTabBtn');
        await page.evaluate(()=>audit.finishNormal());
        await page.waitForFunction(()=>!document.querySelector('#dkaiSend').disabled);
        assert.equal(await page.locator('#dkaiMessages .error').count(),0);
        assert.doesNotMatch(await text('#dkaiMessages'),/This text belongs to B|普通回复|工程已切换|工程上下文已切换/);
        assert.deepEqual(await list(),[]);
        assert.deepEqual(exceptions,[]);
        console.log('PASS',width,geometry,'PDF bytes + page evidence + follow-up + selected range + revision + save/edit/undo/redo + cancel + stale attachment and ordinary response');
      }catch(err){
        await snapshot('error').catch(()=>{});
        console.log(await page.evaluate(()=>({text:document.querySelector('.dkai-chat')?.innerText?.slice(-1300),calls:window.audit?.calls.length})));
        throw err;
      }finally{await page.close();}
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
