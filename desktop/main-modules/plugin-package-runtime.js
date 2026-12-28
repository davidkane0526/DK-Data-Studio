'use strict';

const fs=require('fs');
const path=require('path');
const crypto=require('crypto');
const {isDeepStrictEqual}=require('node:util');
const {readPluginPackageBytes,readValidatedPluginPackageBytes,writePluginPackage}=require('../plugin-package-reader');
const {normalizePluginPackage,pluginPackageFileName,validPluginId,referencedPluginAssets}=require('../plugin-package');
const AlgorithmPackageCatalog=require('../algorithm-package-catalog');
const PluginOverridePolicy=require('../plugin-override-policy');
const {algorithmPair,algorithmCommitAuthority}=require('./plugin-hot-runtime');
const PluginSdkContract=require('../../sdk/contract.json');
const PlatformPresentation=require('../../sdk/platform-presentation-contract');
const {MAX_INPUT_BYTES}=require('../../sdk/format2/bounded-input.mjs');
const {wirePluginResourceRuntime}=require('./plugin-resource-runtime');
const {resolvePluginWindow,listPluginWindows}=require('../plugin-window-manager');

// Retired host-owned instrument plugin. DK Test Studio now owns this capability
// under com.dkts.keithley-4200; never revive the old DKDS bundle identity.
const RETIRED_BUILTIN_PLUGIN_IDS=new Set(['com.dkds.keithley-4200']);

