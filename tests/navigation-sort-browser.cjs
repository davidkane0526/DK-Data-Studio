'use strict';
// Real renderer and real input. A synthetic local project, no device or network.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {session}=require('./offline-ai/renderer.cjs');
async function verify(page,touch){
  const snap=process.env.SORT_SCREENSHOTS,scope=page.locator('.dkds-settings-overlay').filter({has:page.locator('[data-navigation-sort]')});
  const section=scope.locator('[data-navigation-sort=activity]'),bar=scope.locator('[data-navigation-sort=toolbar]');
  const controls=(node)=>node.locator('.dkds-sort-nav-row:not([hidden])');
  const ids=node=>controls(node).evaluateAll(ns=>ns.map(n=>n.dataset.sortId));
  const byId=(id)=>scope.locator('[data-sort-id="'+id+'"]'),btn=id=>byId(id).locator('[data-sort-handle]');
  const ranks=()=>scope.locator('[data-setting-id$=":order"]').evaluateAll(ns=>Object.fromEntries(ns.map(n=>[n.dataset.settingId.slice(0,-6),+n.value])));
  const saved=()=>page.evaluate(()=>Object.entries(localStorage).filter(([key])=>/desktopNavigation/.test(key)));
  const capture=async(label)=>{if(snap){fs.mkdirSync(snap,{recursive:true});await scope.screenshot({path:path.join(snap,(touch?'touch':'desktop')+'-'+label+'.png')});}};
  const enter=async()=>{await page.evaluate(()=>{if(!document.querySelector('[data-interface-hub-advanced]'))DKDSUI.host.interfaceIndex.open({advanced:true});});await page.locator('[data-interface-category=navigation]').click();await section.waitFor();};
  const collapse=async()=>{for(const s of await scope.locator('[data-interface-section][open]>summary').all())await s.click();};
  const orderBefore=await saved();
  await page.evaluate(()=>{const p=DKDSTheme.listProfiles().find(x=>/aurora/i.test(x.id));if(p)DKDSTheme.setProfile(p.id);DKDSTheme.set('dark');});await enter();await collapse();
  const initial=await ids(section),tools=await ids(bar);assert(initial.length>=4&&tools.length>=2);
  assert.equal(await scope.locator('input[type=number]').count(),0);
  const targetSize=await scope.locator('[data-profile-action]').first().boundingBox();assert(targetSize.height>=(touch?36:30));
  assert.equal(await scope.locator('.dkds-settings-body').evaluate(n=>n.scrollWidth>n.clientWidth+1),false);
  const [a,b,c]=initial;const tid=tools[0];
  const point=async loc=>{const b=await loc.boundingBox();return {x:b.x+b.width/2,y:b.y+b.height/2};};
  const session=touch?await page.context().newCDPSession(page):null;
  const down=async p=>{if(touch)return session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p]});await page.mouse.move(p.x,p.y);await page.mouse.down();};
  const move=async p=>touch?session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[p]}):page.mouse.move(p.x,p.y,{steps:4});
  const up=async()=>touch?session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}):page.mouse.up();
  const drag=async(id,target,{abort=false,captureGhost=false}={})=>{
    await btn(id).scrollIntoViewIfNeeded();const p=await point(btn(id)),q=await point(byId(target).locator('summary'));
    await down(p);await move({x:p.x,y:p.y+9});await move(q);
    await page.locator('.dkds-sort-ghost').waitFor();assert((await page.locator('.dkds-sort-ghost').innerText()).length>0);
    if(captureGhost){assert(await page.locator('.dkds-sort-insert').isVisible());await capture('drag');}
    if(abort){if(touch)await session.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});else{await page.keyboard.press('Escape');await up();}}
    else{
      await up();
      if(captureGhost){const animated=await scope.locator('.dkds-sort-nav-row').evaluateAll(ns=>ns.flatMap(n=>n.getAnimations()).some(a=>a.effect.getTiming().duration===145));assert(animated,'real row displacement immediately after drop');}
    }
    await page.locator('.dkds-sort-ghost').waitFor({state:'detached'});
    await page.waitForTimeout(165);
  };
  await drag(a,c,{abort:true});assert.deepEqual(await ids(section),initial);
  await drag(a,b,{captureGhost:true});assert.deepEqual((await ids(section)).slice(0,3),[b,a,c]);assert.deepEqual(await ids(bar),tools);assert.deepEqual(await saved(),orderBefore);
  await drag(a,tid);assert.deepEqual((await ids(section)).slice(0,3),[b,a,c]);assert.deepEqual(await ids(bar),tools);
  await btn(a).focus();await page.keyboard.press('Alt+ArrowUp');assert.deepEqual(await ids(section),initial);
  const input=scope.locator('input[type=search]');await input.fill('分析');const shown=await ids(section),all=initial.slice();assert(shown.length>=2&&shown.length<all.length);
  await btn(shown[0]).focus();await page.keyboard.press('Alt+ArrowDown');await input.fill('');
  const reordered=await ids(section),notShown=initial.filter(id=>!shown.includes(id));for(const id of notShown)assert.equal(initial.indexOf(id),reordered.indexOf(id));
  await scope.locator('[data-action=cancel]').click();assert.deepEqual(await saved(),orderBefore);await enter();await collapse();assert.deepEqual(await ids(section),initial);
  const old=await ranks(),profile={schema:1,items:{[c]:{mode:'pin',order:1,caption:'auto'}}};
  await scope.locator('input[type=file]').setInputFiles({name:'layout.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(profile))});
  await scope.locator('[data-profile-action=undo]:enabled').waitFor();assert.equal((await ids(section))[0],c);assert.equal((await ranks())[c],1);
  await page.evaluate(()=>{window.electronAPI.saveText=async p=>{window.qaNavigationExport=p;return {saved:true};};});
  await scope.locator('[data-profile-action=export]').click();
  const file=await page.evaluate(()=>window.qaNavigationExport);assert.equal(file.defaultName,'dkds-navigation.json');assert.equal(JSON.parse(file.content).items[c].order,1);
  assert.deepEqual(await saved(),orderBefore);
  await scope.locator('[data-profile-action=undo]').click();assert.deepEqual(await ranks(),old);assert.deepEqual(await ids(section),initial);
  const impossible=scope.locator('[data-setting-id$=":mode"]').first();const opts=await impossible.locator('option').evaluateAll(ns=>ns.map(n=>n.value));assert(opts.includes('auto')&&opts.includes('pin'));
  await btn(a).focus();await page.keyboard.press('Alt+ArrowDown');await scope.locator('[data-action=reset]').click();assert.deepEqual(await ranks(),old);assert.deepEqual(await ids(section),initial);
  await page.emulateMedia({reducedMotion:'reduce'});await btn(a).focus();await page.keyboard.press('Alt+ArrowDown');assert.equal(await byId(a).evaluate(n=>n.getAnimations().length),0);
  const applied=await ids(section);await scope.locator('[data-action=apply]').click();assert.notDeepEqual(await saved(),orderBefore);await enter();await collapse();assert.deepEqual(await ids(section),applied);await capture('resting');
  const viewport=page.viewportSize();await page.setViewportSize({...viewport,height:420});
  const scroll=scope.locator('.dkds-settings-body');await btn(applied[0]).scrollIntoViewIfNeeded();
  const first=await point(btn(applied[0])),bounds=await scroll.boundingBox(),top=await scroll.evaluate(n=>n.scrollTop);
  await down(first);await move({x:first.x,y:first.y+9});await move({x:bounds.x+bounds.width/2,y:bounds.y+bounds.height-5});
  await page.waitForFunction(([selector,top])=>[...document.querySelectorAll(selector)].some(n=>n.scrollTop>top+15),['.dkds-settings-body',top]);
  if(touch)await session.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
  else{await page.keyboard.press('Escape');await up();}
  assert.deepEqual(await ids(section),applied);
  return {touch,workspaces:initial.length,toolbar:tools.length,transferHeight:targetSize.height,fields:'no numeric inputs',draft:'preview/cancel/apply/reopen',checks:['cancel','cross-scope','pointer','keyboard','filter slots','import/export/undo','reset','reduced motion','drop FLIP','edge scroll']};
}
(async()=>{for(const touch of [false,true])console.log('Navigation sortable PASS',JSON.stringify(await session(p=>verify(p,touch),{touch,width:touch?360:1240,height:760})));})().catch(e=>{console.error(e);process.exitCode=1;});
