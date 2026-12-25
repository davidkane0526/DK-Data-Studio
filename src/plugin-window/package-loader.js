(() => {
  'use strict';
  if(window.DKDSPluginWindowPackageLoader)return;

  const DEPENDENCY_SCRIPTS = Object.freeze({
    d3:'../../node_modules/d3/dist/d3.min.js',
    'scientific-display-runtime':'../core/scientific/display-runtime.js',
    'heatmap-canvas-runtime':'../core/scientific/heatmap-canvas-runtime.js',
    'heatmap-selection-overlay-runtime':'../core/scientific/heatmap-selection-overlay-runtime.js',
    'd3-chart-renderer':'../core/scientific/d3-chart-renderer.js',
    'chart-export-runtime':'../core/scientific/chart-export-runtime.js',
    'science-common':'../science/common.js',
    'science-import':'../science/import.js',
    'science-presets':'../science/presets.js',
    'science-peaks':'../science/peaks.js',
    'science-identity':'../science/identity.js',
    'science-physics':'../science/physics.js',
    'science-gate':'../science/gate.js',
    'science-pulse':'../science/pulse.js',
    'science-ter':'../science/ter.js',
    'scientific-unit-runtime':'../core/scientific/unit-runtime.js',
    'scientific-viewport-link-runtime':'../core/scientific/viewport-link-runtime.js',
    'scientific-legend-link-runtime':'../core/scientific/legend-link-runtime.js',
    'data-model':'../core/data/model.js',
    'entity-runtime':'../core/data/entity-runtime.js',
    'formula-engine':'../core/data/formula-engine.js',
    'parameter-schema':'../core/data/parameter-schema.js',
    'workflow-engine':'../core/workflow/engine.js',
    platform:'../core/host/platform.js',
    'native-touch-drag':'../core/host/native-touch-drag.js',
    'state-store':'../core/data/state-store.js',
    'io-runtime':'../core/host/io-runtime.js',
    'plot-presentation-runtime':'../core/scientific/plot-presentation-runtime.js',
    'chart-runtime':'../core/scientific/chart-runtime.js',
    'performance-runtime':'../core/performance/runtime.js',
    'scientific-plot-runtime':'../core/scientific/plot-runtime.js',
    'component-runtime':'../core/ui/component-runtime.js',
    'data-flow-runtime':'../core/data/flow-runtime.js',
    'scientific-reactive-runtime':'../core/scientific/reactive-runtime.js',
    'scientific-pipeline-runtime':'../core/scientific/pipeline-runtime.js',
    'scientific-transform-runtime':'../core/scientific/transform-runtime.js',
    'scientific-algorithm-runtime':'../core/scientific/algorithm-runtime.js',
    'service-runtime':'../core/services/service-runtime.js',
    'plugin-contract-runtime':'../core/plugins/contract-runtime.js',
    'plugin-module-runtime':'../core/plugins/module-runtime.js',
    'ui-infrastructure':'../generated/runtime/ui-infrastructure.js',
    'capability-runtime':'../core/host/capability-runtime.js',
    'plugin-devtools':'../core/plugins/devtools.js',
    'plugin-kernel':'../generated/runtime/plugin-kernel.js'
  });

  // Claim once before the target package starts. The factory is not a second
  // plugin-accessible loader or capability-bridge configuration surface.
  let claimed=false;
  function create({measure,startupProfile,readBootstrap,setStatus,assertCandidateWritable}) {
    if(claimed)throw new Error('Dedicated package loader already bound.');
    claimed=true;
    function loadScript(src){
      return new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src=src;script.async=false;
        script.onload=()=>resolve(src);
        script.onerror=()=>reject(Error('无法加载插件窗口脚本：'+src));
        document.head.appendChild(script);
      });
    }

    function loadInlineScript(source,label) {
      return new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.async=false;
        script.dataset.dkdsExternalWindow=label;
        script.textContent=`${String(source||'')}\n//# sourceURL=dkds-window-plugin://${encodeURIComponent(label)}`;
        let runtimeError=null;
        const onError=event=>{runtimeError=event?.error||new Error(event?.message||`外部插件窗口脚本失败：${label}`);};
        window.addEventListener('error',onError);
        try{document.head.appendChild(script);}catch(err){runtimeError=err;}
        finally{window.removeEventListener('error',onError);script.remove();}
        if(runtimeError)reject(runtimeError);else resolve(label);
      });
    }

    function loadInlineStyle(source,label,layer='dkds.plugin') {
      const style=document.createElement('style');
      const resolvedLayer=window.DKDSLook.layer(layer);
      style.dataset.dkdsExternalWindowStyle=label;
      style.dataset.dkdsExternalWindowStyleLayer=resolvedLayer;
      style.textContent=`@layer ${resolvedLayer} {\n${window.DKDSLook.expand(source||'')}\n}`;
      document.head.appendChild(style);
      return style;
    }


    function externalPackageFile(spec,fileName) {
      const source=spec?.packageFiles?.[fileName];
      if(typeof source!=='string')throw new Error(`外部插件窗口文件缺失：${fileName}`);
      return source;
    }

    async function loadDependencies(spec) {
      const requested = Array.isArray(spec?.dependencies) ? spec.dependencies : [];
      const requestedIds=requested.map(id=>String(id||'').trim());
      const ordered = [];
      if(requestedIds.includes('scientific-renderer'))ordered.push('d3');
      for (const id of requested) {
        const key = String(id || '').trim();
        if(key==='scientific-renderer')continue;
        if (!DEPENDENCY_SCRIPTS[key]) throw new Error(`插件窗口依赖未受支持：${key || '(empty)'}`);
        if (!ordered.includes(key) && key !== 'plugin-kernel') ordered.push(key);
      }
      if (!ordered.includes('platform')) ordered.push('platform');
      if (!ordered.includes('state-store')) ordered.push('state-store');
      for(const id of ['scientific-unit-runtime','scientific-viewport-link-runtime','scientific-legend-link-runtime','entity-runtime','io-runtime','plot-presentation-runtime','native-touch-drag','scientific-display-runtime','heatmap-canvas-runtime','heatmap-selection-overlay-runtime','d3-chart-renderer','chart-export-runtime','chart-runtime','performance-runtime','scientific-plot-runtime','component-runtime','data-flow-runtime','service-runtime','plugin-contract-runtime','plugin-module-runtime'])if(!ordered.includes(id))ordered.push(id);
      if (!ordered.includes('ui-infrastructure')) ordered.push('ui-infrastructure');
      if (!ordered.includes('plugin-devtools')) ordered.push('plugin-devtools');
      if (!ordered.includes('capability-runtime')) ordered.push('capability-runtime');
      ordered.push('plugin-kernel');

      for (const id of ordered){
        if(id==='data-model'){
          const src='../core/data/artifact-store.js';
          await measure('data-artifact-store',()=>loadScript(src),startupProfile.dependencies,{src});
        }
        await measure(id,()=>loadScript(DEPENDENCY_SCRIPTS[id]),startupProfile.dependencies,{src:DEPENDENCY_SCRIPTS[id]});
        if(id==='data-model'){
          const src='../core/data/statistics.js';
          await measure('data-statistics',()=>loadScript(src),startupProfile.dependencies,{src});
        }
      }
      window.DKDSCharts?.configureRuntime?.({preferredRenderer:'d3',host:'dedicated-top'});
      if (!window.DKDSPlugins) throw new Error('插件内核未加载。');
      window.DKDSUI?.host?.configure?.({
        root:'#app',
        activity:()=>window.DKDSPlugins?.activities?.active?.()||String(readBootstrap()?.pluginWindow?.activity||''),
        status:setStatus,
        zones:{overlay:'#app',main:'#app',left:'#pluginWindowLeftDock',right:'#pluginWindowRightDock',bottom:'#pluginWindowBottomDock'}
      });
      window.DKDSCapabilities?.importRemote?.(readBootstrap()?.capabilitySnapshot||null, payload=>{assertCandidateWritable();return window.electronAPI?.invokeOwnerCapability?.(payload);});
    }

    function safeSegment(value) {
      const s = String(value || '').trim();
      if (!/^[A-Za-z0-9._-]+$/.test(s) || s === '.' || s === '..') {
        throw new Error(`非法插件路径：${s || '(empty)'}`);
      }
      return s;
    }

    function pluginUrl(fileName, pluginFolder=null) {
      const folder = safeSegment(pluginFolder||readBootstrap()?.pluginWindow?.pluginFolder);
      const file = String(fileName || '').trim();
      if (!file || file.includes('/') || file.includes('\\') || file === '.' || file === '..') {
        throw new Error(`非法插件入口：${file || '(empty)'}`);
      }
      return new URL(`../plugins/${encodeURIComponent(folder)}/${encodeURIComponent(file)}`, location.href).href;
    }

    return Object.freeze({loadScript,loadInlineScript,loadInlineStyle,externalPackageFile,loadDependencies,pluginUrl});
  }

  Object.defineProperty(window,'DKDSPluginWindowPackageLoader',{value:Object.freeze({create})});
})();
