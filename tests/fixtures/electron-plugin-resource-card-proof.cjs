'use strict';
// Actual Chromium render of the ordinary manager entry point and production
// markup. Only the read-only native resource-status boundary is a fixture;
// no resource installation, plugin execution, project or device is accessed.
const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Disposable hosted browser proof only.');
const root=path.resolve(__dirname,'../..');
const html=fs.readFileSync(path.join(root,'src/index.html'),'utf8');
const source=['manager-resource-cards.js','manager-ui.js'].map(name=>fs.readFileSync(path.join(root,'src/core/plugins',name),'utf8')).join('\n');
const css=fs.readFileSync(path.join(root,'src/core.css'),'utf8');
const markup=html.slice(html.indexOf('<section id="pluginManagerPage"'),html.indexOf('</section>',html.indexOf('<section id="pluginManagerPage"'))+'</section>'.length);
assert(markup.includes('pluginManagerSearch')&&markup.includes('pluginManagerNote')&&markup.includes('pluginManagerList'));
const profile=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'plugin-resource-manager-'));
app.setPath('userData',profile);
function setup(host){
 const first='com.dkts.keithley-4200',second='example.host.resource',third='example.no.resource';
 let rows=[{pluginId:first,state:'installed',detail:'PRIVATE_RAW_DETAIL'},{pluginId:first,state:'installed'},{pluginId:second,state:'waiting-idle',detail:'PRIVATE_RAW_DETAIL'},{pluginId:third,state:'constructor'},{pluginId:'unknown.owner',state:'failed'},{pluginId:first+'x',state:'failed'},null,{pluginId:first,state:'not-installed'}];
 const plugins=[{id:first,name:'Instrument fixture'},{id:second,name:'Other fixture'},{id:third,name:'Unrelated fixture'}].map(row=>({...row,pluginType:'extension',source:'external',version:'0.8.274',enabled:true,active:true,capabilities:[]}));
 const body=document.querySelector('#pluginManagerPage');
 let requests=0,retries=0,deferred=false,pending=[];
 const setResource=state=>{rows=[{pluginId:first,state,detail:'PRIVATE_RAW_DETAIL'},{pluginId:second,state:'waiting-idle'}];};
 const retry=id=>{if(id!==first)throw Error('Wrong resource owner');retries++;setResource('retrying');return true;};
 const read=()=>{requests++;return deferred?new Promise(r=>pending.push(r)):Promise.resolve(rows)};
 window.DKDSPlugins={manager:{list:()=>plugins},external:{available:()=>true,errors:()=>[{file:'ORIGINAL_PACKAGE_WARNING',error:'unchanged'}]}};
 if(host==='electron')window.electronAPI={pluginResourceStatus:read,pluginResourceRetry:retry};
 else window.DKDSTauriPluginStageHost={resourceStatus:read,resourceRetry:retry};
 const card=id=>document.querySelector('.plugin-manager-card[data-plugin-id="'+id+'"]');
 const badges=id=>Array.from(card(id)?.querySelectorAll('.plugin-resource-status')||[]).map(e=>({label:e.textContent,state:e.dataset.status,identity:e.dataset.dkdsComponentIdentity}));
 const search=val=>{const box=document.querySelector('#pluginManagerSearch');box.value=val;box.dispatchEvent(new Event('input',{bubbles:true}));};
 window.proof={
  first,second,third,pending,badges,search,requestCount:()=>requests,retryCount:()=>retries,setResource,card,defer:value=>deferred=value,
  body,globalNote:()=>document.querySelector('#pluginManagerNote').textContent,
  total:()=>document.querySelectorAll('.plugin-resource-status').length,
  begin(){body.classList.remove('hidden');window.DKDSPluginManagerUI.configure({});},
  refresh(){window.DKDSPluginManagerUI.render();},
  cardCount:()=>document.querySelectorAll('.plugin-manager-card').length
 };
}
async function main(){
 const win=new BrowserWindow({show:false,width:1080,height:800,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
 try{
  for(const host of ['electron','tauri']){
   const doc='<!doctype html><meta charset="utf-8"><body><button id="pluginManagerBtn"></button>'+markup+'<!-- '+host+' --></body>';
   await win.loadURL('data:text/html;base64,'+Buffer.from(doc).toString('base64'));
   await win.webContents.insertCSS(css);
   await win.webContents.executeJavaScript('('+setup.toString()+')('+JSON.stringify(host)+')');
   await win.webContents.executeJavaScript(source);
   const out=await win.webContents.executeJavaScript(`(async()=>{const p=window.proof,check=(v,m)=>{if(!v)throw Error(m)},sleep=ms=>new Promise(r=>setTimeout(r,ms)),wait=async(f,m)=>{for(let i=0;i<80;++i){if(f())return;await sleep(20)}throw Error(m)};
    p.begin();await wait(()=>p.total()===2,'known statuses not rendered');
    check(JSON.stringify(p.badges(p.first))===JSON.stringify([{label:'资源已就绪',state:'success',identity:'chip'}]),'exact known owner status');
    check(JSON.stringify(p.badges(p.second))===JSON.stringify([{label:'资源等待空闲',state:'warning',identity:'chip'}]),'other generic owner status');
    check(!p.badges(p.third).length,'unrelated or inherited-property state was rendered');
    check(p.globalNote()==='本地插件加载警告：ORIGINAL_PACKAGE_WARNING：unchanged','global package warnings altered');
    check(!document.body.textContent.includes('PRIVATE_RAW_DETAIL'),'host detail leaked');
    p.search('Other fixture');await wait(()=>p.total()===1&&p.cardCount()===1,'filtered owner status missing');
    check(p.badges(p.second).length===1&&!p.badges(p.first).length,'filtered unrelated owner shown');
    // The first status query is intentionally returned after a newer render.
    p.defer(true);p.search('Instrument fixture');await wait(()=>p.pending.length===1,'first query missing');
    p.search('Other fixture');await wait(()=>p.pending.length===2,'second query missing');
    p.pending[1]([{pluginId:p.second,state:'failed'}]);await wait(()=>p.badges(p.second)[0]?.label==='资源安装失败','newer status absent');
    p.pending[0]([{pluginId:p.first,state:'unavailable'},{pluginId:p.second,state:'installed'}]);await sleep(60);
    check(p.total()===1&&p.badges(p.second)[0].label==='资源安装失败','stale result applied to detached or new card');
    p.search('');await wait(()=>p.pending.length===3,'hidden query missing');
    p.body.classList.add('hidden');p.refresh();
    p.pending[2]([{pluginId:p.first,state:'installed'}]);await sleep(60);
    check(!p.total(),'hidden render applied status');
    p.defer(false);p.body.classList.remove('hidden');p.refresh();await wait(()=>p.total()===2,'reopened catalogue status not restored');
    check(p.globalNote().includes('ORIGINAL_PACKAGE_WARNING')&&!p.globalNote().includes('资源'),'resource status returned to global note');
    return {host:${JSON.stringify(host)},first:p.badges(p.first),other:p.badges(p.second),unrelated:p.badges(p.third),requests:p.requestCount(),stale:true,hidden:true,existingWarning:true};
   })()`,true);
   assert.equal(out.host,host);assert.equal(out.first.length,1);assert.equal(out.other.length,1);assert.equal(out.unrelated.length,0);assert.equal(out.hidden,true);assert.equal(out.stale,true);
   console.log('PLUGIN RESOURCE CARD PROOF '+JSON.stringify(out));
   // The real resource button requires a browser-trusted event. Use CDP input,
   // not element.click(); both branches expose only a synthetic native bridge.
   const retryPoint=await win.webContents.executeJavaScript(`(async()=>{
    const p=window.proof,sleep=ms=>new Promise(r=>setTimeout(r,ms));
    const wait=async f=>{for(let i=0;i<200;i++){if(f())return;await sleep(20)}throw Error('resource status did not update')};
    p.setResource('failed');p.refresh();await wait(()=>p.badges(p.first)[0]?.label==='资源安装失败');
    const card=p.card(p.first),button=card.querySelector('.plugin-resource-retry-btn');
    if(!button||button.disabled||button.dataset.dkdsComponentIdentity!=='toolbarAction')throw Error('missing resource action');
    window.retryOriginalCard=card;card.querySelector('.plugin-details-btn').click();
    button.click();if(p.retryCount()!==0)throw Error('untrusted click must not retry');
    button.scrollIntoView({block:'center',inline:'center'});const r=button.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
   })()`,true);
   win.webContents.debugger.attach('1.3');
   try{
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',...retryPoint,button:'left',buttons:1,clickCount:1});
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',...retryPoint,button:'left',buttons:0,clickCount:1});
   }finally{win.webContents.debugger.detach();}
   const recovery=await win.webContents.executeJavaScript(`(async()=>{
    const p=window.proof,sleep=ms=>new Promise(r=>setTimeout(r,ms));
    const wait=async f=>{for(let i=0;i<200;i++){if(f())return;await sleep(20)}throw Error('resource retry did not update')};
    await wait(()=>p.retryCount()===1&&p.badges(p.first)[0]?.label==='资源重试中');
    if(document.querySelector('.plugin-resource-retry-btn'))throw Error('retry while busy visible');
    p.setResource('installed');await wait(()=>p.badges(p.first)[0]?.label==='资源已就绪');
    if(p.card(p.first)!==window.retryOriginalCard||p.card(p.first).querySelector('.plugin-card-details').classList.contains('hidden'))throw Error('resource update rebuilt the card');
    if(document.body.textContent.includes('PRIVATE_RAW_DETAIL')||document.querySelector('.plugin-resource-retry-btn'))throw Error('resource details leaked or unnecessary action remains');
    const terminalRequests=p.requestCount();await sleep(2250);
    if(p.requestCount()!==terminalRequests)throw Error('settled or waiting state polled rapidly');
    p.body.classList.add('hidden');const requests=p.requestCount();await sleep(2250);
    if(p.requestCount()!==requests)throw Error('hidden page polled resource status');
    return {trustedClicks:p.retryCount(),hiddenReads:0,cardRetained:true};
   })()`,true);
   assert.deepEqual(recovery,{trustedClicks:1,hiddenReads:0,cardRetained:true});
   console.log('PLUGIN RESOURCE RETRY PROOF '+JSON.stringify({host,...recovery}));

  }
 }finally{win.destroy();}
}
app.on('window-all-closed',()=>{});
app.whenReady().then(main).then(()=>{app.exit(0)},e=>{console.error(e.stack||e);app.exit(1)});
