'use strict';
// Ask the open workspace before the app quits. Anything but a clear yes keeps the app open.
function createQuitGate({isQuitting,prepareToQuit,finishQuit,logFailure}){
 let quitCheck=null;
 return (reason='quit')=>{
  if(isQuitting())return isQuitting();
  if(!quitCheck)quitCheck=Promise.resolve().then(()=>prepareToQuit(reason))
   .then(approved=>approved===true?finishQuit(reason):false)
   .catch(error=>{logFailure('measurement-close-check',error);return false;})
   .finally(()=>{quitCheck=null;});
  return quitCheck;
 };
}
// Workspaces answer the event through detail.waitUntil(promise of true or false).
// The next event name is sent only when nobody answered the one before it.
async function preparePrimaryWindowClose(win,eventNames=['dkds:prepare-to-close']){
 if(!win||win.isDestroyed())return true;
 const contents=win.webContents;
 if(contents.isDestroyed()||contents.isCrashed())return false;
 const url=contents.getURL();
 if(!url||url==='about:blank')return true;
 if(!url.startsWith('file:'))return false;
 return (await contents.executeJavaScript(`(async()=>{
  const checks=[];
  for(const name of ${JSON.stringify(eventNames)}){
   window.dispatchEvent(new CustomEvent(name,{detail:{waitUntil(check){checks.push(Promise.resolve(check));}}}));
   if(checks.length)break;
  }
  return (await Promise.all(checks)).every(result=>result===true);
 })()`))===true;
}
module.exports={createQuitGate,preparePrimaryWindowClose};
