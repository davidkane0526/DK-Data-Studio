'use strict';
// Run with Playwright installed (PLAYWRIGHT_MODULE and CHROME may point at local
// installations). This exercises native browser inputs on the shipped renderer.
const assert=require('node:assert/strict');
const {session}=require('./offline-ai/renderer.cjs');
const theme='builtin.status-monitor/theme',lang='builtin.status-monitor/language',memory='builtin.status-monitor/memory',ai='builtin.connectivity-center/ai-agent';
async function verify(p,touch){
  const bar=p.locator('#statusBar'),pop=p.locator('.dkds-context-menu[data-dkds-status-editor]'),inline=bar.locator('[data-dkds-status-editor]');
  const row=(el,key)=>el.locator('[data-status-key="'+key+'"]');
  const prefs=()=>p.evaluate(()=>window.DKDSPlugins.statusBar.preferences.directRows());
  const order=async()=> (await prefs()).map(x=>x.key);
  const visible=async key=>(await prefs()).find(x=>x.key===key)?.visible;
  const center=async loc=>{const r=await loc.boundingBox();assert(r?.width>0&&r?.height>0,'required target visible');return {x:r.x+r.width/2,y:r.y+r.height/2};};
  const cdp=touch?await p.context().newCDPSession(p):null;
  async function down(pos){if(touch)await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pos]});else{await p.mouse.move(pos.x,pos.y);await p.mouse.down();}}
  async function move(pos){if(touch)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[pos]});else await p.mouse.move(pos.x,pos.y,{steps:6});}
  async function up(){if(touch)await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});else await p.mouse.up();}
  async function hold(pos){await down(pos);await p.waitForTimeout(610);await up();await inline.waitFor();}
  async function drag(a,b){const from=await center(a),to=await center(b);await down(from);await move({x:from.x+(to.x-from.x)*.2,y:from.y+(to.y-from.y)*.2});await move(to);await up();}
  const menu=async()=>{const r=await bar.boundingBox();await p.mouse.click(r.x+5,r.y+Math.min(6,r.height/2),{button:'right'});await pop.waitFor();};
  async function capture(loc,name){
    if(!process.env.STATUS_SCREENSHOTS)return;
    const fs=require('node:fs'),path=require('node:path'),dir=process.env.STATUS_SCREENSHOTS;
    fs.mkdirSync(dir,{recursive:true});
    await loc.screenshot({path:path.join(dir,(touch?'touch-':'desktop-')+p.viewportSize().width+'-'+name+'.png')});
  }
  // Aurora was the theme where the old selected/active treatments overwhelmed
  // the small controls. Exercise both checked and hidden on its real palettes.
  const aurora=await p.evaluate(()=>window.DKDSTheme.listProfiles().find(x=>/aurora/.test(x.id))?.id);
  assert(aurora);await p.evaluate(id=>window.DKDSTheme.setProfile(id),aurora);
  async function plainRest(group,where){
    await p.mouse.move(24,24);
    const checks=await group.locator('[data-status-key]').evaluateAll(ns=>ns.filter(n=>!n.matches(':hover,:focus-visible')).map(n=>{const s=getComputedStyle(n);return [s.backgroundColor,s.borderColor,s.boxShadow]}));
    assert(checks.length>4,where);
    for(const c of checks)assert.deepEqual(c,['rgba(0, 0, 0, 0)','rgba(0, 0, 0, 0)','none'],where);
  }
  const full=await order();assert(full.length>=7);assert(full.includes(ai)&&full.includes(memory));
  const appProject=()=>p.evaluate(()=>window.DKDSPlugins.host?.getActiveProjectTab?.()?.id||window.DKDSUI?.presentation?.model?.snapshot?.()?.project?.activeId||'');
  const originalProject=await appProject();
  const restingHeight=(await bar.boundingBox()).height;
  const resting=await bar.locator('[data-plugin-status-id]').evaluateAll(nodes=>Object.fromEntries(nodes.filter(n=>n.getBoundingClientRect().width>0).map(n=>[n.dataset.pluginId+'/'+n.dataset.pluginStatusId,n.getBoundingClientRect().left])));
  if(touch){
    await p.emulateMedia({reducedMotion:'reduce'});const r=await bar.boundingBox();await hold({x:r.x+5,y:r.y+r.height/2});
  }else{
    await bar.locator('[data-plugin-status-id="theme"]').click();await p.locator('#dkdsThemePanel').waitFor();await p.locator('#dkdsThemePanelClose').click();
    await hold(await center(bar.locator('[data-plugin-status-id="theme"]')));assert(!await p.locator('#dkdsThemePanel').isVisible(),'long press must not invoke theme');
  }
  assert.equal(await inline.locator('[data-status-key]').count(),full.length);
  if(!touch){
    assert.equal((await bar.boundingBox()).height,restingHeight,'desktop edit must not raise the normal bar');
    for(const [key,x] of Object.entries(resting)){
      const slot=await row(inline,key).boundingBox();if(slot)assert(Math.abs(slot.x-x)<28,'unchanged right-side anchor: '+key);
    }
  }
  assert.equal(await inline.locator('.status-direct-done').evaluate(n=>getComputedStyle(n).whiteSpace),'nowrap');
  assert.equal(await row(inline,theme).locator('.status-direct-badge').innerText(),'×');
  // Visibility badges are the edit cue: no idle animation or rotation, even
  // on devices that allow motion, for either visible or hidden chips.
  for(const reducedMotion of ['no-preference','reduce']){
    await p.emulateMedia({reducedMotion});
    const faces=await inline.locator('.status-direct-face').evaluateAll(nodes=>nodes.map(n=>[
      getComputedStyle(n).animationName,getComputedStyle(n).transform,n.getAnimations().length]));
    assert(faces.length>=7);for(const face of faces)assert.deepEqual(face,['none','none',0]);
  }
  await row(inline,lang).locator('.status-direct-badge').click();assert.equal(await visible(lang),false);
  assert.equal(await row(inline,lang).locator('.status-direct-badge').innerText(),'✓');await capture(bar,'inline');
  for(const mode of ['light','dark']){await p.evaluate(m=>window.DKDSTheme.set(m),mode);await plainRest(inline,'flat status editor / '+mode);}
  await drag(row(inline,ai),row(inline,theme));assert.equal((await order())[0],ai);assert.equal(await visible(ai),true,'drag does not toggle');
  await inline.locator('.status-direct-done').click();assert(!await bar.locator('[data-plugin-status-id="language"]').isVisible());
  await menu();await capture(pop,'menu');
  for(const mode of ['light','dark']){await p.evaluate(m=>window.DKDSTheme.set(m),mode);await plainRest(pop,'flat checkbox menu / '+mode);}
  assert.equal(await row(pop,lang).locator('.status-direct-badge').innerText(),'');
  assert.equal(await row(pop,theme).locator('.status-direct-badge').innerText(),'✓');
  const mh=await row(pop,theme).boundingBox();assert(touch?mh.height>=44:mh.height<=30);
  assert.equal(await row(pop,lang).getAttribute('aria-checked'),'false');await row(pop,lang).click();assert.equal(await visible(lang),true);assert(await pop.isVisible());
  await drag(row(pop,ai),row(pop,memory));assert((await order()).indexOf(ai)>(await order()).indexOf(memory));assert(await pop.isVisible());
  await row(pop,lang).focus();await p.keyboard.press('Alt+ArrowDown');assert((await order()).indexOf(lang)>(await order()).indexOf(memory));
  await p.keyboard.press('Escape');assert(!await pop.isVisible());
  const expected=await order();await p.reload();await p.locator('.dkai-status').first().waitFor({state:'attached'});assert.deepEqual(await order(),expected);assert(await visible(lang));
  await menu();for(const r of await prefs())if(r.canHide&&r.visible)await row(pop,r.key).click();await p.keyboard.press('Escape');assert((await prefs()).every(r=>!r.canHide||!r.visible));
  const bounds=await bar.boundingBox();await hold({x:bounds.x+5,y:bounds.y+bounds.height*.5});
  assert.equal(await row(inline,theme).locator('.status-direct-badge').innerText(),'✓');await row(inline,theme).click();await inline.locator('.status-direct-done').click();assert(await bar.locator('[data-plugin-status-id="theme"]').isVisible());
  await bar.locator('[data-plugin-status-id="theme"]').click();await p.locator('#dkdsThemePanel').waitFor();
  // Reload creates a new synthetic runtime in this fixture; local interface edits
  // themselves must never create another project/tab or invoke any device.
  if(originalProject)assert.equal(await p.evaluate(()=>window.DKDSPlugins?.project?.list?.()?.length||1),1);
  await p.evaluate(()=>{window.qa=window.qa||{device:[]};});
  return {touch,items:full.length,edited:expected,hiddenRecoverable:true};
}
// Optional migration proof: feed the exact bytes written by an earlier released
// app, not a newly constructed preference sample.
async function migrate(p,profile) {
  const before = JSON.parse(profile.raw).items[memory];
  await p.evaluate(({storageKey,raw})=>localStorage.setItem(storageKey,raw),profile);
  await p.reload();
  await p.locator('.dkai-status').first().waitFor({state:'attached'});
  const normal=p.locator('#statusBarPluginLeft [data-plugin-status-id="memory"]');
  assert.equal(await normal.count(),1);assert(!await normal.isVisible());
  const read=()=>p.evaluate(key=>window.DKDSPlugins.statusBar.preferences.directRows().find(r=>r.key===key),memory);
  const initial=await read();assert.deepEqual([initial.visible,initial.side,initial.order],[false,before.side,before.order]);
  const bar=p.locator('#statusBar'),r=await bar.boundingBox();
  await p.mouse.move(r.x+5,r.y+r.height/2);await p.mouse.down();await p.waitForTimeout(610);await p.mouse.up();
  const badge=bar.locator('[data-status-key="'+memory+'"] .status-direct-badge');
  assert.equal(await badge.innerText(),'✓');await badge.click();
  await bar.locator('.status-direct-done').click();assert(await normal.isVisible());
  const restored=await read();assert.deepEqual([restored.visible,restored.side,restored.order],[true,before.side,before.order]);
  await p.evaluate(()=>{window.qa={device:[]};});
  return {persisted:before,restored:{visible:restored.visible,side:restored.side,order:restored.order}};
}
(async()=>{
  for(const [width,touch] of [[1366,false],[360,true],[320,true]]) console.log('Status bar direct PASS',JSON.stringify(await session(p=>verify(p,touch),{width,touch})));
  if(process.env.OLD_STATUS_PROFILE)console.log('Status bar release migration PASS',JSON.stringify(await session(p=>migrate(p,JSON.parse(require('node:fs').readFileSync(process.env.OLD_STATUS_PROFILE,'utf8'))))));
})().catch(e=>{console.error(e);process.exitCode=1;});
