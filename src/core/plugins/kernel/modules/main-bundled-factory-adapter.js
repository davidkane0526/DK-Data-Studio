'use strict';
const {definitions,bundledDefinitions,active,overridePackages,stagedMainFactories,beginModuleReplacement,state}=require('./context');
const {definitionById}=require('./bootstrap');
const {serializeProject}=require('./project/status');
const {restorePluginProjectState}=require('./lifecycle');
const {eventEmit}=require('./events/history');
const factory=require('./main-bundled-factory');
const ID=require('../../../../product/native-analysis-policy').signedBundledTool.pluginId;
let definitionDraft=null,controller=null;
const signedDigests=new WeakMap();
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const normalize=m=>({...m,window:{...m.window,scripts:m.window?.scripts??[]}});
function drafting(){return definitionDraft!==null;}
function captureDefinition(definition,script){
 if(!definitionDraft)return false;
 const draft=definitionDraft,grant=draft.grant,m=definition.manifest;
 if(draft.definition||m.id!==grant.manifest.id||m.version!==grant.manifest.version||
  script?.src!==grant.scriptBase+grant.manifest.entry||script?.dataset?.dkdsPackageSource!=='override')
  throw Error('Unexpected signed bundled factory draft registration.');
 draft.definition=definition;return true;
}
function markStartupDefinition(definition,pkg,native){
 if(definition?.manifest?.id!==ID||pkg?.manifest?.id!==ID)return false;
 const value=native?.signedPulsePackageDigest?.(pkg);
 if(!digest(value)||definition.manifest.version!==pkg.manifest.version||definition.packageSource!=='override'||definitionById(ID)!==definition)return false;
 signedDigests.set(definition,value);return true;
}
async function prepareDraft(grant,old,host){
 if(definitionDraft||old?.manifest?.id!==ID||definitionById(ID)!==old||(!bundledDefinitions.has(old)&&signedDigests.get(old)!==grant.previousPackageDigest)||!digest(grant.previousPackageDigest)||typeof host.loadSignedBundledMainScript!=='function')return null;
 const modules=beginModuleReplacement(ID);if(!modules)return null;
 const draft={grant,definition:null};definitionDraft=draft;
 try{
  for(const file of grant.manifest.scripts)await host.loadSignedBundledMainScript(grant,file);
  const def=draft.definition,names=modules.names().sort();
  if(!def||JSON.stringify(names)!==JSON.stringify(['cooperative-hot-lifecycle','domain-adapter','live-domain','unit-presentation'])||
    modules.verify()!==true||definitionById(ID)!==old)throw Error('Signed bundled factory registrations changed.');
  if(canonical(normalize(def.manifest))!==canonical(normalize(grant.manifest)))throw Error('Signed bundled factory manifest disagrees.');
  def.manifest=structuredClone(grant.manifest);def.packageSource='override';
  def.taskSources=structuredClone(grant.taskSources);def.taskCoreSources=structuredClone(grant.taskCoreSources);
  const index=definitions.indexOf(old);if(index<0)throw Error('Bundled original definition unavailable.');
  let installed=false,settled=false;
  const verify=()=>!settled&&definitions[index]===(installed?def:old)&&modules.verify()===true;
  return Object.freeze({definition:def,verify,
    install(){if(!verify()||installed||active.has(ID)||modules.install()!==true)return false;definitions[index]=def;installed=true;return true;},
    rollback(){if(!verify()||installed&&active.has(ID)||modules.rollback()!==true)return false;if(installed)definitions[index]=old;settled=true;return true;},
    commit(){if(!verify()||!installed||modules.commit()!==true)return false;
      const files=Object.fromEntries(grant.manifest.scripts.map(file=>[file,'']));Object.assign(files,grant.taskSources);
      overridePackages.set(ID,{manifest:structuredClone(grant.manifest),files,scriptBase:grant.scriptBase,packageDigest:grant.packageDigest});signedDigests.set(def,grant.packageDigest);
      settled=true;return true;}
  });
 }catch(error){if(modules.rollback()!==true)throw Error('Signed bundled draft module rollback failed.');throw error;}
 finally{definitionDraft=null;}
}
function bind(host,lockPackage){
 if(controller||host?.isAuxiliaryWindow!==false||typeof lockPackage!=='function'||
  !['registerSignedBundledMainFactory','captureSignedBundledMainFactory','readSignedBundledMainFactoryPackage','loadSignedBundledMainScript','mainHotUpdateNativeStatus','freezeMainHotUpdate'].every(k=>typeof host[k]==='function'))return false;
 const inspect=id=>{const definition=definitionById(id),row=active.get(id);return definition&&{definition,manifest:definition.manifest,instance:row?.instance,super:state.superPluginId===id};};
 const next=factory.create({
  inspect,capture:(d,g)=>host.captureSignedBundledMainFactory(d,g),lock:lockPackage,freeze:()=>host.freezeMainHotUpdate(),
  prepareDraft:(grant,old)=>prepareDraft(grant,old,host),activate:(lease,definition)=>lease.activateFactory(definition),
  serialize:id=>serializeProject({}, {onlyPlugin:id,strict:true})[id]||{},
  restore:(id,snapshot)=>{if(!restorePluginProjectState(id,{[id]:snapshot},{strict:true,requireSynchronous:true}))throw Error('Signed bundled project restore incomplete.');},
  stageBit:(id,value)=>{if(value)stagedMainFactories.add(id);else stagedMainFactories.delete(id);},
  nativeStatus:d=>host.mainHotUpdateNativeStatus(d),nativePackage:d=>host.readSignedBundledMainFactoryPackage(d),
  changed:()=>eventEmit('plugin:manager-changed',{})
 });
 if(host.registerSignedBundledMainFactory(next)!==true)return false;controller=next;return true;
}
module.exports=Object.freeze({bind,drafting,captureDefinition,markStartupDefinition});
