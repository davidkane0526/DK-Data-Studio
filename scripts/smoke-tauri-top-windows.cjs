'use strict';
// Hosted Windows branch QA only. The portable executable never enables
// debugging; this fixture uses a randomized loopback port in its own process.
const assert=require('node:assert/strict');
const net=require('node:net');
const {spawn}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {resolve}=require('node:path');

const mainPath='/src/index.html', childPath='/src/plugin-window/index.html';
const plugin='com.dkds.tools.pulse-sampler';
const field=`(() => {
  const label=[...document.querySelectorAll('label')].find(el=>el.textContent?.trim()==='脉冲电压上限');
  return label?.control||label?.closest('.dkds-field')?.querySelector('input')||null;
})()`;
const voltage=`window.DKDSPlugins.project.serialize({})[${JSON.stringify(plugin)}]?.['pulse-sampler-tool']?.channels?.Vd?.params?.voltageMax`;

async function unusedPort(){
  const server=net.createServer();
  await new Promise((yes,no)=>{server.once('error',no); server.listen(0,'127.0.0.1',yes);});
  const port=server.address().port;
  await new Promise((yes,no)=>server.close(err=>err?no(err):yes()));
  return port;
}

async function awaitValue(label,fn,seconds=24) {
  const end=Date.now()+seconds*1000;
  let detail='';
  while(Date.now()<end){
    try{const value=await fn();if(value)return value;}
    catch(err){detail=err.message;}
    await delay(250);
  }
  throw Error(label+' timed out'+(detail?': '+detail:''));
}

async function connect(target){
  const ws=new WebSocket(target.webSocketDebuggerUrl);
  const connected=Promise.withResolvers();
  const waiters=new Map();
  let id=0;
  ws.onopen=()=>connected.resolve();
  ws.onerror=()=>connected.reject(Error('WebView fixture debugger connection failed'));
  ws.onmessage=event=>{
    const r=JSON.parse(event.data);
    const row=waiters.get(r.id);
    if(row){waiters.delete(r.id);clearTimeout(row.timer);row.resolve(r);}
  };
  await connected.promise;
  return {
    close:()=>ws.close(),
    evaluate(expression){
      return new Promise((yes,no)=>{
        const requestId=++id;
        const timer=setTimeout(()=>{waiters.delete(requestId);no(Error('WebView fixture evaluation timed out'));},6000);
        waiters.set(requestId,{timer,resolve:r=>{
          if(r.error||r.result?.exceptionDetails)no(Error(r.error?.message||r.result.exceptionDetails.exception?.description||r.result.exceptionDetails.text));
          else yes(r.result?.result?.value);
        }});
        ws.send(JSON.stringify({id:requestId,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));
      });
    }
  };
}

async function smoke(){
  assert.equal(process.platform,'win32','the native TOP smoke runs only on Windows');
  const port=await unusedPort();
  const processHandle=spawn(resolve('src-tauri/target/release/dkds-tauri-desktop.exe'),[],{
    stdio:'ignore',env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${port}`}
  });
  let launchError='';
  processHandle.on('error',err=>{launchError=err.message;});
  const clients=[];
  async function pages(){
    if(launchError||processHandle.exitCode!==null)throw Error(launchError||'app exited '+processHandle.exitCode);
    return (await (await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(1800)})).json())
      .filter(row=>row.type==='page'&&row.webSocketDebuggerUrl);
  }
  const targets=async page=>(await pages()).filter(row=>new URL(row.url).pathname===page);
  async function mount(path){
    const one=await awaitValue('native WebView '+path,async()=>(await targets(path))[0],35);
    const page=await connect(one);
    clients.push(page);
    return page;
  }
  try{
    const main=await mount(mainPath);
    await awaitValue('main runtime readiness',()=>main.evaluate(
      "window.DKDSTauriActivityHost?.experimentalEnabled===true && !!window.DKDSPlugins?.activities?.list?.().find(x=>x.id==='pulse-sampler-tool')"
    ));
    const open=()=>main.evaluate("window.DKDSPlugins.activities.set('pulse-sampler-tool')");
    assert.equal(await open(),'window');
    let child=await mount(childPath);
    async function ready(page){
      await awaitValue('plugin runtime readiness',()=>page.evaluate(`(() => {
        if(document.body?.dataset.dkdsPluginStartup==='error')throw Error(document.querySelector('#pluginWindowErrorText')?.textContent);
        return window.DKDSPluginWindowDiagnostics?.snapshot()?.visiblePagePluginId===${JSON.stringify(plugin)}
          && document.body?.dataset.dkdsWindowControls==='ready'
          && document.body?.dataset.dkdsNativeTopReady==='true';
      })()`),35);
    }
    await ready(child);
    assert.equal(await open(),'window');
    assert.equal((await targets(childPath)).length,1,'same project and activity reuse the native window');
    await awaitValue('open pulse designer parameters',()=>child.evaluate(`(() => {
      if(${field})return true;
      document.querySelector('button[aria-label="参数"]')?.click();
      return !!${field};
    })()`));
    assert.equal(await child.evaluate("window.__TAURI__.core.invoke('activity_window_catalog').then(()=>false,()=>true)"),true,'child has no main catalog permission');
    await child.evaluate(`(() => {const input=${field}; input.value='7.25';input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
    await awaitValue('local pulse parameter change',()=>child.evaluate(`${voltage}===7.25`));
    const close=async page=>{
      await page.evaluate("document.querySelector('#pluginWindowCloseBtn').click();true");
      await awaitValue('owner acknowledged and closed the dedicated WebView',async()=>(await targets(childPath)).length===0);
    };
    await close(child);
    await awaitValue('main project received the submitted parameter',()=>main.evaluate(`${voltage}===7.25`));
    assert.equal(await open(),'window');
    child=await mount(childPath);
    await ready(child);
    assert.equal(await child.evaluate(voltage),7.25,'plugin state survived native close and reopen via the main project');
    await close(child);
    console.log('Native TOP smoke: real plugin opened, reused, isolated, transferred edited state, closed and reopened.');
  }finally{
    for(const client of clients)client.close();
    // This test owns the isolated QA app. The separate workflow step is
    // authoritative for normal main-window exit and never uses forced cleanup to pass.
    if(processHandle.exitCode===null)processHandle.kill();
  }
}
smoke().catch(err=>{console.error(err);process.exitCode=1;});
