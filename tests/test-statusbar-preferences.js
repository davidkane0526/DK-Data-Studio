'use strict';
const assert=require('node:assert/strict');
const base='../src/core/plugins/kernel/modules/';
class Node {
  constructor(){
    this.children=[];this.dataset={};this.attributes={};this.handlers={};
    const classes=new Set();
    this.classList={toggle:(key,on)=>on?classes.add(key):classes.delete(key),contains:key=>classes.has(key)};
  }
  remove(){if(this.parentElement)this.parentElement.children.splice(this.parentElement.children.indexOf(this),1);this.parentElement=null;}
  appendChild(node){node.remove();this.children.push(node);node.parentElement=this;}
  append(...nodes){for(const node of nodes)this.appendChild(node);}
  matches(selector){return selector==='.plugin-status-item'&&this.className.includes('plugin-status-item');}
  addEventListener(type,fn){this.handlers[type]=fn;}
  toggleAttribute(key,on){if(on)this.setAttribute(key,'');else this.removeAttribute(key);}
  setAttribute(key,value){this.attributes[key]=value;}
  removeAttribute(key){delete this.attributes[key];}
}
const left=new Node(),right=new Node();
global.document={createElement:()=>new Node(),querySelector:selector=>selector==='#statusBarPluginLeft'?left:right};
global.window={addEventListener(){}};
global.__DKDS_HOST_KIND__='web';
const storage=new Map([['application.data','preserve'],['dkds.plugin.state.preferences.v1','{"other":true}']]);
const storageKey='dkds.ui.layout.v6.settings.v1.@core/interface.statusBar';
let writable=true,writes=0;
global.localStorage={
  getItem:k=>storage.get(k)??null,
  setItem(k,v){assert.equal(k,storageKey);if(!writable)throw new Error('quota');writes++;storage.set(k,v);},
  removeItem(k){assert.equal(k,storageKey);if(!writable)throw new Error('quota');writes++;storage.delete(k);}
};
const {SettingsRegistry}=require('../src/core/ui/modules/dialog/settings');
window.DKDSUI={SettingsRegistry};
const {addStatusBarItem,statusRegistrar,statusBar,registerProjectSlice,serializeProject}=require(base+'project/status');
const {state,definitions,bundledDefinitions}=require(base+'context');
const p=statusBar.preferences;
const {eventOn}=require(base+'events/history');
window.DKDSPlugins={statusBar};
const presentation=require('../src/core/ui/modules/presentation/presenters');
const key='sample.a/item';
const spec={id:'item',label:'Indicator',order:40,side:'right',management:{name:'Indicator',role:'indicator',side:true,order:true,visible:true}};
const change=(row,id=key)=>p.apply({schema:1,items:{[id]:row}});
const resolved=(id='sample.a')=>statusBar.list().find(r=>r.pluginId===id)?.value;
const displayed=(host,id='sample.a')=>{
  const model=presentation.present(host);
  return (host==='mobile'?model.statusItems:model.status.items).find(r=>r.pluginId===id);
};
const controller=(name,extra)=>addStatusBarItem(name,{...spec,...extra});
const observed=[];
eventOn('status:changed',event=>observed.push(event));
async function main(){
  // Window capture shortcuts must not steal keys from the status editor,
  // including when focus is on a button rather than a text input.
  const {shortcutHub}=require('../src/core/ui/modules/foundation/shortcuts');
  const {registerContribution}=require(base+'registry');
  global.DKDSStyleGate={};
  const {dispatchPluginShortcut}=require(base+'shortcuts/menu');
  delete global.DKDSStyleGate;
  for(const keyName of ['Escape','Delete','ArrowLeft']){
    let hits=0;
    const testEvent=inside=>({
      key:keyName,target:{tagName:'BUTTON',closest:s=>inside&&s==='.dkds-settings-overlay[data-dkds-profile]'?{}:null},
      preventDefault(){},stopImmediatePropagation(){},stopPropagation(){}
    });
    const off=shortcutHub.register('sample','test-profile',{chord:keyName,handler:()=>{hits++;}});
    const remove=registerContribution('sample','ui.shortcuts','test-profile',{match:()=>true,handler:()=>{hits++;}});
    try{
      shortcutHub.handle(testEvent(true));dispatchPluginShortcut(testEvent(true));
      assert.equal(hits,0,'status profile owns keyboard focus');
      shortcutHub.handle(testEvent(false));dispatchPluginShortcut(testEvent(false));
      assert.equal(hits,2,'shortcut dispatch outside the editor is unchanged');
    }finally{off();remove();}
  }
  // Host-issued permissions are not obtainable by reusing a trusted ID or
  // copying entry/version fields. Replacement packages retain no authority.
  const trusted={manifest:{id:'host.sample',version:'1'},sourceIdentity:'entry.js',packageSource:'builtin'};
  state.host={statusIndicators:{'host.sample':{version:'1',entry:'entry.js',items:{item:spec.management}}}};
  definitions.push(trusted);
  const issue=owner=>statusRegistrar(owner)('host.sample',{...spec});
  const authorized=()=>p.list().find(row=>row.key==='host.sample/item').allowed.length;
  let check=issue(trusted);assert.equal(authorized(),0);check.remove();
  bundledDefinitions.add(trusted);
  const unavailable=state.host.statusIndicators['host.sample'].unavailableIndicators=new Set();
  check=statusRegistrar(trusted)('host.sample',{id:'item',label:'Host'});
  assert.equal(authorized(),3);change({visible:false},'host.sample/item');
  unavailable.add('item');check.update({state:'',title:'Unlabelled service failure'});
  assert.equal(authorized(),0);assert.equal(resolved('host.sample').hidden,false);
  assert.throws(()=>change({visible:false},'host.sample/item'));
  unavailable.delete('item');check.update({state:'',title:'Restored'});
  assert.equal(authorized(),3);assert.equal(resolved('host.sample').hidden,true);
  check.remove();
  for(const source of ['override','external','builtin']){
    const replacement={...trusted,packageSource:source};
    definitions[0]=replacement;check=issue(replacement);
    assert.equal(authorized(),0);assert.equal(resolved('host.sample').hidden,false);
    assert.throws(()=>change({visible:false},'host.sample/item'));check.remove();
    check=issue(trusted);assert.equal(authorized(),0);check.remove();
  }
  definitions[0]=trusted;
  for(const source of ['override','external']){
    trusted.packageSource=source;check=issue(trusted);assert.equal(authorized(),0);check.remove();
  }
  trusted.packageSource='builtin';trusted.manifest.version='2';
  check=issue(trusted);assert.equal(authorized(),0);check.remove();
  p.reset();definitions.pop();writes=0;
  const application={data:[1,2,3],parameters:{scale:7},running:true};
  registerProjectSlice('sample.a','state',{serialize:()=>application});
  const before=JSON.stringify(serializeProject());
  let clicks=0,stops=0;
  const a=controller('sample.a',{onClick:()=>clicks++});
  const b=controller('sample.b',{order:20});
  const stop=controller('sample.stop',{management:{...spec.management,role:'stop'},onClick:()=>stops++});
  const required=controller('sample.required',{mandatory:true});
  const legacy=controller('sample.legacy',{management:undefined});
  const summary=controller('sample.summary',{presentationOnly:true});
  const partial=controller('sample.partial',{management:{role:'indicator',name:'Only order',order:true}});
  assert.equal(writes,0);
  assert.equal(a.element.parentElement,right);assert.equal(summary.element.parentElement,null);
  assert.equal(displayed('desktop').order,40);assert.equal(displayed('mobile').order,40);
  assert.equal(p.list().filter(row=>row.allowed.length).length,3);
  assert.deepEqual(p.list().find(r=>r.pluginId==='sample.partial').allowed,['order']);
  for(const c of [legacy,required,stop,summary,partial]){
    c.update({management:spec.management,mandatory:false});
    assert.throws(()=>change({visible:false},c.pluginId+'/item'));
  }
  assert.equal(writes,0);
  assert.equal(statusBar.invoke('sample.stop','item',{}),true);assert.equal(stops,1);
  change({side:'left',order:5,visible:false});
  assert.equal(a.element.parentElement,left);assert.equal(a.element.classList.contains('hidden'),true);
  assert.equal(a.value.hidden,false);assert.equal(a.value.order,40);assert.equal(a.value.side,'right');
  assert.equal(displayed('desktop'),undefined);assert.equal(displayed('mobile'),undefined);
  assert.equal(resolved('sample.b').hidden,false);assert.equal(b.element.parentElement,right);
  a.update({hidden:false,side:'right',order:72,label:'Updated'});
  assert.equal(resolved().hidden,true);assert.equal(resolved().side,'left');assert.equal(resolved().order,5);
  await Promise.resolve();
  assert.equal(observed.filter(row=>row.pluginId==='sample.a').at(-1).value.hidden,true);
  for(const state of ['warn','warning','error','running','stopped','unknown-alarm']){
    a.update({state});assert.equal(displayed('desktop').state,state);assert.equal(displayed('mobile').side,'right');
    assert.equal(a.element.classList.contains('hidden'),false);assert.equal(a.element.dataset.pluginOrder,'72');
    assert.throws(()=>change({visible:false}));
  }
  a.update({state:'ok',disabled:true});
  assert.equal(displayed('mobile').disabled,true);assert.equal(a.invoke({}),false);assert.equal(clicks,0);
  a.update({disabled:false,mandatory:true});assert.equal(displayed('desktop').label,'Updated');
  a.update({mandatory:false});assert.equal(displayed('mobile'),undefined);
  change({visible:true});a.update({hidden:true});
  assert.equal(displayed('desktop'),undefined);assert.equal(displayed('mobile'),undefined);
  a.update({hidden:false});assert.equal(displayed('desktop').side,'left');
  assert.equal(a.invoke({}),true);assert.equal(clicks,1);assert.equal(stops,1);
  // Real mobile shell packs left rows as text, so interactive moves are dormant there.
  global.__DKDS_HOST_KIND__='mobile';a.update({label:'Mobile'});
  assert.equal(displayed('mobile').side,'right');assert.equal(displayed('mobile').clickable,true);
  assert.equal(p.read().items[key].side,'left');assert.throws(()=>change({side:'left'}));
  change({side:'left',order:6},'sample.b/item');assert.equal(displayed('mobile','sample.b').side,'left');
  global.__DKDS_HOST_KIND__='desktop';a.update({label:'Desktop'});
  assert.equal(displayed('desktop').side,'left');assert.equal(left.children[0],a.element);
  assert.equal(left.children[1],b.element);
  // A third-party side-only indicator has no button in the inline editor.
  // Its original control must therefore remain visible like every locked action.
  const sideOnly=controller('sample.sideonly',{management:{role:'indicator',name:'Side only',side:true}});
  assert.equal(sideOnly.element.dataset.dkdsStatusEditable,undefined);
  assert.deepEqual(p.list().find(r=>r.pluginId==='sample.sideonly').allowed,['side']);
  sideOnly.remove();
  // Direct edits consume exactly the same local profile and leave services running.
  const oldProfile=p.read(),noStop=stops;
  const direct=()=>p.directRows().find(r=>r.key===key);
  assert.equal(direct().canHide,true);assert.equal(direct().side,'left');
  p.edit({kind:'visibility',key,visible:false});assert.equal(direct().visible,false);
  a.update({state:'error'});assert.equal(direct().canHide,false);assert.equal(direct().visible,true);
  assert.throws(()=>p.edit({kind:'visibility',key,visible:false}));assert.equal(stops,noStop);
  a.update({state:'ok'});assert.equal(direct().visible,false);
  p.edit({kind:'visibility',key,visible:true});assert.deepEqual(p.read(),oldProfile);
  assert.throws(()=>p.edit({kind:'move',key,target:'sample.stop/item',after:true}));
  const nativeKey='core.mobile/history';
  assert(!p.directRows().some(r=>r.key===nativeKey));
  global.__DKDS_HOST_KIND__='mobile';p.edit({kind:'visibility',key:nativeKey,visible:false});
  assert.equal(p.directRows().find(r=>r.key===nativeKey).visible,false);
  p.reset(nativeKey);global.__DKDS_HOST_KIND__='desktop';
  // Atomic import: refuse mixed profiles, owner IDs, actions, project fields and unknown versions.
  const count=writes,unchanged=storage.get(storageKey);
  for(const bad of [
    {schema:2,items:{}},{schema:1,items:[],app:application},{schema:1,items:{},data:{override:true}},
    {schema:1,items:{[key]:{visible:false},'sample.stop/item':{visible:false}}},
    {schema:1,items:{'missing/item':{order:3}}},{schema:1,items:{'bad/id/item':{side:'right'}}},
    JSON.parse('{"schema":1,"items":{"__proto__":{"visible":false}}}')
  ])assert.throws(()=>p.apply(bad));
  for(const bad of [{order:0},{order:1.5},{order:10000},{order:NaN},{order:'2'},{visible:1},{side:'middle'},{onClick:()=>{}},{disabled:false},{app:application}])assert.throws(()=>change(bad));
  assert.equal(writes,count);assert.equal(storage.get(storageKey),unchanged);
  const clone=p.read();clone.items[key].order=888;assert.equal(p.read().items[key].order,5);
  writable=false;
  assert.throws(()=>change({order:99}),/无法保存/);assert.throws(()=>p.reset(),/无法保存/);
  assert.equal(resolved().order,5);assert.equal(p.read().items[key].order,5);
  writable=true;
  a.remove();a.remove();a.update({state:'ready'});
  assert.equal(resolved(),undefined);assert.equal(displayed('mobile'),undefined);
  assert.equal(a.invoke({}),false);assert.equal(p.read().items[key].order,5);
  const nowMandatory=controller('sample.a',{management:{role:'safety',name:'Warning'},order:250});
  assert.equal(resolved().order,250);assert.equal(resolved().hidden,false);
  nowMandatory.remove();
  const reinstalled=controller('sample.a',{order:222});assert.equal(resolved().order,5);
  assert.equal(reinstalled.element.parentElement,left);
  p.reset(key);assert.equal(resolved().order,222);assert.equal(reinstalled.element.parentElement,right);
  assert.equal(resolved('sample.b').order,6);
  p.reset();assert.equal(resolved('sample.b').order,20);assert.equal(storage.has(storageKey),false);
  // Exercise the actual host form through SettingsSurface while leaving the
  // lightweight Node DOM shim in place; the browser test also clicks it.
  const {SettingsSurface}=require('../src/core/ui/modules/dialog/settings');
  const open=SettingsSurface.prototype.open;
  SettingsSurface.prototype.open=function({form}){assert.equal(this.storageKey(),storageKey);return form;};
  try{
    global.__DKDS_HOST_KIND__='mobile';assert.equal(p.open(),null);
    global.__DKDS_HOST_KIND__='web';
    const form=p.open(),beforeOpen=writes;
    const field=key+':visible',order=key+':order',side=key+':side';
    assert.ok(form.fields.some(row=>row.id===field));
    assert.ok(!form.fields.some(row=>/sample[.](stop|required|legacy|summary)\//.test(row.id)));
    assert.deepEqual(form.fields.filter(row=>row.id.startsWith('sample.partial/')).map(row=>row.type),['number']);
    assert.equal(form.values[order],222);
    const hidden={...form.values,[field]:false};
    assert.notEqual(form.preview(hidden),form.preview(form.values));
    // JSON round-trips only the controls currently available to this form.
    // Transferring a draft never applies it, even when the user changed it.
    const transfer=form.transfer;
    assert.ok(transfer,'A desktop/Web form exposes status-bar profile transfer');
    assert.equal(transfer.defaultName,'dkds-status-bar.json');
    const draft={...hidden,[order]:66,[side]:'left',unrelated:application};
    const text=transfer.encode(draft);
    const decoded=JSON.parse(text);
    assert.deepEqual(decoded,{schema:1,items:{
      'sample.a/item':{visible:false,side:'left',order:66},
      'sample.b/item':{visible:true,side:'right',order:20},
      'sample.partial/item':{order:40}
    }});
    assert.deepEqual(transfer.decode(text),{...hidden,[order]:66,[side]:'left'});
    assert.deepEqual(transfer.decode('\ufeff'+JSON.stringify({schema:1,items:{[key]:{order:7}}})),{[order]:7});
    assert.equal(writes,beforeOpen);assert.equal(resolved().hidden,false);
    const forbidden=[
      {schema:2,items:{[key]:{visible:false}}},
      {schema:1,items:{[key]:{visible:false}},app:application},
      {schema:1,items:{[key]:{visible:false},'sample.stop/item':{visible:false}}},
      {schema:1,items:{'sample.partial/item':{side:'left'}}},
      {schema:1,items:{'sample.required/item':{order:40}}},
      {schema:1,items:{'missing/item':{order:40}}},
      {schema:1,items:{[key]:{order:0}}},
      {schema:1,items:{[key]:{side:'center'}}},
      {schema:1,items:{[key]:{visible:1}}}
    ];
    for(const bad of forbidden)assert.throws(()=>transfer.decode(JSON.stringify(bad)));
    for(const bad of ['{',null,' '.repeat(transfer.maxBytes)+text])assert.throws(()=>transfer.decode(bad));
    assert.throws(()=>transfer.encode({...draft,[order]:0}));
    assert.throws(()=>transfer.encode({...draft,[order]:null}));
    assert.equal(writes,beforeOpen);
    reinstalled.update({state:'warning'});
    assert.throws(()=>transfer.decode(text));
    assert.throws(()=>transfer.encode(draft));
    assert.equal(resolved().hidden,false);
    reinstalled.update({state:'ok'});
    assert.equal(writes,beforeOpen);
    assert.throws(()=>form.submit({...form.values,[order]:0},false),/9999/);
    reinstalled.update({state:'error'});
    assert.throws(()=>form.submit(hidden,false),/不可编辑/);
    reinstalled.update({state:'',hidden:true});
    assert.throws(()=>form.submit(hidden,false),/已变更/);
    reinstalled.update({hidden:false});
    assert.equal(writes,beforeOpen);
    form.submit({...hidden,[side]:'left',[order]:6},false);
    assert.equal(resolved().hidden,true);
    const resetForm=p.open();
    assert.equal(resetForm.values[field],false);
    assert.equal(resetForm.defaults[field],true);
    assert.equal(resolved().hidden,true); // Draft/reset preview cannot modify the active display.
    resetForm.submit(resetForm.defaults,true);
    assert.equal(resolved().hidden,false);assert.equal(storage.has(storageKey),false);
    reinstalled.remove();controller('sample.a',{order:12});
    assert.throws(()=>transfer.decode(text),/已变更/);
    assert.throws(()=>form.submit(hidden,false),/已变更/);
    assert.equal(resolved().order,12);assert.equal(resolved().hidden,false);
  }finally{SettingsSurface.prototype.open=open;}
  assert.equal(stop.invoke({}),true);assert.equal(stops,2);
  assert.equal(JSON.stringify(serializeProject()),before);assert.equal(application.running,true);
  assert.deepEqual([...storage],[['application.data','preserve'],['dkds.plugin.state.preferences.v1','{"other":true}']]);
  console.log('Status preferences PASS: scoped IDs, both presenters, authority, tombstones, failed storage, atomic import, untouched project/stop.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
