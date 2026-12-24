'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');
async function verify(page){
  const o=await page.evaluate(async()=>{
    const wait=async(f,msg)=>{for(let i=0;i<350;i++){if(f())return;await new Promise(r=>setTimeout(r,20));}throw Error(msg);};
    const btn=id=>document.getElementById(id),label=e=>e?.getAttribute('aria-label')||[...(e?.labels||[])].map(x=>x.textContent.trim()).join(' ')||'';
    await wait(()=>btn('projectTabs')?.querySelector('[role=tab]'),'Project not open');
    const logo=document.querySelector('.topbar .brand-mark'),logoStyle=getComputedStyle(logo),logoRect=logo.getBoundingClientRect();
    if(logoStyle.backgroundColor!=='rgba(0, 0, 0, 0)'||logoStyle.boxShadow!=='none'||logoStyle.borderTopWidth!=='0px'||logoStyle.borderTopLeftRadius!=='0px')throw Error('Titlebar logo must use its original artwork without a background, border, radius or shadow');
    if(logoRect.width!==26||logoRect.height!==26||logoStyle.paddingTop!=='1px'||logo.getAttribute('aria-hidden')!=='true')throw Error('Titlebar logo must retain its 26px geometry, artwork inset and decorative semantics');
    const tab=btn('projectTabs').querySelector('[role=tab]'),close=tab.querySelector('button'),project={title:tab.querySelector('.project-tab-title').textContent,tab:label(tab),close:label(close),size:Math.round(close.getBoundingClientRect().height)};
    btn('manageMenuBtn').click();btn('pluginManagerBtn').click();
    await wait(()=>btn('pluginManagerPage').getClientRects().length>0&&btn('pluginManagerList').querySelector('.plugin-manager-card'),'Plugin Manager not mounted');
    const cards=[...btn('pluginManagerList').querySelectorAll('.plugin-manager-card')],search=label(btn('pluginManagerSearch')),themes=[],supers=[],switches=[];
    for(const c of cards){
      const title=c.querySelector('h3').textContent.trim(),theme=c.querySelector('.plugin-theme-profile-select'),superBtn=c.querySelector('.plugin-super-selector');
      if(theme)themes.push({title,name:label(theme)});
      if(superBtn)supers.push({title,name:label(superBtn)});
      for(const n of c.querySelectorAll('.plugin-enable-switch,.plugin-prewarm-switch')){const rect=n.getBoundingClientRect();if(!switches.some(x=>x[0]===n.className))switches.push([n.className,Math.round(rect.width),Math.round(rect.height)]);}
    }
    return {project,search,themes,supers,switches,cards:cards.length};
  });
  o.axTheme=await page.axNames('#pluginManagerList .plugin-theme-profile-select');
  o.axSuper=await page.axNames('#pluginManagerList .plugin-super-selector');
  o.axSearch=await page.axNames('#pluginManagerSearch');
  await page.coarse(true);await page.size(390,800);
  const touch=await page.evaluate(()=>({pointer:window.DKDSPlatform.profile.pointer,labels:[...document.querySelectorAll('#pluginManagerList .plugin-card-switches>label')].map(n=>{
    const r=n.getBoundingClientRect();return [r.width,r.height];})}));
  await page.coarse(false);await page.size(1280,800);
  o.axClose=await page.axNames('#projectTabs .project-tab-close');
  o.axTab=await page.axNames('#projectTabs [role=tab]');
  o.settings=await page.evaluate(async()=>{
    const btn=id=>document.getElementById(id);
    // Open the same host menu entry as the user; advanced search must be a
    // genuinely visible named control, not a matching string in a template.
    btn('pluginManagerPage').querySelector('.analysis-page-close').click();
    btn('manageMenuBtn').click();btn('interfaceIndexBtn').click();
    for(let i=0;i<350&&!document.querySelector('[data-interface-hub="overview"]')?.getClientRects().length;i++)await new Promise(r=>setTimeout(r,20));
    const hub=document.querySelector('[data-interface-hub="overview"]'),details=hub.querySelector('[data-interface-hub-advanced]');
    if(!details.open)details.querySelector('summary').click();
    const input=hub.querySelector('[data-interface-search]');
    return {name:input?.getAttribute('aria-label'),visible:!!input?.getClientRects().length};
  });
  const failures=[];
  if(touch.pointer!=='coarse'||!touch.labels.length||touch.labels.some(([w,h])=>Math.min(w,h)<44))failures.push('Coarse plugin switch labels need a 44 px hit area');
  if(o.axTab[0]!==o.project.title||!o.axClose[0]?.includes(o.project.title)||!o.axClose[0]?.includes('关闭项目'))failures.push('The project tab and close command need distinct project-specific names');
  if(!o.search||!o.axSearch[0])failures.push('Plugin search requires a persistent name');
  if(!o.themes.length||o.themes.some((row,i)=>!o.axTheme[i]?.includes(row.title)||!o.axTheme[i]?.includes('主题配置')))failures.push('Theme selection must identify its plugin');
  if(!o.supers.length||o.supers.some((row,i)=>!o.axSuper[i]?.includes(row.title)||!o.axSuper[i]?.includes('主界面')))failures.push('The icon-only main-workspace selector must identify its action and plugin');
  if(o.switches.some(x=>x[2]<30))failures.push('Clickable switch labels must meet the fine-pointer target; track glyphs can remain compact');
  if(!o.settings.visible||!o.settings.name)failures.push('Mounted Settings advanced search must remain visible and named');
  assert.deepEqual(failures,[],JSON.stringify({failures,observed:o,touch}));
  console.log('Mounted host: '+o.cards+' plugin cards, '+o.themes.length+' theme selects, '+o.supers.length+' main-workspace controls; accessible names, actual fine/coarse switch targets, compact project tab and Settings PASS');
}
module.exports=verify;if(require.main===module)run(__filename);
