(() => {
  if(window.DKDSPluginModules)return;
  const VERSION='1.0.0';
  const plugins=new Map();
  let replacement=null;
  const norm=(value,label)=>{const text=String(value||'').trim();if(!text)throw new Error(`${label} is required.`);return text;};
  function bucket(pluginId){const id=norm(pluginId,'plugin id');if(!plugins.has(id))plugins.set(id,new Map());return plugins.get(id);}
  function define(pluginId,name,value,{replace=false}={}){
    const id=norm(pluginId,'plugin id'),key=norm(name,'module name');
    if(replacement?.phase==='collecting'&&replacement.id!==id)throw Error('Unexpected module during sealed factory draft.');
    const rows=replacement?.phase==='collecting'?replacement.next:bucket(id);
    if(rows.has(key)&&!replace)throw new Error(`Plugin module already defined: ${id}/${key}`);
    rows.set(key,value);return value;
  }
  function get(pluginId,name){return plugins.get(String(pluginId||''))?.get(String(name||''))??null;}
  function requireModule(pluginId,name){const value=get(pluginId,name);if(value==null)throw new Error(`Plugin module unavailable: ${pluginId}/${name}`);return value;}
  function list(pluginId){const rows=plugins.get(String(pluginId||''));return rows?[...rows.keys()]:[];}
  // Forget every module a plugin registered, so a replaced, rolled-back or
  // uninstalled plugin can load again without "already defined" errors.
  function release(pluginId){const id=String(pluginId||'').trim(),rows=plugins.get(id),names=rows?[...rows.keys()]:[];plugins.delete(id);return names;}
  // Private atomic module namespace handoff; never exposes source bytes or
  // releases the old map until the factory transaction settles.
  function beginReplacement(pluginId){
    const id=norm(pluginId,'plugin id'),before=plugins.get(id);
    if(replacement||!before)return null;
    const row={id,before,next:new Map(),phase:'collecting'};replacement=row;
    const current=()=>replacement===row;
    return Object.freeze({
      verify:()=>current()&&(row.phase==='collecting'?plugins.get(id)===before:row.phase==='installed'&&plugins.get(id)===row.next),
      names:()=>current()?[...row.next.keys()]:[],
      install(){if(!current()||row.phase!=='collecting'||plugins.get(id)!==before||!row.next.size)return false;plugins.set(id,row.next);row.phase='installed';return true;},
      rollback(){if(!current())return false;if(row.phase==='installed'){if(plugins.get(id)!==row.next)return false;plugins.set(id,before);}else if(plugins.get(id)!==before)return false;replacement=null;return true;},
      commit(){if(!current()||row.phase!=='installed'||plugins.get(id)!==row.next)return false;replacement=null;return true;}
    });
  }
  function createScope(pluginId){const id=norm(pluginId,'plugin id');return Object.freeze({version:VERSION,pluginId:id,get:name=>get(id,name),require:name=>requireModule(id,name),list:()=>list(id)});}
  window.DKDSPluginModules=Object.freeze({VERSION,define,get,require:requireModule,list,createScope});
  // Release belongs to the plugin kernel only: the kernel takes this handle
  // once while it loads, before any plugin script runs, and removes it.
  Object.defineProperty(window,'DKDSPluginModuleHost',{value:Object.freeze({release,beginReplacement}),configurable:true,enumerable:false,writable:false});
})();
