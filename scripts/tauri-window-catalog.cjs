'use strict';
const fs=require('node:fs'),path=require('node:path');
const {listBuiltinPluginWindows,ALLOWED_WINDOW_DEPENDENCIES,CORE_REQUIREMENT_WINDOW_DEPENDENCIES}=require('../desktop/plugin-window-manager');

function stageBuiltinWindowCatalog(root,renderer,buildDir){
  // Existing manifest resolver supplies canonical TOP contracts. No default
  // shell reads installed ZIPs or accepts executable locations from IPC.
  const specs=listBuiltinPluginWindows(root);
  if(!specs.length)throw Error('No built-in plugin window contracts were staged.');
  const ids=new Set();
  function checkModule(row){
    const segment=/^[A-Za-z0-9][A-Za-z0-9._-]*$/;
    if(row?.source!=='builtin'||!segment.test(row.pluginFolder||'')||!row.entry)
      throw Error('Invalid bundled plugin window module.');
    for(const name of [
      row.entry,row.runtime,...(row.scripts||[]),...(row.packageScripts||[]),
      ...(row.platformScripts||[])
    ].filter(Boolean)){
      if(!segment.test(name)||
        !fs.statSync(path.join(renderer,'src/plugins',row.pluginFolder,name),{throwIfNoEntry:false})?.isFile())
        throw Error('Missing staged TOP module: '+row.pluginFolder+'/'+name);
    }
  }
  for(const spec of specs){
    if(spec.mode!=='dedicated'||!spec.activity||!spec.pluginId||ids.has(spec.activity))
      throw Error('Invalid or duplicate dedicated plugin window contract.');
    ids.add(spec.activity);
    checkModule(spec);
    for(const row of [...(spec.algorithmProviders||[]),...(spec.themeProviders||[])])checkModule(row);
  }
  const builtinDir=path.join(root,'src/plugins');
  const builtinIds=fs.readdirSync(builtinDir,{withFileTypes:true}).filter(row=>row.isDirectory()&&!row.name.startsWith('_'))
    .map(row=>path.join(builtinDir,row.name,'plugin.json')).filter(file=>fs.existsSync(file))
    .map(file=>JSON.parse(fs.readFileSync(file,'utf8')).id.toLowerCase()).sort();
  if(!builtinIds.length||builtinIds.some(id=>!/^[a-z0-9][a-z0-9._-]*$/.test(id))||new Set(builtinIds).size!==builtinIds.length)
    throw Error('Invalid bundled plugin ID registry.');
  const builtinFile=path.join(renderer,'tauri-builtin-plugin-ids.txt');
  fs.writeFileSync(builtinFile,builtinIds.join('\n')+'\n',{flag:'wx'});
  fs.renameSync(builtinFile,path.join(buildDir,'tauri-builtin-plugin-ids.txt'));
  // Move native build input outside frontendDist. A renderer cannot fetch or
  // replace this catalog at runtime.
  fs.writeFileSync(path.join(buildDir,'tauri-top-dependencies.json'),JSON.stringify([[...ALLOWED_WINDOW_DEPENDENCIES],CORE_REQUIREMENT_WINDOW_DEPENDENCIES]));
  const temporary=path.join(renderer,'tauri-builtin-windows.json');
  fs.writeFileSync(temporary,JSON.stringify(specs)+'\n',{flag:'wx'});
  fs.renameSync(temporary,path.join(buildDir,'tauri-builtin-windows.json'));
}
module.exports={stageBuiltinWindowCatalog};
