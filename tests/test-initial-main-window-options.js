'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {fitMainWindowWorkArea:fit,initialMainWindowOptions:initial}=require('../desktop/main-modules/initial-main-window-options');
const area=(x,y,width,height)=>({x,y,width,height});
assert.deepEqual(fit(area(0,0,1920,1080)),{x:120,y:20,width:1680,height:1040,minWidth:1200,minHeight:760});
assert.deepEqual(fit(area(0,40,1920,1040)),{x:120,y:40,width:1680,height:1040,minWidth:1200,minHeight:760});
assert.deepEqual(fit(area(0,40,1920,980)),{x:120,y:48,width:1680,height:964,minWidth:1200,minHeight:760});
assert.deepEqual(fit(area(0,0,1024,728)),{x:8,y:8,width:1008,height:712,minWidth:1008,minHeight:712});
assert.deepEqual(fit(area(-1280,-48,1280,720)),{x:-1272,y:-40,width:1264,height:704,minWidth:1200,minHeight:704});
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
assert.deepEqual(initial({getPrimaryDisplay:()=>null,getAllDisplays:()=>[]},{preferCursor:false}),{width:1680,height:1040,minWidth:1200,minHeight:760});
const source=fs.readFileSync(path.join(__dirname,'../desktop/main.js'),'utf8');
assert(source.includes("require('./main-modules/initial-main-window-options')"),'Electron main must import the initial geometry owner.');
assert(/function createWindow\(\)\s*\{\s*const win = new BrowserWindow\(\{\s*\.\.\.initialMainWindowOptions\(screen\),\s*frame: false,/.test(source),'Only original main BrowserWindow construction should fit work area.');
assert.equal([...source.matchAll(/initialMainWindowOptions\(screen\)/g)].length,1,'Do not reset user geometry at runtime or resize TOP windows.');
console.log('Electron initial geometry: defaults, taskbar, mixed-DPI secondary, removed display, tiny/invalid display, original main-only wiring PASS.');