const OFFICIAL_DKTS_ID='com.dkts.keithley-4200';
function createPluginPackageRuntime({app,BrowserWindow,ipcMain,acceptResourceRetry}){
  let officialSelection=null,officialExternalSelection=null;
  function configureOfficialExternalSelection(policy){if(officialExternalSelection||!policy||typeof policy.selectExternal!=='function'||typeof policy.localChanged!=='function')throw Error('Invalid stock DKTS native selection.');officialExternalSelection=policy;}
  function externalChanged(id){if(id===OFFICIAL_DKTS_ID)officialExternalSelection?.localChanged(id);}
  function configureOfficialSelection(policy){if(officialSelection||!policy||policy.preserveLegacy!==true||typeof policy.selectedOverride!=='function'||typeof policy.blockUnsigned!=='function')throw Error('Invalid official DKTS native selection.');officialSelection=policy;}
  function assertUnsignedAllowed(id){if(id===OFFICIAL_DKTS_ID&&officialSelection?.blockUnsigned()===true){const error=Error('此 DKTS 已使用官方签名插件通道。请通过插件检查更新；现有旧包已保留。');error.code='OFFICIAL_DKTS_SIGNED_CHANNEL_REQUIRED';throw error;}}
  const resources=ipcMain?wirePluginResourceRuntime({app,ipcMain,getPackage:currentPluginPackage,acceptRetry:acceptResourceRetry}):null;
  function externalPluginDirectory(){return path.join(app.getPath('userData'),'plugins');}
  function ensureExternalPluginDirectory(){const dir=externalPluginDirectory();fs.mkdirSync(dir,{recursive:true});return dir;}
  function pluginOverrideDirectory(){return path.join(app.getPath('userData'),'plugin-overrides');}
  function ensurePluginOverrideDirectory(){const dir=pluginOverrideDirectory();fs.mkdirSync(dir,{recursive:true});return dir;}
  function pluginLanStatePath(){return path.join(app.getPath('userData'),'plugin-lan-update-state.json');}
  function readPluginLanState(){try{return JSON.parse(fs.readFileSync(pluginLanStatePath(),'utf8'))||{};}catch{return {};}}
  function writePluginLanState(state){const target=pluginLanStatePath();fs.mkdirSync(path.dirname(target),{recursive:true});const tmp=`${target}.tmp-${process.pid}-${Date.now()}`;fs.writeFileSync(tmp,JSON.stringify(state,null,2)+'\n','utf8');if(fs.existsSync(target))fs.rmSync(target,{force:true});fs.renameSync(tmp,target);}
  function atomicWritePluginPackage(target,pkg){
    fs.mkdirSync(path.dirname(target),{recursive:true});
    // Keep the last good file in place until the same-directory replacement
    // succeeds. A locked target must fail closed; never delete it and retry.
    const tmp=`${target}.tmp-${crypto.randomUUID()}`;
    const file=fs.openSync(tmp,'wx');
    try{
      try{fs.writeFileSync(file,writePluginPackage(pkg));
        if(pkg.installedAt){const stamp=new Date(pkg.installedAt);fs.futimesSync(file,stamp,stamp);}}
      finally{fs.closeSync(file);}
      fs.renameSync(tmp,target);
    }catch(err){
      try{fs.rmSync(tmp,{force:true});}catch(cleanup){err.cleanupError=cleanup;}
      throw err;
    }
  }

  const validated=new Map();
  const CACHE_BYTES=32*1024*1024,CACHE_FILES=24;
  // Legacy JSON can expand beyond a ZIP's byte limit through string escapes.
  // Only old installed files use this bounded migration path.
  const MAX_LEGACY_BYTES=64*1024*1024;
  let cachedBytes=0;
  function forgetPackage(file){
    const row=validated.get(file);
    if(row){cachedBytes-=row.size;validated.delete(file);}
  }
  function sameIdentity(a,b){
    return ['dev','ino','size','mtimeNs','ctimeNs','birthtimeNs'].every(key=>a[key]===b[key]);
  }
  function freezeModel(value){
    if(value&&typeof value==='object'&&!Object.isFrozen(value)){
      for(const item of Object.values(value))freezeModel(item);
      Object.freeze(value);
    }
    return value;
  }
  function readInstalledPackage(file,{includeBytes=false}={}) {
    try {
      const first=fs.lstatSync(file,{bigint:true});
      if(!first.isFile()||first.size===0n)throw Error('Installed plugin package is not a non-empty regular file.');
      const flags=fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0);
      const fd=fs.openSync(file,flags);
      let bytes,stamp;
      try{
        const actual=fs.fstatSync(fd,{bigint:true}),prefix=Buffer.alloc(1);
        if(!actual.isFile()||!sameIdentity(first,actual)||fs.readSync(fd,prefix,0,1,0)!==1)throw Error('Installed plugin package changed during read.');
        const max=prefix[0]===0x7b?MAX_LEGACY_BYTES:MAX_INPUT_BYTES;
        if(actual.size>BigInt(max))throw Error('Installed plugin package exceeds its byte limit.');
        bytes=Buffer.alloc(Number(actual.size));bytes[0]=prefix[0];
        let offset=1;
        while(offset<bytes.length){
          const n=fs.readSync(fd,bytes,offset,bytes.length-offset,offset);
          if(!n)throw Error('Installed plugin package changed during read.');
          offset+=n;
        }
        if(fs.readSync(fd,prefix,0,1,offset)||!sameIdentity(actual,fs.fstatSync(fd,{bigint:true}))||
            !sameIdentity(actual,fs.lstatSync(file,{bigint:true})))throw Error('Installed plugin package changed during read.');
        stamp=actual;
      }finally{fs.closeSync(fd);}
      if(bytes[0]===0x7b){
        forgetPackage(file);
        return {model:JSON.parse(bytes.toString('utf8')),migrate:true,normalized:false};
      }
      // Always hash the bytes we actually read. File metadata alone is never
      // authority, including same-size edits with artificially restored times.
      const digest=crypto.createHash('sha256').update(bytes).digest('hex');
      const prior=validated.get(file);
      forgetPackage(file);
      const model=prior&&sameIdentity(prior.stamp,stamp)&&prior.digest===digest
        ?prior.model:freezeModel(readValidatedPluginPackageBytes(bytes));
      const size=bytes.length;
      while(validated.size>=CACHE_FILES||cachedBytes+size>CACHE_BYTES)forgetPackage(validated.keys().next().value);
      validated.set(file,{stamp,digest,model,size});cachedBytes+=size;
      const revision=['dev','ino','size','mtimeNs','ctimeNs','birthtimeNs'].map(key=>String(stamp[key])).join(':');
      return {model:{...model,installedAt:new Date(Number(stamp.mtimeMs)).toISOString()},migrate:false,normalized:true,digest,revision,...(includeBytes?{bytes}:{})};
    }catch(error){forgetPackage(file);throw error;}
  }
  function adoptInstalledPackage(file,pkg,migrate){
    if(!migrate)return pkg;
    atomicWritePluginPackage(file,pkg);
    return readInstalledPackage(file).model;
  }

  function readBuiltinPluginManifests(){
    const base=path.join(app.getAppPath(),'src','plugins'),rows=[];
    try{for(const name of fs.readdirSync(base).sort()){if(name.startsWith('_'))continue;const manifestPath=path.join(base,name,'plugin.json');if(!fs.existsSync(manifestPath))continue;try{const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));if(manifest?.id&&!RETIRED_BUILTIN_PLUGIN_IDS.has(String(manifest.id)))rows.push({manifest,source:'builtin',current:true,installed:true});}catch{}}}catch{}
    return rows;
  }
  function builtinPluginIds(){return new Set(readBuiltinPluginManifests().map(row=>String(row.manifest.id)));}
  function bundledManifest(id){return readBuiltinPluginManifests().find(row=>String(row?.manifest?.id||'')===String(id||''))?.manifest||null;}

  const PLUGIN_API_VERSION=String(PluginSdkContract.pluginApiVersion||'').trim();
  if(!PLUGIN_API_VERSION)throw new Error('sdk/contract.json is missing pluginApiVersion.');
  const pendingPluginInstalls=new Map();

  function pluginInstallErrorPayload(error,{code='PLUGIN_INSTALL_FAILED',title='插件安装失败',manifest=null}={}){
    const message=String(error?.message||error||'未知错误').replace(/^Error:\s*/,'').trim();
    return {code,title,message,plugin:manifest?{id:String(manifest.id||''),name:String(manifest.name||manifest.id||''),version:String(manifest.version||''),type:String(manifest.pluginType||'extension')}:null,versionContext:(error?.currentVersion||error?.bundledVersion)?{currentVersion:String(error?.currentVersion||''),bundledVersion:String(error?.bundledVersion||'')}:null};
  }
  function sweepPendingPluginInstalls(){const cutoff=Date.now()-10*60*1000;for(const [token,row] of pendingPluginInstalls)if(Number(row?.createdAt||0)<cutoff)pendingPluginInstalls.delete(token);}

  function readBuiltinPluginPackage(id){
    const pluginId=String(id||'');if(RETIRED_BUILTIN_PLUGIN_IDS.has(pluginId))return null;const base=path.join(app.getAppPath(),'src','plugins');
    for(const name of fs.readdirSync(base).sort()){
      if(name.startsWith('_'))continue;const folder=path.join(base,name),manifestPath=path.join(folder,'plugin.json');if(!fs.existsSync(manifestPath))continue;
      let manifest;try{manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));}catch{continue;}if(String(manifest?.id||'')!==pluginId)continue;
      if(!manifest.entry)throw new Error(`Built-in plugin ${pluginId} is missing manifest.entry.`);
      const referenced=new Set(referencedPluginAssets(manifest));
      if(fs.existsSync(path.join(folder,'README.md')))referenced.add('README.md');
      if(pluginId==='com.dkts.keithley-4200')for(const resource of ['resources/kult-v1.json','resources/kult-v2.json'])if(fs.existsSync(path.join(folder,resource)))referenced.add(resource);const files={};
      for(const rel of referenced){const normalized=String(rel).replace(/\\/g,'/');const file=path.resolve(folder,normalized);if(!file.startsWith(folder+path.sep)&&file!==folder)throw new Error(`Unsafe built-in plugin path: ${normalized}`);if(!fs.existsSync(file)||!fs.statSync(file).isFile())throw new Error(`Built-in plugin file missing: ${normalized}`);files[normalized]=fs.readFileSync(file,'utf8');}
      return normalizePluginPackage({schema:1,manifest,files},{allowBuiltinId:true});
    }
    return null;
  }

  const retiredContractPackageError=err=>/unsupported current-contract(?: manifest)? fields|unsupported plugin api|manifest contains unsupported current-contract fields/i.test(String(err?.message||err||''));
  function readInstalledExternalPlugins(){
    const dir=ensureExternalPluginDirectory(),packages=[],errors=[],removed=[];
    for(const name of fs.readdirSync(dir).filter(n=>n.toLowerCase().endsWith('.dkplugin')).sort()){
      const filePath=path.join(dir,name);let parsed=null,id='';
      try{
        const entry=readInstalledPackage(filePath);parsed=entry.model;id=String(parsed?.manifest?.id||'').trim();
        if(officialSelection&&id===OFFICIAL_DKTS_ID)continue;
        if(RETIRED_BUILTIN_PLUGIN_IDS.has(id)){
          fs.rmSync(filePath,{force:true});removed.push({file:name,id,reason:'retired-dkds-builtin-migrated-to-dkts'});continue;
        }
        if(id&&isBundledPluginId(id)){
          fs.rmSync(filePath,{force:true});removed.push({file:name,id,reason:'bundled-id-must-use-current-override-directory'});continue;
        }
        if(entry.normalized&&id.startsWith('builtin.'))throw Error('The builtin.* namespace is reserved for application plugins.');
        const pkg=entry.normalized?parsed:normalizePluginPackage(parsed,{allowBuiltinId:false});
        const base={...adoptInstalledPackage(filePath,pkg,entry.migrate),installedPath:filePath};
        if(officialExternalSelection&&id===OFFICIAL_DKTS_ID&&name===pluginPackageFileName(id)&&entry.normalized){
          const selected=officialExternalSelection.selectExternal({pkg:base,digest:entry.digest,revision:entry.revision,installedPath:filePath});
          const effective=selected?{...selected.pkg,installedPath:filePath}:base;
          // Internal-only witness: an unconfirmed external trial may be
          // presented to the renderer, but cannot authorize the new recipe.
          if(selected?.trial===true)Object.defineProperty(effective,'resourceSelectionPending',{value:true});
          packages.push(effective);
        }else packages.push(base);
      }catch(err){errors.push({file:name,...(id?{id}:{}),error:err?.message||String(err)});}
    }
    return {packages,errors,removed,directory:dir};
  }
  function captureOfficialExternalBase(){
    const file=path.join(externalPluginDirectory(),pluginPackageFileName(OFFICIAL_DKTS_ID));
    if(!fs.existsSync(file))return null;
    const row=readInstalledPackage(file,{includeBytes:true});
    if(!row.normalized||row.model.manifest?.id!==OFFICIAL_DKTS_ID)return null;
    return {pkg:{...row.model,installedPath:file},bytes:row.bytes,digest:row.digest,revision:row.revision,installedPath:file};
  }
  function installedExternalPluginPackages(){return readInstalledExternalPlugins().packages||[];}

  // Read the exact effective legacy selection without migration/deletion.
  // The ordinary scanner's order is preserved, and malformed legacy files
  // are left untouched for explicit recovery rather than silently overwritten.
  function readOfficialLegacyOverride(){
    const dir=pluginOverrideDirectory(),bundled=bundledManifest(OFFICIAL_DKTS_ID);if(!bundled||!fs.existsSync(dir))return {state:'absent'};
    let fallback=null,unverified=false;
    for(const name of fs.readdirSync(dir).filter(n=>n.toLowerCase().endsWith('.dkplugin')).sort()){
      const exactName=name.toLowerCase()===pluginPackageFileName(OFFICIAL_DKTS_ID).toLowerCase();try{
        const entry=readInstalledPackage(path.join(dir,name));if(entry.model?.manifest?.id!==OFFICIAL_DKTS_ID){if(exactName)unverified=true;continue;}
        const pkg=entry.normalized?entry.model:normalizePluginPackage(entry.model,{allowBuiltinId:true});
        if(pkg.manifest.id!==OFFICIAL_DKTS_ID){unverified=true;continue;}
        if(PluginOverridePolicy.isNewerVersion(pkg.manifest.version,bundled.version))return {state:'valid',pkg};fallback||=pkg;
      }catch{if(exactName)unverified=true;}
    }
    return unverified?{state:'unverified'}:fallback?{state:'valid',pkg:fallback}:{state:'absent'};
  }
  function readInstalledPluginOverrides(){
    const dir=ensurePluginOverrideDirectory(),packages=[],errors=[],removed=[];
    for(const name of fs.readdirSync(dir).filter(n=>n.toLowerCase().endsWith('.dkplugin')).sort()){
      if(officialSelection&&name.toLowerCase()===pluginPackageFileName(OFFICIAL_DKTS_ID).toLowerCase())continue;
      const filePath=path.join(dir,name);let id=name.replace(/\.dkplugin$/i,'');try{
        const {model:raw,migrate,normalized}=readInstalledPackage(filePath);id=String(raw?.manifest?.id||'').trim();if(officialSelection&&id===OFFICIAL_DKTS_ID)continue;if(RETIRED_BUILTIN_PLUGIN_IDS.has(id)){fs.rmSync(filePath,{force:true});removed.push({file:name,id,reason:'retired-dkds-builtin-migrated-to-dkts'});continue;}const bundled=id?bundledManifest(id):null;
        let pkg;try{pkg=normalized?raw:normalizePluginPackage(raw,{allowBuiltinId:true});}
        catch(err){
          if(bundled&&retiredContractPackageError(err)){fs.rmSync(filePath,{force:true});removed.push({file:name,id,reason:'non-current-contract'});continue;}
          throw err;
        }
        id=String(pkg.manifest.id||'');
        if(!bundled){fs.rmSync(filePath,{force:true});removed.push({file:name,id,reason:'override-target-not-bundled'});continue;}
        if(!PluginOverridePolicy.isNewerVersion(pkg.manifest.version,bundled.version)){fs.rmSync(filePath,{force:true});removed.push({file:name,id,reason:'override-not-newer-than-bundled'});continue;}
        packages.push({...adoptInstalledPackage(filePath,pkg,migrate),installedPath:filePath});
      }catch(err){errors.push({file:name,...(id?{id}:{}),error:err?.message||String(err)});}
    }
    const official=officialSelection?.selectedOverride();if(official)packages.push(official);
    return {packages,errors,removed,directory:dir};
  }
  function installedPluginOverridePackages(){return readInstalledPluginOverrides().packages||[];}

  function currentPluginPackage(id){
    const pluginId=String(id||''),overrideResult=readInstalledPluginOverrides(),overrideError=(overrideResult.errors||[]).find(row=>String(row?.id||'')===pluginId);
    if(overrideError)throw new Error(`Installed override failed current-contract validation for ${pluginId}: ${overrideError.error}`);
    const override=(overrideResult.packages||[]).find(pkg=>String(pkg?.manifest?.id||'')===pluginId);if(override)return override;
    const external=installedExternalPluginPackages().find(pkg=>String(pkg?.manifest?.id||'')===pluginId);if(external)return external;
    return readBuiltinPluginPackage(pluginId);
  }
  function installedPluginIds(){return new Set([...readBuiltinPluginManifests().map(row=>String(row.manifest.id)),...installedPluginOverridePackages().map(row=>String(row.manifest.id)),...installedExternalPluginPackages().map(row=>String(row.manifest.id))]);}
  function assertPluginDependencies(manifest,action='install'){
    const missing=(manifest?.pluginDependencies||[]).map(row=>String(row?.id||'').trim()).filter(id=>id&&!installedPluginIds().has(id));
    if(missing.length){const error=new Error(`Missing required current plugins for ${action}: ${missing.join(', ')}`);error.code='PLUGIN_DEPENDENCY_MISSING';error.title='缺少插件依赖';throw error;}
    return true;
  }
  function algorithmPackageCatalog(ref={}){
    const builtin=readBuiltinPluginManifests(),overrides=installedPluginOverridePackages().map(pkg=>({manifest:pkg.manifest,source:'override',current:true,installed:true})),external=installedExternalPluginPackages().map(pkg=>({manifest:pkg.manifest,source:'external',current:true,installed:true}));
    return AlgorithmPackageCatalog.catalog([...builtin,...overrides,...external],ref,installedPluginIds());
  }

  function isBundledPluginId(id){return builtinPluginIds().has(String(id||''));}
  function normalizeInstallCandidate(raw){const id=String(raw?.manifest?.id||'').trim();if(RETIRED_BUILTIN_PLUGIN_IDS.has(id)){const error=new Error('旧版 DKDS 内置 4200 插件已退役。请安装 DK Test Studio 当前生成的独立插件包（com.dkts.keithley-4200）。');error.code='RETIRED_PLUGIN_ID';throw error;}return normalizePluginPackage(raw,{allowBuiltinId:isBundledPluginId(id)});}
  function installedOverridePackage(id){return readInstalledPluginOverrides().packages.find(pkg=>String(pkg?.manifest?.id||'')===String(id||''))||null;}
  function installedExternalPackage(id){return readInstalledExternalPlugins().packages.find(pkg=>String(pkg?.manifest?.id||'')===String(id||''))||null;}
  function pluginInstallPlan(raw){
    const pkg=normalizeInstallCandidate(raw),manifest=pkg.manifest,id=String(manifest.id||'');assertUnsignedAllowed(id);assertPluginDependencies(manifest,'install');
    const bundled=isBundledPluginId(id),bundledRow=bundled?bundledManifest(id):null;
    if(bundled){
      const activeOverride=installedPluginOverridePackages().find(row=>String(row?.manifest?.id||'')===id)||null,effectiveVersion=String(activeOverride?.manifest?.version||bundledRow?.version||'0.0.0');
      if(!PluginOverridePolicy.isNewerVersion(String(manifest.version||'0.0.0'),effectiveVersion)){const error=new Error(`内置插件更新版本必须高于当前有效版本：${manifest.version} ≤ ${effectiveVersion}`);error.code='PLUGIN_VERSION_NOT_NEWER';error.title='插件版本未提高';error.currentVersion=effectiveVersion;error.bundledVersion=String(bundledRow?.version||'');throw error;}
      const previousPackage=installedOverridePackage(id);return {pkg,manifest,installationKind:'override',requiresRestart:true,target:path.join(ensurePluginOverrideDirectory(),pluginPackageFileName(id)),exists:true,previousPackage,previousVersion:effectiveVersion,bundledVersion:String(bundledRow?.version||'')};
    }
    const previousPackage=installedExternalPackage(id);return {pkg,manifest,installationKind:'external',requiresRestart:false,target:path.join(ensureExternalPluginDirectory(),pluginPackageFileName(id)),exists:!!previousPackage,previousPackage,previousVersion:String(previousPackage?.manifest?.version||''),bundledVersion:''};
  }
  function commitPluginInstall(plan,{generatedBy='',confirmedPlan=null,expectedPrevious,algorithmAuthority}={}){
    const {pkg,target,previousPackage,installationKind,requiresRestart}=plan||{};if(!pkg?.manifest?.id||!target)throw new Error('无效的插件安装计划。');assertUnsignedAllowed(pkg.manifest.id);
    if(installationKind==='external'&&previousPackage&&algorithmPair(previousPackage.manifest,pkg.manifest)&&algorithmAuthority!==algorithmCommitAuthority)throw Error('Cooperative algorithm updates require the approved idle transaction.');
    // The user's confirmation covers the package that was actually shown,
    // not a different version or replacement installed while the dialog was open.
    const staleExternal=expectedPrevious!==undefined&&(installationKind!=='external'||!previousPackage||
      !isDeepStrictEqual(normalizePluginPackage(expectedPrevious),normalizePluginPackage(previousPackage)));
    if(staleExternal||(confirmedPlan&&(confirmedPlan.target!==target||confirmedPlan.previousVersion!==plan.previousVersion||
        !isDeepStrictEqual(confirmedPlan.previousPackage,previousPackage)))){
      throw Object.assign(new Error('等待确认时插件已变更，请重新选择插件包并确认当前版本。'),{
        code:'PLUGIN_INSTALL_STATE_CHANGED',title:'插件版本已变更'
      });
    }
    const installed={...pkg,installedAt:new Date().toISOString(),...(generatedBy?{generatedBy:String(generatedBy)}:{})};atomicWritePluginPackage(target,installed);if(installationKind==='external')externalChanged(installed.manifest.id);resources?.committed(installed.manifest.id);return {...installed,installedPath:target,previousPackage,installationKind,requiresRestart:!!requiresRestart};
  }
  function restoreInstalledPackage(id,pkg=null){
    const pluginId=String(id||pkg?.manifest?.id||'');if(!validPluginId(pluginId))throw new Error('无效的插件恢复 ID。');assertUnsignedAllowed(pluginId);
    if(RETIRED_BUILTIN_PLUGIN_IDS.has(pluginId)){
      for(const dir of [ensureExternalPluginDirectory(),ensurePluginOverrideDirectory()]){
        const stale=path.join(dir,pluginPackageFileName(pluginId));if(fs.existsSync(stale))fs.rmSync(stale,{force:true});
      }
      return {ok:true,id:pluginId,retired:true,installationKind:'retired',requiresRestart:false};
    }
    const bundled=isBundledPluginId(pluginId),target=path.join(bundled?ensurePluginOverrideDirectory():ensureExternalPluginDirectory(),pluginPackageFileName(pluginId));
    if(pkg&&!bundled){const existing=installedExternalPackage(pluginId);if(existing&&algorithmPair(existing.manifest,pkg.manifest))throw Error('Cooperative algorithm replacement requires the approved idle transaction.');}
    if(!pkg){if(fs.existsSync(target))fs.rmSync(target,{force:true});if(!bundled)externalChanged(pluginId);return {ok:true,id:pluginId,installationKind:bundled?'override':'external',requiresRestart:bundled};}
    const normalized=normalizePluginPackage(pkg,{allowBuiltinId:bundled});if(normalized.manifest.id!==pluginId)throw new Error('插件恢复包 ID 不匹配。');atomicWritePluginPackage(target,normalized);if(!bundled)externalChanged(pluginId);return {ok:true,id:pluginId,package:{...normalized,installedPath:target},installationKind:bundled?'override':'external',requiresRestart:bundled};
  }

  async function installLanPluginPackage(buffer,metadata={}){
    const raw=Buffer.isBuffer(buffer)?buffer:Buffer.from(buffer||'');if(!raw.length)throw new Error('LAN plugin package is empty.');
    const sha256=crypto.createHash('sha256').update(raw).digest('hex');if(metadata.sha256&&String(metadata.sha256).toLowerCase()!==sha256)throw new Error('LAN plugin package SHA256 mismatch.');
    const parsed=readPluginPackageBytes(raw),id=String(parsed?.manifest?.id||'');if(metadata.id&&String(metadata.id)!==id)throw new Error(`LAN plugin id mismatch: ${id} != ${metadata.id}`);
    assertUnsignedAllowed(id);const isBuiltin=isBundledPluginId(id),pkg=normalizePluginPackage(parsed,{allowBuiltinId:isBuiltin});assertPluginDependencies(pkg.manifest,'LAN update');
    const state=readPluginLanState();if(state[id]?.sha256===sha256)return {installed:false,skipped:true,id,version:pkg.manifest.version,sha256};
    let target,kind;
    if(isBuiltin){
      const bundled=bundledManifest(id),bundledVersion=String(bundled?.version||'0.0.0');if(!PluginOverridePolicy.isNewerThanBuiltin(pkg,bundledVersion))return {installed:false,ignored:true,id,version:pkg.manifest.version,reason:'not-newer-than-bundled',bundledVersion};
      const installedOverride=readInstalledPluginOverrides().packages.find(row=>String(row?.manifest?.id||'')===id)||null;if(installedOverride&&!PluginOverridePolicy.isNewerThanBuiltin(pkg,String(installedOverride.manifest.version||'0.0.0')))return {installed:false,ignored:true,id,version:pkg.manifest.version,reason:'not-newer-than-installed-override',installedVersion:String(installedOverride.manifest.version||'')};
      target=path.join(ensurePluginOverrideDirectory(),pluginPackageFileName(id));kind='builtin-override';
    }else{
      const existing=readInstalledExternalPlugins().packages.find(row=>row.manifest.id===id);if(!existing)return {installed:false,ignored:true,id,version:pkg.manifest.version,reason:'external-plugin-not-installed'};
      if(algorithmPair(existing.manifest,pkg.manifest))return {installed:false,ignored:true,id,version:pkg.manifest.version,reason:'cooperative-algorithm-local-update-required'};
      target=existing.installedPath;kind='external-update';
    }
    const installed={...pkg,installedAt:new Date().toISOString()};atomicWritePluginPackage(target,installed);if(kind==='external-update')externalChanged(id);state[id]={sha256,version:installed.manifest.version,revision:metadata.revision||metadata.publishedAt||installed.installedAt,installedAt:installed.installedAt,kind};writePluginLanState(state);resources?.committed(id);
    const event={id,name:installed.manifest.name,version:installed.manifest.version,kind,sha256,requiresRestart:true};for(const win of BrowserWindow.getAllWindows())if(!win.isDestroyed())win.webContents.send('plugins:lanUpdate',event);return {installed:true,...event};
  }

  function resolveConfiguredPluginWindow(activityId) {
    return resolvePluginWindow(app.getAppPath(), activityId, installedExternalPluginPackages(), installedPluginOverridePackages());
  }

  function listConfiguredPluginWindows() {
    return listPluginWindows(app.getAppPath(), installedExternalPluginPackages(), installedPluginOverridePackages());
  }

  return Object.freeze({
    PLUGIN_API_VERSION,pendingPluginInstalls,externalPluginDirectory,ensureExternalPluginDirectory,pluginOverrideDirectory,ensurePluginOverrideDirectory,
    readPluginLanState,writePluginLanState,atomicWritePluginPackage,builtinPluginIds,pluginInstallErrorPayload,sweepPendingPluginInstalls,
    readBuiltinPluginManifests,readBuiltinPluginPackage,currentPluginPackage,installedPluginIds,assertPluginDependencies,algorithmPackageCatalog,
    readInstalledExternalPlugins,installedExternalPluginPackages,readInstalledPluginOverrides,installedPluginOverridePackages,isBundledPluginId,resolveConfiguredPluginWindow,listConfiguredPluginWindows,
    normalizeInstallCandidate,pluginInstallPlan,commitPluginInstall,restoreInstalledPackage,installLanPluginPackage,configureOfficialSelection,readOfficialLegacyOverride,configureOfficialExternalSelection,captureOfficialExternalBase
  });
}
module.exports={createPluginPackageRuntime};
