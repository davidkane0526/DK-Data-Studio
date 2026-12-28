'use strict';
const assert=require('node:assert/strict');
// Approved current shared main-window contract in logical DIPs, independently
// witnessed by the signed Windows install compact-floor test. The historical
// comparison viewport (1200x760) is not the native minimum or startup size.
const TARGET=Object.freeze([1680,1040,860,640]);
const fields=Object.freeze(['width','height','minWidth','minHeight']);
const tuple=row=>fields.map(key=>row?.[key]);
function positiveRect(value){
  return value&&['x','y','width','height'].every(k=>Number.isSafeInteger(value[k]))&&value.width>0&&value.height>0;
}
function verifyDeclaredWindow(tauriWindow,electronOptions){
  assert.equal(typeof electronOptions?.fitMainWindowWorkArea,'function','Current Electron native window fit helper missing.');
  assert.equal(typeof electronOptions?.initialMainWindowOptions,'function','Current Electron startup window helper missing.');
  const large=electronOptions.fitMainWindowWorkArea({x:-1920,y:0,width:3840,height:2160});
  const unavailable={getDisplayNearestPoint(){throw Error('display unavailable');},getPrimaryDisplay(){throw Error('display unavailable');},getAllDisplays(){return [];}};
  const fallback=electronOptions.initialMainWindowOptions(unavailable,{preferCursor:false});
  assert.deepEqual(tuple(large),TARGET,'Current pinned Electron large-workarea window target changed.');
  assert.deepEqual(tuple(fallback),TARGET,'Current pinned Electron no-display fallback target changed.');
  assert.deepEqual(tuple(tauriWindow),TARGET,'Tauri configured logical main window target changed.');
  const compact=electronOptions.fitMainWindowWorkArea({x:11,y:23,width:700,height:510});
  assert.deepEqual(compact,{x:19,y:31,width:684,height:494,minWidth:684,minHeight:494},'Electron small-workarea clamp changed.');
  return Object.freeze({electron:tuple(large),tauri:tuple(tauriWindow),smallWorkArea:compact});
}
function verifyObservedElectron(defaults,electronOptions){
  const {bounds,workArea,minimum,content}=defaults||{};
  assert.ok(positiveRect(bounds)&&positiveRect(workArea),'Actual Electron window/work-area bounds missing.');
  assert.ok(Array.isArray(content)&&content.length===2&&content.every(n=>Number.isSafeInteger(n)&&n>0),'Actual Electron client dimensions missing.');
  const fitted=electronOptions.fitMainWindowWorkArea(workArea);
  assert.ok(fitted,'Actual observed Electron monitor did not yield fit.');
  assert.deepEqual(minimum,[Math.min(fitted.minWidth,bounds.width),Math.min(fitted.minHeight,bounds.height)],'Actual Electron native minimum did not match its current monitor and owner.');
  assert.ok(bounds.width<=workArea.width&&bounds.height<=workArea.height,'Initial actual Electron window overflows its observed work area.');
  return Object.freeze({bounds,workArea,content,minimum});
}
function parseFixtureInitial(line){
  // The shell-parity top-ci fixture deliberately records the pre-resize raw
  // WebView window and disables the real startup fitter; the separate signed
  // installer smoke proves physical min-track/client resize. Do not treat a
  // fixture startup size as a production startup work-area measurement.
  const m=/^DKDS_SHELL_INITIAL (\d+)x(\d+) @ (\d+(?:\.\d+)?)$/.exec(line||'');
  assert.ok(m,'Missing actual pre-capture WebView2 size/scale evidence.');
  const values=m.slice(1).map(Number);
  assert.ok(values.every(n=>Number.isFinite(n)&&n>0),'Invalid observed WebView2 size/scale.');
  return Object.freeze({physical:[values[0],values[1]],scale:values[2],fixtureOnly:true});
}
module.exports=Object.freeze({TARGET,verifyDeclaredWindow,verifyObservedElectron,parseFixtureInitial});
