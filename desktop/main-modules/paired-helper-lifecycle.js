'use strict';
// Main-process only owned ChildProcess lifecycle. No PID lookup, generic
// process command, renderer or network entrypoint. The sealed launcher must
// hand this coordinator its exact direct child and retire its protocol.
function create({graceMs=1000,killMs=1000}={}){
  let owned=null,drain=null,sealed=false,serial=0;
  const validDuration=value=>Number.isInteger(value)&&value>=1&&value<=5000;
  if(!validDuration(graceMs)||!validDuration(killMs))throw Error('Invalid paired helper lifecycle deadline');
  const exited=child=>child.exitCode!==null||child.signalCode!==null;
  function attach(child,retire){
    if(sealed||owned||drain||!child||typeof child.once!=='function'||typeof child.kill!=='function'||
      !Number.isInteger(child.pid)||child.pid<=0||!child.stdin||typeof child.stdin.end!=='function'||typeof retire!=='function'||exited(child))return false;
    const row={child,retire,exited:false,retired:false,wait:null,resolve:null};
    row.wait=new Promise(resolve=>{row.resolve=resolve;});
    row.finish=()=>{if(row.exited)return;row.exited=true;row.resolve(true);if(owned===row&&!drain)owned=null;};
    child.once('exit',row.finish);
    child.once('close',()=>{if(exited(child))row.finish();});
    // A native child error alone is not evidence of process exit.
    child.on('error',()=>{});
    child.stdin.on?.('error',()=>{});
    owned=row;
    if(exited(child))row.finish();
    return !row.exited;
  }
  function waitForExit(row,ms){
    if(row.exited||exited(row.child)){row.finish();return Promise.resolve(true);}
    return new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(false),ms);
      row.wait.then(()=>{clearTimeout(timer);resolve(true);});
    });
  }
  async function stopOwned(row){
    if(!row)return true;
    if(!row.retired){
      row.retired=true;
      try{row.retire();}catch{}
      try{row.child.stdin.end();}catch{}
    }
    if(await waitForExit(row,graceMs))return true;
    // Only the exact still-live child object this main process created;
    // never a PID from renderer/request or a system-process traversal.
    if(!row.exited&&!exited(row.child)){try{row.child.kill();}catch{}}
    return waitForExit(row,killMs);
  }
  // A returned drain token seals launch until the exact update outcome.
  // The caller must not spawn an installer unless drained===true.
  async function beginDrain(){
    sealed=true;
    if(drain)return drain.promise;
    const token=++serial,row=owned;
    const pending={token,drained:false,promise:null};
    pending.promise=(async()=>{
      const drained=await stopOwned(row);
      pending.drained=drained;
      if(drained&&owned===row)owned=null;
      return Object.freeze({token,drained});
    })();
    drain=pending;return pending.promise;
  }
  function finishFailedUpdate(token){
    if(!drain||drain.token!==token||!drain.drained||owned)return false;
    drain=null;sealed=false;return true;
  }
  // Retry a previously failed drain only after the exact owned child has
  // exited. No release while process/held package identity is unresolved.
  function retryDrain(){
    if(!drain||drain.drained||!owned||(!owned.exited&&!exited(owned.child)))return false;
    owned.finish();owned=null;drain=null;return true;
  }
  return Object.freeze({attach,beginDrain,finishFailedUpdate,retryDrain,canLaunch:()=>!sealed&&!owned&&!drain});
}
module.exports=Object.freeze({create});
