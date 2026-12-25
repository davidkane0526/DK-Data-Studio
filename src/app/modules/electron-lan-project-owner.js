'use strict';
const {createOwnerProjection}=require('./lan-owner-projection');
// The renderer seam is synchronous, read-only and bound to the exact current
// Core mount. The native host independently attests its window and document,
// and checks all response fields before serving authenticated loopback HTTP.
function install({win,readScope,current,store,settings}){
 if(win!==win.top||win.location?.protocol!=='file:'||win.electronAPI?.isElectronApp!==true||
    !/\/src\/index\.html$/.test(win.location?.pathname||''))return false;
 if(Object.hasOwn(win,'__DKDSElectronProjectProjection'))return false;
 Object.defineProperty(win,'__DKDSElectronProjectProjection',{configurable:false,writable:false,value:request=>{
   const scope=readScope(),live=current();
   if(!scope||!live())return null;
   if(request?.kind==='scope')return JSON.stringify({scope});
   const wanted=request?.scope;
   if(scope.projectId!==wanted?.projectId||scope.tabId!==wanted?.tabId||scope.mount!==wanted?.mount)return null;
   const owner=createOwnerProjection({readScope,store:store(),current:live,settings});
   if(!owner)return null;
   let payload=null;
   if(request.kind==='index')payload=owner.committedIndexPage(request.cursor);
   else if(request.kind==='workflows')payload=owner.workflowIndex(request.cursor);
   else if(request.kind==='header')payload=owner.publicTableHeader(request.artifactId);
   else if(request.kind==='rows')payload=owner.publicTableRange(request.range);
   else return null;
   return live()?JSON.stringify({scope,payload}):null;
 }});
 return true;
}
module.exports=Object.freeze({install});
