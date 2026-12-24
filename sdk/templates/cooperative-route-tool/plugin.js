(() => {
  const manifest={
  "id": "com.example.cooperative-route-tool",
  "name": "Artifact Counter",
  "version": "1.0.0",
  "apiVersion": "1.19.0",
  "entry": "plugin.js",
  "scripts": [
    "plugin.js"
  ],
  "platformPresentation": {
    "desktop": {
      "mode": "shared"
    },
    "mobile": {
      "mode": "adaptive"
    }
  },
  "enabled": true,
  "order": 912,
  "description": "Read-only dedicated artifact count with cooperative hot-update hooks.",
  "pluginType": "tool",
  "requiresCore": [
    "runtime",
    "status",
    "events",
    "workspace",
    "data.artifacts",
    "ui.workspace",
    "ui.unit-templates",
    "ui.activities",
    "ui.top-workspace",
    "ui.pages"
  ],
  "capabilities": [
    "top.cooperative-hot-update",
    "ui.page",
    "ui.top-workspace",
    "ui.plugin-workspace",
    "data.artifacts"
  ],
  "workspace": {
    "role": "top",
    "activity": "sdk-cooperative-route-tool",
    "icon": "◇",
    "title": "Artifact Counter",
    "routeOnly": true
  },
  "window": {
    "activity": "sdk-cooperative-route-tool",
    "title": "Artifact Counter",
    "width": 980,
    "height": 680,
    "minWidth": 640,
    "minHeight": 480,
    "prewarm": false,
    "reuse": true,
    "persistence": "project",
    "artifactHydration": "live"
  }
};
  DKDSPlugins.define(manifest, async ctx => {
    const units=ctx.ui.unitTemplates;
    let summary=null,held=null,candidate=null;
    const refresh=()=>{
      if(held||!summary)return;
      const rows=ctx.data.artifacts.listMetadata({kind:'data.table',includeTransient:false});
      summary.textContent=`可见数据：${Array.isArray(rows)?rows.length:0} 组`;
    };
    ctx.ui.activities.add({id:manifest.workspace.activity,label:manifest.workspace.title,icon:'◇',primary:true,openMode:'window',artifactHydration:'live',onActivate:()=>{ctx.workspace.openPage('sdkCooperativeRouteToolPage');refresh();}});
    const page=ctx.ui.pages.add({id:'sdk-cooperative-route-tool-page',pageId:'sdkCooperativeRouteToolPage',activity:manifest.workspace.activity,label:manifest.workspace.title,title:manifest.workspace.title,toolbar:false,html:''});
    units.pageHeader.create(page,{variant:'page-owned',activity:manifest.workspace.activity,title:manifest.workspace.title});
    const body=units.page.create(page,{variant:'analysis'}).element;
    const host=units.layout.create(body,{variant:'identity'});
    const workbench=units.workspace.create(host,{variant:'standard',header:false,activity:manifest.workspace.activity,primaryScroll:'safe'});
    const main=units.layout.create(null,{variant:'stack-comfortable'});
    summary=units.note.create(main,{variant:'meta',text:'可见数据：0 组'});
    workbench.compose({primary:{id:'main',label:'数据统计',presentationRole:'utility-primary',scroll:'safe',titlePolicy:'host-only',mainNode:main},primes:[],subs:[]});
    ctx.ui.topWorkspace.register({id:manifest.workspace.activity,activity:manifest.workspace.activity,label:manifest.workspace.title,icon:'◇',layout:{mode:'native',root:{selector:'#sdkCooperativeRouteToolPage .dkds-plugin-workspace'},primary:{id:'main',role:'utility-primary',presentationRole:'utility-primary',priority:100,collapsible:false},prime:[],sub:[]}});
    const off=ctx.events.on('data:artifacts-changed',refresh);refresh();
    const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
    const exact=owner=>ctx.runtime.isAuxiliaryWindow===true&&keys.every(k=>typeof owner?.[k]==='string'&&!!owner[k])&&owner.pluginId===manifest.id&&owner.activityId===manifest.workspace.activity&&owner.version===manifest.version;
    const same=(left,right)=>keys.every(k=>left?.[k]===right?.[k]);
    const matches=request=>candidate&&exact(request?.owner)&&same(candidate.owner,request.owner)&&candidate.receipt===request.checkpointReceipt;
    return {
      prepareHotUpdate(owner){
        if(!exact(owner)||held)return {ready:false};
        const lease={owner:Object.freeze({...owner})};held=lease;
        return {ready:true,owner:lease.owner,release(){if(held===lease){held=null;refresh();}return true;}};
      },
      hotUpdateReady(request){
        if(candidate)return matches(request)&&candidate.phase==='ready';
        if(!exact(request?.owner)||typeof request.checkpointReceipt!=='string'||!request.checkpointReceipt)return false;
        candidate={owner:Object.freeze({...request.owner}),receipt:request.checkpointReceipt,phase:'ready'};return true;
      },
      commitHotUpdate(request){if(!matches(request)||!['ready','committed'].includes(candidate.phase))return false;candidate.phase='committed';return true;},
      publishHotUpdate(request){if(!matches(request)||!['committed','published'].includes(candidate.phase))return false;candidate.phase='published';return true;},
      rollbackHotUpdate(request){if(!matches(request))return false;candidate.phase='rolled-back';return true;},
      deactivate(){off?.();workbench.dispose?.();}
    };
  });
})();
