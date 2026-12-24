// Reusable cooperative local tool lifecycle. No host commands, package
// selection, data writes or task cancellation are performed here.
(()=>{
  const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
  const exact=(x,y)=>!!x&&!!y&&keys.every(k=>typeof x[k]==='string'&&x[k]&&x[k]===y[k]);
  const canonical=value=>{
    const seen=new Set();
    const visit=v=>{
      if(v===null||typeof v==='string'||typeof v==='boolean')return v;
      if(typeof v==='number'&&Number.isFinite(v))return v;
      if(!v||typeof v!=='object'||seen.has(v))throw Error('Tool hot checkpoint must be plain finite JSON.');
      seen.add(v);
      let out;
      if(Array.isArray(v)){if(Object.keys(v).length!==v.length)throw Error('Sparse tool checkpoint.');out=v.map(visit);}
      else {const proto=Object.getPrototypeOf(v);if(proto!==Object.prototype&&proto!==null)throw Error('Non-plain tool checkpoint.');
        out=Object.fromEntries(Object.keys(v).sort().map(k=>{const d=Object.getOwnPropertyDescriptor(v,k);if(!d||!Object.hasOwn(d,'value'))throw Error('Tool checkpoint accessor.');return [k,visit(d.value)];}));}
      seen.delete(v);return out;
    };
    return JSON.stringify(visit(value));
  };
  function create({pluginId,version,activityId,isDedicated,isStaged,idle,snapshot,onRelease=()=>{}}){
    let source=null,candidate=null,disposed=false;
    const base=o=>o?.pluginId===pluginId&&o?.version===version;
    const full=o=>base(o)&&o.activityId===activityId&&keys.every(k=>typeof o[k]==='string'&&o[k].length>0);
    const blocked=()=>disposed||!!source||isStaged()===true||!!candidate&&candidate.phase!=='published';
    const current=record=>idle()===true&&canonical(snapshot())===record.checkpoint;
    function prepare(owner,dedicated){
      if(blocked()||!base(owner)||dedicated&&(!isDedicated()||!full(owner))||idle()!==true)return {ready:false};
      // Preserve exact host owner identity and the source's synchronous
      // checkpoint while actual new tasks/edits are inhibited.
      const binding=Object.freeze({...owner}),row={owner:binding,checkpoint:canonical(snapshot())};source=row;
      return Object.freeze({ready:true,owner:binding,verify:()=>source===row&&current(row),
        release(){if(source!==row)return false;source=null;onRelease();return true;}});
    }
    const matches=args=>candidate&&exact(candidate.owner,args?.owner)&&candidate.receipt===args?.checkpointReceipt;
    function ready(args){
      if(disposed||source||!isStaged()||!full(args?.owner)||typeof args.checkpointReceipt!=='string'||!args.checkpointReceipt||idle()!==true)return false;
      if(candidate)return matches(args)&&candidate.phase==='ready'&&current(candidate);
      candidate={owner:Object.freeze({...args.owner}),receipt:args.checkpointReceipt,checkpoint:canonical(snapshot()),phase:'ready'};return true;
    }
    function advance(args,from,to){
      if(disposed||!isStaged()||!matches(args)||!current(candidate))return false;
      if(candidate.phase===to)return true;
      if(candidate.phase!==from)return false;
      candidate.phase=to;return true;
    }
    function rollback(args){
      if(disposed||!isStaged()||!matches(args))return false;
      candidate.phase='rolled-back';return true;
    }
    return Object.freeze({blocked,prepareMainHotUpdate:o=>prepare(o,false),prepareHotUpdate:o=>prepare(o,true),
      hotUpdateReady:ready,commitHotUpdate:a=>advance(a,'ready','committed'),
      publishHotUpdate:a=>advance(a,'committed','published'),rollbackHotUpdate:rollback,
      dispose(){disposed=true;source=null;candidate=null;}});
  }
  window.DKDSPluginModules.define('com.dkds.tools.pulse-sampler','cooperative-hot-lifecycle',Object.freeze({create}));
})();
