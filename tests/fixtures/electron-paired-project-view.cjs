'use strict';
// Actual Chromium DOM + existing Core stylesheet, disposable synthetic
// native replies. This complements (does not replace) native TLS/IPC proof.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
if(!(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted')&&process.env.DKDS_PAIRED_PROJECT_UI_DISPOSABLE!=='1')
 throw Error('Disposable renderer proof only');
const root=path.resolve(__dirname,'../..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-paired-project-ui-'));
fs.mkdirSync(path.join(temp,'profile'));app.setPath('userData',path.join(temp,'profile'));
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const source=read('src/index.html'),start=source.indexOf('    <div id="pairedProjectPanel"'),end=source.indexOf('    <div id="updatePanel"',start);
assert.ok(start>=0&&end>start);
const markup=source.slice(start,end);
const factories=Object.entries({'./paired-project-session':read('src/app/modules/paired-project-session.js'),'./paired-project-view':read('src/app/modules/paired-project-view.js')});
let script="'use strict';const factories=Object.create(null),cache=Object.create(null);\n";
for(const [id,body] of factories)script+='factories['+JSON.stringify(id)+']=function(module,exports,require){\n'+body+'\n};\n';
script+=`
function load(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};factories[id](m,m.exports,load);return m.exports;}
const calls=[],peerCalls=[];let revision=2,view=false,sharing=false,connected=false,supported=true;
const address='192.168.1.22:8768',peer='dkds-'+('a'.repeat(64));
const header=()=>({id:'iv',name:'Current IV',lifetime:1,revision,rowCount:3,classification:'dkts-committed',omittedColumnCount:0,columns:[{id:'v',name:'Voltage',unit:'V'}]});
const status=()=>({supported,sharing:sharing?{address,peer}:null,view:view?{address,peer,connected}:null});
const api={async pairedProject(request,event){
 calls.push({action:request.action,request:{...request},trusted:!!event?.isTrusted});
 if(request.action==='status')return status();
 if(request.action==='receive'||request.action==='share'){
   if(event?.isTrusted!==true||event.currentTarget.id!==(request.action==='receive'?'pairedProjectReceive':'pairedProjectShare'))throw Error('Trusted visible control required');
   if(request.action==='receive'){view=true;connected=false;}else sharing=true;return status();
 }
 if(request.action==='close_view'){view=false;connected=false;return status();}
 if(request.action==='stop_share'){sharing=false;return status();}
 if(!view)throw Error('revoked');
 if(request.action==='read_index'){connected=true;return {projectId:'current-fixture',revision,total:1,offset:0,nextOffset:null,tables:[header()],omittedTableCount:0,legacyTableCount:0};}
 if(request.action==='read_workflows')return {projectId:'current-fixture',revision:5,total:1,offset:0,nextOffset:null,omitted:0,rows:[{workflowId:'flow',workflowName:'Current workflow',test:{id:'test',name:'Current test',testType:'dc'}}]};
 if(request.action==='select_table'){if(request.artifact_id!=='iv'||request.lifetime!==1||request.revision!==revision)throw Error('Stale selection');return {selected:true};}
 if(request.action==='read_rows')return {artifactId:'iv',revision,start:request.start,values:[[revision===2?111.25:222.5],[-3.5],[null]].slice(request.start,request.start+request.limit)};
 throw Error('Unexpected request');
}};
const peerApi={async pairedPeer(request){peerCalls.push(request.action);if(request.action!=='status')throw Error('Unexpected fixture pairing action');return {supported:true,initialized:true,ownFingerprint:'b'.repeat(64),ownCard:'synthetic',peers:[{id:peer,fingerprint:'c'.repeat(64)}],interfaces:[{index:7,address:'192.168.1.10',name:'Fixture LAN'}],revision:1};}};
const ui=load('./paired-project-view').mountPairedProjectView({doc:document,api,peerApi,
 ensureVisible:panel=>{panel.style.left='50%';panel.style.top='18px';panel.style.transform='translateX(-50%)';},
 setStatus:()=>{}});
window.fixture={calls,peerCalls,update:()=>{revision=3;},revoke:()=>{view=false;connected=false;},disable:()=>{supported=false;return ui.refreshAvailability();}};
ui.refreshAvailability();
`;
fs.writeFileSync(path.join(temp,'harness.js'),script);
const css=pathToFileURL(path.join(root,'src/core.css')).href;
const entry=path.join(temp,'index.html');
fs.writeFileSync(entry,'<!doctype html><html data-dkds-host="desktop"><head><meta charset="utf-8"><link rel="stylesheet" href="'+css+'"></head><body class="dkds-modern-ui"><button id="lanProjectPeerBtn" class="hidden" type="button">跨电脑工程</button><div id="lanWebPanel" class="hidden"></div>'+markup+'<script src="harness.js"></script></body></html>');
let win,emulated=false;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function readDom(expr){return win.webContents.executeJavaScript(expr);}
async function until(expr,label,ms=10000){const end=Date.now()+ms;while(Date.now()<end){if(await readDom(expr))return;await sleep(100);}throw Error(label+' '+JSON.stringify(await readDom("({calls:fixture.calls.map(x=>[x.action,x.trusted]),peer:fixture.peerCalls,view:document.getElementById('pairedProjectViewState').textContent,target:document.getElementById('pairedProjectTarget').value,disabled:document.getElementById('pairedProjectReceive').disabled,workflow:document.getElementById('pairedProjectWorkflowBody').textContent,data:document.getElementById('pairedProjectDataBody').textContent})")));}
async function click(id){
 const pt=await readDom(`(()=>{const item=document.getElementById(${JSON.stringify(id)});item.scrollIntoView({block:'nearest'});const r=item.getBoundingClientRect();const x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);return {x,y,visible:r.width>0&&r.height>0&&!item.disabled,hit:document.elementFromPoint(x,y)?.closest('button')?.id||'',rect:[r.left,r.top,r.width,r.height],viewport:[innerWidth,innerHeight,devicePixelRatio],focused:document.hasFocus()};})()`);
 assert.ok(pt.visible&&pt.x>=0&&pt.y>=0,'Visible actual control '+id);assert.equal(pt.hit,id,'Actual target at pointer '+JSON.stringify(pt));
 if(emulated){
   await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:pt.x,y:pt.y,button:'left',clickCount:1});
   await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:pt.x,y:pt.y,button:'left',clickCount:1});
 }else{
   win.webContents.sendInputEvent({type:'mouseMove',x:pt.x,y:pt.y});
   win.webContents.sendInputEvent({type:'mouseDown',x:pt.x,y:pt.y,button:'left',clickCount:1});
   win.webContents.sendInputEvent({type:'mouseUp',x:pt.x,y:pt.y,button:'left',clickCount:1});
 }
}
app.whenReady().then(async()=>{
 win=new BrowserWindow({width:1000,height:820,show:false,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false}});
 await win.loadFile(entry);win.show();win.focus();win.webContents.focus();await sleep(250);
 // Linux ozone headless may report a 1x1 native viewport. Only this
 // disposable fixture emulates a real-sized viewport and dispatches CDP
 // pointer input; hosted Windows exercises actual BrowserWindow input.
 if(await readDom('innerWidth<100||innerHeight<100')){if(process.platform==='win32')throw Error('Native Windows renderer viewport unavailable');win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:1000,height:820,deviceScaleFactor:1,mobile:false});emulated=true;}
 await until("!document.getElementById('lanProjectPeerBtn').classList.contains('hidden')",'Supported feature button not revealed');
 assert.deepEqual(await readDom('fixture.peerCalls'),[],'No card query before opening control');
 await click('lanProjectPeerBtn');
 await until("document.getElementById('pairedProjectDevice').value==='0'&&document.getElementById('pairedProjectInterface').value==='0'",'Real paired form did not mount');
 const bounds=await readDom(`(()=>{const r=document.getElementById('pairedProjectPanel').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight};})()`);
 assert.ok(bounds.left>=0&&bounds.right<=bounds.width+1&&bounds.top>=0&&bounds.bottom<=bounds.height+1,'Panel not reachable in desktop viewport');
 await readDom("(()=>{const i=document.getElementById('pairedProjectTarget');i.value='192.168.1.22';i.dispatchEvent(new Event('input'));return true})()");
 await until("!document.getElementById('pairedProjectReceive').disabled",'Receive control not ready after form input');
 await click('pairedProjectReceive');
 await until("document.getElementById('pairedProjectWorkflowBody').innerText.includes('Current test')&&document.getElementById('pairedProjectDataBody').innerText.includes('111.25')",'Actual view did not render current workflow/test and rows');
 assert.equal(await readDom("fixture.calls.filter(x=>x.action==='receive').length"),1);
 assert.equal(await readDom("fixture.calls.find(x=>x.action==='receive').trusted"),true);
 const rowReads=await readDom("fixture.calls.filter(x=>x.action==='read_rows').length");
 await sleep(1800);
 assert.equal(await readDom("fixture.calls.filter(x=>x.action==='read_rows').length"),rowReads,'Unchanged revision repeated row reads');
 await readDom("fixture.update()");
 await until("document.getElementById('pairedProjectDataBody').innerText.includes('222.5')&&!document.getElementById('pairedProjectDataBody').innerText.includes('111.25')",'Same-lifetime numerical update not rendered');
 assert.equal(await readDom("document.getElementById('pairedProjectTable').value"),'0');
 await readDom("fixture.revoke()");
 await until("!document.getElementById('pairedProjectDataBody').textContent&&document.getElementById('pairedProjectViewArea').classList.contains('hidden')",'Revoked view still retained data');
 assert.equal(await readDom("document.getElementById('pairedProjectWorkflowBody').textContent"),'');
 assert.equal(await readDom("fixture.calls.some(x=>x.request.url||x.request.command||x.request.approved)"),false);
 await readDom("fixture.disable()");
 assert.equal(await readDom("document.getElementById('lanProjectPeerBtn').classList.contains('hidden')"),true);
 console.log('PAIRED PROJECT RENDERER PROOF PASS: actual desktop DOM, trusted receive, live values/updating selection, no duplicate rows, revoke clears, unsupported hidden.');
}).then(()=>app.exit(0)).catch(err=>{console.error(err);app.exit(1);});
