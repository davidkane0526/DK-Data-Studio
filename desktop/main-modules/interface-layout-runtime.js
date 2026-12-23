'use strict';

// Electron 43 shares zoom by page URL, not by BrowserWindow. Both the
// primary URL and the dedicated-window URL must be set, including on a
// fresh launch after a process died during a preview. SettingsRegistry is
// the only durable authority; this coordinator only owns the live projection.
const standard=Object.freeze({schema:1,uiScale:1,density:'default'});
function checked(value){
  if(!value||value.schema!==1||Object.keys(value).length!==3||
    !Number.isFinite(value.uiScale)||value.uiScale<0.8||value.uiScale>1.5||
    Math.round(value.uiScale*100)/100!==value.uiScale||
    !['default','compact','spacious'].includes(value.density))
    throw new Error('INTERFACE_INVALID_PROFILE');
  return {schema:1,uiScale:value.uiScale,density:value.density};
}
function installInterfaceLayout({ipcMain,primary,auxiliaryBootstrap,BrowserWindow}){
  const surfaces=new Set(),pending=new Map();
  let nextId=0,active=standard,queue=Promise.resolve();
  ipcMain.on('interface:ack',(event,id,ok)=>{
    const item=pending.get(id);
    if(item&&event.sender===item.contents)item.finish(ok===true);
  });
  function exchange(contents,message){
    return new Promise((resolve,reject)=>{
      const id=++nextId;
      const finish=ok=>{
        clearTimeout(timer);
        pending.delete(id);
        if(ok||contents.isDestroyed())resolve();
        else reject(new Error('INTERFACE_WINDOW_NOT_READY'));
      };
      const timer=setTimeout(()=>finish(false),3500);
      pending.set(id,{contents,finish});
      try{contents.send('interface:project',id,message);}
      catch{finish(false);}
    });
  }
  const alive=contents=>!contents.isDestroyed()&&
    (contents===primary()?.webContents||auxiliaryBootstrap.has(contents.id));
  async function project(windows,value){
    // Mark the export boundary before Chrome reflows any same-URL sibling.
    await Promise.all(windows.map(c=>exchange(c,{phase:'prepare',value})));
    for(const c of windows){
      if(alive(c)&&Math.abs(c.getZoomFactor()-value.uiScale)>1e-6)c.setZoomFactor(value.uiScale);
    }
    await Promise.all(windows.filter(alive).map(async c=>{
      const [width,height]=BrowserWindow.fromWebContents(c).getContentSize();
      await exchange(c,{phase:'settle',value,width,height});
      if(alive(c)&&Math.abs(c.getZoomFactor()-value.uiScale)>1e-6)
        throw new Error('INTERFACE_ZOOM_NOT_APPLIED');
    }));
  }
  async function request(sender,action,input){
    if(!alive(sender))throw new Error('INTERFACE_NOT_AN_APP_WINDOW');
    const isMain=sender===primary()?.webContents;
    const registration=action==='register';
    if(!registration&&(action!=='project'||!isMain||!surfaces.has(sender)))
      throw new Error('INTERFACE_MAIN_ONLY');
    const value=registration&&!isMain?active:checked(input);
    if(registration&&!surfaces.has(sender)){
      surfaces.add(sender);
      sender.once('destroyed',()=>{
        surfaces.delete(sender);
        for(const item of pending.values())if(item.contents===sender)item.finish(true);
      });
    }
    const windows=isMain?[...surfaces].filter(alive):[sender];
    if(!registration){
      for(const c of windows){
        const [w,h]=BrowserWindow.fromWebContents(c).getContentSize();
        if(value.uiScale>1&&(w/value.uiScale<600||h/value.uiScale<360))
          throw new Error('INTERFACE_WINDOW_TOO_SMALL');
      }
    }
    try{await project(windows,value);}
    catch(error){
      // Even if one renderer has gone away, restore all surviving siblings.
      const restored=await Promise.allSettled(windows.filter(alive).map(c=>project([c],active)));
      if(restored.some(row=>row.status==='rejected'))throw new Error('INTERFACE_RESTORE_FAILED');
      throw error;
    }
    active=value;
    return {primary:isMain,windows:windows.length,value};
  }
  ipcMain.handle('interface:layout',(event,action,value)=>{
    const work=queue.then(()=>request(event.sender,action,value));
    queue=work.catch(()=>{});
    return work;
  });
}
module.exports={installInterfaceLayout};
