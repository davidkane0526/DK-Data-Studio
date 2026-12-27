'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');

// This runner uses a fresh, deleted-on-exit profile, a local-only app origin
// and no native file, user data or instruments. Change the real catalog,
// not its DOM, and verify only the target picker reconciles while open.
async function verify(page){
  const state=await page.evaluate(async()=>{
    const manager=window.DKDSPlugins.manager;
    const wait=async(f,msg)=>{for(let i=0;i<350;i++){if(f())return;await new Promise(r=>setTimeout(r,20));}throw Error(msg);};
    const available=()=>manager.list().filter(p=>p.enabled!==false&&p.pluginType==='workbench');
    await wait(()=>available().some(x=>x.id==='builtin.ter-analysis'&&x.active),'Incomplete test catalog');
    const btn=id=>document.getElementById(id),panel=btn('importPanel'),picker=btn('importTargetOptions');
    btn('openBtn').click();
    const input=id=>[...picker.querySelectorAll('input')].find(el=>el.value===id);
    const chosen=picker.querySelector('input:checked'),id='builtin.ter-analysis';
    if(!chosen||chosen.value===id||!input(id))throw Error('Expected distinct active and optional targets');
    chosen.focus();
    const originalWork=btn('importFileList'),selected=chosen.checked;
    const off=await manager.disable(id);
    try{
      await wait(()=>!input(id),'Disabled target stayed visible');
      if(off.enabled!==false||document.activeElement!==chosen||chosen.checked!==selected)throw Error('Changed focus or selected workspace');
    }finally{await manager.enable(id);}
    await wait(()=>!!input(id),'Re-enabled target missing from open importer');
    const beforeClose={sameInput:input(chosen.value)===chosen,focused:document.activeElement===chosen,selected:chosen.checked===selected,list:btn('importFileList')===originalWork,open:!panel.classList.contains('hidden'),ids:[...picker.querySelectorAll('input')].map(e=>e.value),registry:available().sort((a,b)=>(Number(a.order)||100)-(Number(b.order)||100)||String(a.workspaceTitle||a.name||a.id).localeCompare(b.workspaceTitle||b.name||b.id)).map(p=>p.id)};
    btn('importCloseBtn').click();
    await manager.disable(id);
    try{if(!input(id))throw Error('A hidden import workbench should not repaint on registry activity');
      btn('openBtn').click();if(input(id))throw Error('Reopening must query the current registry');
    }finally{await manager.enable(id);}
    return beforeClose;
  });
  assert.deepEqual(state.ids,state.registry);
  assert(Object.entries(state).filter(([k])=>!['ids','registry'].includes(k)).every(([,v])=>v),JSON.stringify(state));
  console.log('Live import picker: actual late/enabled/disabled registry, stable selection, focus and queue, no hidden repaint PASS');
}
module.exports=verify;if(require.main===module)run(__filename);
