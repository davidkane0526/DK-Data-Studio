'use strict';
const {beginInlineTrace}=require('ui/style-ownership-gate');
const {VERSION, scopes, hostState, esc, resolveElement, isTypingTarget, eventChord, normalizeChord, shortcutHub}=require('../foundation/shortcuts');
const {SelectionChannel, DataTypeRegistry, dataTypeRegistry, SelectionModel, InteractionRuntime, selectionReferences, interactionTransactions}=require('../selection/data-interaction');
const {HorizontalWheelScroller, SelectionViewBinding}=require('../selection/view-binding');
const {SeriesRegistry, LegendGroup, ActiveLayoutSolver, ResizeScheduler}=require('../series/layout');
const {ContextMenu, ActionGroup, InteractionBinding}=require('../interaction/context-actions');
const {InteractionBehaviorProfile}=require('../interaction/behavior');
const {PortableView}=require('../layout/portable-view');
const {SplitController, MovableSurface, WorkspaceLayout}=require('../layout/workspace');
const {ChartSurface, PlotView, PlotViewRegistry}=require('../plot-view/chart');
const {ViewHost}=require('../workbench/view-host');
const {GridController,GroupAreaController}=require('../grid/controller');
const {bindModalKeyboard}=require('../dialog/keyboard');
const {DialogService, dialogService, SettingsSurface, SettingsRegistry}=require('../dialog/settings');
const {TableSurface, TableSurfaceRegistry, TableView, TableViewRegistry, globalTableSurfaceRegistry}=require('../table/surfaces');
const {TooltipService, DeclarativeTooltipRuntime, GroupPlot}=require('../tooltip/group-plot');
const {ScientificCurveSurface}=require('../scientific-curve/surface');
const {AnalysisWorkbench}=require('../workbench/analysis');
const {PluginWorkspace}=require('../workbench/plugin');
const {PluginScope}=require('../scope/plugin-scope');
const interfaceLayout=require('./interface-layout');
const {installInterfaceIndex}=require('./interface-index');
const {installWorkspaceProfiles}=require('./workspace-profiles');
const {installNavigation}=require('./interface-navigation');
const {installStatusDirectEdit}=require('./status-direct-edit');
const {installStatusOverflow}=require('./status-overflow');
const {installTableRows}=require('./table-rows');
const {installInterfaceAppearance}=require('./interface-appearance');


  let declarativeTooltipRuntime=null;

  function configureHost(options={}){
    if(options.root!==undefined)hostState.root=resolveElement(options.root)||hostState.root;
    if(typeof options.activity==='function')hostState.activity=options.activity;
    if(typeof options.status==='function')hostState.status=options.status;
    if(options.storagePrefix)hostState.storagePrefix=String(options.storagePrefix);
    if(options.zones&&typeof options.zones==='object'){
      for(const [name,target] of Object.entries(options.zones)){const el=resolveElement(target);if(el)hostState.zones.set(name,el);}
    }
    if(!hostState.zones.has('overlay')&&hostState.root)hostState.zones.set('overlay',hostState.root);
    installStatusOverflow();
    installStatusDirectEdit();
    if(!declarativeTooltipRuntime)declarativeTooltipRuntime=new DeclarativeTooltipRuntime();
    return api.host.snapshot();
  }

  function createScope(owner,options={}){
    const id=String(owner||'anonymous');
    const scope=new PluginScope(id,options);
    if(!scopes.has(id))scopes.set(id,new Set());
    scopes.get(id).add(scope);
    scope.track(()=>{scopes.get(id)?.delete(scope);if(!scopes.get(id)?.size)scopes.delete(id);});
    return scope;
  }

  const directory=installInterfaceIndex();
  const tableRows=installTableRows(directory.register);
  const api={
    version:VERSION,
    host:{
      configure:configureHost,
      bindModalKeyboard,
      interfaceLayout,
      interfaceIndex:Object.freeze({open:directory.open}),
      navigation:installNavigation(directory.register),
      workspaceProfiles:installWorkspaceProfiles(),
      tableRows:tableRows&&Object.freeze({open:tableRows.open}),
      interfaceAppearance:installInterfaceAppearance(tableRows,directory.register),
      zone:name=>hostState.zones.get(String(name))||null,
      snapshot:()=>({root:hostState.root,zones:Object.fromEntries([...hostState.zones].map(([k,v])=>[k,v])),activity:hostState.activity?.()||''})
    },
    shortcuts:{register:(owner,id,spec)=>shortcutHub.register(owner,id,spec),normalizeChord,eventChord},
    createScope,
    workspaces:{
      actions(activity=''){
        const target=String(activity||'');const rows=[];
        for(const group of scopes.values())for(const scope of group)for(const workbench of (scope.pluginWorkspaces||[])){
          if(!(workbench instanceof PluginWorkspace)||String(workbench.spec?.activity||'')!==target)continue;
          for(const action of workbench.navigationActions?.()||[])rows.push({id:String(action.id||''),surfaceId:String(action.surfaceId||''),kind:String(action.kind||''),semanticKind:String(action.semanticKind||''),presentationPurpose:String(action.presentationPurpose||''),presentationRole:String(action.presentationRole||''),priority:action.priority,collapsible:action.collapsible,label:String(action.label||action.id||''),active:!!action.active?.()});
        }
        return rows;
      },
      invoke(activity,id){
        const target=String(activity||''),actionId=String(id||'');
        for(const group of scopes.values())for(const scope of group)for(const workbench of (scope.pluginWorkspaces||[])){
          if(!(workbench instanceof PluginWorkspace)||String(workbench.spec?.activity||'')!==target)continue;
          const action=(workbench.navigationActions?.()||[]).find(row=>String(row.id)===actionId||String(row.surfaceId)===actionId);
          if(action){action.onInvoke?.();workbench.resize?.('mobile-navigation');return true;}
        }
        return false;
      },
      activate(activity,id){
        const target=String(activity||''),actionId=String(id||'');
        for(const group of scopes.values())for(const scope of group)for(const workbench of (scope.pluginWorkspaces||[])){
          if(!(workbench instanceof PluginWorkspace)||String(workbench.spec?.activity||'')!==target)continue;
          const action=(workbench.navigationActions?.()||[]).find(row=>String(row.id)===actionId||String(row.surfaceId)===actionId);
          if(!action)continue;
          const surfaceId=String(action.surfaceId||''),kind=String(action.kind||'');
          let ok=false;
          if(kind==='primary')ok=workbench.showPrimary?.()===true;
          else if(kind==='prime')ok=workbench.openPrime?.(surfaceId)===true;
          else if(kind==='sub')ok=workbench.openSub?.(surfaceId)===true;
          else{action.onInvoke?.();ok=true;}
          if(ok)workbench.resize?.('mobile-navigation-activate');
          return ok;
        }
        return false;
      },
      deactivate(activity,id){
        const target=String(activity||''),actionId=String(id||'');
        for(const group of scopes.values())for(const scope of group)for(const workbench of (scope.pluginWorkspaces||[])){
          if(!(workbench instanceof PluginWorkspace)||String(workbench.spec?.activity||'')!==target)continue;
          const action=(workbench.navigationActions?.()||[]).find(row=>String(row.id)===actionId||String(row.surfaceId)===actionId);
          if(!action)continue;
          const surfaceId=String(action.surfaceId||''),kind=String(action.kind||'');
          let ok=false;
          if(kind==='prime')ok=workbench.closePrime?.(surfaceId)===true;
          else if(kind==='sub')ok=workbench.showPrimary?.()===true;
          else if(kind==='primary')ok=true;
          if(ok)workbench.resize?.('mobile-navigation-deactivate');
          return ok;
        }
        return false;
      }
    },
    actions:{
      list(activity=''){
        const target=String(activity||''),rows=[];
        for(const group of scopes.values())for(const scope of group)for(const actionGroup of (scope.actionGroups||[])){
          if(String(actionGroup.spec?.activity||'')!==target)continue;
          for(const action of actionGroup.mobileActions?.()||[])rows.push({...action,owner:scope.owner});
        }
        return rows;
      },
      invoke(activity,id,itemId='',origin={}){
        const target=String(activity||'');
        for(const group of scopes.values())for(const scope of group)for(const actionGroup of (scope.actionGroups||[])){
          if(String(actionGroup.spec?.activity||'')!==target)continue;
          if(actionGroup.invokeMobile?.(id,itemId,origin))return true;
        }
        return false;
      }
    },
    tables:{mount:(id,container,spec={})=>globalTableSurfaceRegistry.mount(id,container,spec),bind:(id,table,spec={})=>globalTableSurfaceRegistry.bind(id,table,spec),hydrate:(root,spec={})=>globalTableSurfaceRegistry.hydrate(root,spec),observe:(root,spec={})=>globalTableSurfaceRegistry.observe(root,spec),get:value=>globalTableSurfaceRegistry.get(value)},
    dialogs:{show:spec=>dialogService.show(spec),alert:spec=>dialogService.alert(spec),confirm:spec=>dialogService.confirm(spec),prompt:spec=>dialogService.prompt(spec),closeAll:()=>dialogService.closeAll()},
    selectionReferences,interactionTransactions,
    dataTypes:{register:(owner,id,spec)=>dataTypeRegistry.register(owner,id,spec),unregister:id=>dataTypeRegistry.unregister(id),resolveId:id=>dataTypeRegistry.resolveId(id),get:id=>dataTypeRegistry.get(id),list:q=>dataTypeRegistry.list(q),lineage:id=>dataTypeRegistry.lineage(id),isA:(id,parent)=>dataTypeRegistry.isA(id,parent),accepts:(id,accepted)=>dataTypeRegistry.accepts(id,accepted),compatible:(a,b)=>dataTypeRegistry.compatible(a,b),infer:(value,q)=>dataTypeRegistry.infer(value,q),describe:(id,value)=>dataTypeRegistry.describe(id,value),normalize:(id,value,ctx)=>dataTypeRegistry.normalize(id,value,ctx),projectSelection:(id,value,ctx)=>dataTypeRegistry.projectSelection(id,value,ctx),resolve:(id,item,ctx)=>dataTypeRegistry.resolve(id,item,ctx),validate:()=>dataTypeRegistry.validate()},
    async lifecycle(state,options={}){const rows=[];for(const group of scopes.values())for(const scope of group)rows.push(await scope.lifecycle?.(state,options));return {state:String(state||''),scopes:rows.length,rows};},
    beginInlineTrace, // Host-only diagnostics. Never active on ordinary plugin mounts.
    lifecycleSnapshot(){const rows=[];for(const group of scopes.values())for(const scope of group)rows.push({owner:scope.owner,resize:scope.resizeScheduler?.state?.()||null,plots:scope.scientificRenderer?.lifecycleState?.()||null,interactions:scope.interactionLifecycleState?.()||null});return {scopes:rows.length,rows};},
    diagnostics(){const rows=[];for(const group of scopes.values())for(const scope of group)rows.push({owner:scope.owner,series:scope.series?.snapshot?.()||null,legendGroups:[...scope.legendGroups.values()].map(x=>x.snapshot()),pluginWorkspaces:(scope.pluginWorkspaces||[]).map(x=>x.layoutDiagnostics?.()).filter(Boolean),tables:[...new Set(globalTableSurfaceRegistry.rows.values())].filter(x=>x.owner===scope.owner).length,plots:scope.scientificRenderer?.lifecycleState?.()||null,interactions:scope.interactionLifecycleState?.()||null});return Object.freeze({version:VERSION,scopes:rows.length,rows:Object.freeze(rows)});},
    disposeOwner(owner){for(const scope of [...(scopes.get(String(owner))||[])])scope.dispose();shortcutHub.removeOwner(String(owner));window.DKDSEntities?.registry?.removeOwner?.(String(owner));window.DKDSScientificPlot?.disposeOwner?.(String(owner));},
    ActionGroup,InteractionBinding,InteractionBehaviorProfile,SelectionChannel,SelectionModel,InteractionRuntime,selectionReferences,interactionTransactions,SelectionViewBinding,HorizontalWheelScroller,DataTypeRegistry,SeriesRegistry,LegendGroup,ActiveLayoutSolver,TooltipService,DeclarativeTooltipRuntime,GroupPlot,ResizeScheduler,ContextMenu,SplitController,MovableSurface,WorkspaceLayout,PortableView,ChartSurface,PlotView,PlotViewRegistry,DialogService,SettingsSurface,SettingsRegistry,TableSurface,TableSurfaceRegistry,TableView,TableViewRegistry,ScientificCurveSurface,ViewHost,GridController,GroupAreaController,AnalysisWorkbench,PluginWorkspace,
    util:{resolveElement,isTypingTarget,esc}
  };
  window.DKDSUI=Object.freeze(api);

module.exports=Object.freeze({configureHost, createScope, api});
