(() => {
  if (window.DKDSCapabilities) return;

  const VERSION = '2.0.0';
  const SCHEMA = 2;
  const local = new Map();
  const remote = new Map();
  const listeners = new Set();
  let remoteInvoker = null;
  let remoteRevision = 0;
  let revision = 0;

  const clone = value => {
    if (value === undefined) return undefined;
    try { return structuredClone(value); }
    catch { try { return JSON.parse(JSON.stringify(value)); } catch { return null; } }
  };
  const safeMeta = value => {
    const out = clone(value);
    if (out === null || out === undefined) return {};
    return typeof out === 'object' ? out : { value: out };
  };
  const normalizedId = value => String(value || '').trim();
  const normalizedKind = value => String(value || 'service').trim().toLowerCase() || 'service';
  const normalizedTags = value => Object.freeze([...new Set((Array.isArray(value) ? value : value ? [value] : []).map(String).map(x=>x.trim()).filter(Boolean))]);
  const normalizedMethods = value => Object.freeze([...new Set((Array.isArray(value) ? value : []).map(String).filter(Boolean))]);

  function notify(reason='change', detail={}) {
    const payload={reason,revision,remoteRevision,...detail};
    for(const fn of [...listeners]){try{fn(payload);}catch(err){console.warn('[DKDS capabilities listener]',err);}}
    try{window.dispatchEvent(new CustomEvent('dkds:capabilities-changed',{detail:payload}));}catch{}
  }

  // Operation providers are a public index of existing Domain Commands, never an
  // executor or a second source of schemas, authorization, or session state.
  const operationRoles = new Set(['identity','session','schema','validate','preview','plan','start','status','stop','result','error','event','other']);
  function operationDeclaration(spec) {
    if (spec?.schema !== 1 || !Array.isArray(spec.operations) || !spec.operations.length)
      throw new TypeError('operationProvider requires schema:1 and a non-empty operations array.');
    const ids = new Set();
    const operations = spec.operations.map((entry, index) => {
      const {id, role, metadata} = entry || {};
      if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(id) || ids.has(id) || !operationRoles.has(role))
        throw new TypeError(`operationProvider.operations[${index}] requires a unique command id and a supported role.`);
      ids.add(id);
      return {id, role, ...(metadata === undefined ? {} : {metadata:safeMeta(metadata)})};
    });
    return {schema:1, operations, ...(spec.metadata === undefined ? {} : {metadata:safeMeta(spec.metadata)})};
  }

  function operationDescriptor(owner, operation) {
    const command = window.DKDSPlugins?.commands?.get?.(operation.id);
    if (!command || command.pluginId !== owner) {
      return {...operation, available:false, error:{
        code:'OPERATION_UNAVAILABLE', path:'$.id', reason:'No matching validated command for this provider.',
        suggestion:'Refresh the provider after plugin activation and inspect its registered commands.', canExecute:false
      }};
    }
    // Use the current Domain Command descriptor, not a copy supplied by a
    // provider. Discovery never runs a handler or obtains an execution grant.
    const {title, description, version, inputSchema, destructive, replayable} = command;
    return {...operation, available:true, title, description, version, inputSchema, destructive, replayable};
  }

  function operationFailure(owner, commandId, error) {
    for (const row of local.values()) {
      if (row.owner !== owner) continue;
      const operation = row.metadata.operationProvider?.operations.find(item => item.id === commandId);
      if (!operation) continue;
      const code = String(error?.code || 'OPERATION_FAILED');
      return {providerId:row.id, commandId, role:operation.role, code, canExecute:false,
        path:String(error?.path || '$'), reason:String(error?.reason || error?.message || error),
        suggestion:String(error?.suggestion || (code === 'COMMAND_ARGUMENT_INVALID'
          ? 'Check the field against the current command input schema.'
          : 'Inspect the current session and status before retrying.'))};
    }
    return null;
  }

  function descriptorOf(row, expand=true) {
    const metadata = safeMeta(row.metadata);
    if (expand && metadata.operationProvider)
      metadata.operationProvider.operations = metadata.operationProvider.operations.map(entry => operationDescriptor(row.owner, entry));
    return Object.freeze({
      schema:SCHEMA,
      id:row.id,
      kind:row.kind,
      owner:row.owner,
      title:row.title,
      version:row.version,
      methods:normalizedMethods([...row.methods.keys()]),
      metadata:Object.freeze(metadata),
      tags:normalizedTags(row.tags),
      priority:Number(row.priority)||0,
      remote:row.remote !== false,
      revision:row.revision
    });
  }

  function register(owner, id, spec={}) {
    const key = normalizedId(id);
    if (!key) throw new Error('Capability id is required.');
    const methods = new Map();
    const sourceMethods = spec.methods && typeof spec.methods === 'object' ? spec.methods : {};
    for (const [name, fn] of Object.entries(sourceMethods)) if (typeof fn === 'function') methods.set(String(name), fn);
    if (typeof spec.invoke === 'function' && !methods.has('invoke')) methods.set('invoke', spec.invoke);
    const metadata = safeMeta(spec.metadata || {});
    if (spec.metadata?.operationProvider !== undefined)
      metadata.operationProvider = operationDeclaration(spec.metadata.operationProvider);
    const row = {
      id:key,
      kind:normalizedKind(spec.kind),
      owner:String(owner || spec.owner || ''),
      title:String(spec.title || spec.name || key),
      version:String(spec.version || '1.0.0'),
      metadata,
      tags:normalizedTags(spec.tags),
      priority:Number(spec.priority)||0,
      methods,
      remote:spec.remote !== false,
      revision:++revision
    };
    local.set(key, row);
    remote.delete(key);
    notify('register',{id:key,owner:row.owner,kind:row.kind});
    return descriptorOf(row);
  }

  function unregister(id) {
    const key = normalizedId(id);
    if (!local.has(key)) return false;
    const row=local.get(key);local.delete(key);revision += 1;notify('unregister',{id:key,owner:row?.owner||'',kind:row?.kind||''});return true;
  }

  function removeOwner(owner) {
    const value = String(owner || '');
    const removed=[];
    for (const [id,row] of [...local]) if (row.owner === value) { local.delete(id); removed.push(id); }
    if (removed.length) { revision += 1; notify('remove-owner',{owner:value,ids:removed}); }
  }

  function snapshot({remoteOnly=false}={}) {
    const rows = [...local.values()]
      .filter(row => !remoteOnly || row.remote !== false)
      .sort((a,b)=>(b.priority-a.priority)||a.kind.localeCompare(b.kind)||a.title.localeCompare(b.title))
      .map(row => descriptorOf(row));
    return { schema:SCHEMA, version:VERSION, revision, providers:clone(rows) || [] };
  }

  function importRemote(payload, invoker) {
    remote.clear();
    const rows = Array.isArray(payload?.providers) ? payload.providers : [];
    for (const raw of rows) {
      const id = normalizedId(raw?.id); if (!id || local.has(id)) continue;
      remote.set(id, Object.freeze({
        schema:Number(raw.schema)||1,
        id,
        kind:normalizedKind(raw.kind),
        owner:String(raw.owner || ''),
        title:String(raw.title || id),
        version:String(raw.version || '1.0.0'),
        methods:normalizedMethods(raw.methods),
        metadata:Object.freeze(safeMeta(raw.metadata || {})),
        tags:normalizedTags(raw.tags),
        priority:Number(raw.priority)||0,
        remote:true,
        revision:Number(raw.revision) || 0
      }));
    }
    remoteRevision=Number(payload?.revision)||remoteRevision+1;
    if (typeof invoker === 'function') remoteInvoker = invoker;
    notify('remote-import',{count:remote.size});
    return list();
  }

  function get(id) {
    const key = normalizedId(id);
    const localRow = local.get(key);
    if (localRow) return descriptorOf(localRow);
    return remote.get(key) || null;
  }

  function matchesQuery(row, query={}){
    if(typeof query==='string')return !query || row.kind===normalizedKind(query);
    const q=query&&typeof query==='object'?query:{};
    if(q.kind&&row.kind!==normalizedKind(q.kind))return false;
    if(q.owner&&row.owner!==String(q.owner))return false;
    if(q.remote!==undefined&&!!row.remote!==!!q.remote)return false;
    if(q.id&&row.id!==String(q.id))return false;
    if(q.method&&!row.methods.includes(String(q.method)))return false;
    if(q.operationProvider && row.metadata.operationProvider?.schema !== 1)return false;
    const tags=(Array.isArray(q.tags)?q.tags:q.tag?[q.tag]:[]).map(String);
    if(tags.length&&!tags.every(tag=>row.tags.includes(tag)))return false;
    if(typeof q.filter==='function')return !!q.filter(row);
    return true;
  }

  function list(kind='') {
    const query=typeof kind==='string'?{kind}:kind||{};
    const rows = [];
    for (const row of local.values()) {
      // An unrelated kind/owner lookup does not need to resolve live schemas.
      if (query.kind && row.kind !== normalizedKind(query.kind)) continue;
      if (query.owner && row.owner !== String(query.owner)) continue;
      const d=descriptorOf(row);
      if(matchesQuery(d,query))rows.push(d);
    }
    for (const row of remote.values()) if (!local.has(row.id) && matchesQuery(row,query)) rows.push(row);
    return rows.sort((a,b)=>(Number(b.priority)||0)-(Number(a.priority)||0)||a.kind.localeCompare(b.kind)||a.title.localeCompare(b.title)||a.id.localeCompare(b.id));
  }

  function requireCapability(id, options={}){
    const row=get(id);if(!row)throw new Error(`Capability unavailable: ${id}`);
    if(options.kind&&row.kind!==normalizedKind(options.kind))throw new Error(`Capability kind mismatch: ${id} is ${row.kind}, expected ${normalizedKind(options.kind)}`);
    for(const method of options.methods||[])if(!row.methods.includes(String(method)))throw new Error(`Capability method unavailable: ${id}.${method}`);
    return row;
  }

  async function invoke(id, method='invoke', ...args) {
    const key = normalizedId(id); const name = String(method || 'invoke');
    const localRow = local.get(key);
    if (localRow) {
      const fn = localRow.methods.get(name);
      if (typeof fn !== 'function') throw new Error(`Capability method unavailable: ${key}.${name}`);
      return await fn(...args);
    }
    const remoteRow = remote.get(key);
    if (!remoteRow) throw new Error(`Capability unavailable: ${key}`);
    if (!remoteRow.methods.includes(name)) throw new Error(`Remote capability method unavailable: ${key}.${name}`);
    if (typeof remoteInvoker !== 'function') throw new Error(`Remote capability bridge unavailable: ${key}.${name}`);
    return await remoteInvoker({id:key, method:name, args:clone(args) || []});
  }

  function localProxy(id) {
    const key=normalizedId(id);
    const row=local.get(key);if(!row)return null;
    const descriptor=descriptorOf(row,false);
    return new Proxy({...descriptor},{
      get(target,prop){
        if(prop in target)return target[prop];
        const fn=row.methods.get(String(prop));
        return typeof fn==='function'?(...args)=>fn(...args):undefined;
      }
    });
  }

  function proxy(id) {
    const descriptor = get(id); if (!descriptor) return null;
    return new Proxy({...descriptor}, {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (descriptor.methods.includes(String(prop))) return (...args)=>invoke(descriptor.id,String(prop),...args);
        return undefined;
      }
    });
  }

  function subscribe(fn,{immediate=false}={}){
    if(typeof fn!=='function')return()=>{};listeners.add(fn);if(immediate)fn({reason:'subscribe',revision,remoteRevision});return()=>listeners.delete(fn);
  }

  // Native paired-device witness: a closed registry and only official local
  // connection-state capability. No generic command or measurement data.
  Object.defineProperty(window,'__DKDSPairedStatusWitness',{configurable:false,writable:false,value:()=>{
    const r=local.get('dkts.paired-status');
    if(!r||r.owner!=='com.dkts.keithley-4200'||r.remote!==false||r.methods.size!==1||
       typeof r.version!=='string'||!/^\d+\.\d+\.\d+$/.test(r.version))return null;
    const f=r.methods.get('snapshot');if(typeof f!=='function')return null;
    try{const v=f();return v&&Object.keys(v).length===1&&typeof v.connected==='boolean'?{version:r.version,connected:v.connected}:null;}catch{return null;}
  }});
  // Distinct native read-only current-test witness. The native endpoint
  // alone owns cross-computer purpose consent, exact project/tab lifetime and
  // pre/post-COM checks. The ordinary capability registry must never export it
  // remotely or treat local status permission as this separate purpose.
  const pairedTestKinds=new Set(['iv','dc','transfer','output','dualgate','dualgate-sync','pund','endurance','pe-loop','prog-erase','retention','arb','pmu-smu-corun','pmu-smu-hybrid','pmu-smu-interleave','time','smu-list-pulse','pulse','cv','stress','bti','hci','pmu-smu-timeline']);
  const pairedConnections=new Set(['disconnected','connecting','connected','error']);
  const pairedRunStates=new Set(['running','stopping','completed','stopped','failed']);
  const pairedRunKinds=new Set(['test','routine']);
  const exactObject=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
    Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
  const count=value=>Number.isSafeInteger(value)&&value>=0;
  Object.defineProperty(window,'__DKDSPairedContextWitness',{configurable:false,writable:false,value:()=>{
    const r=local.get('dkts.paired-test-context');
    if(!r||r.owner!=='com.dkts.keithley-4200'||r.remote!==false||r.methods.size!==1||
      typeof r.version!=='string'||! /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.test(r.version)||
      r.version.split('.').some(x=>Number(x)>65535))return null;
    const f=r.methods.get('snapshot');if(typeof f!=='function')return null;
    try{
      const v=f();
      if(!exactObject(v,['schema','connection','selectedTestKind','activeRun','shutdownUnknown'])||v.schema!==1||
        !pairedConnections.has(v.connection)||(v.selectedTestKind!==null&&!pairedTestKinds.has(v.selectedTestKind))||
        typeof v.shutdownUnknown!=='boolean')return null;
      let activeRun=null;
      if(v.activeRun!==null){
        const a=v.activeRun;
        if(!exactObject(a,['state','kind','rows','points'])||!pairedRunStates.has(a.state)||!pairedRunKinds.has(a.kind)||
          !count(a.rows)||(a.points!==null&&!count(a.points)))return null;
        activeRun={state:a.state,kind:a.kind,rows:a.rows,points:a.points};
      }
      return {schema:1,version:r.version,connection:v.connection,selectedTestKind:v.selectedTestKind,activeRun,shutdownUnknown:v.shutdownUnknown};
    }catch{return null;}
  }});

  window.DKDSCapabilities = Object.freeze({
    version:VERSION,schema:SCHEMA,
    register, unregister, removeOwner, snapshot, importRemote, get, list, invoke, proxy, localProxy,
    require:requireCapability, subscribe, operationFailure,
    revision:()=>revision,
    remoteRevision:()=>remoteRevision
  });
})();
