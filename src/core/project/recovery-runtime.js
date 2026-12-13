/* Recovery of unsaved work for plugins (ctx.recovery). No domain policy here.
   snapshot: active project and artifact IDs; run:<id>: raw publication.
   meta:<id>: small, atomic index record. Legacy entries are indexed once on demand. */
'use strict';
(() => {
 const clone=value=>JSON.parse(JSON.stringify(value));
 const idList=value=>Array.isArray(value)?[...new Set(value.filter(id=>typeof id==='string'&&id))]:[];
 const validProjectId=id=>typeof id==='string'&&/^project-[a-f0-9]{32}$/.test(id);
 function newProjectId(){
  // getRandomValues also works on non-secure local network origins.
  const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16));
  return 'project-'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
 }
 function memoryStorage(){
  const rows=new Map();
  return Object.freeze({
   get:async key=>rows.has(key)?clone(rows.get(key)):null,
   put:async(key,value)=>{rows.set(key,clone(value));},
   delete:async key=>{rows.delete(key);},
   keys:async()=>[...rows.keys()],
   batch:async(puts,deletes=[])=>{
    const copies=puts.map(([k,v])=>[k,clone(v)]);
    for(const key of deletes)rows.delete(key);
    for(const [k,v] of copies)rows.set(k,v);
   }
  });
 }
 function indexedDbStorage(factory,name){
  if(!factory||typeof factory.open!=='function')return null;
  let opening=null;
  const open=()=>opening||(opening=new Promise((resolve,reject)=>{
   const request=factory.open(name,1);
   request.onupgradeneeded=()=>request.result.createObjectStore('kv');
   request.onsuccess=()=>{
    const db=request.result;
    db.onversionchange=()=>{db.close();opening=null;};
    resolve(db);
   };
   request.onerror=()=>{opening=null;reject(request.error);};
  }));
  // Enqueue every operation synchronously on one transaction. In particular,
  // a structured-clone error on a later write must not commit the earlier one.
  const run=async(mode,operation)=>{
   const db=await open();
   return new Promise((resolve,reject)=>{
    const tx=mode==='readwrite'?db.transaction('kv',mode,{durability:'strict'}):db.transaction('kv',mode);
    let result;
    tx.oncomplete=()=>resolve(result);
    tx.onerror=()=>reject(tx.error||Error('Recovery transaction failed'));
    tx.onabort=()=>reject(tx.error||Error('Recovery transaction aborted'));
    try{
     const request=operation(tx.objectStore('kv'));
     if(request)request.onsuccess=()=>{result=request.result;};
    }catch(error){try{tx.abort();}catch{}reject(error);}
   });
  };
  return Object.freeze({
   get:key=>run('readonly',store=>store.get(key)).then(value=>value??null),
   put:(key,value)=>run('readwrite',store=>store.put(value,key)),
   delete:key=>run('readwrite',store=>store.delete(key)),
   keys:()=>run('readonly',store=>store.getAllKeys()),
   summaries:()=>run('readonly',store=>store.getAll(IDBKeyRange.bound('meta:','meta;',false,true))),
   batch:(puts,deletes=[])=>run('readwrite',store=>{
    for(const key of deletes)store.delete(key);
    for(const [k,v] of puts)store.put(v,k);
   })
  });
 }
 function create(storage,{schema,validResult,maxRuns=200,keepUnreferencedMs=7*24*3600e3,now=()=>Date.now()}={}){
  if(!storage)throw Error('Workspace recovery requires storage');
  if(!schema||typeof validResult!=='function')throw Error('Workspace recovery requires a schema and a result check');
  // Serialise recovery operations from the same workspace; do not keep a failed
  // transaction in the queue. Storage remains injectable for other hosts/tests.
  let tail=Promise.resolve();
  const serial=(fn,snapshot=false)=>async(...args)=>{
   // Capture inputs at the call site, not after an earlier async save finishes.
   const values=snapshot?clone(args):args;
   const task=tail.then(()=>fn(...values));tail=task.catch(()=>{});return task;
  };
  const identity=id=>{
   if(id==null||id==='')return {};
   if(typeof id!=='string'||id.length>256||!id.trim())throw Error('Invalid recovery project identity');
   return {projectId:id};
  };
  const header=({schema,savedAt,runId,kind,artifactIds,projectId})=>({schema,savedAt,runId,kind,artifactIds:idList(artifactIds),...identity(projectId)});
  // A one-time ownership link for legacy rows actually restored by this
  // workspace. Never claim a different project's record on artifact name alone.
  // Keep just references in the snapshot, not a second copy of the raw payload.
  let restored=null;
  async function saveSnapshot({state,artifactIds,projectId}){
   if(!state||typeof state!=='object')throw Error('Recovery snapshot requires state');
   const receipt={schema,savedAt:now(),artifactIds:idList(artifactIds),...identity(projectId)};
   let legacy=[];
   if(receipt.projectId&&restored&&(!restored.projectId||restored.projectId===receipt.projectId)){
    const wanted=new Set(receipt.artifactIds);
    legacy=restored.legacy.filter(ref=>ref.artifactIds.some(id=>wanted.has(id)));
   }
   await storage.put('snapshot',{...receipt,state,...(legacy.length?{legacy}:{})});
   if(receipt.projectId)restored={projectId:receipt.projectId,legacy};
   return receipt;
  }
  async function savePublication({runId,kind,artifactIds,result,projectId}){
   const ids=idList(artifactIds);
   if(typeof runId!=='string'||!runId||!ids.length||!validResult(result))
    throw Error('Recovery publication requires run ID, artifact IDs and raw rows');
   const meta={schema,savedAt:now(),runId,kind:kind==='sequence'?'sequence':'run',artifactIds:ids,...identity(projectId)};
   const row={...meta,result};
   if(storage.batch)await storage.batch([['run:'+runId,row],['meta:'+runId,meta]]);
   else{
    // A nontransactional adapter must never leave stale index metadata after a failed write.
    await storage.delete('meta:'+runId);
    await storage.put('run:'+runId,row);await storage.put('meta:'+runId,meta);
   }
   return meta;
  }
  async function summaries(){
   const keys=await storage.keys(),active=new Set(keys.filter(k=>typeof k==='string'&&k.startsWith('run:')).map(k=>k.slice(4)));
   const headers=new Map();
   const items=storage.summaries&&typeof IDBKeyRange!=='undefined'?await storage.summaries():
    await Promise.all(keys.filter(k=>typeof k==='string'&&k.startsWith('meta:')).map(k=>storage.get(k)));
   for(const row of items)if(row?.schema===schema&&active.has(row.runId)&&Array.isArray(row.artifactIds))headers.set(row.runId,header(row));
   for(const id of active){
    if(headers.has(id))continue;
    const row=await storage.get('run:'+id);
    if(row?.schema!==schema||row.runId!==id)continue;
    const meta=header(row);headers.set(id,meta);
    // Indexing is an optimisation, not a reason to lose access to a legacy run at quota.
    try{await storage.put('meta:'+id,meta);}catch{ /* retried on next access */ }
   }
   return [...headers.values()].sort((a,b)=>a.savedAt-b.savedAt);
  }
  function references(snapshot,wanted){
   const links=new Map((snapshot?.legacy||[]).map(ref=>[ref.runId,ref.savedAt]));
   return row=>(row.projectId===snapshot?.projectId||
    (!row.projectId&&links.has(row.runId)&&links.get(row.runId)===row.savedAt))&&row.artifactIds.some(id=>wanted.has(id));
  }
  async function readBodies(headers){
   const rows=[];
   for(const h of headers){
    const row=await storage.get('run:'+h.runId);
    if(row?.schema!==schema||row.runId!==h.runId||row.savedAt!==h.savedAt||row.projectId!==h.projectId||
      JSON.stringify(row.artifactIds)!==JSON.stringify(h.artifactIds))throw Error('Recovery publication changed; retry loading the workspace');
    rows.push(row);
   }
   return rows;
  }
  async function runs(){return readBodies(await summaries());}
  async function load(){
   const snapshot=await storage.get('snapshot');
   if(snapshot?.schema!==schema||!snapshot.state){restored=null;return null;}
   const wanted=new Set(snapshot.artifactIds||[]);
   const selected=wanted.size?(await summaries()).filter(references(snapshot,wanted)):[];
   const restorable=await readBodies(selected);
   restored={projectId:snapshot.projectId,legacy:selected.filter(h=>!h.projectId)
    .map(({runId,savedAt,artifactIds})=>({runId,savedAt,artifactIds}))};
   return {savedAt:snapshot.savedAt,state:snapshot.state,artifactIds:[...wanted],...identity(snapshot.projectId),runs:restorable};
  }
  // No raw bodies are read for pruning (apart from first-time legacy indexing).
  async function prune(){
   const snapshot=await storage.get('snapshot');
   if(snapshot&&snapshot.schema!==schema)return 0;
   const wanted=new Set(snapshot?.artifactIds||[]);
   const all=await summaries(),isReferenced=references(snapshot,wanted),loose=all.filter(row=>!isReferenced(row));
   const expired=new Set(loose.filter(row=>now()-row.savedAt>keepUnreferencedMs).map(row=>row.runId));
   const overflow=all.length-expired.size-maxRuns;
   if(overflow>0)for(const row of loose.filter(row=>!expired.has(row.runId)).slice(0,overflow))expired.add(row.runId);
   const keys=[...expired].flatMap(id=>['meta:'+id,'run:'+id]);
   if(keys.length&&storage.batch)await storage.batch([],keys);
   else for(const key of keys)await storage.delete(key);
   return expired.size;
  }
  // Closing the last project must follow earlier queued writes. Calling the
  // adapter's delete() directly may let an older save resurrect a closed tab.
  async function forgetSnapshot(){
   await storage.delete('snapshot');
   restored=null;
  }
  async function clear(){
   const keys=await storage.keys();
   if(storage.batch)await storage.batch([],keys);
   else for(const key of keys)await storage.delete(key);
   restored=null;
  }
  return Object.freeze({saveSnapshot:serial(saveSnapshot,true),savePublication:serial(savePublication,true),
   load:serial(load),forgetSnapshot:serial(forgetSnapshot),prune:serial(prune),clear:serial(clear),runs:serial(runs),summaries:serial(summaries)});
 }
 const api=Object.freeze({create,memoryStorage,indexedDbStorage,newProjectId,validProjectId});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 if(typeof window!=='undefined')window.DKDSRecovery=api;
})();
