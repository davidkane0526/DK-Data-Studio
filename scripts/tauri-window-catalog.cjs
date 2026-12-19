'use strict';
const fs=require('node:fs'),path=require('node:path');
const {listBuiltinPluginWindows}=require('../desktop/plugin-window-manager');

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
  // Move native build input outside frontendDist. A renderer cannot fetch or
  // replace this catalog at runtime.
  const temporary=path.join(renderer,'tauri-builtin-windows.json');
  fs.writeFileSync(temporary,JSON.stringify(specs)+'\n',{flag:'wx'});
  fs.renameSync(temporary,path.join(buildDir,'tauri-builtin-windows.json'));
}
module.exports={stageBuiltinWindowCatalog};
