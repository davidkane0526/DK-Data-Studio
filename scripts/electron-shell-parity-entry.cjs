'use strict';
// CI-only launcher; no listening socket, no application source edits.
const {app,screen,nativeImage}=require('electron');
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
// Observe actual native captured pixels in a fixed ROI containing the
// old Data Center heading and the new Resonance data-list heading. Keep
// the first capture (old method) as evidence; wait only for a different
// and then consecutive stable pixel region, not a forced redraw.
const TITLE_ROI={x:8,y:92,width:334,height:140};
function titlePixels(image){
  const size=image.getSize();
  if(size.width!==1200||size.height!==760)throw Error('Unexpected native screenshot size: '+JSON.stringify(size));
  const pixels=image.crop(TITLE_ROI).toBitmap();
  if(pixels.length!==TITLE_ROI.width*TITLE_ROI.height*4)throw Error('Unexpected native screenshot bitmap layout');
  return pixels;
}
function changedPixels(a,b){let count=0;for(let i=0;i<a.length;i+=4){if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>=15)count++;}return count;}
async function capturePresentedWorkbench(win,initial,expected){
  const preceding=titlePixels(nativeImage.createFromPath(path.join(out,'electron-data-center.png')));
  const start=performance.now();let capture=initial,previousGood=null,attempts=0,firstChanged=null,lastChanged=0;
  fs.writeFileSync(path.join(out,'electron-workbench-initial.png'),initial.toPNG(),{flag:'wx'});
  while(performance.now()-start<8000){
    if(capture.isEmpty())throw Error('Empty native frame');
    const pixels=titlePixels(capture);
    lastChanged=changedPixels(preceding,pixels);
    attempts++;
    if(firstChanged===null)firstChanged=lastChanged;
    // The previously inspected matching real screenshot pair differed by
    // thousands of pixels in this ROI; 500 rejects the prior frame and
    // ordinary antialiasing noise without fixing a renderer-specific hash.
    if(lastChanged>=500){
      if(previousGood&&previousGood.equals(pixels)){
        const after=await win.webContents.executeJavaScript(source+'("workbench-after-capture")');
        if(JSON.stringify(after)!==JSON.stringify(expected))throw Error('Workbench DOM/title changed while awaiting native presented pixels.');
        return {image:capture,witness:{roi:TITLE_ROI,attempts,firstChanged,stableChanged:lastChanged,ms:Math.round(performance.now()-start),after}};
      }
      previousGood=pixels;
    }else previousGood=null;
    await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    capture=await win.webContents.capturePage();
  }
  throw Error('Native compositor did not present stable distinct workbench pixels: '+JSON.stringify({attempts,firstChanged,lastChanged}));
}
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
        let image=await win.webContents.capturePage();
        if(image.isEmpty())throw Error('Electron captured an empty surface.');
        if(stage==='workbench'){
          const presented=await capturePresentedWorkbench(win,image,samples.at(-1).workbenchWitness);
          image=presented.image;samples.at(-1).presentationWitness=presented.witness;
          console.log('ELECTRON WORKBENCH PRESENTED '+JSON.stringify(presented.witness));
        }
        fs.writeFileSync(path.join(out,'electron-'+stage+'.png'),image.toPNG(),{flag:'wx'});
        if(stage==='data-center'){const after=await win.webContents.executeJavaScript(source+'("data-center-after-capture")');if(JSON.stringify(after)!==JSON.stringify(samples.at(-1).chartWitness.stable))throw Error('Electron chart changed during screenshot.');}
      }
      fs.writeFileSync(path.join(out,'electron.json'),JSON.stringify({defaults,samples},null,2),{flag:'wx'});
      app.exit(0);
    }catch(error){console.error(error);app.exit(1);}
  });
});
require(path.join(root,'desktop','main.js'));
