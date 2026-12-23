'use strict';
// This test exercises the shipped host surface through the AI → Tasks entry,
// not plugin manifests, a hand-built gallery, or inspection of JS strings.
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');

async function verify(page){
  await page.size(1280,800);
  const before=await page.evaluate(async()=>{
    const wait=async f=>{for(let i=0;i<180;++i){const v=f();if(v)return v;await new Promise(r=>setTimeout(r,15));}throw Error('AI memory dialog did not finish mounting');};
    const launcher=await wait(()=>document.querySelector('.dkai-status'));
    launcher.click();await new Promise(r=>setTimeout(r,120));
    const trigger=document.getElementById('dkaiMemory');trigger.focus();trigger.click();
    const dialog=await wait(()=>document.getElementById('dkdsAiWorkspace'));
    const box=dialog.querySelector('[role=dialog]'),find=k=>dialog.querySelector('[data-ai-action="'+k+'"]');
    const t=dialog.querySelector('[role=tablist]'),panel=dialog.querySelector('[role=tabpanel]');
    const search=dialog.querySelector('input[type=search]'),perm=dialog.querySelector('footer input[type=checkbox]');
    return {shell:box?.getAttribute('aria-label'),count:dialog.querySelectorAll('[data-dkds-unit-template]').length,
      tabs:!!t&&['notes','tasks'].every(k=>t.contains(find(k)))&&!t.contains(find('new-note')),
      relationships:!!panel&&find('notes')?.getAttribute('aria-controls')===panel.id&&panel.getAttribute('aria-labelledby')===find('notes').id,
      tabUnit:!!t?.closest('[data-dkds-unit-template="tabs-v2"]'),pressed:find('notes')?.getAttribute('aria-selected'),
      owned:!!search?.closest('[data-dkds-unit-template="field-v2"]')&&!!search?.labels?.length&&
        ['new-note','export','copy','save-project'].every(k=>find(k)?.matches('button[data-dkds-unit-template="action-v2"]')),
      empty:!!panel?.querySelector('[data-dkds-unit-template="empty-state-v2"]')&&!dialog.querySelector('.dkds-action-row'),
      unchecked:!!perm&&!perm.checked&&!!perm.closest('[data-dkds-unit-template="check-v2"]')&&!!document.getElementById(perm.getAttribute('aria-describedby')),
      disabled:find('export').disabled&&find('copy').disabled};
  });
  assert.equal(before.shell,'项目记忆与任务');assert.ok(before.count>0,'Mounted host must actually use public Units');
  for(const k of ['tabs','tabUnit','relationships','owned','empty','unchecked','disabled'])assert.equal(before[k],true,k);
  assert.equal(before.pressed,'true');
  for(const width of [1280,360,320]){
    await page.size(width,720);
    for(const mode of ['dark','light']){
      const data=await page.evaluate(async mode=>{
        window.DKDSTheme.set(mode);await new Promise(r=>setTimeout(r,50));
        const dialog=document.getElementById('dkdsAiWorkspace'),panel=dialog.querySelector('.dkds-dialog-body'),
          footer=dialog.querySelector('footer'),rect=n=>n.getBoundingClientRect();
        const box=rect(dialog.querySelector('.dkds-dialog')),tab=rect(dialog.querySelector('[role=tablist]').parentElement);
        return {body:panel.scrollWidth-panel.clientWidth,footer:footer.scrollWidth-footer.clientWidth,x:box.x,right:box.right,v:innerWidth,
          width:box.width,tab:tab.width,aligned:getComputedStyle(dialog.querySelector('[aria-label="所选记录"]')).alignItems,heights:[...dialog.querySelectorAll('[data-ai-action]')]
            .filter(n=>n.dataset.aiAction!=='close').map(n=>rect(n).height)};
      },mode);
      assert(data.body<=1&&data.footer<=1&&data.x>=-1&&data.right<=data.v+1,'No horizontal clipping: '+JSON.stringify(data));
      assert.equal(data.aligned,'center','Selection count and controls must center on the same line');
      assert(data.tab<data.width*.55,'The compact navigation rail must stop after its tabs');
      assert(data.heights.every(h=>h>=29),'No compressed controls: '+JSON.stringify(data.heights));
    }
  }
  await page.size(1280,800);
  const workflow=await page.evaluate(async()=>{
    const d=document.getElementById('dkdsAiWorkspace'),a=k=>d.querySelector('[data-ai-action="'+k+'"]');
    const click=k=>{const node=a(k);if(!node)throw Error('Missing '+k+'; current dialog: '+d.innerText);node.click();};
    const delay=()=>new Promise(r=>setTimeout(r,40));
    a('notes').focus();a('notes').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));await delay();
    const roving=document.activeElement===a('tasks')&&a('tasks').tabIndex===0&&a('notes').tabIndex===-1&&a('tasks').getAttribute('aria-selected')==='true';
    const tasks=!!a('new-job')&&!a('copy')&&a('export').disabled;
    click('new-job');await delay();const taskName=d.querySelector('input[maxlength="180"]');const newJob=!!taskName&&taskName.labels?.[0].textContent==='任务名称';
    const cancel=[...d.querySelectorAll('button')].find(n=>n.textContent==='取消');cancel.focus();cancel.click();await delay();
    const formFocus=document.activeElement===a('new-job');
    click('notes');click('new-note');await delay();
    const area=d.querySelector('textarea');const editor=!!area&&area===document.activeElement&&!!area.closest('[data-dkds-unit-template="field-v2"]');
    area.value='Fixture note Alpha';click('save-note');await delay();
    const details=[...d.querySelectorAll('details')].find(n=>n.querySelector('summary').textContent.includes('Fixture note Alpha'));
    const privateByDefault=details.textContent.includes('仅本地');details.open=true;
    const chosen=details.querySelector('input[type=checkbox]');if(!chosen)throw Error('Record has no selection control: '+details.outerHTML.slice(0,1000));chosen.click();await delay();
    const enabled=!a('export').disabled&&!a('copy').disabled,filter=d.querySelector('input[type=search]');
    filter.value='No matching beta';filter.dispatchEvent(new Event('input',{bubbles:true}));await delay();
    const filtered=!!d.querySelector('[data-dkds-unit-template="empty-state-v2"]')&&!a('export').disabled&&d.textContent.includes('没有匹配的记录');
    filter.value='';filter.dispatchEvent(new Event('input',{bubbles:true}));await delay();
    const record=[...d.querySelectorAll('details')].find(n=>n.textContent.includes('Fixture note Alpha'));record.open=true;
    const restored=record.querySelector('input[type=checkbox]').checked;record.querySelector('input[type=checkbox]').click();
    const disabled=a('export').disabled&&a('copy').disabled&&d.querySelector('footer input').checked===false;
    a('notes').focus();a('notes').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await delay();
    const closed=!d.isConnected,focus=document.activeElement===document.getElementById('dkaiMemory');
    if(!focus)throw Error('Focus did not return to launcher: '+document.activeElement.id+' sourceVisible='+document.getElementById('dkaiMemory').getClientRects().length);
    return {roving,tasks,newJob,formFocus,editor,privateByDefault,enabled,filtered,restored,disabled,closed,focus};
  });
  for(const [key,val] of Object.entries(workflow))assert.equal(val,true,key);
  console.log('Mounted AI memory/task host Unit gate PASS (6 renderer sizes/themes, actual selection/search/tab/focus/private-by-default paths)');
}
module.exports=verify;
if(require.main===module)run(__filename);
