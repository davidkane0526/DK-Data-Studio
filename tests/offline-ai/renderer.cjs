'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const base=path.resolve(__dirname,'../..'),origin='http://127.0.0.1:43919';
async function session(run,opts={}){
 const errors=[],external=[],missing=[];
 const b=await chromium.launch({...(process.env.CHROME?{executablePath:process.env.CHROME}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-software-rasterizer','--no-zygote','--renderer-process-limit=2']});
 try{
  const ctx=await b.newContext({locale:'zh-CN',viewport:{width:opts.width||1366,height:opts.height||860},hasTouch:!!opts.touch,serviceWorkers:'block'});
  await ctx.route('**/*',r=>{
   const u=new URL(r.request().url()),name=decodeURIComponent(u.pathname),file=path.resolve(base,'.'+name);
   if(u.origin!==origin||r.request().method()!=='GET'||!file.startsWith(base+path.sep)){external.push(u.origin);return r.abort();}
   if(!/^\/(?:src|config|node_modules|assets|sdk)\//.test(name)&&!/^\/(?:package|build-info)\.json$/.test(name)||!fs.existsSync(file)||!fs.statSync(file).isFile()){missing.push(name);return r.fulfill({status:404,body:'not found'});}
   return r.fulfill({path:file});
  });
  await ctx.routeWebSocket('**/*',ws=>{external.push('WebSocket');return ws.close();});
  const page=await ctx.newPage();page.setDefaultTimeout(11000);
  page.on('pageerror',e=>errors.push(e.message));
  try{
   await page.goto(origin+'/src/index.html',{waitUntil:'load',timeout:55000});await page.locator('#dkaiUploadPdf').waitFor({state:'attached'});
   const plugins=await page.evaluate(async()=>{
    const K=window.DKDSKernel,A=window.DKDSConnectivity.agent;
    await K.call('project.new',{title:'Business CSV: synthetic offline project'});const plugins=await K.call('plugin.list');
    const p=A.presets().find(x=>x.id==='openai');A.saveSettings({...p,presetId:p.id,model:p.models[0],accessMode:'full',maxToolRounds:16});
    window.qa={device:[],net:[],tools:[]};for(const n of Object.keys(window.electronAPI).filter(n=>/^(instrument|serial|tcp)/i.test(n)))
     window.electronAPI[n]=async()=>{qa.device.push(n);throw Error('No instrument allowed');};
    Object.assign(window.electronAPI,{isWebClient:false,agentGetSecret:async()=>'local-fake-not-a-key'});
    return plugins.map(p=>p.id);
   });
   assert(plugins.includes('builtin.data-center'));assert(!plugins.some(n=>/keithley/i.test(n)));
   const result=await run(page);
   assert.deepEqual(await page.evaluate(()=>qa.device),[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
   return {core:require('../../package.json').version,stockPlugins:plugins.length,externalRequests:external,hardwareCalls:[],...result};
  }catch(e){console.error('runtime',errors,external,missing,await page.evaluate(()=>({fixture:window.qa?.fixtureError,sent:window.qa?.sentCols,tools:window.qa?.tools,dialogs:[...document.querySelectorAll('.dkds-dialog-overlay')].filter(x=>x.getClientRects().length).map(e=>e.innerText?.slice(0,220))})).catch(()=>null),await page.locator('#dkaiPdfStatus').textContent({timeout:900}).catch(()=>''),(await page.locator('#dkaiMessages').textContent({timeout:900}).catch(()=>''))?.slice(-450));throw e;}
 }finally{await b.close();}
}
async function send(p,msg){await p.locator('#dkaiInput').fill(msg);await p.locator('#dkaiSend').click();}
async function file(p,action){return p.evaluate(async mode=>{
 const call=(n,a={})=>window.DKDSKernel.call(n,a),h={name:'offline-proof.dkds.json',async createWritable(){return {async write(v){window.qaFile=new File([v],h.name);},async close(){}}},async getFile(){return window.qaFile;}};
 window.showSaveFilePicker=async()=>h;window.showOpenFilePicker=async()=>[h];
 if(mode==='save'){
  const job=call('project.save');
  for(let n=0;n<60&&document.querySelector('#projectSaveChoiceDialog').classList.contains('hidden');n++)await new Promise(requestAnimationFrame);
  document.querySelector('#projectSaveCurrentBtn').click();await job;return window.qaFile.size;
 }
 return !!(await call('project.open'));
 },action);}
module.exports={session,send,file};
