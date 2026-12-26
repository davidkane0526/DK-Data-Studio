'use strict';
const {active,definitions,mobilePackageRecovery,externalPackages}=require('./context');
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
  const original=window.DKDSPackageCheck?.forPlugin(id,()=>{
    if(layer!=='external'||!definitions.includes(definition))return null;
    const pkg=externalPackages.get(id);
    return pkg?.manifest?.id===id&&pkg.manifest.version===version?{package:pkg,active:activeDefinition(definition)}:null;
  })||null;
  if(!original||!mobilePackageRecovery)return original;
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
