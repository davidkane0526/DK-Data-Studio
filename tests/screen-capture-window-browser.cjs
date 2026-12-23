'use strict';
// Standalone browser acceptance: CHROME / PLAYWRIGHT_MODULE are optional.
const assert=require('node:assert/strict');
const {session}=require('./offline-ai/renderer.cjs');
async function verify(page,touch){
  const tools=page.locator('#toolsMenuBtn');
  const item=page.locator('#pluginToolsMenu').getByText('截屏和录屏',{exact:true});
  const title=page.getByText('截屏和录屏',{exact:true});
  const panel=page.locator('.dkds-fixed-popover').filter({has:title});
  const toggle=panel.locator('button[aria-expanded]');
  const start=panel.getByRole('button',{name:'开始录屏'});
  const field=panel.locator('#screenCapturePrefix, input[placeholder="截屏"]').first();
  const open=async()=>{await tools.click();await item.click();await panel.waitFor();};
  const tap=async loc=>touch?loc.tap():loc.click();
  await open();await field.fill('preserve-settings');
  await tap(toggle);assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  assert.equal(await start.isVisible(),false);
  await tap(toggle);assert.equal(await toggle.getAttribute('aria-expanded'),'true');
  assert.equal(await start.isVisible(),true,'header button must restore the controls');
  await tap(toggle);
  await open();
  assert.equal(await toggle.getAttribute('aria-expanded'),'true','reopening through Tools must expand the existing capture window');
  assert.equal(await start.isVisible(),true);
  assert.equal(await field.inputValue(),'preserve-settings');
  assert.equal(await panel.count(),1,'reopen must reuse the existing window');
  if(!touch){await toggle.focus();await page.keyboard.press('Space');assert.equal(await start.isVisible(),false);await page.keyboard.press('Enter');assert.equal(await start.isVisible(),true);}
  await panel.locator('[data-dkds-unit-close]').click();
  assert.equal(await panel.count(),0);
  await open();
  assert.equal(await start.isVisible(),true);
  return {width:page.viewportSize().width,touch};
}
(async()=>{
  for(const opts of [{width:1366},{width:860,touch:true}])console.log(await session(p=>verify(p,Boolean(opts.touch)),opts));
})().catch(e=>{console.error(e);process.exitCode=1;});
