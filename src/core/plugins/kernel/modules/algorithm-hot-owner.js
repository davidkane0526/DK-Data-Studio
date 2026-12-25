'use strict';
// Opt-in, stateless algorithm-only provider. One owner, one exact versioned
// descriptor, no task, persistence, UI, device or arbitrary registry surface.
const MARKER='analysis.algorithm.cooperative-hot-update';
const owners=new Map(),holds=new Map();
const empty=v=>v==null||Array.isArray(v)&&v.length===0;
const only=(v,x)=>Array.isArray(v)&&v.length===1&&v[0]===x;
const word=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v);
function contract(m){
 const a=m?.algorithmProvides?.[0];
 return m?.pluginType==='algorithm'&&m.algorithmProvider===true&&only(m.requiresCore,'analysis.algorithms')&&only(m.capabilities,MARKER)
  &&Array.isArray(m.algorithmProvides)&&m.algorithmProvides.length===1&&word(a?.category)&&word(a?.id)&&typeof a.title==='string'&&a.title.trim()===a.title&&!!a.title&&a.version===m.version
  &&only(m.algorithmCategories,a.category)&&only(m.scripts,m.entry)&&typeof m.entry==='string'
  &&!m.systemCritical&&!m.defaultSuper&&['window','workspace','data','ui','platformPresentation'].every(k=>m[k]==null)
  &&['tasks','styles','dependencies','pluginDependencies'].every(k=>empty(m[k]));
}
const requests=m=>m?.pluginType==='algorithm'&&m.capabilities?.includes?.(MARKER);
function compatible(old,next){
 if(!contract(old)||!contract(next)||old.id!==next.id)return false;
 const a=old.algorithmProvides[0],b=next.algorithmProvides[0];
 return a.id===b.id&&a.category===b.category;
}
function capId(a){return 'analysis.algorithm:'+a.category+':'+a.id+'@'+a.version;}
function registered(m){
 const row=owners.get(m.id),a=m.algorithmProvides?.[0],registry=window.DKDSScientificAlgorithms,caps=window.DKDSCapabilities;
 if(!row||row.manifest!==m||!row.registered||!row.sealed||!registry||!caps)return false;
 const entries=registry.list({owner:m.id}),providers=caps.list({owner:m.id});
 return entries.length===1&&entries[0].id===a.id&&entries[0].category===a.category&&entries[0].version===a.version&&entries[0].title===a.title
  &&providers.length===1&&providers[0].id===capId(a)&&providers[0].kind==='analysis.algorithm'&&providers[0].version===a.version&&providers[0].title===a.title
  &&only(providers[0].methods,'run')&&providers[0].metadata?.id===a.id&&providers[0].metadata?.category===a.category&&providers[0].metadata?.version===a.version;
}
function open(manifest){
 if(!contract(manifest)||owners.has(manifest.id))throw Error('Invalid cooperative algorithm owner.');
 const id=manifest.id,a=manifest.algorithmProvides[0],registry=window.DKDSScientificAlgorithms,caps=window.DKDSCapabilities;
 if(!registry||!caps||registry.list({owner:id}).length||caps.list({owner:id}).length||registry.list({category:a.category,id:a.id,version:a.version}).length||caps.get(capId(a)))throw Error('Algorithm registration already exists.');
 const row={manifest,registered:false,sealed:false,work:0};owners.set(id,row);
 function dispose(){
  if(owners.get(id)!==row)return;
  owners.delete(id);
  if(row.registered){registry.unregister(id,a.id,a.version,a.category);if(caps.get(capId(a))?.owner===id)caps.unregister(capId(a));}
 }
 function register(algorithmId,spec={}){
  if(owners.get(id)!==row||row.sealed||row.registered||algorithmId!==a.id||spec.category!==a.category||spec.version!==a.version||spec.title!==a.title||typeof spec.run!=='function'||['compute','detect','defaultSettings','getPreset','migrateParameters'].some(k=>spec[k]!=null))throw Error('Exact algorithm registration required.');
  const implementation=spec.run;
  function run(...args){
   if(owners.get(id)!==row||!row.sealed||holds.has(id))throw Error('Algorithm owner is not available during plugin update.');
   row.work++;
   try{const answer=implementation(...args);if(answer&&typeof answer.then==='function')return Promise.resolve(answer).finally(()=>row.work--);row.work--;return answer;}
   catch(error){row.work--;throw error;}
  }
  const descriptor=registry.register(id,a.id,{...spec,run});
  row.registered=true;
  caps.register(id,capId(a),{kind:'analysis.algorithm',title:descriptor.title,version:a.version,remote:true,
   priority:descriptor.priority,tags:descriptor.tags,metadata:{...descriptor,pluginId:id},methods:{run}});
  return descriptor;
 }
 return Object.freeze({api:Object.freeze({manifest:JSON.parse(JSON.stringify(manifest)),analysis:Object.freeze({algorithms:Object.freeze({register})})}),
  seal(instance){if(instance!=null&&Object.keys(instance).length)throw Error('Cooperative algorithm must be stateless.');row.sealed=true;if(!registered(manifest))throw Error('Exact algorithm registry owner not available.');},
  dispose});
}
function hold(manifest){
 const id=manifest.id,row=owners.get(id);
 if(!registered(manifest)||row.work||holds.has(id))return null;
 const token={};holds.set(id,token);
 return ()=>{if(holds.get(id)!==token)return false;holds.delete(id);return true;};
}
module.exports=Object.freeze({requests,contract,compatible,registered,open,hold});
