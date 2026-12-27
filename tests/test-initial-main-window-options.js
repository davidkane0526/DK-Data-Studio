'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {fitMainWindowWorkArea:fit,initialMainWindowOptions:initial,trackMinimum}=require('../desktop/main-modules/initial-main-window-options');
const area=(x,y,width,height)=>({x,y,width,height});
assert.deepEqual(fit(area(0,0,1920,1080)),{x:120,y:20,width:1680,height:1040,minWidth:860,minHeight:640});
assert.deepEqual(fit(area(0,40,1920,1040)),{x:120,y:40,width:1680,height:1040,minWidth:860,minHeight:640});
assert.deepEqual(fit(area(0,40,1920,980)),{x:120,y:48,width:1680,height:964,minWidth:860,minHeight:640});
assert.deepEqual(fit(area(0,0,1024,728)),{x:8,y:8,width:1008,height:712,minWidth:860,minHeight:640});
assert.deepEqual(fit(area(-1280,-48,1280,720)),{x:-1272,y:-40,width:1264,height:704,minWidth:860,minHeight:640});
assert.deepEqual(fit(area(1920,200,1,1)),{x:1920,y:200,width:1,height:1,minWidth:1,minHeight:1});
for(const invalid of [null,area(0,0,0,1),area(0,0,1,-5),area(NaN,0,10,10),area(0,0,Infinity,10)])assert.equal(fit(invalid),null);
const primary={id:1,scaleFactor:1,workArea:area(0,0,1920,1080)};
const secondary={id:2,scaleFactor:1.5,workArea:area(-1280,-48,1280,720)};
const s={
  getCursorScreenPoint:()=>({x:-900,y:80}),
  getDisplayNearestPoint:p=>{assert.deepEqual(p,{x:-900,y:80});return secondary;},
  getAllDisplays:()=>[primary,secondary],getPrimaryDisplay:()=>primary
};
// Already-logical work area must never be multiplied by 1.5 again.
assert.deepEqual(initial(s,{preferCursor:true}),fit(secondary.workArea));
assert.deepEqual(initial(s,{preferCursor:false}),fit(primary.workArea));
assert.deepEqual(initial({...s,getAllDisplays:()=>[primary]},{preferCursor:true}),fit(primary.workArea));
assert.deepEqual(initial({...s,getAllDisplays:()=>[primary,{...secondary,workArea:area(-1600,0,1600,900)}]},{preferCursor:true}),fit(area(-1600,0,1600,900)));
assert.deepEqual(initial({...s,getDisplayNearestPoint:()=>{throw Error('display disconnected');}},{preferCursor:true}),fit(primary.workArea));
assert.deepEqual(initial({...s,getPrimaryDisplay:()=>({id:-1,workArea:area(0,0,0,0)}),getAllDisplays:()=>[secondary]},{preferCursor:false}),fit(secondary.workArea));
assert.deepEqual(initial({getPrimaryDisplay:()=>null,getAllDisplays:()=>[]},{preferCursor:false}),{width:1680,height:1040,minWidth:860,minHeight:640});
const source=fs.readFileSync(path.join(__dirname,'../desktop/main.js'),'utf8');
assert(source.includes("require('./main-modules/initial-main-window-options')"),'Electron main must import the initial geometry owner.');
assert(/function createWindow\(\)\s*\{\s*const win = new BrowserWindow\(\{\s*\.\.\.initialMainWindowOptions\(screen\),\s*frame: false,/.test(source),'Only original main BrowserWindow construction should fit work area.');
assert.equal([...source.matchAll(/initialMainWindowOptions\(screen\)/g)].length,1,'Do not reset user geometry at runtime or resize TOP windows.');
// Physical 1280x720 at 125% yields an already-logical 1024x576 screen;
// a 50px logical taskbar leaves 526 logical pixels, never multiply by DPI.
assert.deepEqual(fit(area(0,0,1024,526)),{x:8,y:8,width:1008,height:510,minWidth:860,minHeight:510});
const {EventEmitter}=require('node:events');
const display=new EventEmitter(),window=new EventEmitter();let bounds=area(10,20,900,670),work=area(0,0,1920,1080),minimum=[1200,760],calls=0;
Object.assign(display,{getDisplayMatching:seen=>{assert.deepEqual(seen,bounds);return {scaleFactor:1.25,workArea:work};}});
Object.assign(window,{isDestroyed:()=>false,isMinimized:()=>false,isFullScreen:()=>false,getBounds:()=>bounds,getMinimumSize:()=>minimum,setMinimumSize:(w,h)=>{calls++;minimum=[w,h];},setBounds:()=>{throw Error('Must not reset user bounds');}});
trackMinimum(window,display);assert.deepEqual(minimum,[860,640]);assert.equal(calls,1);
work=area(0,40,1024,526);window.emit('move');assert.deepEqual(minimum,[860,510]);assert.equal(calls,2);
bounds=area(0,40,830,500);window.emit('resize');assert.deepEqual(minimum,[830,500]);assert.equal(calls,3);
work=area(1920,0,1920,1080);display.emit('display-metrics-changed');assert.deepEqual(minimum,[830,500]);assert.equal(calls,3,'Do not enlarge a restored window from smaller display');
bounds=area(1920,40,900,660);window.emit('resize');assert.deepEqual(minimum,[860,640]);assert.equal(calls,4);
window.emit('closed');assert.equal(display.listenerCount('display-metrics-changed'),0);
assert(source.includes('trackMinimum(win,screen)'));
console.log('Electron initial geometry: defaults, taskbar, mixed-DPI secondary, removed display, tiny/invalid display, original main-only wiring PASS.');
