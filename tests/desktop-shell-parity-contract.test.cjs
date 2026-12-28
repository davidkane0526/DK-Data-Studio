'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const geometry=require('../scripts/shell-parity-contract.cjs');
const tauri=JSON.parse(fs.readFileSync(path.join(__dirname,'../src-tauri/tauri.conf.json'),'utf8')).app.windows.find(x=>x.label==='main');
const fixture={
 fitMainWindowWorkArea(area){const w=Math.min(1680,area.width<1680?area.width-16:1680),h=Math.min(1040,area.height<1040?area.height-16:1040);return {x:area.x+Math.floor((area.width-w)/2),y:area.y+Math.floor((area.height-h)/2),width:w,height:h,minWidth:Math.min(860,w),minHeight:Math.min(640,h)}},
 initialMainWindowOptions(){return {width:1680,height:1040,minWidth:860,minHeight:640}}
};
test('declared target and compact clamp are checked independently, not copied from old baseline',()=>{
 const r=geometry.verifyDeclaredWindow(tauri,fixture);assert.deepEqual(r.tauri,[1680,1040,860,640]);assert.deepEqual(r.electron,r.tauri);
 assert.throws(()=>geometry.verifyDeclaredWindow({...tauri,minWidth:1200,minHeight:760},fixture),/Tauri configured/);
 assert.throws(()=>geometry.verifyDeclaredWindow(tauri,{...fixture,fitMainWindowWorkArea:area=>({...fixture.fitMainWindowWorkArea(area),minWidth:1200})}),/Current pinned Electron large-workarea/);
 assert.throws(()=>geometry.verifyDeclaredWindow(tauri,{...fixture,initialMainWindowOptions:()=>({...fixture.initialMainWindowOptions(),minHeight:760})}),/fallback/);
 assert.throws(()=>geometry.verifyDeclaredWindow(tauri,{...fixture,fitMainWindowWorkArea:area=>area.width===700?{...fixture.fitMainWindowWorkArea(area),minHeight:640}:fixture.fitMainWindowWorkArea(area)}),/small-workarea/);
});
test('actual minimum must match monitor and exact native bounds; missing evidence is not a pass',()=>{
 const d={bounds:{x:8,y:8,width:992,height:695},workArea:{x:0,y:0,width:1008,height:711},content:[992,695],minimum:[860,640]};
 assert.deepEqual(geometry.verifyObservedElectron(d,fixture).minimum,[860,640]);
 assert.throws(()=>geometry.verifyObservedElectron({...d,minimum:[1200,760]},fixture),/Actual Electron native minimum/);
 assert.throws(()=>geometry.verifyObservedElectron({...d,workArea:{x:0,y:0,width:900,height:700}},fixture),/overflows/);
 assert.throws(()=>geometry.verifyObservedElectron({...d,bounds:null},fixture),/bounds missing/);
 assert.deepEqual(geometry.parseFixtureInitial('DKDS_SHELL_INITIAL 1680x1040 @ 1.25'),{physical:[1680,1040],scale:1.25,fixtureOnly:true});
 assert.throws(()=>geometry.parseFixtureInitial('DKDS_SHELL_INITIAL 0x1040 @ 1.25'),/Invalid observed/);
 assert.throws(()=>geometry.parseFixtureInitial(null),/Missing actual/);
});
const baseline=process.env.DKDS_SHELL_PARITY_BASELINE;
test('actual immutable current Electron helper and Tauri configuration satisfy the approved declaration',{skip:!baseline},()=>{
 const helper=require(path.join(path.resolve(baseline),'desktop/main-modules/initial-main-window-options.js'));
 assert.deepEqual(geometry.verifyDeclaredWindow(tauri,helper).electron,geometry.TARGET);
});
