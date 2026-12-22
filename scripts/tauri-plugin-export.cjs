'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime');
const {writePluginPackage}=require('../desktop/plugin-package-reader');

function stageBuiltinPluginExports(root,temp,dist){
  // The same canonical SDK ZIP writer and built-in asset resolver as Electron.
  const {readBuiltinPluginManifests,readBuiltinPluginPackage}=createPluginPackageRuntime({app:{getAppPath:()=>root}});
  const ids=new Set(),packages=[],index=[];
  let dktsVersion="";
  for(const {manifest:{id,version}} of readBuiltinPluginManifests()){
    if(typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(id)||id.endsWith('.')||ids.has(id.toLowerCase()))
      throw Error('Invalid bundled plugin export identity.');
    ids.add(id.toLowerCase());
    if(id==='com.dkts.keithley-4200'){
      if(!/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(version))throw Error('Invalid bundled DKTS update floor.');
      const sdk=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
      const core=sdk.sdkExportIdentity?.coreVersion||sdk.version;
      if(!/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(core))throw Error('Invalid Core version for DKTS recovery lane.');
      dktsVersion=version+'\n'+core+'\n';
    }
    const bytes=writePluginPackage(readBuiltinPluginPackage(id));
    if(bytes.length<30||bytes.length>10*1024*1024)throw Error('Invalid bundled plugin export ZIP size: '+id);
    packages.push(bytes);
    index.push([id,bytes.length,createHash('sha256').update(bytes).digest('hex')].join('\t'));
  }
  const registry=fs.readFileSync(path.join(dist,'tauri-builtin-plugin-ids.txt'),'utf8').trim().split('\n');
  if(!registry.length||registry.length!==ids.size||!registry.every(id=>ids.has(id)))
    throw Error('Bundled plugin export does not match the native plugin registry.');
  const archive=path.join(temp,'tauri-builtin-plugin-export.bin'),catalog=path.join(temp,'tauri-builtin-plugin-export.tsv');
  fs.writeFileSync(archive,Buffer.concat(packages),{flag:'wx'});
  fs.writeFileSync(catalog,index.join('\n')+'\n',{flag:'wx'});
  const seal=path.join(temp,"tauri-dkts-plugin-version.txt");
  fs.writeFileSync(seal,dktsVersion,{flag:"wx"});
  for(const file of [archive,catalog,seal])fs.renameSync(file,path.join(dist,path.basename(file)));
}

module.exports={stageBuiltinPluginExports};
