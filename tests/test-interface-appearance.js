'use strict';
global.window={addEventListener(){}};
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {SettingsSurface}=require('../src/core/ui/modules/dialog/settings');
const {installInterfaceAppearance}=require('../src/core/ui/modules/host/interface-appearance');
const {installTableRows}=require('../src/core/ui/modules/host/table-rows');
const {installInterfaceLayout}=require('../desktop/main-modules/interface-layout-runtime');
const normal={schema:1,uiScale:1,density:'default'},big={schema:1,uiScale:1.25,density:'compact'};
const storage='dkds.ui.layout.v6.settings.v1.@core/interface.';
async function hostTest(){
  const ipc=new EventEmitter(),handlers={},all=new Map(),auxiliaryBootstrap=new Map(),seen=[];
  ipc.handle=(name,fn)=>handlers[name]=fn;
  const host=(id,width=1200)=>{
    let zoom=1;
    const webContents=Object.assign(new EventEmitter(),{
      id,isDestroyed:()=>false,getZoomFactor:()=>zoom,setZoomFactor:value=>{zoom=value;},
      send:(name,nonce,packet)=>{
        assert.equal(name,'interface:project');seen.push([id,packet.phase,packet.value.uiScale]);
        const ok=!(webContents.rejectOnce&&packet.phase==='settle');
        if(!ok)webContents.rejectOnce=false;
        ipc.emit('interface:ack',{sender:webContents},nonce,ok);
      }
    });
    const win={webContents,getContentSize:()=>[width,800]};all.set(id,win);return win;
  };
  const main=host(1),second=host(2),third=host(3);
  auxiliaryBootstrap.set(2,{});
  installInterfaceLayout({ipcMain:ipc,primary:()=>main,auxiliaryBootstrap,BrowserWindow:{fromWebContents:c=>all.get(c.id)}});
  const request=(w,action,p=normal)=>handlers['interface:layout']({sender:w.webContents},action,p);
  await request(main,'register');await request(second,'register');
  await assert.rejects(request(third,'register'),/NOT_AN_APP_WINDOW/);
  await assert.rejects(request(second,'project',big),/MAIN_ONLY/);
  await assert.rejects(request(main,'project',{...big,project:'private'}),/INVALID_PROFILE/);
  await assert.rejects(request(main,'project',{...big,uiScale:1.255}),/INVALID_PROFILE/);
  await request(main,'project',big);
  auxiliaryBootstrap.set(3,{});await request(third,'register');
  assert.equal(third.webContents.getZoomFactor(),1.25);
  second.webContents.rejectOnce=true;
  await assert.rejects(request(main,'project',normal),/WINDOW_NOT_READY/);
  assert.deepEqual([...all.values()].map(w=>w.webContents.getZoomFactor()),[1.25,1.25,1.25]);
  await Promise.all([request(main,'project',{...big,uiScale:0.8}),request(main,'project',normal)]);
  assert.deepEqual([...all.values()].map(w=>w.webContents.getZoomFactor()),[1,1,1]);
  assert.ok(seen.some(([id,phase,scale])=>id===3&&phase==='settle'&&scale===0.8));
  const narrow=host(4,700);auxiliaryBootstrap.set(4,{});await request(narrow,'register');
  await assert.rejects(request(main,'project',big),/WINDOW_TOO_SMALL/);
}
async function settingsTest(){
  const original=SettingsSurface.prototype.open;
  SettingsSurface.prototype.open=function(options){return options.form;};
  let blocked=false,listener,active=normal,writes=0;
  const saved=new Map([['project','stable']]),dataset={};
  global.document={documentElement:{dataset}};
  global.window={innerWidth:1200,innerHeight:800,addEventListener(){},dispatchEvent(){},electronAPI:{}};
  global.localStorage=window.localStorage={getItem:key=>saved.get(key)??null,
    setItem:(key,v)=>{if(blocked)throw Error('quota');writes++;saved.set(key,v);},
    removeItem:key=>{if(blocked)throw Error('quota');writes++;saved.delete(key);}};
  const bridge={listen:cb=>{listener=cb;},request:async(action,value)=>{
    active=value;
    assert.equal(await listener({phase:'prepare',value}),true);
    window.innerWidth=Math.round(1200/value.uiScale);window.innerHeight=Math.round(800/value.uiScale);
    assert.equal(await listener({phase:'settle',value,width:1200,height:800}),true);
    return {primary:true,value,windows:1};
  }};
  try{
    for(const kind of ['desktop','mobile','web']){
      global.__DKDS_HOST_KIND__=kind;assert.equal(installInterfaceAppearance().available,false);
    }
    global.__DKDS_HOST_KIND__='desktop';window.electronAPI.interfaceLayout=bridge;
    window.electronAPI.interfaceLayout={...bridge,request:async(action,value)=>{
      if(action==='project'&&value.uiScale>1.2)throw 'INTERFACE_WINDOW_TOO_SMALL:120';
      return bridge.request(action,value);
    }};
    const limited=installInterfaceAppearance();await limited.ready;
    await assert.rejects(limited.open().preview({percent:125,density:'default'}),/最高支持 120%。请放大最小的窗口/);
    window.electronAPI.interfaceLayout=bridge;
    const rows=installTableRows(),controller=installInterfaceAppearance(rows);
    await controller.ready;
    const form=controller.open(),draft={percent:125,density:'compact'};
    assert.deepEqual(form.fields[0].presets.map(p=>p.value),[80,90,100,110,125,150]);
    const file=form.transfer.encode(draft);
    assert.deepEqual(JSON.parse(file),big);assert.deepEqual(form.transfer.decode(file),draft);
    for(const bad of ['{',JSON.stringify({...big,schema:2}),JSON.stringify({...big,project:{}}),JSON.stringify({...big,uiScale:1.234})])
      assert.throws(()=>form.transfer.decode(bad),/格式/);
    for(const percent of [79,151,102.4,NaN])await assert.rejects(form.preview({...draft,percent}),/整数/);
    await form.preview(draft);assert.equal(writes,0);assert.deepEqual(active,big);
    assert.equal(dataset.dkdsTableRows,'compact');
    await form.cancel();assert.deepEqual(active,normal);assert.deepEqual(dataset,{});
    await form.preview(draft);blocked=true;
    await assert.rejects(form.submit(draft),/无法保存/);blocked=false;
    assert.deepEqual(active,normal);assert.equal(writes,0);
    await form.submit(draft);assert.equal(writes,1);
    assert.deepEqual(JSON.parse(saved.get(storage+'desktopAppearance')),big);
    rows.open().submit({mode:'spacious'});
    await controller.open().preview({percent:110,density:'compact'});
    assert.equal(dataset.dkdsTableRows,'spacious');
    const reopened=installInterfaceAppearance(rows);await reopened.ready;
    assert.deepEqual(active,big);
    const reset=reopened.open();
    await reset.preview(reset.defaults);assert.deepEqual(active,normal);
    await reset.cancel();assert.deepEqual(active,big);
    await reset.submit(reset.defaults);assert.ok(!saved.has(storage+'desktopAppearance'));
    global.__DKDS_HOST_KIND__='mobile';
    assert.equal(installInterfaceAppearance().available,false);
    window.electronAPI.interfaceLayout={...bridge,coordinatedMobile:true,supportsScale:false,projectOnScreen:async()=>true};
    const mobile=installInterfaceAppearance();await mobile.ready;
    const density=mobile.open();
    assert.deepEqual(density.fields.map(f=>f.id),['density']);
    assert.throws(()=>density.transfer.decode(file),/100%/);
    await density.submit({density:'spacious'});
    assert.deepEqual(JSON.parse(saved.get(storage+'mobileAppearance')),{...normal,density:'spacious'});
    let mobileActual=normal;
    window.electronAPI.interfaceLayout={
      coordinatedMobile:true,supportsScale:true,projectOnScreen(){},listen(){},
      request:async(action,value)=>{
        if(action==='project'&&value.uiScale>1.33)throw Error('INTERFACE_WINDOW_TOO_SMALL:133');
        mobileActual=value;
        return {primary:true,value,effectiveScale:value.uiScale,maxScale:1.33};
      },
      limits:()=>({effectiveScale:mobileActual.uiScale,maxScale:1.33})
    };
    const mobileScale=installInterfaceAppearance();
    await mobileScale.ready;
    const scaleForm=mobileScale.open();
    assert.equal(mobileScale.supportsScale,true);
    assert.deepEqual(scaleForm.transfer.decode(file),draft);
    await assert.rejects(scaleForm.preview({percent:150,density:'spacious'}),/133%/);
    assert.deepEqual(mobileActual,{...normal,density:'spacious'});
    await scaleForm.preview(draft);
    assert.deepEqual(mobileActual,big);
    await scaleForm.cancel();
    assert.deepEqual(mobileActual,{...normal,density:'spacious'});
    await scaleForm.submit(draft);
    assert.deepEqual(JSON.parse(saved.get(storage+'mobileAppearance')),big);
    assert.ok(!saved.has(storage+'desktopAppearance'));assert.equal(saved.get('project'),'stable');
  }finally{SettingsSurface.prototype.open=original;}
}
hostTest().then(settingsTest).then(()=>console.log('Interface appearance PASS: host ownership, delayed windows, rollback, exact profiles, save failure, inherited density and isolated mobile support.'))
  .catch(error=>{console.error(error);process.exitCode=1;});
