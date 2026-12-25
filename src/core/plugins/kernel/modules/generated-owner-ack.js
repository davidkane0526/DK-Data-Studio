'use strict';
// The acknowledgement is optional and only for the exact verified native
// generated Tool's own archive namespace. Not an artifact write/batch API.
const route=require('./route-only');
module.exports=function generatedOwnerAcknowledgement(definition,host){
 const manifest=definition?.manifest,id=manifest?.id;
 if(definition?.packageSource!=='external'||host?.isAuxiliaryWindow!==true||
    typeof host.ownerArchiveAcknowledged!=='function'||!route.valid(manifest)||!route.pureTable(manifest))return {};
 return {ownerAcknowledged:key=>typeof key==='string'&&key.startsWith(id+'.')&&host.ownerArchiveAcknowledged(key)===true};
};
