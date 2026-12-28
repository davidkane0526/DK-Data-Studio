'use strict';
// CI-only launcher; no listening socket, no application source edits.
const {app,screen}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.env.DKDS_PARITY_BASELINE||'.'),out=process.env.DKDS_PARITY_OUTPUT||'';
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||!path.isAbsolute(out))
  throw Error('Electron visual baseline requires its Windows CI directory.');
const profile=path.join(out,'electron-profile');
fs.mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.setAppPath(root);
const source=fs.readFileSync(path.join(__dirname,'desktop-shell-parity-probe.js'),'utf8');
let bound=false;
app.on('browser-window-created',(_,win)=>{
  if(bound)return;
  bound=true;
  win.webContents.once('did-finish-load',async()=>{
    try{
      const bounds=win.getBounds(),workArea=screen.getDisplayMatching(bounds).workArea;
      const defaults={content:win.getContentSize(),minimum:win.getMinimumSize(),bounds,workArea};
      win.setContentSize(1200,760);
      win.webContents.setZoomFactor(1);
      const samples=[];
      for(const stage of ['shell','manage','data-center','workbench']){
        samples.push(await win.webContents.executeJavaScript(source+'('+JSON.stringify(stage)+')'));
        const image=await win.webContents.capturePage();
        if(image.isEmpty())throw Error('Electron captured an empty surface.');
        fs.writeFileSync(path.join(out,'electron-'+stage+'.png'),image.toPNG(),{flag:'wx'});
        if(stage==='data-center'){const after=await win.webContents.executeJavaScript(source+'("data-center-after-capture")');if(JSON.stringify(after)!==JSON.stringify(samples.at(-1).chartWitness.stable))throw Error('Electron chart changed during screenshot.');}
      }
      fs.writeFileSync(path.join(out,'electron.json'),JSON.stringify({defaults,samples},null,2),{flag:'wx'});
      app.exit(0);
    }catch(error){console.error(error);app.exit(1);}
  });
});
require(path.join(root,'desktop','main.js'));
