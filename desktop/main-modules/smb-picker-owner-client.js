'use strict';
// One independent SMB-picker child lifecycle. The existing paired helper
// lifecycle primitive is instantiated separately; no paired domains,
// process enumeration, renderer request data or arbitrary command.
const {create:createLifecycle}=require('./paired-helper-lifecycle');
const error=()=>Error('原生 SMB 连接已结束，请重新选取目录。');
const same=(a,b)=>!!a&&!!b&&a.window===b.window&&a.frame===b.frame&&a.document===b.document;
function live(owner){try{return !!owner&&typeof owner.document==='string'&&owner.document.length>0&&owner.live()===true;}catch{return false;}}
function create({supported,launch}={}){
 if(typeof supported!=='function'||typeof launch!=='function')throw error();
 const lifecycle=createLifecycle({graceMs:600,killMs:600});
 let blocked=false,epoch=0,active=null,opening=null,draining=null;
 function current(row){return !!row&&!blocked&&row.epoch===epoch&&live(row.owner)&&row.wire.current()===true;}
 function clearActive(){
  const old=active;active=null;
  try{old?.wire.close();}catch{}
 }
 function drainNormal(owner=null){
  if(draining)return draining.promise;
  const row={owner,promise:null};
  const work=(async()=>{
   lifecycle.retryDrain();const result=await lifecycle.beginDrain();
   if(result.drained&&!blocked)lifecycle.finishFailedUpdate(result.token);
   return result.drained;
  })();
  row.promise=work;draining=row;
  work.then(()=>{if(draining===row)draining=null;},()=>{if(draining===row)draining=null;});
  return work;
 }
 async function retireNormal(owner){
  // Invalidate future spawn/late replies before touching the pipe.
  epoch++;clearActive();return drainNormal(owner);
 }
 function ensureSession(owner){
  if(blocked||!live(owner)||!supported())return Promise.reject(error());
  if(current(active)&&same(owner,active.owner))return Promise.resolve(active.wire);
  if(opening){
   if(same(owner,opening.owner)&&opening.epoch===epoch&&live(owner))return opening.promise;
   return Promise.reject(Error('SMB 正在结束上一项操作。'));
  }
  // Reserve the opening synchronously before waiting for a previous drain.
  // Concurrent trusted clicks cannot launch two helpers.
  const previous=active?retireNormal(active.owner):draining?.promise||null;
  const token=epoch,row={owner,epoch:token,promise:null};
  opening=row;
  const fresh=()=>!blocked&&token===epoch&&live(owner);
  const attach=(child,retire)=>fresh()&&lifecycle.attach(child,retire);
  const work=Promise.resolve().then(async()=>{
   let wire=null;
   try{
    if(previous&&!await previous)throw error();
    if(!fresh())throw error();
    if(!lifecycle.canLaunch()){
     if(!await drainNormal(owner)||!fresh()||!lifecycle.canLaunch())throw error();
    }
    wire=await launch(owner,{fresh,attach});
    if(!fresh()||!wire?.current?.()||typeof wire.close!=='function'||!wire.done)throw error();
    const next={owner,epoch:token,wire};active=next;
    // OS exit, malformed frame, stale document and timeouts all end
    // the scoped root. Drain only this exact client if still current.
    const done=()=>{if(active===next){active=null;epoch++;void drainNormal(next.owner).catch(()=>{});}};
    Promise.resolve(wire.done).then(done,done);
    return wire;
   }catch(e){
    try{wire?.close();}catch{}
    if(token===epoch){epoch++;await drainNormal(owner);}
    throw e;
   }
  });
  row.promise=work.finally(()=>{if(opening===row)opening=null;});
  return row.promise;
 }
 function selected(owner){
  if(!current(active)||!same(owner,active.owner))throw Error('请先选取当前窗口的 SMB 共享目录。');
  return active.wire;
 }
 async function revokeOwner(owner){
  if(!same(owner,active?.owner)&&!same(owner,opening?.owner))return same(owner,draining?.owner)?draining.promise:true;
  return retireNormal(owner);
 }
 async function revoke(owner){
  if(!same(owner,active?.owner)&&!same(owner,opening?.owner))return same(owner,draining?.owner)?draining.promise:true;
  try{if(current(active))await active.wire.revoke();}catch{/* Pipe is retired below, including a busy/modal operation. */}
  return revokeOwner(owner);
 }
 async function close(owner){
  if(!same(owner,active?.owner)&&!same(owner,opening?.owner))return same(owner,draining?.owner)?draining.promise:true;
  // A different owner's new selection cannot be retired by an old reply.
  const row=active;
  if(current(row)&&same(owner,row.owner)){try{await row.wire.finish();}catch{}}
  return revokeOwner(owner);
 }
 async function beginUpdateDrain(){
  blocked=true;epoch++;clearActive();lifecycle.retryDrain();return lifecycle.beginDrain();
 }
 function failedUpdate(token){
  if(!lifecycle.finishFailedUpdate(token))return false;
  blocked=false;return true;
 }
 async function stopForQuit(){blocked=true;epoch++;clearActive();lifecycle.retryDrain();return lifecycle.beginDrain();}
 return Object.freeze({
  supported:()=>{try{return supported()===true;}catch{return false;}},
  pick:async owner=>(await ensureSession(owner)).pick(),
  list:(owner,value)=>selected(owner).list(value),
  read:(owner,paths)=>selected(owner).read(paths),
  revoke,close,revokeOwner,beginUpdateDrain,failedUpdate,stopForQuit
 });
}
module.exports=Object.freeze({create});
