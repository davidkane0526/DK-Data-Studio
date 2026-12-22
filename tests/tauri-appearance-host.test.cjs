'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'..'),script=fs.readFileSync(path.join(root,'src/core/host/tauri-appearance-host.js'),'utf8');
const main='/src/index.html',top='/src/plugin-window/index.html';
function start({page=main,native=true,saved=null,invoke=async()=>({theme:null,revision:0})}={}){
 const events=new Map(), calls=[];
 const window={location:{pathname:page},localStorage:{getItem:()=>saved},
  addEventListener:(key,cb)=>events.set(key,cb),
  ...(native?{__TAURI__:{core:{invoke:(...args)=>{calls.push(args);return invoke(...args);}}}}:{})};
 vm.runInNewContext(script,{window});
 return {api:window.DKDSTauriAppearance,calls,emit:(row)=>events.get('dkds:tauri-native-appearance')({detail:row})};
}
const later=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
test('ordinary Electron/web and other pages are unchanged; TOP has get/event but not set',async()=>{
 assert.equal(start({native:false}).api,undefined);
 assert.equal(start({page:'/not-core.html'}).api,undefined);
 let row={theme:null,revision:0};
 const f=start({page:top,saved:'dark',invoke:async()=>row}), observed=[];
 assert.equal(f.api.appearanceSetTheme,undefined);
 const drop=f.api.onAppearanceThemeChanged(v=>observed.push(v));
 assert.equal(await f.api.appearanceGetTheme(),null);
 assert.deepEqual(f.calls,[['appearance_get']]);
 // Synthetic DOM data is ignored; only the authorized reply can repaint.
 row={theme:'dark',revision:2}; f.emit({theme:'light',revision:100}); await Promise.resolve();
 row={theme:'light',revision:1}; f.emit({theme:'light',revision:101}); await Promise.resolve();
 row={theme:'bogus',revision:3}; f.emit({theme:'light',revision:102}); await Promise.resolve();
 drop(); row={theme:'light',revision:4}; f.emit({}); await Promise.resolve();
 assert.deepEqual(observed,['dark']);
});
test('a stale boot read cannot undo a new main selection or migrate over it',async()=>{
 const boot=later();
 const f=start({saved:'light',invoke:(name,args)=>name==='appearance_get'?boot.promise:Promise.resolve({theme:args.theme,revision:2})});
 const reading=f.api.appearanceGetTheme(), observed=[];
 f.api.onAppearanceThemeChanged(v=>observed.push(v)); await f.api.appearanceSetTheme('dark');
 boot.resolve({theme:null,revision:0});
 assert.equal(await reading,null);
 assert.equal(f.calls.length,2); assert.equal(f.calls[1][1].theme,'dark');
 assert.deepEqual(observed,['dark']);
});
test('only the main persisted explicit mode seeds unset native state; invalid values never invoke',async()=>{
 const f=start({saved:'dark',invoke:async(name,args)=>name==='appearance_get'?{theme:null,revision:0}:{theme:args.theme,revision:1}});
 assert.equal(await f.api.appearanceGetTheme(),'dark');
 assert.equal(f.calls[1][1].theme,'dark');
 await assert.rejects(f.api.appearanceSetTheme('Dark'),/Invalid native appearance/);
 assert.equal(f.calls.length,2);
 const existing=start({saved:'dark',invoke:async()=>({theme:'light',revision:0})});
 assert.equal(await existing.api.appearanceGetTheme(),'light');assert.equal(existing.calls.length,1);
 const noPreference=start();
 assert.equal(await noPreference.api.appearanceGetTheme(),null); assert.equal(noPreference.calls.length,1);
});
test('native responses are serialized and obsolete modes never repaint over rapid picks',async()=>{
 const first=later(),f=start({invoke:async(name,args)=>name==='appearance_get'?{theme:'dark',revision:1}:args.theme==='dark'?first.promise:{theme:'light',revision:2}}), observed=[];
 f.api.onAppearanceThemeChanged(v=>observed.push(v));
 const initial=f.api.appearanceSetTheme('dark');
 await Promise.resolve();
 const newest=f.api.appearanceSetTheme('light');
 f.emit({theme:'dark',revision:1});first.resolve({theme:'dark',revision:1});
 await initial;await newest;
 assert.deepEqual(observed,['light']);
 f.emit({theme:'dark',revision:1});await Promise.resolve();
 assert.deepEqual(observed,['light']);
});
test('entry adds facade before runtime and only main can invoke write',()=>{
 for(const file of ['src/index.html','src/plugin-window/index.html']){
  const html=fs.readFileSync(path.join(root,file),'utf8');
  const bridge=html.indexOf('tauri-appearance-host.js'),theme=html.indexOf('core/theme/runtime.js');
  assert.ok(bridge>=0&&bridge<theme);
 }
 const permissions=id=>JSON.parse(fs.readFileSync(path.join(root,'src-tauri/capabilities',id+'.json'))).permissions;
 assert.ok(permissions('main-project').includes('allow-appearance-set'));
 assert.ok(permissions('dedicated-activity').includes('allow-appearance-get'));
 assert.ok(!permissions('dedicated-activity').includes('allow-appearance-set'));
});
