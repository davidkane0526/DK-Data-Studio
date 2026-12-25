'use strict';
// Real Electron native frame + separate native browser window on a disposable
// profile. No installed app, actual user project, hardware or external access.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),http=require('node:http');
const {create,sameEntry}=require('../../desktop/main-modules/lan-project-owner');
const {pathToFileURL}=require('node:url');
const {ScopedProjectFollower}=require('../../desktop/lan-project-follower');
if(!(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted')&&process.env.DKDS_ELECTRON_LAN_DISPOSABLE!=='1')throw Error('Disposable hosted/local proof only');
const root=path.resolve(__dirname,'../..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-electron-lan-proof-'));
fs.mkdirSync(path.join(tmp,'src'));fs.mkdirSync(path.join(tmp,'user-data'));
app.setPath('userData',path.join(tmp,'user-data'));
const entry=path.join(tmp,'src','index.html'),preload=path.join(tmp,'src','preload.cjs');
fs.writeFileSync(preload,"require('electron').contextBridge.exposeInMainWorld('electronAPI',{isElectronApp:true});");
fs.copyFileSync(path.join(root,'src/core/data/table-owner-feed.js'),path.join(tmp,'src','table-owner-feed.js'));
fs.copyFileSync(path.join(root,'src/core/data/model.js'),path.join(tmp,'src','model.js'));
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const modules=[
 ['projection','src/app/modules/lan-owner-projection.js'],['owner','src/app/modules/electron-lan-project-owner.js']
];
let harness="'use strict';const factories=Object.create(null),cache=Object.create(null);\n";
for(const [name,rel] of modules)harness+='factories['+JSON.stringify(name)+']=function(module,exports,require){\n'+read(rel)+'\n};\n';
harness+=`
function load(id){if(id==='./lan-owner-projection')id='projection';if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};factories[id](m,m.exports,load);return m.exports;}
const store=window.DKDSData.createStore();
const metadata={instrument:'KI4200A',rawInstrumentResponse:true,acquisition:{provenance:'source',runId:'fixture'},dktsRun:{provenance:'kxci-native-acquisition'},dktsScope:{pageId:'test',routineId:'flow'}};
function add(id,values){store.publish(window.DKDSData.createTable({id,name:'PRIVATE_CAPTURED_LABEL',semanticType:'science.transport.iv',metadata,columns:[
 {id:'vd',key:'drainVoltageV',name:'Drain',unit:'V',values},
 {id:'raw',key:'rawKxci',name:'Private raw',values:[888888,888888]}]}),{},'dkts-kxci-publish');}
add('measurement',[111111,222222]);
let scope={projectId:'fixture-live-project',tabId:'fixture-owner',mount:1};
const settings={routines:[{id:'flow',name:'Fixture workflow'}],pages:[{id:'test',routineId:'flow',name:'Fixture test',template:'smu-list-pulse'}]};
if(!load('owner').install({win:window,readScope:()=>scope,current:()=>{const old=scope;return ()=>scope===old;},store:()=>store,settings:()=>settings}))throw Error('Real renderer projection failed to install');
window.scenario={append:()=>add('new-result',[333333,444444]),rename:()=>{settings.pages[0].name='Renamed current test';},change:()=>{scope={...scope,projectId:'different-project',mount:2};},count:()=>store.size()};
document.body.textContent='Disposable owner ready';
`;
fs.writeFileSync(path.join(tmp,'src','harness.js'),harness);
fs.writeFileSync(entry,'<!doctype html><meta charset="utf-8"><body><script src="table-owner-feed.js"></script><script src="model.js"></script><script src="harness.js"></script></body>');
let native=null,browser=null,server=null,follower=null;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,ms=18000){const deadline=Date.now()+ms;let last;while(Date.now()<deadline){try{last=await fn();if(last)return last;}catch{}await wait(100);}throw Error(label+' not observed');}
app.whenReady().then(async()=>{
 native=new BrowserWindow({show:false,webPreferences:{preload,sandbox:true,contextIsolation:true,nodeIntegration:false}});
 await native.loadFile(entry);
 await until(()=>native.webContents.executeJavaScript("document.body.textContent==='Disposable owner ready'"),'Actual main owner readiness');
 const broker=create({primary:()=>native,accept:()=>{},entry});
 const wc=native.webContents;
 try{
  await until(()=>broker.fromEvent({sender:wc,senderFrame:wc.mainFrame})===native,'Exact settled native document owner',10000);
 }catch(error){
  const expected=pathToFileURL(entry),actual=new URL(wc.mainFrame.url);
  const frame=wc.mainFrame;
  console.error('ELECTRON LAN OWNER FLAGS '+JSON.stringify({destroyed:native.isDestroyed(),wcDestroyed:wc.isDestroyed(),loading:wc.isLoadingMainFrame(),frameStable:frame===wc.mainFrame,protocol:actual.protocol===expected.protocol,host:actual.host===expected.host,exactPath:actual.pathname===expected.pathname,nativePath:sameEntry(expected,actual)}));
  throw error;
 }
 const captured=await broker.capture(native);assert.ok(captured);
 const init=await captured.read({kind:'index',cursor:{offset:0,revision:null}});assert.equal(init.status,200);
 server=http.createServer((req,res)=>follower.handle(req,res).catch(()=>{res.writeHead(500);res.end();}));
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 follower=new ScopedProjectFollower({port:server.address().port});
 browser=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'dkds-lan-follower-proof',backgroundThrottling:false}});
 await browser.loadURL(follower.origin+'/?key='+follower.key);
 await until(()=>browser.webContents.executeJavaScript("location.pathname==='/project-pair-ready'&&document.body.textContent.includes('配对完成')"),'Paired project waiting, not blank application');
 assert.equal(await browser.webContents.executeJavaScript("fetch('/api/desktop-project/workflows?offset=0').then(r=>r.status)"),403);
 await browser.loadURL(follower.grantTo(follower.paired(),captured));
 const text=()=>browser.webContents.executeJavaScript('document.body.innerText');
 await until(async()=>{const current=await text();return current.includes('Fixture test · smu-list-pulse')&&current.includes('111111');},'Real browser workflow and selected public values');
 assert.doesNotMatch(await text(),/888888|PRIVATE_CAPTURED/);
 await native.webContents.executeJavaScript("window.scenario.rename();window.scenario.append();");
 await until(async()=>{const current=await text();return current.includes('Renamed current test')&&current.includes('候选表 2');},'Live rename and future committed data');
 assert.equal(await native.webContents.executeJavaScript('window.scenario.count()'),2);
 await native.webContents.executeJavaScript('window.scenario.change()');
 await until(async()=>(await text()).includes('工程共享已停止或浏览器配对已失效'), 'Exact scope switch revocation');
 assert.doesNotMatch(await text(),/111111|222222/);
 assert.equal(await native.webContents.executeJavaScript('window.scenario.count()'),2);
 assert.equal(broker.fromEvent({sender:browser.webContents,senderFrame:browser.webContents.mainFrame}),null);
 console.log('ELECTRON LAN CURRENT PROJECT PROOF PASS: actual native owner + separate paired browser + live committed data + scope revoke.');
}).then(()=>finish(0),error=>{console.error(error?.message||error);finish(1);});
async function finish(code){
 try{follower?.retire();}catch{}
 for(const win of [browser,native])if(win&&!win.isDestroyed())win.destroy();
 if(server)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.();});
 // Only temporary proof files/profile are ours; Electron can retain native
 // file handles until process exit, so do not touch any non-fixture path.
 app.exit(code);
}
