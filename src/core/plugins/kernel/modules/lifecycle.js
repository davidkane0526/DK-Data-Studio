'use strict';
const {isSignedBundledTool}=require('../../../../product/native-analysis-policy');
const {state, definitions, active, disabled, registries, projectSlices, cleanupByPlugin}=require('./context');
const {writePreferences, preferenceFor, isSystemLockedDefinition, isDefinitionEnabled, setPreference, writePrewarmPreferences, prewarmPreferenceFor, defaultPrewarmFor, isPrewarmEnabled, setPrewarmPreference, definitionById, defaultPluginIcon, workspaceMeta, topWorkspaceForPlugin}=require('./bootstrap');
const {getRegistry}=require('./registry');
const {eventEmit}=require('./events/history');
const {requirePluginType}=require('./manifest');
const {noteActivation}=require('./package-scope');
let deps=null;
const hotLocks=new Set(),inFlight=new Map();
function assertHotUnlocked(id){if(state.mainHotUpdateHeld||hotLocks.has(id))throw Error('插件正在热更新。');}
function lockHotUpdate(id){
  if(state.mainHotUpdateHeld||hotLocks.has(id)||inFlight.has(id))return null;
  hotLocks.add(id);let held=true;
  const assert=()=>{if(!held||!hotLocks.has(id))throw Error('插件热更新凭证已失效。');};
  const unlock=()=>{if(held){held=false;hotLocks.delete(id);}};
  unlock.activate=definition=>{assert();if(definition.manifest.id!==id)throw Error('插件热更新身份不匹配。');return activateDefinitionInternal(definition,{restoreCurrentProject:false,presentationOnly:true});};
  // Full API activation is used only by the private audited bundled factory
  // transaction. The staged runtime bit keeps its actual operations paused.
  unlock.activateFactory=definition=>{assert();if(definition.manifest.id!==id||!isSignedBundledTool(id)||!require('./context').stagedMainFactories.has(id))throw Error('Invalid staged main factory.');return activateDefinitionInternal(definition,{restoreCurrentProject:false});};
  unlock.deactivate=()=>{assert();return deactivateInternal(id,{captureProject:false,strict:true});};
  return unlock;
}
function lockMainHotUpdate(){
  if(state.mainHotUpdateHeld||hotLocks.size||inFlight.size)return null;
  state.mainHotUpdateHeld=true;return()=>{state.mainHotUpdateHeld=false;return true;};
}
async function exclusiveLifecycle(id,fn){
  assertHotUnlocked(id);
  inFlight.set(id,(inFlight.get(id)||0)+1);
  try{return await fn();}finally{const n=inFlight.get(id)-1;if(n)inFlight.set(id,n);else inFlight.delete(id);}
}
function activateDefinition(definition,options){return exclusiveLifecycle(definition.manifest.id,()=>activateDefinitionInternal(definition,options));}
function deactivate(id,options){return exclusiveLifecycle(id,()=>deactivateInternal(id,options));}

