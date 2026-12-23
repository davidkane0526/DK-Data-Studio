const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PlatformPresentation=require('../sdk/platform-presentation-contract');
const {buildBuiltinTaskSourceBundle}=require('../desktop/builtin-task-source-bundle');

const root = path.resolve(__dirname, '..');
const pluginsDir = path.join(root, 'src', 'plugins');
const outPath = path.join(root, 'src', 'generated', 'plugin-index.js');


// Release metadata only. This is not a plugin list, a new manifest field or an
// instruction fetched at runtime. Reject unexpected keys, scripts and wildcard pins.
function externalUpgrades(
  {schema,upgrades}=JSON.parse(fs.readFileSync(path.join(root,'release-catalog','plugin-upgrades.json'),'utf8')),
  appId=require('../src/core/host/product-profile').appId
){
  const version=s=>typeof s==='string'&&/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(s);
  const id=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(s);
  const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
  const seen=new Set();
  if(schema!==1||!Array.isArray(upgrades))throw Error('Invalid external upgrade catalog');
  for(const row of upgrades){
    const key=row.appId+'/'+row.id+'@'+row.from;
    if(seen.has(key)||Object.keys(row).sort().join()!=='apiVersion,appId,availability,bytes,domain,from,id,idle,minimumCore,notice,packageFormat,sha256,url,version'||
       !['hold','available'].includes(row.availability)||typeof row.notice!=='string'||
       !row.notice||row.notice!==row.notice.trim()||row.notice.length>320||/[<>\u0000-\u001f\u007f]/.test(row.notice)||
       !id(row.appId)||!id(row.id)||row.id.startsWith('builtin.')||!id(row.domain)||row.domain.includes('.')||
       ![row.from,row.version,row.apiVersion,row.minimumCore].every(version)||row.packageFormat!==2||!digest(row.sha256)||
       !Number.isSafeInteger(row.bytes)||row.bytes<1||row.bytes>10*1024*1024||
       typeof row.url!=='string'||!/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9_-]+)*\/[\w-][\w.-]*\.dkplugin$/i.test(row.url)||
       !row.idle||typeof row.idle!=='object'||Array.isArray(row.idle)||!Object.keys(row.idle).length||
       Object.entries(row.idle).some(([name,value])=>!id(name)||(value!==null&&typeof value!=='boolean'&&!id(value))))
      throw Error('Invalid external upgrade pin: '+key);
    seen.add(key);
  }
  return upgrades.filter(row=>row.appId===appId);
}

