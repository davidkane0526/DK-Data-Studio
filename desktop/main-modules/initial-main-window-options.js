'use strict';
// Electron screen and BrowserWindow options use DIP units. Do not multiply
// the work area by scaleFactor (which would make mixed-DPI windows overflow).
const DEFAULT_SIZE=Object.freeze({width:1680,height:1040,minWidth:860,minHeight:640});
const EDGE_INSET=8;
function fitMainWindowWorkArea(area){
  if(!area||![area.x,area.y,area.width,area.height].every(Number.isSafeInteger)||area.width<1||area.height<1)return null;
  const axis=(origin,available,desired)=> {
    const length=desired<=available?desired:Math.max(1,available-2*EDGE_INSET);
    return {position:origin+Math.floor((available-length)/2),length};
  };
  const x=axis(area.x,area.width,DEFAULT_SIZE.width);
  const y=axis(area.y,area.height,DEFAULT_SIZE.height);
  return {
    x:x.position,y:y.position,width:x.length,height:y.length,
    minWidth:Math.min(DEFAULT_SIZE.minWidth,x.length),
    minHeight:Math.min(DEFAULT_SIZE.minHeight,y.length)
  };
}
function initialMainWindowOptions(screen,{preferCursor=process.platform==='win32'}={}){
  // Query only at creation when app.whenReady has completed. A monitor can
  // disappear between pointer lookup and choosing a display; choose a fresh
  // active display with the same id, then fall back to the primary display.
  let selected;
  if(preferCursor){
    try{
      const nearest=screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      if(nearest&&nearest.id!==-1)selected=screen.getAllDisplays().find(display=>display.id===nearest.id);
    }catch{}
  }
  const fitSelected=fitMainWindowWorkArea(selected?.workArea);
  if(fitSelected)return fitSelected;
  try{
    const primary=fitMainWindowWorkArea(screen.getPrimaryDisplay()?.workArea);
    if(primary)return primary;
  }catch{}
  try{
    for(const display of screen.getAllDisplays()){
      const fitted=fitMainWindowWorkArea(display?.workArea);
      if(fitted)return fitted;
    }
  }catch{}
  return {...DEFAULT_SIZE};
}
// Keep the minimum usable on the monitor the existing main window occupies.
// Never set bounds, maximize or reset a moved/restored window. If the current
// window is smaller (after moving from a small display), its size is the cap.
function trackMinimum(win,screen){
  const refresh=()=>{
    if(win.isDestroyed()||win.isMinimized()||win.isFullScreen())return;
    try{
      const bounds=win.getBounds(),fitted=fitMainWindowWorkArea(screen.getDisplayMatching(bounds)?.workArea);
      if(!fitted||bounds.width<1||bounds.height<1)return;
      const width=Math.min(fitted.minWidth,bounds.width),height=Math.min(fitted.minHeight,bounds.height);
      const [oldWidth,oldHeight]=win.getMinimumSize();
      if(width!==oldWidth||height!==oldHeight)win.setMinimumSize(width,height);
    }catch{/* A display may disconnect; retain the last observed minimum. */}
  };
  const events=['display-added','display-removed','display-metrics-changed'];
  for(const event of events)screen.on(event,refresh);
  for(const event of ['move','resize','restore','unmaximize','leave-full-screen'])win.on(event,refresh);
  win.once('closed',()=>{for(const event of events)screen.removeListener(event,refresh);});
  refresh();
}
module.exports=Object.freeze({fitMainWindowWorkArea,initialMainWindowOptions,trackMinimum});
