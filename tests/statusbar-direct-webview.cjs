'use strict';
// Run after "npm run mobile:sync". This hits the packaged Android renderer and
// its actual RN message protocol. Only OS APIs are fakes; it neither runs an
// APK nor talks to a provider, device or network.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assetRoot=process.env.DKDS_STAGED_MOBILE_WEB||path.resolve(__dirname,'../mobile/assets/web');
const origin='http://127.0.0.1:43984',memory='builtin.status-monitor/memory',history='core.mobile/history';
const expected=['ready','runtimeStatus','mcpStatus','webStatus','interfacePresentation','agentGetSecret'];
async function mobile(width) {
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage','--disable-gpu']});
  try {
    const context=await browser.newContext({viewport:{width,height:720},hasTouch:true,isMobile:true,serviceWorkers:'block'}), external=[],errors=[];
    await context.route('**/*',route=>{
      const u=new URL(route.request().url()),file=path.resolve(assetRoot,'.'+decodeURIComponent(u.pathname));
      if(u.origin!==origin||route.request().method()!=='GET'||!file.startsWith(assetRoot+path.sep)){external.push(u.href);return route.abort();}
      return fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({path:file}):route.fulfill({status:404,body:'Not found'});
    });
    await context.routeWebSocket('**/*',socket=>{external.push('WebSocket');return socket.close();});
    await context.addInitScript(allowed=>{
      window.qa={messages:[],os:[],unknown:[]};
      window.ReactNativeWebView={postMessage(raw){
        const msg=JSON.parse(raw);
        if(msg.channel==='dkds.mobile-host.v1'){window.qa.messages.push(msg);return;}
        window.qa.os.push(msg.type);
        const allowedType=allowed.includes(msg.type);
        if(!allowedType)window.qa.unknown.push(msg.type);
        const result=msg.type==='runtimeStatus'?{available:true,memoryMB:212,source:'fixture'}:
          msg.type==='webStatus'?{running:false,enabled:false,error:''}:
          msg.type==='mcpStatus'?{running:false}:msg.type==='agentGetSecret'?'':msg.type==='ready'?true:{};
        queueMicrotask(()=>window.__DKDS_NATIVE_RESOLVE__?.(msg.id,allowedType,allowedType?result:'Unapproved OS request '+msg.type));
      }};
    },expected);
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/index.html?reactNative=1',{waitUntil:'load'});
    async function getState(){return page.evaluate(()=>window.qa.messages.filter(m=>m.event==='state').at(-1)?.payload);}
    async function waitLayout(){await page.waitForFunction(h=>window.qa.messages.some(m=>m.event==='state'&&m.payload?.statusLayout?.some(r=>r.key===h)&&m.payload.statusLayout.length>=7),history,{timeout:18000});}
    await waitLayout();const first=await getState();assert.equal(first.platform,'mobile');assert.equal(first.protocol,3);assert(first.ready);
    const last=async key=>(await getState()).statusLayout.find(r=>r.key===key);
    let seq=0;
    async function edit(change){
      const id='accept-'+ ++seq;
      await page.evaluate(({id,change})=>window.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({channel:'dkds.mobile-host.v1',kind:'request',id,method:'command',payload:{id:'system.statusDirectEdit',change}})})),{id,change});
      await page.waitForFunction(id=>window.qa.messages.some(m=>m.kind==='response'&&m.id===id),id);
      const result=await page.evaluate(id=>window.qa.messages.find(m=>m.kind==='response'&&m.id===id),id);assert(result.ok,result.error);
      return result.value;
    }
    const until=async(key,prop,value)=>page.waitForFunction(({key,prop,value})=>window.qa.messages.filter(m=>m.event==='state').at(-1)?.payload?.statusLayout?.find(r=>r.key===key)?.[prop]===value,{key,prop,value});
    await edit({kind:'visibility',key:memory,visible:false});await until(memory,'visible',false);
    assert(!(await getState()).statusItems.some(r=>r.pluginId+'/'+r.id===memory),'hidden status omitted by normal presenter');
    await edit({kind:'visibility',key:history,visible:false});await until(history,'visible',false);
    const target=first.statusLayout.find(r=>r.key!==history&&r.side==='right'&&r.canMove);
    await edit({kind:'move',key:history,target:target.key,after:false});
    await page.waitForFunction(({h,t})=>{const rows=window.qa.messages.filter(m=>m.event==='state').at(-1).payload.statusLayout;return rows.findIndex(r=>r.key===h)<rows.findIndex(r=>r.key===t);},{h:history,t:target.key});
    await edit({kind:'visibility',key:memory,visible:true});await until(memory,'visible',true);
    const fresh=await getState();assert(fresh.statusItems.some(r=>r.pluginId+'/'+r.id===memory));
    const changed=(await last(history)).order;
    assert.deepEqual(await page.evaluate(()=>window.qa.unknown),[]);const os=await page.evaluate(()=>[...new Set(window.qa.os)]);
    await page.reload();await waitLayout();assert.equal((await last(history)).visible,false);assert.equal((await last(history)).order,changed);
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>window.qa.unknown),[]);
    return {width,protocol:first.protocol,keys:first.statusLayout.map(r=>r.key),verified:'hide, reorder, restore, republish, reload',os};
  } finally {await browser.close();}
}
(async()=>{for(const width of [320,360]) console.log('Staged Android status bridge PASS',JSON.stringify(await mobile(width)));})().catch(error=>{console.error(error);process.exitCode=1;});