function configure(next){deps=next;return module.exports;}

  function restorePluginProjectState(pluginId, data={}, {strict=false,requireSynchronous=false}={}) {
    const slices = projectSlices.get(pluginId);
    if (!slices) return false;
    let resetComplete=true;
    const pluginData = data?.[pluginId] || {};
    for (const [key, hooks] of slices) {
      const hasSlice = Object.prototype.hasOwnProperty.call(pluginData, key);
      try {
        // Missing plugin slices represent fresh project state. Historical root
        // fields are migrated by project-format before reaching this layer.
        if (!hasSlice) {
          const reset=hooks.reset?.({ pluginData, reason:'missing-project-slice' });
          if(typeof hooks.serialize==='function'&&(typeof hooks.reset!=='function'||typeof reset?.then==='function'))resetComplete=false;
          continue;
        }
        if (typeof hooks.restore === 'function') {
          const restored=hooks.restore(pluginData?.[key], { pluginData });
          if(requireSynchronous&&typeof restored?.then==='function')throw Error('Strict project restore must be synchronous.');
        }
      }
      catch (err) { resetComplete=false;if(strict)throw err;console.error(`[DKDS plugin project restore:${pluginId}/${key}]`, err); }
    }
    return resetComplete;
  }

  async function activateDefinitionInternal(definition, { restoreCurrentProject=true,baselineDeferredDefault=false,presentationOnly=false }={}) {
    const { manifest } = definition;
    if (active.has(manifest.id)) return active.get(manifest.id)?.instance || null;
    if (String(manifest.apiVersion||'') !== '1.19.0') {
      disabled.set(manifest.id, `Unsupported plugin API ${manifest.apiVersion}`);
      eventEmit('plugin:state-changed', { id:manifest.id, reason:'api-version' });
      return null;
    }
    disabled.delete(manifest.id);
    const baseCleanupCount=(cleanupByPlugin.get(manifest.id)||[]).length;
    const metrics=globalThis.__DKDSFactoryProbe,prior=metrics?.current;
    if(metrics)metrics.current=manifest.id;
    let factoryTick=performance.now();
    const measured=stage=>{const now=performance.now();metrics?.add(stage,now-factoryTick,manifest.id);factoryTick=now;};
    try {
      const route=require('./route-only');
      if(route.requested(definition,state.host)){
        if(!route.valid(manifest))throw Error('Invalid dedicated registration-only tool contract.');
        const workspace=workspaceMeta(manifest),activity=workspace.activity;
        // Real Core route registration. No plugin factory, project state,
        // worker, file or device service is started in the main renderer.
        require('./contributions/typed').registerTypedContribution(manifest.id,'ui.topWorkspaces',activity,Object.freeze({
          id:activity,activity,label:workspace.title,icon:workspace.icon,pluginId:manifest.id,routeOnly:true
        }));
        require('./contributions/ui').registerActivity(manifest.id,activity,{
          label:workspace.title,icon:workspace.icon,description:manifest.description||'',order:Number(manifest.order)||100,
          primary:true,openMode:'window',artifactHydration:'live',role:'top',routeOnly:true
        });
        const row={manifest,instance:null,baseCleanupCount,registrationOnly:true};
        active.set(manifest.id,row);noteActivation(definition);
        eventEmit('plugin:activated',{id:manifest.id,manifest});eventEmit('plugin:state-changed',{id:manifest.id,reason:'activated'});
        return null;
      }
      const algorithmOwner=require('./algorithm-hot-owner');
      if(definition.packageSource==='external'&&algorithmOwner.requests(manifest)){
        const scope=algorithmOwner.open(manifest);
        require('./registry').addCleanup(manifest.id,scope.dispose);
        const instance=await definition.activate(scope.api);
        scope.seal(instance);
        active.set(manifest.id,{manifest,instance:null,baseCleanupCount,algorithmOnly:true});
        noteActivation(definition);
        eventEmit('plugin:activated',{id:manifest.id,manifest});eventEmit('plugin:state-changed',{id:manifest.id,reason:'activated'});
        return null;
      }
      measured('phase-prepare');
      const api = deps.pluginApi.createApi(definition);
      window.DKDSPluginContract?.assertApi?.(api,manifest);
      measured('phase-api');
      // Project the already-loaded project data into the Core Entity graph before
      // plugin activation. Plugins can therefore bind views to canonical artifact
      // IDs immediately instead of rebuilding identity maps during mount.
      if(!presentationOnly){try { api.data?.artifacts?.list?.({includeTransient:true}); }
      catch (err) { console.warn(`[DKDS entity bootstrap:${manifest.id}]`,err); }}
      // A hot presentation-only activation cannot use project/task/data services.
      const limited=presentationOnly&&manifest.pluginType==='theme'?Object.freeze({ui:Object.freeze({theme:Object.freeze({contractVersion:api.ui.theme.contractVersion,supports:api.ui.theme.supports,register:api.ui.theme.register})})}):Object.freeze({apiVersion:api.apiVersion,manifest:api.manifest,runtime:Object.freeze({appVersion:api.runtime?.appVersion,isAuxiliaryWindow:api.runtime?.isAuxiliaryWindow,isWebClient:api.runtime?.isWebClient}),...((manifest.requiresCore||[]).includes('status')?{status:api.status}:{})});
      measured('phase-artifacts');
      const instance = await definition.activate(presentationOnly?limited:api);
      measured('phase-factory');
      active.set(manifest.id, { manifest, instance: instance || null,baseCleanupCount });
      if (restoreCurrentProject) {
        const tab = state.host?.getActiveProjectTab?.();
        const snapshot=tab?.pluginState||{};
        const id=manifest.id;
        // Only the generated post-first-paint built-in queue can reconcile
        // fresh defaults. Never grant registration/overrides a mark-clean API.
        const record=baselineDeferredDefault&&definition.packageSource==='builtin'&&!Object.hasOwn(snapshot,id)
          ?state.host?.captureDeferredPluginBaseline?.(tab,id):null;
        if(restorePluginProjectState(id,snapshot)&&record){
          try{
            const restored=deps.project.serializeProject({}, {onlyPlugin:id,strict:true});
            if(Object.hasOwn(restored,id))record(restored[id]);
          }catch(err){console.warn('[DKDS deferred plugin baseline]',err);}
        }
      }
      measured('phase-project-restore');
      noteActivation(definition);
      eventEmit('plugin:activated', { id: manifest.id, manifest });
      eventEmit('plugin:state-changed', { id:manifest.id, reason:'activated' });
      measured('phase-publish-events');
      return instance || null;
    } catch (err) {
      // Roll back partial registrations so a later Retry/Reload starts cleanly.
      for (const fn of (cleanupByPlugin.get(manifest.id) || []).reverse()) {
        try { fn(); } catch (cleanupError) { console.error(cleanupError); }
      }
      cleanupByPlugin.delete(manifest.id);
      active.delete(manifest.id);
      disabled.set(manifest.id, err.message);
      console.error(`[DKDS plugin activation:${manifest.id}]`, err);
      state.host?.setStatus?.(`插件 ${manifest.name || manifest.id} 加载失败：${err.message}`);
      eventEmit('plugin:state-changed', { id:manifest.id, reason:'error', error:err.message });
      return null;
    }finally{if(metrics)metrics.current=prior;}
  }

  async function deactivateInternal(id, { captureProject=true,strict=false }={}) {
    const row = active.get(id);
    if (!row) return;
    if (captureProject) {
      try { state.host?.captureActiveProjectTab?.(); } catch (err) { console.error('[DKDS plugin capture before deactivate]', err); }
    }
    let failure=null;
    try { await row.instance?.deactivate?.(); } catch (err) { console.error(err);failure=err; }
    for (const fn of (cleanupByPlugin.get(id) || []).reverse()) {
      try { fn(); } catch (err) { console.error(err);failure=failure||err; }
    }
    cleanupByPlugin.delete(id);
    active.delete(id);
    eventEmit('plugin:deactivated', { id });
    eventEmit('plugin:state-changed', { id, reason:'deactivated' });
    if(strict&&failure)throw failure;
  }

  const pluginTypeForManifest=requirePluginType;

  function pluginStateRow(definition) {
    const m = definition.manifest;
    const enabled = isDefinitionEnabled(definition);
    const isActive = active.has(m.id);
    const error = disabled.get(m.id) || '';
    const status = error ? 'error' : isActive ? 'active' : enabled ? 'available' : 'disabled';
    const contributionCounts = {};
    for (const [kind, reg] of registries) {
      const count = [...reg.values()].filter(row => row.pluginId === m.id).length;
      if (count) contributionCounts[kind] = count;
    }
    const workspace=workspaceMeta(m);
    const mainRegistry=require('./main-hot-update-registry');
    const route=mainRegistry.workspaceRoute(m.id),pending=mainRegistry.workspacePending(m.id);
    const topContract=topWorkspaceForPlugin(m.id);
    return {
      ...m,
      ...(route?{workspaceVersion:route.workspaceVersion,workspacePackageDigest:route.packageDigest,mainRuntimeVersion:m.version,...(active.get(m.id)?.registrationOnly===true?{version:route.workspaceVersion}:{})}:{}),...(pending?{workspacePendingVersion:pending.workspacePendingVersion}:{}),
      enabled,
      active:isActive,
      ...(active.get(m.id)?.registrationOnly===true?{registrationOnly:true}:{}),
      status,
      error,
      source:definition.packageSource || 'builtin',
      pluginType:pluginTypeForManifest(m),
      systemLocked:isSystemLockedDefinition(definition),
      capabilities:Array.isArray(m.capabilities)?m.capabilities.slice():[],
      contributionCounts,
      preference:preferenceFor(m.id),
      hasWindow:!!(m.window&&String(m.window.activity||'').trim()),
      prewarmDefault:defaultPrewarmFor(definition),
      prewarmPreference:prewarmPreferenceFor(m.id),
      prewarmEnabled:isPrewarmEnabled(definition),
      workspaceRole:workspace.role,
      workspaceActivity:workspace.activity||topContract?.activity||'',
      workspaceIcon:workspace.icon||topContract?.icon||defaultPluginIcon(m),
      workspaceTitle:workspace.title||m.name||m.id,
      icon:defaultPluginIcon(m),
      topContractReady:workspace.role==='top'?!!topContract:false,
      isSuper:m.id===state.superPluginId
    };
  }

  function listPluginStates() {
    return definitions
      .slice()
      .sort((a,b)=>(a.manifest.order||100)-(b.manifest.order||100)||String(a.manifest.name||a.manifest.id).localeCompare(String(b.manifest.name||b.manifest.id)))
      .map(pluginStateRow);
  }

  async function setPluginEnabled(id, enabled) {
    assertHotUnlocked(id);
    const definition = definitionById(id);
    if (!definition) throw new Error(`Plugin not found: ${id}`);
    const next = !!enabled;
    if(!next&&isSystemLockedDefinition(definition))throw new Error('系统与基座插件是应用运行所必需的，不能停用。');
    if(!next&&id===state.superPluginId)throw new Error('当前 SUPER 主界面不能直接停用。请先将另一个 TOP 插件设为主界面。');
    setPreference(id, next);

    if (!next) {
      await deactivate(id, { captureProject:true });
      disabled.delete(id);
      state.host?.setStatus?.(`插件 ${definition.manifest.name || id} 已停用。设置会在下次启动继续生效。`);
    } else {
      const result = await activateDefinition(definition, { restoreCurrentProject:true });
      if (!active.has(id)) throw new Error(disabled.get(id) || `Plugin ${id} failed to activate.`);
      state.host?.setStatus?.(`插件 ${definition.manifest.name || id} 已启用。`);
      void result;
    }
    eventEmit('plugin:preference-changed', { id, enabled:next });
    eventEmit('plugin:manager-changed', { plugins:listPluginStates() });
    return pluginStateRow(definition);
  }

  function setPluginPrewarm(id, enabled) {
    const definition=definitionById(id);
    if(!definition)throw new Error(`Plugin not found: ${id}`);
    if(!definition.manifest?.window?.activity)throw new Error(`插件 ${id} 没有独立窗口，不能设置预热。`);
    const next=!!enabled;
    setPrewarmPreference(id,next);
    state.host?.setStatus?.(`插件 ${definition.manifest.name||id} 的窗口预热已${next?'开启':'关闭'}。`);
    eventEmit('plugin:prewarm-changed',{id,enabled:next});
    eventEmit('plugin:manager-changed',{plugins:listPluginStates()});
    return pluginStateRow(definition);
  }

  async function reloadPlugin(id) {
    assertHotUnlocked(id);
    const definition = definitionById(id);
    if (!definition) throw new Error(`Plugin not found: ${id}`);
    if (!isDefinitionEnabled(definition)) throw new Error(`Plugin ${id} is disabled.`);
    await deactivate(id, { captureProject:true });
    const result = await activateDefinition(definition, { restoreCurrentProject:true });
    if (!active.has(id)) throw new Error(disabled.get(id) || `Plugin ${id} failed to reload.`);
    if(id===state.superPluginId)await deps.top.activateSuperWorkspace({invoke:true});
    state.host?.setStatus?.(`插件 ${definition.manifest.name || id} 已重新加载。`);
    eventEmit('plugin:manager-changed', { plugins:listPluginStates() });
    return result;
  }

  async function resetPluginPreferences() {
    if(state.mainHotUpdateHeld||hotLocks.size)throw Error('插件正在热更新。');
    state.preferences = {};
    state.prewarmPreferences = {};
    if(state.superPluginId)state.preferences[state.superPluginId]=true;
    writePreferences();
    writePrewarmPreferences();
    for (const definition of definitions) {
      const shouldEnable = isSystemLockedDefinition(definition) || definition.manifest.id===state.superPluginId ? true : definition.manifest.enabled !== false;
      if (shouldEnable && !active.has(definition.manifest.id)) {
        await activateDefinition(definition, { restoreCurrentProject:true });
      } else if (!shouldEnable && active.has(definition.manifest.id)) {
        await deactivate(definition.manifest.id, { captureProject:true });
        disabled.delete(definition.manifest.id);
      } else if (!shouldEnable) {
        disabled.delete(definition.manifest.id);
      }
    }
    eventEmit('plugin:manager-changed', { plugins:listPluginStates() });
    return listPluginStates();
  }

// One mobile WebView owns activation and rollback until the installer settles.
// Do not lock during the picker or confirmation, and never queue an older
// approval for later replay. Different plugin IDs remain independent.
const mobileInstalls = new Set();
async function runInstall(id, token, apply) {
  const host = window.electronAPI;
  if (!host?.isNativeClient) return apply();
  if (mobileInstalls.has(id)) {
    if (token) await host.pluginCancelInstall?.(token);
    throw Object.assign(new Error('该插件仍在安装或回滚，请在完成后重新选择插件包。'),
      { code: 'mobile-install-in-progress' });
  }
  mobileInstalls.add(id);
  try { return await apply(); }
  finally { mobileInstalls.delete(id); }
}

module.exports=Object.freeze({configure, runInstall, lockHotUpdate, lockMainHotUpdate, assertHotUnlocked, restorePluginProjectState, activateDefinition, deactivate, pluginTypeForManifest, pluginStateRow, listPluginStates, setPluginEnabled, setPluginPrewarm, reloadPlugin, resetPluginPreferences});
