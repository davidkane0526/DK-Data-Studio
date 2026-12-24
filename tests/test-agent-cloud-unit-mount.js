'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');
const vm=require('node:vm'),fs=require('node:fs');const read=p=>fs.readFileSync(p,'utf8');
async function verifyPairingUnavailable(){
 let mod;const ctx=vm.createContext({window:{DKDSPluginModules:{define:(_a,_b,m)=>{mod=m}}},console});
 vm.runInContext(read('src/plugins/connectivity-center/agent-settings.js'),ctx);
 assert(!/dkaiPeer|设备配对连接/.test(mod.privateMcpMarkup));assert.match(mod.privateMcpMarkup,/dkaiMcpPrivateUrl/);assert.equal(mod.mountPeer,undefined);
 const elements=new Map(),ids=[],calls=[],$=id=>{ids.push(id);assert(!id.startsWith('#dkaiPeer'));if(!elements.has(id))elements.set(id,{value:'',classList:{remove(){},toggle(){}},disabled:false});return elements.get(id)};
 const base={presetId:'openai',model:'fixture',endpoint:'https://example.invalid',accessMode:'full'};
 const connectivity={agent:{loadSettings:()=>base,getSecret:async()=>'',saveSettings:x=>(calls.push('save'),x),setSecret:async()=>{calls.push('secret');}},mcp:{privateServe:true,loadSettings:()=>({token:'fixture-token'}),pairedPeer:async()=>{throw Error('pairing RPC must never run')}}};
 const controller=mod.mount({$,dom:{on(){}},setText(){},setBusy:async(_id,fn)=>fn(),connectivity,presetById:()=>({id:'openai',provider:'openai'}),fillPreset(){},targetChanged(){},refreshMcp:async()=>{calls.push('mcp');},refreshAiStatus:async()=>{calls.push('ai');},resetHealth(){},copyText:async()=>{}});
 await controller.load();assert.equal($('#dkaiModel').value,'fixture');assert.equal($('#dkaiMcpToken').value,'fixture-token');assert.deepEqual(calls,['mcp']);
 await controller.save();assert.deepEqual(calls,['mcp','save','secret','ai']);assert(!ids.some(id=>id.startsWith('#dkaiPeer')));
}
module.exports=async function verify(page){
  await verifyPairingUnavailable();
  await page.evaluate(async()=>{
    const agent=DKDSConnectivity.agent;
    const p=agent.presets().find(x=>x.id==='openai');
    agent.saveSettings({...p,presetId:p.id,model:p.models[0]});
    window.testProviderCalls=[];
    electronAPI.agentProviderRequest=()=>{testProviderCalls.push('request');throw Error('fixture cannot contact a provider');};
    document.querySelector('.dkai-status').click();
    await new Promise(r=>setTimeout(r,50));
  });
  for(const width of [1280,360,320]){
    await page.size(width,width<480?720:800);
    const collapsed=await page.evaluate(()=>{
      const area=document.querySelector('#dkaiAdvanced'),details=area.querySelector('details'),summary=details.querySelector('summary');
      document.querySelector('#dkaiChatSettings').click();
      const settings=document.querySelector('.dkai-settings-body'),text=settings.textContent;
      const result={closed:!details.open,compact:details.getBoundingClientRect().width<area.clientWidth-8,
        clickable:summary.getBoundingClientRect().height>=30,placeholder:document.querySelector('#dkaiInput').placeholder,
        text,pairingAbsent:!settings.querySelector('[id^="dkaiPeer"]'),privateHelp:settings.querySelector('#dkaiMcpPrivate .dkai-help')?.textContent||'',
        controls:['dkaiPreset','dkaiModel','dkaiEndpoint','dkaiKey','dkaiAccess','dkaiMcpToken','dkaiMcpPrivateUrl','dkaiMcpStart','dkaiMcpStop','dkaiGrantRuns','dkaiGrantMinutes','dkaiGrantStart','dkaiGrantStop'].every(id=>!!document.getElementById(id))};
      document.querySelector('#dkaiSettingsClose').click();return result;
    });
    assert(collapsed.closed&&collapsed.compact&&collapsed.clickable,width+': closed disclosure must be compact, not a full-width strip');
    assert(['发送消息','Send a message'].includes(collapsed.placeholder));
    // Electron retains the actionable private-Serve prerequisites; only the redundant registry summary is removed.
    assert(collapsed.privateHelp.includes('127.0.0.1:8766')&&collapsed.privateHelp.includes('32'),'Electron private MCP setup prerequisites remain available');
    assert(!/AI Agent 与 MCP 共用 Studio Kernel Registry|The AI agent and MCP share the Studio Kernel Registry/.test(collapsed.text),'redundant registry summary must remain absent');
    assert(collapsed.pairingAbsent,'DKTS peer status entry must not be mounted');
    assert(collapsed.controls,'configuration and measurement-authorization controls remain');
  }
  await page.evaluate(()=>document.querySelector('#dkaiAdvanced details>summary').click());
  for(const width of [1280,360,320]){
    await page.size(width,width<480?720:800);
    for(const theme of ['dark','light']){
      const snap=await page.evaluate(async theme=>{
        DKDSTheme.set(theme);await new Promise(r=>setTimeout(r,180));
        const el=document.querySelector('#dkaiAdvanced'),s=el.querySelector('select');
        const checks=[...el.querySelectorAll('input[type=checkbox]')].map(n=>{
          const lab=n.closest('label'),r=lab.getBoundingClientRect();
          return {name:n.name,hidden:!!lab.closest('[hidden]'),unit:lab.dataset.dkdsUnitTemplate||'',h:r.height,text:lab.textContent,checked:n.checked};
        });
        const f=s.closest('[data-dkds-unit-template=field-v2]'),l=s.labels[0],sr=s.getBoundingClientRect(),lr=l.getBoundingClientRect();
        const summary=el.querySelector('details>summary'),dr=summary.getBoundingClientRect();
        const composer=document.querySelector('#dkaiInput').getBoundingClientRect();
        return {theme:document.documentElement.dataset.dkdsTheme,checks,field:!!f&&f.contains(l),associated:!!s.id&&l.htmlFor===s.id,
          unit:summary.parentElement.dataset.dkdsUnitTemplate||'',summaryH:dr.height,selectH:sr.height,
          labelAligned:lr.right<=sr.left+1&&sr.left-lr.right<16&&Math.abs(lr.y+lr.height/2-sr.y-sr.height/2)<4,
          options:[...s.options].map(o=>o.value),selected:s.value,readableWithoutScrolling:el.scrollHeight<=el.clientHeight+1,
          fits:el.scrollWidth<=el.clientWidth+1&&composer.width>60&&composer.right<=innerWidth+1&&composer.bottom<=innerHeight+1};
      },theme);
      const label=theme+' '+width;
      assert.equal(snap.theme,theme);
      assert(snap.checks.every(x=>x.unit==='check-v2'),label+': cloud choices must actually mount Check Units: '+JSON.stringify(snap.checks));
      assert.deepEqual(snap.checks.map(x=>x.name),['compute','schema','stream','background','resume']);
      assert(snap.checks.every(x=>x.text&&!x.checked));assert(snap.checks.find(x=>x.name==='resume').hidden);
      assert(snap.checks.filter(x=>!x.hidden).every(x=>x.h>=32),label+': the associated Check label, not only its grid track, must be clickable over 32px');
      assert(snap.field&&snap.associated&&snap.labelAligned,label+': one labeled Field must own the token selector');
      assert.equal(snap.unit,'section-v2');assert(snap.summaryH>=30&&snap.selectH>=30,label+': standard disclosure and field geometry');
      assert.deepEqual(snap.options,['1024','4096','8192','16384']);assert.equal(snap.selected,'4096');assert(snap.readableWithoutScrolling,label+': initial policy and log must fit at a normal viewport height');assert(snap.fits,label+': options and composer fit the real viewport');
    }
  }
  for(const [w,h] of [[680,300],[320,340]]){
    await page.size(w,h);
    const short=await page.evaluate(async()=>{
      const area=document.querySelector('#dkaiAdvanced'),input=document.querySelector('#dkaiInput'),send=document.querySelector('#dkaiSend');
      area.querySelector('summary').focus();area.scrollTop=0;
      const last=[...area.querySelectorAll('summary')].at(-1);
      last.focus();await new Promise(r=>setTimeout(r,95));
      const rect=area.getBoundingClientRect(),tail=last.getBoundingClientRect();
      const popup=document.querySelector('.dkai-chat').getBoundingClientRect();
      const visible=n=>{const r=n.getBoundingClientRect(),at=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return n.contains(at)&&r.height>0&&r.top>=popup.top&&r.bottom<=Math.min(innerHeight,popup.bottom)+1&&r.right<=innerWidth+1;};
      return {viewport:area.clientHeight,total:area.scrollHeight,scrolls:area.scrollHeight>area.clientHeight+1,tail:document.activeElement===last&&tail.bottom<=rect.bottom+1&&tail.top>=rect.top-1,compose:visible(input)&&visible(send)};
    });
    console.log('Short viewport '+w+'x'+h+': '+short.viewport+'px scroll area / '+short.total+'px content');
    assert(short.viewport>=68&&short.scrolls&&short.tail&&short.compose,w+'x'+h+': short viewport must scroll only options and keep Send reachable: '+JSON.stringify(short));
  }
  await page.size(320,720);
  // Tap the far edge of the actual label, well outside the native square. A
  // trusted touch through Chromium ensures the enlarged area really toggles.
  const hit=await page.evaluate(()=>{
    const n=document.querySelector('#dkaiAdvanced input[name=compute]'),lab=n.closest('label');lab.scrollIntoView({block:'nearest'});
    const r=lab.getBoundingClientRect(),x=r.right-6,y=r.bottom-6;
    n.addEventListener('click',e=>{window.fixtureTouched=e.isTrusted;},{once:true});
    return {x,y,owned:lab.contains(document.elementFromPoint(x,y))};
  });
  assert(hit.owned,'Check label must own its far hit point');await page.tap(hit.x,hit.y);
  assert.deepEqual(await page.evaluate(async()=>{await new Promise(r=>setTimeout(r,100));return [!!window.fixtureTouched,document.querySelector('#dkaiAdvanced input[name=compute]').checked];}),[true,true]);
  const behavior=await page.evaluate(()=>{
    const mount=document.createElement('div');document.querySelector('#dkaiAdvanced').append(mount);
    const ctrl=DKDSConnectivity.agent.renderAdvancedControls(mount,{});
    try{
      const before=ctrl.options();const check=n=>mount.querySelector('input[name='+n+']');
      check('stream').click();check('background').click();const after=ctrl.options();
      const s=mount.querySelector('select');s.value='8192';const tokens=ctrl.options().maxOutputTokens;
      ctrl.present({provider:'Example',model:'fixture',status:'completed',usage:{input:2,output:3},resume:{id:'fixture'},files:[]});
      const receipt=mount.querySelector('[role=status]').textContent;check('resume').click();const resume=ctrl.options().resume?.id;
      ctrl.reset();const cleared=ctrl.options();
      const stop=electronAPI.agentProviderRequest;delete electronAPI.agentProviderRequest;
      const unavailable=ctrl.options();const unavailableHidden=check('compute').closest('[hidden]')!==null;electronAPI.agentProviderRequest=stop;
      return {before:before.active,after:[after.stream,after.background],tokens,receipt,resume,cleared:cleared.active||cleared.maxOutputTokens!==4096,
        unavailable:unavailable.active,unavailableHidden,calls:window.testProviderCalls};
    }finally{ctrl.dispose();mount.remove();}
  });
  assert.equal(behavior.before,false);assert.deepEqual(behavior.after,[false,true]);assert.equal(behavior.tokens,8192);
  assert.match(behavior.receipt,/2 \/ 输出 3/);assert.equal(behavior.resume,'fixture');assert.equal(behavior.cleared,false);
  assert.equal(behavior.unavailable,false);assert(behavior.unavailableHidden);assert.deepEqual(behavior.calls,[]);
  console.log('Cloud host Unit gate: actual production mount, 320/360/1280 × dark/light, clickable labels, linked Field, disclosure, retained drafts/options and zero Provider calls.');
};
if(require.main===module)run(__filename);
