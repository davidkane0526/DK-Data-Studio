'use strict';
// Invoke with DKDS_LAYOUT_TEST=1 electron tools/quality/interface-appearance-electron.cjs.
// The harness uses a disposable partition, blocked network, and real app entry.
const assert=require('node:assert/strict');
module.exports=async function profiles({main,run,waitFor,click,finish,delay,errors,ipcMain,pageFixture}){
  const js=expression=>run(main,expression);
  const visible='[data-dkds-profile]:not([hidden])';
  const selector=id=>visible+' [data-setting-id="'+id+'"]';
  const data='activity/builtin.resonance-workbench/resonance/:mode';
  const ter='activity/builtin.ter-analysis/ter/:mode',pulse='activity/builtin.pulse-analysis/pulse/';
  const prefix='surface/builtin.resonance-workbench/resonance/';
  const physics=prefix+'physics:mode',gate=prefix+'gate-analysis:order',settings='button/builtin.resonance-workbench/resonance/res-settings:mode';
  const left='size/plugin-resonance-canvas-left',bottom='size/plugin-resonance-canvas-bottom',dock='dock/prime%3Acurve-inspector',fold='fold/prime%3Agroup-analysis';
  const set=(id,value)=>js(`(()=>{
    const input=document.querySelector(${JSON.stringify(selector(id))});
    input.closest('details')?.setAttribute('open','');
    if(input.type==='checkbox')input.checked=${JSON.stringify(value)};else input.value=${JSON.stringify(value)};
    for(const name of ['input','change'])input.dispatchEvent(new Event(name,{bubbles:true}));
  })()`);
  const val=id=>js(`document.querySelector(${JSON.stringify(selector(id))}).value`);
  const index=async()=>{
    await click('#manageMenuBtn');
    await waitFor('document.getElementById("interfaceIndexBtn").getClientRects().length');
    assert.equal(await js('[...document.querySelectorAll("#manageMenu>button")].filter(n=>n.textContent.trim().startsWith("界面管理")).length'),1);
    await click('#interfaceIndexBtn');
    await waitFor('!!document.querySelector("[data-interface-hub=overview] [data-setting-id=percent]")');
  };
  const advanced=()=>click('[data-interface-hub-advanced]>summary');
  const entry=async category=>{
    await index();await advanced();
    await click('[data-interface-category='+category+']');
    await waitFor('!!document.querySelector("[data-dkds-profile]:not([hidden]):not([data-interface-hub]) [data-setting-id]")');
  };
  const nav=()=>entry('navigation'),layout=()=>entry('workspace');
  const reset=()=>click('[data-dkds-profile]:not([hidden]) [data-action=reset]');
  const read=()=>js(`(()=>{
    const grid=document.querySelector('#reswinGroupGrid').__dkdsGridController;
    const frame=grid.container.closest('.dkds-plugin-canvas-frame')||document.querySelector('[data-plugin-workspace-owner="builtin.resonance-workbench"] .dkds-plugin-canvas-frame');
    const port=id=>document.querySelector('[data-portable-id="prime:'+id+'"]');
    return {left:frame.__dkdsCanvasSplits.left.size,bottom:frame.__dkdsCanvasSplits.bottom.state.preferredSize,
      dock:port('curve-inspector').dataset.placement,fold:port('group-analysis').classList.contains('is-collapsed'),
      columns:grid.preferredColumns(),ids:[...document.querySelectorAll('#primaryActivityBar .activity-tab')].map(b=>b.dataset.activityId),
      tools:[...document.querySelectorAll('#pluginToolsMenu [data-activity-id]')].map(b=>b.dataset.activityId),
      toolbar:[...document.querySelectorAll('#pluginToolbarAnalysis .plugin-toolbar-btn:not(.plugin-activity-hidden)')].map(b=>b.textContent),
      project:DKDSPresentation.model.project().items};
  })()`);
  const error=()=>waitFor('!!document.querySelector("[data-dkds-profile]:not([hidden]) [role=alert]")');
  const importDraft=async data=>{
    await js(`(()=>{
      const input=document.querySelector('[data-dkds-profile]:not([hidden]) input[type=file]');
      const files=new DataTransfer();files.items.add(new File([${JSON.stringify(JSON.stringify(data))}],'layout.json'));
      input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);await delay(45);
  };
  let exported;
  ipcMain.handle('files:saveText',(_,payload)=>{exported=JSON.parse(payload.content);return true;});
  const exportDraft=async()=>{
    exported=null;await delay(180);
    const selector='[data-profile-action="export"]';
    const [x,y]=await js(`(()=>{
      const b=document.querySelector('${selector}');b.scrollIntoView({block:'center'});
      const r=b.getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)];
    })()`);
    main.focus();
    for(const type of ['mouseMove','mouseDown','mouseUp']){
      main.webContents.sendInputEvent({type,x,y,button:'left',clickCount:1});await delay(45);
    }
    await delay(140);
    if(!exported)console.log('Export diagnostics',await js('document.querySelector("[data-dkds-profile]:not([hidden]) .dkds-settings-body").innerText.slice(0,260)'),x,y,await js('document.elementFromPoint('+x+','+y+').outerHTML.slice(0,155)'));
    assert.ok(exported,'Missing layout export');return exported;
  };
  await waitFor('!DKDSPlugins.startupState().deferredPending');
  await click('#newProjectTabBtn');
  await waitFor('DKDSPresentation.model.project().items.length===2');
  await delay(160);await js('('+pageFixture.toString()+')()');
  const initial=await read(),chart=await js('__displayTest.verify()');
  assert.equal(initial.project.find(p=>p.active).dirty,false);
  await nav();
  assert.equal(await js(`document.querySelector('${selector(data)}').querySelector('[value=overflow]')===null`),true);
  assert.equal(await js(`!!document.querySelector('[data-setting-id*="/data-control:"]')`),false);
  await js(`(()=>{const q=document.querySelector('[data-dkds-profile] input[type=search]');q.value='TER';q.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  assert.equal(await js('document.querySelectorAll("[data-interface-section]:not([hidden])").length'),1);
  await set(ter,'overflow');await finish('cancel');assert.deepEqual(await read(),initial);
  await nav();await set(ter,'overflow');await set(pulse+':mode','pin');await set(pulse+':caption','icon');
  await set(physics,'overflow');await set(gate,1);await set(settings,'pin');
  const file=await exportDraft();
  assert.ok(file.items[ter.split(':')[0]].mode==='overflow');
  await importDraft({...file,schema:7});await error();
  await importDraft({...file,items:{...file.items,'activity/unknown/not-installed/':{mode:'auto',order:1,caption:'auto'}}});await error();
  await reset();assert.equal(await val(ter),'auto');
  await importDraft(file);assert.equal(await val(ter),'overflow');
  await set(gate,4);await click('[data-profile-action=undo]');assert.equal(await val(ter),'auto');assert.equal(await val(gate),'4');
  await importDraft(file);await finish('apply');await delay(180);
  const after=await read();
  assert.equal(after.ids[0],'pulse');assert.ok(!after.ids.includes('ter')&&after.tools.includes('ter'));
  assert.deepEqual(after.toolbar.slice(0,2),['设置','栅压分析']);assert.ok(!after.toolbar.includes('物理机制'));
  assert.equal(await js(`document.querySelector('#primaryActivityBar [data-activity-id="pulse"]').getAttribute('aria-label')`),'脉冲分析');
  assert.equal(await js(`document.querySelector('#primaryActivityBar [data-activity-id="pulse"]').textContent`),'▥');
  await click('#contextOverflowBtn');await waitFor(`[...document.querySelectorAll('.dkds-context-item')].some(b=>b.textContent.includes('物理机制'))`);
  await click('#contextOverflowBtn');await delay(80);
  await layout();
  for(const name of ['browse','plot','monitor','focus']){
    await set('profile',name);assert.ok(Number(await val(left))>0);
  }
  await finish('cancel');assert.deepEqual(await read(),after);
  await layout();await set(left,420);await set(bottom,285);await set('columns','1');await set(dock,'bottom');await set(fold,true);
  await set('name','测试方案');const file2=await exportDraft();
  assert.deepEqual(Object.keys(file2),['schema','owner','activity','layout']);
  await importDraft({...file2,owner:'other'});await error();
  await importDraft({...file2,layout:{...file2.layout,[left]:-1}});await error();
  await reset();await importDraft(file2);assert.equal(await val(left),'420');
  await click('[data-profile-action=undo]');assert.equal(await val(left),'0');
  await importDraft(file2);await set('name','测试方案');
  await js(`window.savedSet=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.includes('Workspace/'))throw new Error('quota');return savedSet.call(this,k,v);};true`);
  await click('[data-dkds-profile]:not([hidden]) [data-action=apply]');await error();
  await js('Storage.prototype.setItem=window.savedSet;true');assert.deepEqual(await read(),after);
  await finish('apply');await delay(260);
  const assertLayout=state=>{
    assert.equal(state.left,420);assert.equal(state.bottom,285);assert.equal(state.columns,1);
    assert.equal(state.dock,'bottom');assert.equal(state.fold,true);
  };
  const saved=await read();assertLayout(saved);assert.deepEqual(initial.project,saved.project);
  assert.deepEqual(await js('__displayTest.verify()'),chart);
  assert.equal(await js(`(()=>{
    const grid=document.querySelector('#reswinGroupGrid').__dkdsGridController;
    const orig=grid.spec.preferredColumns;
    try{grid.spec.preferredColumns=()=>3;return grid.preferredColumns();}finally{grid.spec.preferredColumns=orig;}
  })()`),3);
  await layout();await reset();await finish('apply');await delay(220);assert.deepEqual(await read(),after);
  await layout();await set('profile','saved:0');assert.equal(await val(left),'420');
  await finish('apply');await delay(220);assertLayout(await read());
  const loaded=new Promise(resolve=>main.webContents.once('did-finish-load',resolve));
  main.webContents.reload();await loaded;
  await waitFor('window.DKDSPlugins&&!DKDSPlugins.startupState().deferredPending&&!!document.querySelector("#reswinGroupGrid")');
  await delay(420);
  const restored=await read();assertLayout(restored);assert.deepEqual(restored.ids,after.ids);assert.deepEqual(restored.toolbar,after.toolbar);
  const restoreAll=async()=>{await advanced();await click('[data-interface-reset]');};
  await index();await advanced();
  await js("(()=>{const search=document.querySelector('[data-interface-search]');search.value='停靠';search.dispatchEvent(new Event('input',{bubbles:true}));})()");
  assert.equal(await js("document.querySelectorAll('[data-interface-category]:not([hidden])').length"),1);
  await click('[data-interface-category=workspace]');assert.equal(await val('profile'),'current');await finish('cancel');
  await entry('table');await set('mode','spacious');await finish('apply');
  await entry('status');
  const statusField=await js(`document.querySelector('[data-dkds-profile]:not([hidden]) [data-setting-id$=":visible"]').dataset.settingId`);
  await set(statusField,false);await finish('apply');
  await index();await set('percent',110);await set('density','compact');await finish('apply');
  const globals=()=>js("Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.includes('@core/interface.')&&!k.includes('Workspace/')))");
  const custom=await globals();
  assert.equal(Object.keys(custom).length,4);assert.ok(Math.abs(main.webContents.getZoomFactor()-1.10)<.001);
  await index();await restoreAll();await finish('cancel');assert.deepEqual(await globals(),custom);
  await index();await restoreAll();
  await js(`window.savedRemove=Storage.prototype.removeItem;Storage.prototype.removeItem=function(k){if(k.endsWith('.statusBar'))throw new Error('denied');return savedRemove.call(this,k);};true`);
  await click('[data-dkds-profile]:not([hidden]) [data-action=apply]');await error();
  await js('Storage.prototype.removeItem=window.savedRemove;true');assert.deepEqual(await globals(),custom);
  assert.ok(Math.abs(main.webContents.getZoomFactor()-1.10)<.001);
  await finish('apply');await delay(260);assert.deepEqual(await globals(),{});
  assert.ok(Math.abs(main.webContents.getZoomFactor()-1)<.001);assertLayout(await read());
  await layout();await set('profile','saved:0');await set('remove',true);await finish('apply');
  assertLayout(await read());await layout();assert.equal(await js('!!document.querySelector("[value=\'saved:0\']")'),false);
  await reset();await finish('apply');await nav();await reset();await finish('apply');
  await delay(200);const final=await read();
  for(const key of ['left','bottom','fold','columns','dock','ids','tools','toolbar'])assert.deepEqual(final[key],initial[key],key);
  assert.deepEqual(errors,[]);
  console.log('Workspace layout PASS',JSON.stringify({ids:after.ids,tools:after.tools,toolbar:after.toolbar,restored:restored.left,
    columns:restored.columns,export:chart.fixed.slice(0,2),presets:4,projectStable:true,reset:true}));
};
