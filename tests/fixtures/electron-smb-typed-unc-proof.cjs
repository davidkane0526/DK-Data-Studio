'use strict';
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),url=require('node:url'),assert=require('node:assert/strict');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Disposable hosted Windows only');
const work=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-smb-unc-'));
app.setPath('userData',path.join(work,'profile'));
const root=path.resolve(__dirname,'../..'),source=fs.readFileSync(path.join(root,'src/plugins/connectivity-center/smb-panel.js'),'utf8');
const html=path.join(work,'fixture.html');
fs.writeFileSync(html,'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="'+url.pathToFileURL(path.join(root,'src/plugins/connectivity-center/plugin.css')).href+'"><style>body{font:14px sans-serif}.hidden{display:none!important}.dksvc-window{border:1px solid #ccc}button,input{font:inherit;min-height:28px;box-sizing:border-box}</style>');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const fixture=String.raw`
window.calls=[];window.writes=[];window.imports=[];window.statuses=[];window.trust=[];
let owner;
window.DKDSPluginModules={define(_p,_n,module){owner=module;}};
document.addEventListener('click',ev=>window.trust.push([ev.target.id,ev.isTrusted]),true);
const $=sel=>document.querySelector(sel),esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const baseLocalStorage=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){window.writes.push([k,JSON.parse(v)]);return baseLocalStorage.call(this,k,v);};
const smb={nativePicker:false,discover:async()=>{calls.push(['discover']);return [];},listShares:async c=>{calls.push(['shares',c]);return ['Data'];},list:async(c,p)=>{calls.push(['list',c,p]);return [{name:'sample.csv',path:[p,'sample.csv'].filter(Boolean).join('/'),size:4,directory:false}];},read:async(c,p)=>{calls.push(['read',c,p]);return p.map(name=>({name,base64:'YWJjZA=='}));}};
const dom={create(tag,opts){const node=document.createElement(tag);node.className=opts.className;Object.assign(node.dataset,opts.dataset);node.innerHTML=opts.html;return node;},append:(a,b)=>a.append(b),query:$,frame:requestAnimationFrame.bind(window),on:(el,kind,fn)=>el.addEventListener(kind,fn)};
const ctx={ui:{layout:{move:()=>({clamp(){}})}},status:{set:m=>statuses.push(m)},data:{importWorkbench:{open:d=>imports.push(d)}}};
window.mountPanel=()=>owner.mount({ctx,dom,connectivity:{smb},esc,fmt:String,$,setText:(sel,v)=>$(sel).textContent=v,
 setBusy:async(sel,fn,label='处理中')=>{const b=$(sel),original=b.textContent;b.disabled=true;b.dataset.busy='true';b.textContent=label;try{return await fn();}finally{b.disabled=false;b.dataset.busy='false';b.textContent=original;}},
 show:el=>el.classList.remove('hidden'),hide:el=>el.classList.add('hidden')});
`;
(async()=>{
 await app.whenReady();
 const win=new BrowserWindow({show:true,width:1000,height:700,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false}});
 try{
  await win.loadFile(html);win.focus();win.webContents.focus();
  await win.webContents.executeJavaScript(fixture+';\n'+source+';\nwindow.panel=mountPanel();panel.openSmb("data");true;');
  const js=code=>win.webContents.executeJavaScript(code);
  async function until(check){for(let i=0;i<100;i++){if(await js(check))return;await sleep(50);}throw Error('Renderer wait failed: '+check);}
  async function click(sel){
   const p=await js('(()=>{const el=document.querySelector('+JSON.stringify(sel)+');if(!el||el.disabled)throw Error("disabled/missing click target");el.scrollIntoView({block:"center"});const b=el.getBoundingClientRect();return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)};})()');
   win.webContents.sendInputEvent({type:'mouseMove',...p});win.webContents.sendInputEvent({type:'mouseDown',...p,button:'left',clickCount:1});win.webContents.sendInputEvent({type:'mouseUp',...p,button:'left',clickCount:1});await sleep(150);
  }
  async function type(raw){await js('(()=>{const e=document.querySelector("#dksmbServer");e.focus();e.select();return true;})()');await win.webContents.insertText(raw);await until('document.querySelector("#dksmbServer").value==='+JSON.stringify(raw));}
  const raw='\\\\NAS-01\\实验 数据\\2026\\Run 1\\';
  await type(raw);assert.deepEqual(await js('calls'),[]);assert.deepEqual(await js('writes'),[]);assert.equal(await js('document.querySelector("#dksmbShare").disabled'),true);assert.equal(await js('document.querySelector("#dksmbShares").textContent'),'打开共享');
  await js('document.querySelector("#dksmbShares").click();document.querySelector("#dksmbRefresh").click();document.querySelector("#dksmbDiscover").click();true;');assert.deepEqual(await js('calls'),[]);assert.deepEqual(await js('writes'),[]);
  await click('#dksmbClose');await js('panel.openSmb("data");true;');assert.deepEqual(await js('calls'),[]);assert.deepEqual(await js('writes'),[]);
  await type('\\\\NAS\\Data\\..\\Other');await click('#dksmbShares');assert.deepEqual(await js('calls'),[]);assert.deepEqual(await js('writes'),[]);assert.ok(await js('statuses.some(x=>x.includes("UNC 路径"))'));
  await type(raw);await click('#dksmbShares');await until('calls.length===1&&document.querySelector("#dksmbPath").textContent.includes("Run 1")');
  const c={server:'NAS-01',share:'实验 数据',domain:'',username:'',password:''};assert.deepEqual(await js('calls'),[['list',c,'2026/Run 1']]);assert.equal(await js('document.querySelector("#dksmbPath").textContent'),'\\\\NAS-01\\实验 数据\\2026\\Run 1');assert.equal(await js('document.querySelector("#dksmbShare").disabled'),false);
  const trust=await js('window.trust');assert.ok(trust.some(([id,trusted])=>id==='dksmbShares'&&!trusted));assert.ok(trust.filter(([id,trusted])=>id==='dksmbShares'&&trusted).length===2);
  await click('[data-entry="0"] .dksmb-name');await until('!document.querySelector("#dksmbCommit").disabled');await click('#dksmbCommit');await until('imports.length===1');
  assert.deepEqual(await js('calls'),[['list',c,'2026/Run 1'],['read',c,['2026/Run 1/sample.csv']]]);assert.equal(await js('imports[0].files[0].path'),'smb://NAS-01/实验 数据/2026/Run 1/sample.csv');assert.equal(await js('imports[0].files[0].base64'),'YWJjZA==');
  assert.ok((await js('writes')).every(([k,v])=>k==='dkds.smb.browser.v1'&&v.password===''));
  await js('panel.openSmb("data");true;');await until('calls.length===3'); // existing previously saved ordinary connection
  await type('\\\\Other\\Data\\folder');await click('#dksmbClose');assert.equal(await js('panel.hotUpdateIdle()'),false);
  await js('panel.openSmb("data");true;');assert.equal(await js('calls.length'),3);
  await type(c.server);await js('(()=>{const e=document.querySelector("#dksmbShare");if(e.disabled)throw Error("restored share disabled");e.focus();e.select();return true;})()');await win.webContents.insertText(c.share);
  await until('document.querySelector("#dksmbShare").value==='+JSON.stringify(c.share));assert.equal(await js('panel.hotUpdateIdle()'),false);
  await click('#dksmbClose');assert.equal(await js('panel.hotUpdateIdle()'),true);
  await js('panel.openSmb("data");true;');assert.equal(await js('calls.length'),3);await click('#dksmbClose');assert.equal(await js('panel.hotUpdateIdle()'),true);
  console.log('PASS actual suspended UNC draft cannot reopen automatically; restored saved ordinary fields permit idle hot update.');
  console.log('PASS actual Electron renderer trusted UNC open/import, draft/untrusted/invalid inert; only mock existing SMB broker invoked; no real SMB session.');
 }finally{win.destroy();}
 app.exit(0);
})().catch(error=>{console.error(error);app.exit(1);});
