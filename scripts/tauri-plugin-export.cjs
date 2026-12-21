'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime');
const {writePluginPackage}=require('../desktop/plugin-package-reader');

function stageBuiltinPluginExports(root,temp,dist){
  // The same canonical SDK ZIP writer and built-in asset resolver as Electron.
  const {readBuiltinPluginManifests,readBuiltinPluginPackage}=createPluginPackageRuntime({app:{getAppPath:()=>root}});
  const ids=new Set(),packages=[],index=[];
  for(const {manifest:{id}} of readBuiltinPluginManifests()){
    if(typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(id)||id.endsWith('.')||ids.has(id.toLowerCase()))
      throw Error('Invalid bundled plugin export identity.');
    ids.add(id.toLowerCase());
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
  for(const file of [archive,catalog])fs.renameSync(file,path.join(dist,path.basename(file)));
}

module.exports={stageBuiltinPluginExports};
