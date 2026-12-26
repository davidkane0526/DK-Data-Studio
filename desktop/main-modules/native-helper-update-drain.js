'use strict';
// Main-process replacement coordinator for exactly the two fixed native
// helpers. No process/PID/path commands or generic resource registry.
function create({paired=()=>null,smb=()=>null}={}){
 let serial=0,active=null;
 async function begin(){
  // Online and LAN updater callers share one replacement reservation.
  // A second installer must never start on someone else's drain token.
  if(active)return Object.freeze({drained:false,token:0});
  const row={token:++serial,paired:paired(),smb:smb(),receipts:null};active=row;
  const hosts=[row.paired,row.smb];
  const results=await Promise.allSettled(hosts.map(host=>Promise.resolve().then(()=>host?host.beginUpdateDrain():{drained:true,token:0})));
  row.receipts=results.map(r=>r.status==='fulfilled'&&r.value?.drained===true&&Number.isSafeInteger(r.value.token)?r.value:null);
  if(row.receipts.every(Boolean)&&active===row)return Object.freeze({drained:true,token:row.token});
  // Installer did not start. Do not leave a successfully drained sibling
  // sealed due to a failed/remaining exact child owned by the other host.
  await Promise.allSettled(hosts.map((host,i)=>host&&row.receipts[i]?Promise.resolve().then(()=>host.failedUpdate(row.receipts[i].token)):true));
  if(active===row)active=null;
  return Object.freeze({drained:false,token:row.token});
 }
 async function failed(token){
  const row=active;
  if(!row||row.token!==token||row.releasing||!row.receipts?.every(Boolean))return false;
  // Consume before callbacks, but retain the reservation until both callbacks
  // settle. Duplicate/stale tokens cannot reopen a host or start a second installer.
  row.releasing=true;
  const hosts=[row.paired,row.smb];
  const result=await Promise.allSettled(hosts.map((host,i)=>host?Promise.resolve().then(()=>host.failedUpdate(row.receipts[i].token)):true));
  if(active===row)active=null;
  return result.every(r=>r.status==='fulfilled'&&r.value===true);
 }
 return Object.freeze({begin,failed});
}
// Compose the two separate native process owners once at app-ready. The
// caller continues to hold their exact instances for shutdown/drain.
function install({app,ipcMain,ownerCoordinator,confirm}){
 const paired=require('./paired-native-launcher').create({app,ownerCoordinator,confirm});
 require('./paired-native-bindings').install({ipcMain,ownerCoordinator,host:paired});
 const smb=require('./smb-picker-native-launcher').create({app});
 require('./smb-picker-native-bindings').install({ipcMain,fromEvent:ownerCoordinator.fromEvent,host:smb});
 return Object.freeze({paired,smb});
}
module.exports=Object.freeze({create,install});
