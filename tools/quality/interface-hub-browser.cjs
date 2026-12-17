'use strict';
// Run on prebuilt renderer assets with Chromium. The desktop bridge is
// simulated; it drives real UI projection and Playwright's viewport.
// The React Native drawer is exercised by mobile-interface-appearance.cjs.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [root,out]=process.argv.slice(2);
const browserExecutable=process.env.BROWSER;
const CASES=[{width:1360,height:880,key:'desktop'}];
async function capture(b,{width,height,key}){
 const nativeHost=process.env.WEB!=='1';
 const page=await b.newPage({viewport:{width,height},hasTouch:key!=='desktop'}),errors=[],blocked=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.exposeFunction('fixtureViewport',async scale=>page.setViewportSize({width:Math.round(width/scale),height:Math.round(height/scale)}));
 if(nativeHost)await page.addInitScript(({width,height})=>{
   let renderer;
   const interfaceLayout={listen(fn){renderer=fn;},async request(op,value){
       if(op==='register')return {primary:true};
       if(op!=='project')throw Error('Unexpected layout operation: '+op);
       await renderer({phase:'prepare',value,width,height});
       await window.fixtureViewport(value.uiScale);
       if(!await renderer({phase:'settle',value,width,height}))throw Error('fixture viewport did not settle');
       return true;
   }};
   window.electronAPI={interfaceLayout};
 },{width,height});
 await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!=='http://127.0.0.1:4173'||route.request().method()!=='GET'){blocked.push(url.href);return route.abort();}
   const f=path.resolve(root,'.'+decodeURIComponent(url.pathname));
   if(!f.startsWith(root+'/')||!fs.existsSync(f)||!fs.statSync(f).isFile())return route.abort();
   await route.fulfill({path:f});
 });
 try{
  await page.goto('http://127.0.0.1:4173/src/index.html');
  await page.waitForFunction(()=>!!window.DKDSPlugins&&!DKDSPlugins.startupState().deferredPending&&!!DKDSPresentation.model.project().activeId);
  await page.locator('#newProjectTabBtn').click();
  await page.waitForFunction(()=>DKDSPresentation.model.project().items.length===2);
  await page.locator('#manageMenuBtn').click({timeout:8000});
  const menu=page.locator('#manageMenu');
  const list=await menu.locator('>button:visible').allTextContents();
  const count=list.filter(x=>x.trim().startsWith('界面管理')).length;
  await menu.screenshot({path:out+'/'+key+'-menu.png'});
  await page.locator('#interfaceIndexBtn').click({timeout:5000});
  const pane=()=>page.locator('.dkds-settings-overlay:not([hidden]):visible');
  const hub=page.locator('[data-interface-hub=overview]');
  const widthOf=()=>pane().locator('.dkds-settings-body').evaluate(n=>[n.clientWidth,n.scrollWidth]);
  const currentBox=()=>pane().locator('.dkds-settings-dialog').boundingBox();
  const dims=await widthOf();
  assert.ok(dims[1]<=dims[0]+1,JSON.stringify(dims));
  assert.equal(count,1);
  assert.equal(await pane().locator('[data-interface-search]:visible').count(),0);
  assert.equal(await pane().locator('[data-interface-category]:visible').count(),0);
  assert.equal(await pane().locator('summary:visible').count(),1);
  const close=()=>pane().locator('[data-action=close]').click();
  const state=()=>page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.includes('@core/interface.'))));
  const projectState=()=>page.evaluate(()=>({tabs:DKDSPresentation.model.project(),slices:DKDSPlugins.project.serialize({})}));
  const snapshot=await projectState();
  assert.equal(snapshot.tabs.items.find(item=>item.active).dirty,false);
  const preset=key==='desktop'?110:100;
  if(nativeHost){
   assert.equal(await pane().locator('[data-setting-id=percent]').inputValue(),'100');
   assert.equal(await pane().locator('[data-setting-id=density]').inputValue(),'default');
   const labels=await pane().locator('[data-setting-preset]').allTextContents();
   assert.deepEqual(labels,['80%','90%','100%','110%','125%','150%']);
   const presetRows=await pane().locator('[data-setting-preset]').evaluateAll(nodes=>[...new Set(nodes.map(n=>Math.round(n.getBoundingClientRect().top)))].length);
   assert.equal(presetRows,1,'desktop presets stay on one row');
  }
  const opening=await currentBox();
  await pane().locator('[data-action=apply]').focus();await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.action),'close');
  await pane().locator('.dkds-settings-dialog').screenshot({path:out+'/'+key+'-hub.png'});
  if(nativeHost){
   await pane().locator('[data-setting-preset="'+preset+'"]').click();
   await pane().locator('[data-setting-id=density]').selectOption('compact');
   await page.waitForFunction(()=>document.documentElement.dataset.dkdsInterfaceDensity==='compact');
  }
  await pane().locator('[data-interface-hub-advanced]>summary').click();
  if(key==='desktop')await pane().locator('.dkds-settings-dialog').screenshot({path:out+'/'+key+'-advanced.png'});
  const advancedWidth=await widthOf();
  assert.ok(advancedWidth[1]<=advancedWidth[0]+1,JSON.stringify(advancedWidth));
  const search=pane().locator('[data-interface-search]');
  await search.fill('固定');
  assert.equal(await pane().locator('[data-interface-category]:visible').count(),1);
  await search.press('Enter');
  await pane().locator('[aria-label="返回界面管理"]').waitFor({state:'visible'});
  assert.equal(await hub.evaluate(el=>el.inert),true);
  assert.equal(await pane().count(),1);
  await page.keyboard.press('Escape');
  await hub.waitFor({state:'visible'});
  const returned=await page.evaluate(()=>document.activeElement?.dataset?.interfaceCategory);
  assert.equal(returned,'navigation');
  if(nativeHost){
   assert.equal(await hub.locator('[data-setting-id=density]').inputValue(),'compact');
   assert.equal(await hub.locator('[data-setting-id=percent]').inputValue(),String(preset));
   assert.equal(Object.keys(await state()).some(k=>k.endsWith('.desktopAppearance')),false);
   await hub.locator('[data-action=apply]').click();
   await hub.waitFor({state:'detached'});
   const saved=Object.entries(await state()).find(([k])=>k.endsWith('.desktopAppearance'))[1];
   assert.deepEqual(JSON.parse(saved),{schema:1,uiScale:preset/100,density:'compact'});
   await page.locator('#manageMenuBtn').click(); await page.locator('#interfaceIndexBtn').click();
   await hub.locator('[data-setting-id=density]').selectOption('spacious');
   await page.waitForFunction(()=>document.documentElement.dataset.dkdsInterfaceDensity==='spacious');
   await page.keyboard.press('Escape');
   await hub.waitFor({state:'detached'});
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.dkdsInterfaceDensity),'compact');
   await page.locator('#manageMenuBtn').click(); await page.locator('#interfaceIndexBtn').click();
   await hub.locator('summary').click();
  }
  await hub.locator('[data-interface-reset]').click();
  await pane().getByRole('dialog',{name:'恢复界面默认设置？'}).waitFor({state:'visible'});
  await pane().locator('[data-action=cancel]').click();
  await hub.waitFor({state:'visible'});
  assert.equal(await page.evaluate(()=>document.activeElement?.hasAttribute('data-interface-reset')),true);
  await hub.locator('[data-interface-reset]').click();
  await pane().locator('[data-action=apply]').click();
  await hub.waitFor({state:'visible'});
  if(nativeHost){
   assert.equal(await hub.locator('[data-setting-id=density]').inputValue(),'default');
   assert.equal(await hub.locator('[data-setting-id=percent]').inputValue(),'100');
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.dkdsInterfaceDensity),undefined);
  }
  const after=await state();
  assert.deepEqual(after,{});
  assert.deepEqual(await projectState(),snapshot);
  await close();
  await hub.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({key,nativeHost,menuEntries:count,paneWidth:dims,advancedWidth,opening,fieldsAndPresets:nativeHost,
    advancedBack:'Escape returned focus, retained preview',appliedAndCancelled:nativeHost,resetAndProjectPreserved:true,errors,blocked}));
 }finally{await page.close();}
}
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:browserExecutable,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{for(const c of CASES)if(!process.env.KEY||process.env.KEY===c.key)await capture(b,c);}
 finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
