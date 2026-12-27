'use strict';
// Exercise shipped controls through the real UI and file-input bridge. No native
// files, plugin enable/disable, host API overrides or instrument calls.
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');

async function verify(page){
  await page.size(1280,800);
  const states=()=>page.evaluate(()=>['importCheckAllBtn','importInvertBtn','importUncheckAllBtn','importRemoveBtn'].map(id=>document.getElementById(id).disabled));
  await page.evaluate(()=>document.getElementById('openBtn').click());
  assert.deepEqual(await states(),[true,true,true,true],'Empty queue cannot select, invert, clear or remove');
  const imported=await page.evaluate(async()=>{
    const wait=async f=>{for(let i=0;i<400;i++){if(f())return;await new Promise(r=>setTimeout(r,15));}throw Error('Local file picker did not mount/parse three CSV fixtures');};
    await wait(()=>window.DKDSPlugins?.manager?.list().some(x=>x.id==='builtin.flexible-import'&&x.active));
    document.getElementById('openBtn').click();
    // Exercise the same Choose files click and change handler as a user's
    // browser picker; cancel its native default and hand it in-memory Files.
    const cancelChooser=e=>{if(e.target.matches?.('input[type=file]'))e.preventDefault();};
    document.addEventListener('click',cancelChooser,true);
    try{document.getElementById('importChooseFilesBtn').click();}finally{document.removeEventListener('click',cancelChooser,true);}
    const chooser=document.querySelector('input[type=file][multiple]:not([id])'),dt=new DataTransfer();
    for(const name of ['one.csv','two.csv','three.csv'])dt.items.add(new File(['V,I\n0,0\n1,1e-9'],name,{type:'text/csv'}));
    if(!chooser)throw Error('The Choose files button did not mount the native file input');
    chooser.files=dt.files;chooser.dispatchEvent(new Event('change',{bubbles:true}));
    const host=document.getElementById('importFileList');
    await wait(()=>host.children.length===3&&!host.textContent.includes('读取中')&&!document.getElementById('importCommitBtn').disabled);
    return [...host.children].map(row=>{
      const n=row.querySelector('input[type=checkbox]'),lab=n?.labels?.[0],name=document.getElementById(n?.getAttribute('aria-labelledby')),
        r=lab?.getBoundingClientRect(),mark=n.getBoundingClientRect();
      return {unit:lab?.dataset.dkdsUnitTemplate||null,name:name?.textContent||lab?.textContent.trim()||null,box:[r?.width||0,r?.height||0],native:mark.width,checked:n.checked};
    });
  });
  assert.deepEqual(await states(),[true,false,false,false],'All staged files are initially checked');
  assert.deepEqual(imported.map(r=>r.name),['one.csv','two.csv','three.csv'],'Each native checkbox must announce its file: '+JSON.stringify(imported));
  assert.deepEqual(await page.axNames('#importFileList input[type=checkbox]'),['one.csv','two.csv','three.csv']);
  for(const row of imported){
    assert.equal(row.unit,'check-v2','Use a mounted Check, not just a styled div');
    assert(row.checked&&row.box.every(n=>n>=30)&&row.native<row.box[0],'The real click label must meet the platform target without inflating the native glyph: '+JSON.stringify(row));
  }
  const gestures=await page.evaluate(()=>{
    const rows=()=>[...document.querySelectorAll('#importFileList .import-file-item')],check=n=>rows()[n].querySelector('input'),values=()=>rows().map(r=>r.querySelector('input').checked);
    const click=(node,mod={})=>node.dispatchEvent(new MouseEvent('click',{view:window,bubbles:true,cancelable:true,...mod}));
    click(rows()[1].querySelector('.import-file-name'));const preview=rows()[1].classList.contains('active')&&values().every(Boolean);
    click(rows()[0].querySelector('.import-file-name'),{ctrlKey:true});const ctrl=values();
    click(check(2),{shiftKey:true});const range=values();
    click(rows()[1].querySelector('.import-file-name'),{metaKey:true});const meta=values();
    check(2).focus();return {preview,ctrl,range,meta,focused:document.activeElement===check(2)};
  });
  assert.deepEqual(gestures,{preview:true,ctrl:[false,true,true],range:[false,false,false],meta:[false,true,false],focused:true});
  await page.press('Space');
  const keyboard=await page.evaluate(()=>{
    const n=document.querySelectorAll('#importFileList input')[2];
    return {checked:n.checked,focus:document.activeElement===n,accepted:document.getElementById('importGlobalSummary').textContent.includes('2/3')};
  });
  assert.deepEqual(keyboard,{checked:true,focus:true,accepted:true},'Space retains the same file focus after redraw');
  // A trusted tap in label padding must toggle exactly once and must not leak
  // into the row's separate plain-click / Ctrl / Shift selection behavior.
  const hit=await page.evaluate(()=>{
    const n=document.querySelector('#importFileList input'),lab=n.labels[0];
    n.addEventListener('click',e=>{window.hostFileTouch=e.isTrusted;},{once:true});
    const r=lab.getBoundingClientRect(),x=r.left+2,y=r.top+2,mark=n.getBoundingClientRect();
    return {x,y,label:lab.contains(document.elementFromPoint(x,y)),outside:x<mark.left||x>mark.right||y<mark.top||y>mark.bottom};
  });
  assert(hit.label&&hit.outside);await page.tap(hit.x,hit.y);
  assert.deepEqual(await page.evaluate(()=>[window.hostFileTouch,document.querySelector('#importFileList input').checked]),[true,true]);
  await page.coarse(true);await page.size(390,800);
  const touch=await page.evaluate(()=>({pointer:window.DKDSPlatform.profile.pointer,targets:[...document.querySelectorAll('#importFileList input')].map(n=>{
    const r=n.labels[0].getBoundingClientRect();return [r.width,r.height,n.getBoundingClientRect().width];})}));
  assert.equal(touch.pointer,'coarse');assert(touch.targets.every(([w,h,mark])=>w>=44&&h>=44&&mark<w),'Coarse pointer labels: '+JSON.stringify(touch));
  await page.evaluate(()=>document.getElementById('importUncheckAllBtn').click());
  assert.deepEqual(await states(),[false,false,true,false],'Unchecked preview is removable; clear-selection is not actionable');
  await page.evaluate(()=>document.querySelector('#importFileList input').click());
  assert.deepEqual(await states(),[false,false,false,false],'Mixed queue offers all four actions');
  await page.evaluate(()=>{for(let i=0;i<3;i++)document.getElementById('importRemoveBtn').click();});
  assert.deepEqual(await states(),[true,true,true,true],'Last removal restores empty-queue semantics');
  console.log('Mounted import: 3 named Check Units, real file input pipeline, preview/Ctrl/Meta/Shift, Space focus retention and trusted label-edge touch PASS');
}
module.exports=verify;
if(require.main===module)run(__filename);
