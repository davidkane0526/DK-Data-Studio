'use strict';
const {state,active,definitions,mobilePackageRecovery}=require('./context');
const confirming=new WeakMap();

function activeDefinition(definition){
  return definitions.includes(definition)&&active.get(definition.manifest.id)?.manifest===definition.manifest;
}

function noteActivation(definition){
  if(!mobilePackageRecovery||!activeDefinition(definition))return;
  const {id,version}=definition.manifest;
  try{
    const result=mobilePackageRecovery.confirm(id,version,definition.packageSource);
    if(!result)return;
    const task=Promise.resolve(result).catch(()=>false).finally(()=>{
      if(confirming.get(definition)===task)confirming.delete(definition);
    });
    confirming.set(definition,task);
  }catch{}
}

function packagesFor(definition){
  const {id,version}=definition.manifest,layer=definition.packageSource;
  const original=window.DKDSPackageCheck?.forPlugin(id)||null;
  if(!original)return original;
  const native=window.electronAPI;
  if(id==='com.dkts.keithley-4200'&&typeof native?.officialDktsUpdateAvailable==='function'&&typeof native?.officialDktsUpdate==='function'){
    const scope=()=>{const tab=state.host?.getActiveProjectTab?.();return activeDefinition(definition)&&state.host?.isAuxiliaryWindow===false&&tab?.projectId&&tab?.id?{pluginId:id,version,activityId:'dkts-keithley-4200',projectId:tab.projectId,tabId:tab.id}:null;};
    const invoke=(operation,args={})=>{const current=scope();if(!current||native.officialDktsUpdateAvailable()!==true)throw Error('Official DKTS update owner unavailable.');return native.officialDktsUpdate({operation,scope:current,...(operation==='install'?{version:args.version,sha256:args.sha256}:{})});};
    const descriptors=Object.getOwnPropertyDescriptors(original);
    descriptors.officialDktsUpdate={enumerable:true,get:()=>native.officialDktsUpdateAvailable()===true&&(layer==='external'||scope())?Object.freeze({check:()=>invoke('check'),install:args=>invoke('install',args)}):null};
    return Object.freeze(Object.defineProperties({},descriptors));
  }
  if(!mobilePackageRecovery)return original;
  async function getRollbackReceipt(...args){
    if(args.length||!activeDefinition(definition))return null;
    try{
      const current=confirming.get(definition);
      if(current)await current;
      if(!activeDefinition(definition))return null;
      const result=await mobilePackageRecovery.read(id,version,layer);
      if(!activeDefinition(definition)||!result)return null;
      return Object.freeze(result);
    }catch{return null;}
  }
  // Keep the original lazy installation accessor and desktop byte-reader
  // negotiation unchanged. The private host is never exposed through the API.
  return Object.freeze(Object.defineProperties({getRollbackReceipt},Object.getOwnPropertyDescriptors(original)));
}
module.exports=Object.freeze({noteActivation,packagesFor});
