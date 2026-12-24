(() => {
  'use strict';
  const privateMcpMarkup=`<div id="dkaiMcpPrivate" class="dkai-field dkds-field hidden"><label for="dkaiMcpPrivateUrl">跨电脑（Tailscale Serve HTTPS，可选）</label><input id="dkaiMcpPrivateUrl" type="url" maxlength="270" autocomplete="off" placeholder="https://computer.network.ts.net/mcp"></div>`;
  function mcpPresentation(state={}){
    const url=state.remoteUrl||state.url||state.lanUrl||state.localUrl||'';
    const degraded=!!state.running&&state.mailboxAvailable===false;
    const copyUrl=state.running&&!degraded?url:'';
    const line=degraded?'MCP 转发不可用 · 点击启动 MCP 重连':state.running?`运行中${url?` · ${url}`:''}`:`未启动${state.error?` · ${state.error}`:''}`;
    const title=degraded?[line,state.error].filter(Boolean).join(' · '):state.running?`${url||'MCP Server'} · Header: ${state.tokenHeader||'x-dkds-token'}`:line;
    return {line,title,degraded,copyUrl};
  }
  function mount({$,dom,setText,setBusy,connectivity,presetById,fillPreset,targetChanged,refreshMcp,refreshAiStatus,resetHealth,copyText}){
    if(connectivity.mcp.privateServe)$('#dkaiMcpPrivate').classList.remove('hidden');
    const refreshPrivateMcp=state=>{const field=$('#dkaiMcpPrivateUrl');if(!field)return;field.disabled=!!state.running;if(state.running)field.value=state.remoteUrl||'';};
    const nativeCredentials=!!connectivity.agent.nativeCredentials;
    async function refreshNativeCredential(){
      if(!nativeCredentials)return;
      const field=$('#dkaiKey'),preset=$('#dkaiPreset').value,endpoint=$('#dkaiEndpoint').value;
      const saved=await connectivity.agent.hasSecret(preset,endpoint);
      if(preset!==$('#dkaiPreset').value||endpoint!==$('#dkaiEndpoint').value)return;
      field.placeholder=saved?'已保存，留空不改':'保存在系统安全存储';
      $('#dkaiClearKey').classList.toggle('hidden',!saved);
    }
    async function loadAiSettings(){
      const settings=connectivity.agent.loadSettings(),mcpSettings=connectivity.mcp.loadSettings?.()||{};$('#dkaiPreset').value=settings.presetId||'openai';$('#dkaiEndpoint').value=settings.endpoint||'';$('#dkaiModel').value=settings.model||'';$('#dkaiAccess').value=settings.accessMode||'full';$('#dkaiKey').value=nativeCredentials?'':await connectivity.agent.getSecret(settings.presetId||'default')||'';$('#dkaiMcpToken').value=connectivity.mcp.nativeCredentials?'':mcpSettings.token||'';setText('#dkaiChatModel',settings.model||settings.presetId||'');await refreshNativeCredential();await refreshMcp();
    }
    async function saveAiSettings(){
      const previous=connectivity.agent.loadSettings(),preset=presetById($('#dkaiPreset').value),field=$('#dkaiKey'),endpoint=$('#dkaiEndpoint').value.trim();
      if(nativeCredentials&&field.value.trim()){
        await connectivity.agent.setSecret(preset.id,field.value,endpoint);
        field.value='';
      }
      const settings=connectivity.agent.saveSettings({presetId:preset.id,provider:preset.provider,endpoint,model:$('#dkaiModel').value.trim(),accessMode:$('#dkaiAccess').value});
      if(['presetId','model','endpoint','provider'].some(key=>previous[key]!==settings[key]))targetChanged();
      if(!nativeCredentials)await connectivity.agent.setSecret(settings.presetId,field.value);
      await refreshNativeCredential();
      setText('#dkaiChatModel',settings.model);resetHealth();await refreshAiStatus();return settings;
    }
    dom.on($('#dkaiPreset'),'change',()=>{
      fillPreset($('#dkaiPreset').value);
      if(nativeCredentials){$('#dkaiKey').value='';void refreshNativeCredential().catch(()=>{});}
    });
    if(nativeCredentials){
      dom.on($('#dkaiEndpoint'),'change',()=>{void refreshNativeCredential().catch(()=>{});});
      dom.on($('#dkaiClearKey'),'click',()=>setBusy('#dkaiClearKey',async()=>{
        await connectivity.agent.setSecret($('#dkaiPreset').value,'',$('#dkaiEndpoint').value);
        $('#dkaiKey').value='';targetChanged();
        await refreshNativeCredential();await refreshAiStatus();setText('#dkaiAgentState','已清除 API Key');
      }).catch(err=>setText('#dkaiAgentState',err.message)));
    }
    return Object.freeze({refreshPrivateMcp,load:loadAiSettings,save:saveAiSettings});
  }
  window.DKDSPluginModules.define('builtin.connectivity-center','agentSettings',Object.freeze({mount,privateMcpMarkup,mcpPresentation}),{replace:true});
})();
