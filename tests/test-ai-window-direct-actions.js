'use strict';
const assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {install,observerChannels:C}=require('../desktop/main-modules/ai-window-observer');
const handlers={},listeners={},windows=new Map(),packet=[];
const win=(id)=>{
 const w=new EventEmitter();
 Object.assign(w,{webContents:{id,mainFrame:{},getURL:()=>id===1?'file:///app/src/index.html':'file:///app/src/plugin-window/index.html',
   send:(channel,row)=>packet.push({at:id,channel,row})},closed:false,isDestroyed(){return this.closed;},isVisible(){return !this.closed;}});
 return w;
};
const primary=win(1),a=win(2),b=win(3);let focus=a;
const event=(w,forged=false)=>({sender:w.webContents,senderFrame:forged?{}:w.webContents.mainFrame});
const boot=()=>({ownerWebContentsId:1,projectTabId:'active-tab',project:{host:{projectId:'document'}},activityId:'extension',pluginWindow:{pluginId:'example.plugin'}});
windows.set(2,boot());windows.set(3,boot());
const broker=install({ipcMain:{handle:(k,h)=>handlers[k]=h,on:(k,h)=>listeners[k]=h},primary:()=>primary,focused:()=>focus,bootstrap:windows});
const reply=(w,id,snapshot)=>listeners[C.reply](event(w),{id,snapshot});
async function observe(w){
 focus=w;
 const done=handlers[C.inspect](event(primary),{}),id=packet.at(-1).row.id;
 reply(w,id,{schema:'dkds.ui.controls.v1',frame:{kind:'plugin-window',activity:'extension',id:'renderer-'+w.webContents.id},nodes:[]});
 assert.equal((await done).state,'observed');
}
const target=(w,patch={})=>({windowId:'renderer-'+w.webContents.id,controlRef:'c1',activityId:'extension',actionId:'panel-view',itemId:'open',scope:{tab:'active-tab',project:'document'},source:'mcp',...patch});
const request=(w,patch)=>handlers[C.prepare](event(primary),target(w,patch));
const commit=(id,approve=true)=>handlers[C.commit](event(primary),{id,approve});
const fail=(out,code)=>assert.deepEqual(out,{ok:false,code});
(async()=>{
 await observe(a);await observe(b);
 fail(await request(a),'WINDOW_ACTION_FOCUS_CHANGED');
 focus=a;
 fail(await request(a,{controlRef:''}),'WINDOW_ACTION_TARGET_REQUIRED');
 fail(await request(a,{scope:{tab:'active-tab',project:'old-document'}}),'WINDOW_ACTION_PROJECT_CHANGED');
 fail(await handlers[C.prepare](event(primary,true),target(a)),'WINDOW_ACTION_INVALID_SENDER');
 const first=request(a,{x:123,y:456});const id=packet.at(-1).row.id;
 assert.equal(packet.at(-1).at,2);assert.equal(packet.at(-1).row.kind,'prepare-action');
 assert.equal(Object.hasOwn(packet.at(-1).row,'x'),false);
 reply(b,id,{state:'prepared'}); // A twin window cannot forge the preparation acknowledgement.
 fail(await commit(id),'WINDOW_ACTION_NOT_PREPARED');
 reply(a,id,{state:'prepared'});assert.deepEqual(await first,{id,state:'prepared'});
 fail(await handlers[C.commit](event(a),{id,approve:true}),'WINDOW_ACTION_NOT_PREPARED');
 const outcome=commit(id);assert.equal(packet.at(-1).row.kind,'commit-action');
 fail(await commit(id),'WINDOW_ACTION_NOT_PREPARED');
 reply(b,id,{ok:true,result:{view:'wrong'}});
 reply(a,id,{ok:true,result:{view:'settings'}});
 assert.deepEqual(await outcome,{ok:true,windowId:'renderer-2',activityId:'extension',id:'panel-view',itemId:'open',result:{view:'settings'}});
 fail(await commit(id),'WINDOW_ACTION_NOT_PREPARED');
 const next=request(a);const id2=packet.at(-1).row.id;
 reply(a,id2,{state:'prepared'});await next;
 fail(await commit(id2,false),'WINDOW_ACTION_PROJECT_CHANGED');
 assert.equal(packet.at(-1).row.kind,'cancel-action');
 const third=request(a);focus=b;a.emit('blur');
 fail(await third,'WINDOW_ACTION_FOCUS_CHANGED');
 focus=a;
 const fourth=request(a);a.closed=true;a.emit('closed');fail(await fourth,'WINDOW_ACTION_FOCUS_CHANGED');
 assert.equal(broker.pending(),0);
 console.log('Independent action broker: two same-name windows, sender, scope, focus, closure, exactly-once commit and no coordinates PASS');
})().catch(err=>{console.error(err);process.exitCode=1;});
