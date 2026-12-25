'use strict';
// Exact primary main frame only. Preload consumes fixed trusted Unit clicks;
// sealed native parent/helper independently recheck current owner and consent.
function install({ipcMain,ownerCoordinator,host}){
 const local=event=>{const win=ownerCoordinator.fromEvent(event);if(!win)throw Error('请在主窗口操作跨电脑工程。');return win;};
 ipcMain.handle('pairedNative:peer',(event,request)=>host.request(local(event),'peer',request));
 ipcMain.handle('pairedNative:project',(event,request)=>host.request(local(event),'project',request));
}
module.exports=Object.freeze({install});