function buildPluginIndexSource(){
  const plugins = [];
  for (const name of fs.readdirSync(pluginsDir).sort()) {
    if (name.startsWith('_')) continue;
    const dir = path.join(pluginsDir, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const manifestPath = path.join(dir, 'plugin.json');
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.enabled === false) continue;
    const normalizeFile = raw => {
      const file=String(raw||'').replace(/\\/g,'/').replace(/^\.\//,'');
      if(!file||file.startsWith('/')||file.includes('..')) throw new Error(`Unsafe built-in plugin script path: ${name}/${raw}`);
      return file;
    };
    const presentationCheck=PlatformPresentation.validate(manifest);
    if(!presentationCheck.ok)throw new Error(`${name}/plugin.json platform presentation contract failed: ${presentationCheck.errors.join(' ')}`);
    const entry = normalizeFile(manifest.entry);
    const scriptFiles = Array.isArray(manifest.scripts)&&manifest.scripts.length ? manifest.scripts.map(normalizeFile) : [entry];
    const styleFiles = Array.isArray(manifest.styles) ? manifest.styles.map(normalizeFile) : [];
    if(Array.isArray(manifest.scripts)&&manifest.scripts.length&&!scriptFiles.includes(entry))throw new Error(`Built-in plugin scripts must include entry: ${name}/${entry}`);
    for(const file of scriptFiles){
      const target=path.join(dir,file);
      if(!fs.existsSync(target)||!fs.statSync(target).isFile())throw new Error(`Built-in plugin script missing: ${name}/${file}`);
    }
    const styleSources=styleFiles.map(file=>({file,css:fs.readFileSync(path.join(dir,file),'utf8')}));
    // One filesystem materializer is shared with the Electron dedicated-window
    // resolver so owner and dedicated renderers receive byte-identical built-in
    // task entry/import sources and canonical Core task preludes.
    const {taskSources,taskCoreSources}=buildBuiltinTaskSourceBundle(root,dir,manifest);
    const platformScripts={},platformStyleSources={};
    for(const platform of PlatformPresentation.platforms){
      const assets=PlatformPresentation.assetsFor(manifest,platform);
      const platformScriptFiles=(assets.platformScripts||[]).map(normalizeFile);
      for(const file of platformScriptFiles){
        const target=path.join(dir,file);
        if(!fs.existsSync(target)||!fs.statSync(target).isFile())throw new Error(`Built-in plugin platform script missing: ${name}/${file}`);
      }
      platformScripts[platform]=platformScriptFiles.map(file=>`plugins/${name}/${file}`);
      platformStyleSources[platform]=(assets.platformStyles||[]).map(normalizeFile).map(file=>({file,css:fs.readFileSync(path.join(dir,file),'utf8')}));
    }
    plugins.push({id:String(manifest.id||''),source:'builtin',entry:`plugins/${name}/${entry}`,scripts:[...new Set(scriptFiles)].map(file=>`plugins/${name}/${file}`),styleSources,taskSources,taskCoreSources,platformScripts,platformStyleSources,manifest:{...manifest}});
  }

  const entries=plugins.map(row=>row.entry);
  const appVersion=String(JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version||'');
  const catalogDigest=crypto.createHash('sha256').update(JSON.stringify(plugins)).digest('hex');
  const meta={schema:1,appVersion,count:plugins.length,catalogDigest};
  const source = `// AUTO-GENERATED by scripts/generate-plugin-index.js. Do not edit.\n`
    + `Object.defineProperty(window,'DKDS_EXTERNAL_UPGRADES',{value:Object.freeze(${JSON.stringify(externalUpgrades())}.map(row=>{Object.freeze(row.idle);return Object.freeze(row);} ))});\n`
    + `window.DKDS_BUILTIN_PLUGIN_INDEX_META = Object.freeze(${JSON.stringify(meta)});\n`
    + `window.DKDS_BUILTIN_PLUGINS = ${JSON.stringify(plugins, null, 2)};\n`
    + `window.DKDS_BUILTIN_PLUGIN_ENTRIES = ${JSON.stringify(entries, null, 2)};\n`;
  return Object.freeze({plugins,entries,meta,source});
}

function writePluginIndex(){
  const built=buildPluginIndexSource();
  fs.mkdirSync(path.dirname(outPath),{recursive:true});
  fs.writeFileSync(outPath, built.source, 'utf8');
  // A file-backed export works offline in the Android WebView and LAN Web UI.
  const {createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime');
  const {writePluginPackage}=require('../desktop/plugin-package-reader');
  const runtime=createPluginPackageRuntime({app:{getAppPath:()=>root}});
  const output=path.join(path.dirname(outPath),'plugins');
  fs.mkdirSync(output,{recursive:true});
  const current=new Set();
  for(const {id} of built.plugins){
    const name=id+'.dkplugin';
    fs.writeFileSync(path.join(output,name),writePluginPackage(runtime.readBuiltinPluginPackage(id)));
    current.add(name);
  }
  for(const name of fs.readdirSync(output)){
    if(name.endsWith('.dkplugin')&&!current.has(name))fs.unlinkSync(path.join(output,name));
  }
  console.log(`Generated ${path.relative(root, outPath)} with ${built.plugins.length} plugin entries for app ${built.meta.appVersion}.`);
  return built;
}

if(require.main===module)writePluginIndex();
module.exports=Object.freeze({buildPluginIndexSource,writePluginIndex,externalUpgrades});
