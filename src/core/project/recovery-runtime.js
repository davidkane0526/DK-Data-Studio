/* Recovery of unsaved work for plugins (ctx.recovery). It knows no instrument.
   Stored outside the project:
   - snapshot: the last project state plus the IDs of its artifacts;
   - run:<runId>: the raw input of each publication, so it can be published again unchanged.
   Storage is injected (IndexedDB in the app, memory in tests). */
'use strict';
(() => {
 const clone=value=>JSON.parse(JSON.stringify(value));
 const idList=value=>Array.isArray(value)?[...new Set(value.filter(id=>typeof id==='string'&&id))]:[];

 function memoryStorage(){
  const rows=new Map();
  return Object.freeze({
   get:async key=>rows.has(key)?clone(rows.get(key)):null,
   put:async(key,value)=>{rows.set(key,clone(value));},
   delete:async key=>{rows.delete(key);},
   keys:async()=>[...rows.keys()]
  });
 }

 function indexedDbStorage(factory,name){
  if(!factory||typeof factory.open!=='function')return null;
  let opening=null;
  const open=()=>opening||(opening=new Promise((resolve,reject)=>{
   const request=factory.open(name,1);
   request.onupgradeneeded=()=>request.result.createObjectStore('kv');
   request.onsuccess=()=>resolve(request.result);
   request.onerror=()=>{opening=null;reject(request.error);};
  }));
  const run=async(mode,operation)=>{
   const db=await open();
   return new Promise((resolve,reject)=>{
    const transaction=db.transaction('kv',mode);
    const request=operation(transaction.objectStore('kv'));
    let result;
    request.onsuccess=()=>{result=request.result;};
    transaction.oncomplete=()=>resolve(result);
    transaction.onerror=()=>reject(transaction.error);
    transaction.onabort=()=>reject(transaction.error||Error('Recovery transaction aborted'));
   });
  };
  return Object.freeze({
   get:key=>run('readonly',store=>store.get(key)).then(value=>value??null),
   put:(key,value)=>run('readwrite',store=>store.put(clone(value),key)),
   delete:key=>run('readwrite',store=>store.delete(key)),
   keys:()=>run('readonly',store=>store.getAllKeys())
  });
 }

 function create(storage,{schema,validResult,maxRuns=200,keepUnreferencedMs=7*24*3600e3,now=()=>Date.now()}={}){
  if(!storage)throw Error('Workspace recovery requires storage');
  if(!schema||typeof validResult!=='function')throw Error('Workspace recovery requires a schema and a result check');
  async function saveSnapshot({state,artifactIds}){
   if(!state||typeof state!=='object')throw Error('Recovery snapshot requires state');
   await storage.put('snapshot',{schema,savedAt:now(),state:clone(state),artifactIds:idList(artifactIds)});
  }
  async function savePublication({runId,kind,artifactIds,result}){
   const ids=idList(artifactIds);
   if(typeof runId!=='string'||!runId||!ids.length||!validResult(result))
    throw Error('Recovery publication requires run ID, artifact IDs and raw rows');
   await storage.put('run:'+runId,{schema,savedAt:now(),runId,kind:kind==='sequence'?'sequence':'run',artifactIds:ids,result:clone(result)});
  }
  async function runs(){
   const keys=(await storage.keys()).filter(key=>String(key).startsWith('run:'));
   const rows=[];
   for(const key of keys){const row=await storage.get(key);if(row?.schema===schema)rows.push(row);}
   return rows.sort((a,b)=>a.savedAt-b.savedAt);
  }
  // The last snapshot decides what is restored: its state and the runs whose
  // artifacts were still in that project.
  async function load(){
   const snapshot=await storage.get('snapshot');
   if(snapshot?.schema!==schema||!snapshot.state)return null;
   const wanted=new Set(snapshot.artifactIds||[]);
   const restorable=(await runs()).filter(row=>row.artifactIds.some(id=>wanted.has(id)));
   return {savedAt:snapshot.savedAt,state:snapshot.state,artifactIds:[...wanted],runs:restorable};
  }
  // Unreferenced runs (deleted data, another project) are kept for a while and
  // capped, oldest first; referenced runs are never pruned.
  async function prune(){
   const snapshot=await storage.get('snapshot'),wanted=new Set(snapshot?.artifactIds||[]);
   const all=await runs(),loose=all.filter(row=>!row.artifactIds.some(id=>wanted.has(id)));
   const expired=new Set(loose.filter(row=>now()-row.savedAt>keepUnreferencedMs).map(row=>row.runId));
   const overflow=all.length-expired.size-maxRuns;
   if(overflow>0)for(const row of loose.filter(row=>!expired.has(row.runId)).slice(0,overflow))expired.add(row.runId);
   for(const runId of expired)await storage.delete('run:'+runId);
   return expired.size;
  }
  async function clear(){for(const key of await storage.keys())await storage.delete(key);}
  return Object.freeze({saveSnapshot,savePublication,load,prune,clear,runs});
 }

 const api=Object.freeze({create,memoryStorage,indexedDbStorage});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 if(typeof window!=='undefined')window.DKDSRecovery=api;
})();
