'use strict';
// Real PDF.js and chat on the shipped renderer; only the provider bridge is a
// fixture. Both generated PDF pages are scans (image-only), not hidden text.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {session,send}=require('./renderer.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function fixturePdf(context){
  const page=await context.newPage();
  try{
    await page.setContent('<style>@page {size:4in 5in;margin:0} body{margin:0} img{display:block;width:384px;height:480px} img:first-of-type{break-after:page}</style>');
    await page.evaluate(()=>{
      for(const [background,mark] of [['#ed3828','#fba94e'],['#286ad8','#33d6c9']]){
        const canvas=document.createElement('canvas');canvas.width=384;canvas.height=480;
        const ctx=canvas.getContext('2d');
        ctx.fillStyle=background;ctx.fillRect(0,0,384,480);
        ctx.fillStyle=mark;ctx.fillRect(150,178,84,124);
        const image=document.createElement('img');image.src=canvas.toDataURL('image/png');document.body.append(image);
      }
    });
    return await page.pdf({printBackground:true,preferCSSPageSize:true});
  }finally{await page.close();}
}
async function verify(p,touch){
  const pdf=await fixturePdf(p.context()),pdfSha256=sha(pdf),name='Synthetic-two-scans-only.pdf';
  await p.evaluate(()=>{
    qa.submissions=[];qa.distinctOps=[];
    Object.assign(window.electronAPI,{
      agentGetSecret:async()=> 'fictional-local-only',
      agentProviderRequest:async payload=>{qa.distinctOps.push(payload.operation);throw Error('Unexpected provider transport');},
      agentPdfHttpJson:async payload=>{
        qa.submissions.push(payload.body);
        const reply=JSON.stringify({summary:'Local fixture',columns:['Source','Count'],rows:[['physical p.2',9]]});
        return {ok:true,body:payload.body.system?{content:[{type:'text',text:reply}]}:{choices:[{message:{content:reply}}]}};
      }
    });
  });
  const click=id=>p.locator('#dkai'+id).click();
  const fill=(id,value)=>p.locator('#dkai'+id).fill(value);
  const actions=()=>p.evaluate(()=>({requests:qa.submissions.length,other:qa.distinctOps}));
  const expectFeedback=async value=>p.waitForFunction(text=>document.querySelector('#dkaiDocFeedback').textContent.includes(text),value);
  const pick=async()=>{
    const chosen=p.waitForEvent('filechooser');
    await click('UploadPdf');
    await (await chosen).setFiles({name,mimeType:'application/pdf',buffer:pdf});
    await p.locator('#dkaiScope').waitFor();
  };
  await p.locator('.dkai-status').first().click();
  if(touch)await p.evaluate(()=>{
    const A=window.DKDSConnectivity.agent,preset=A.presets().find(x=>x.id==='anthropic');
    A.saveSettings({...preset,presetId:preset.id,model:preset.models[0]});
  });
  const baseline={requests:0,other:[]};
  await pick();await click('Scope');
  await fill('Page','2');await click('ReadPage');
  await expectFeedback('没有可提取文字');
  assert.equal(await p.locator('#dkaiUsePage').isEnabled(),false);
  assert.match(await p.locator('#dkaiDocEvidence').innerText(),/2\/2/);
  await fill('Page','3');await click('ReadImage');
  await expectFeedback('1 到 2');
  assert.equal(await p.locator('#dkaiUseImage').isEnabled(),false);
  await click('ApplyDoc');await expectFeedback('请选');
  assert.deepEqual(await actions(),baseline);
  await fill('Page','2');await click('ReadImage');
  await expectFeedback('不会发送 PDF');
  await p.waitForFunction(()=>document.querySelector('#dkaiPageImage').naturalWidth>0);
  await fill('Page','1');
  assert.equal(await p.locator('#dkaiUseImage').isEnabled(),false);
  assert.equal(await p.locator('#dkaiPageImage').getAttribute('src'),null);
  await click('ApplyDoc');await expectFeedback('请选');
  await fill('Page','2');await click('ReadImage');
  await expectFeedback('不会发送 PDF');
  await p.waitForFunction(()=>document.querySelector('#dkaiPageImage').naturalWidth>0);
  const preview=await p.locator('#dkaiPageImage').evaluate(async img=>{
    const url=img.getAttribute('src'),blob=await (await fetch(url)).blob(),bytes=new Uint8Array(await blob.arrayBuffer());
    const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
    const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
    const pixel=(x,y)=>Array.from(ctx.getImageData(Math.floor(c.width*x),Math.floor(c.height*y),1,1).data);
    let binary='';for(let i=0;i<bytes.length;i+=24576)binary+=String.fromCharCode(...bytes.subarray(i,i+24576));
    return {url,type:blob.type,width:c.width,height:c.height,base64:btoa(binary),background:pixel(.25,.25),mark:pixel(.5,.5),
      shownWidth:img.getBoundingClientRect().width,shownHeight:img.getBoundingClientRect().height};
  });
  assert.equal(preview.type,'image/png');
  assert(preview.width>500&&preview.height>500&&Math.max(preview.width,preview.height)<=1440);
  assert(preview.shownWidth>50&&preview.shownHeight>50&&preview.shownHeight<=240);
  // Page 1 is red/orange. The submitted page is blue/teal at both probes.
  assert(preview.background[2]>170&&preview.background[0]<75,JSON.stringify(preview.background));
  assert(preview.mark[1]>170&&preview.mark[2]>130&&preview.mark[0]<90,JSON.stringify(preview.mark));
  assert.deepEqual(await actions(),baseline);
  await click('UseImage');await click('ApplyDoc');
  assert.match(await p.locator('#dkaiPdfStatus').innerText(),/物理页 2\/2 · PNG/);
  assert.equal(await p.locator('#dkaiPageImage').getAttribute('src'),null,'discarded preview no longer occupies the panel');
  await send(p,'Describe what is on this one physical page.');
  await p.waitForFunction(()=>qa.submissions.length===1&&!!document.querySelector('[data-doc-save]'));
  const submitted=await p.evaluate(()=>qa.submissions[0]);
  const items=submitted.messages.at(-1).content;
  assert.equal(items.length,2);
  assert.equal(items[0].type,touch?'image':'image_url');
  if(touch)assert.equal(items[0].source.media_type,'image/png');
  const base64=touch?items[0].source.data:items[0].image_url.url.match(/^data:image\/png;base64,(.+)$/)?.[1];
  assert.equal(base64,preview.base64,'the exact local preview PNG is the only attachment');
  const png=Buffer.from(base64,'base64'),pngSha256=sha(png);
  assert(png.length<=4*1024*1024);
  const text=items[1].text;
  for(const value of ['物理页 2/2','pdf-page-image',pdfSha256,pngSha256])assert(text.includes(value),value);
  for(const value of [pdf.toString('base64'),name,'物理页 1/2','data:application/pdf'])assert(!JSON.stringify(submitted).includes(value),value.slice(0,70));
  await p.locator('[data-doc-save]').last().click();
  const saved=await p.evaluate(async()=>{
    const get=id=>window.DKDSCapabilities.invoke('core.project-artifacts','get',id);
    const artifacts=await window.DKDSKernel.call('data.artifacts.list',{kind:'data.table',includeTransient:false});
    const {items}=await window.DKDSCapabilities.invoke('core.ai-context','references','p.2');
    return {result:await get(artifacts[0].id),reference:items[0],count:items.length};
  });
  assert.equal(saved.count,1);
  assert.equal(saved.reference.sha256,pdfSha256);
  assert.equal(saved.reference.contentRead,false);
  const {document}=saved.result.metadata.aiDocument.source;
  const exact={kind:'physical-pdf-page',number:2,total:2,source:'pdf-page-image',
    image:{width:preview.width,height:preview.height,bytes:png.length,sha256:pngSha256}};
  assert.deepEqual(document.locator,exact);
  assert.deepEqual(saved.reference.locator,{...exact,verified:false});
  assert.equal(document.sha256,pdfSha256);assert.equal(document.sizeBytes,pdf.length);
  assert.deepEqual(saved.result.lineage.parents,[saved.reference.id]);
  assert(!JSON.stringify(saved).includes(base64));assert(!JSON.stringify(saved).includes(pdf.toString('base64')));
  assert.deepEqual(await actions(),{requests:1,other:[]});

  // A real text-only preset keeps local preview available but cannot grant
  // image transmission. Applying this as the source, or sending without an
  // accepted range, must never fall back to a PDF, image, or text request.
  await click('RemovePdf');
  await p.evaluate(()=>{
    const A=window.DKDSConnectivity.agent,preset=A.presets().find(x=>x.id==='deepseek');
    A.saveSettings({...preset,presetId:preset.id,model:preset.models[0]});
  });
  await pick();
  await p.locator('#dkaiDocumentPanel').waitFor();
  const beforeUnsupported=await actions();
  assert.equal(beforeUnsupported.requests,1);assert.deepEqual(beforeUnsupported.other,[]);
  await fill('Page','1');await click('ReadImage');await expectFeedback('不会发送 PDF');
  await click('UseImage');await expectFeedback('当前接口不能发送图片');
  await click('ApplyDoc');await expectFeedback('请选');
  await click('BackToChat');await send(p,'Unsupported image must not be sent.');
  await p.locator('#dkaiDocumentPanel').waitFor();
  await expectFeedback('当前接口支持的文档范围');
  assert.deepEqual(await actions(),beforeUnsupported);
  return {touch,physicalPage:2,pages:2,pdfSha256,pngSha256,width:preview.width,height:preview.height,pngBytes:png.length,
    simulatedProvider:touch?'anthropic':'openai',unsupportedPresetNeverSent:true};
}
(async()=>{
  for(const [width,touch] of [[1366,false],[360,true]])console.log('G3 PDF page-image PASS',JSON.stringify(await session(p=>verify(p,touch),{width,touch})));
})().catch(error=>{console.error(error);process.exitCode=1;});
